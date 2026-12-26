-- Prefer exact thread_id match for authenticated staff bookings from Conversations
-- before falling back to phone/email matching and new-contact intake.

CREATE OR REPLACE FUNCTION public.crm_lead_execute_reservation(p_slug text, p_cmd jsonb, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE c crm_lead_calendars%ROWTYPE; a crm_lead_appointments%ROWTYPE; r crm_lead_receipts%ROWTYPE;
 bid uuid:=gen_random_uuid(); tid uuid; explicit_tid uuid; host uuid; starts timestamptz; ident uuid; claims text;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE slug=p_slug;
 IF NOT FOUND THEN RAISE EXCEPTION 'Calendar unavailable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||c.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||c.location_id::text,0));
 IF p_cmd->>'kind'='book' THEN
   SELECT * INTO a FROM crm_lead_appointments WHERE request_key=(p_cmd->>'key')::uuid;
   IF FOUND THEN
     IF a.calendar_id<>c.id OR a.payload<>p_cmd OR a.token_hash<>p_hash THEN RAISE EXCEPTION 'Booking key reused'; END IF;
     RETURN crm_lead_summary(a.id);
   END IF;
   IF COALESCE(length(p_cmd->>'email'),0)>254 OR COALESCE(p_cmd->>'email','')!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   THEN RAISE EXCEPTION 'Valid email required'; END IF;
   starts:=(p_cmd->>'starts_at')::timestamptz;
   SELECT * INTO host FROM crm_calendar_hosts(c.id,starts) LIMIT 1;
   IF host IS NULL THEN RAISE EXCEPTION 'Slot no longer available'; END IF;
   -- Prefer an explicit thread_id (staff inbox booking) when it belongs to this calendar's location.
   IF NULLIF(trim(COALESCE(p_cmd->>'thread_id', '')), '') IS NOT NULL
      AND trim(p_cmd->>'thread_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
     explicit_tid := trim(p_cmd->>'thread_id')::uuid;
     SELECT id INTO tid
     FROM public.crm_threads
     WHERE id = explicit_tid
       AND tenant_id = c.tenant_id
       AND location_id = c.location_id
     LIMIT 1;
   END IF;
   -- Otherwise reuse an existing contact in this location with the same phone or email before creating a new one.
   IF tid IS NULL THEN
     SELECT id INTO tid
     FROM public.crm_threads
     WHERE location_id = c.location_id
       AND (
         (NULLIF(trim(COALESCE(p_cmd->>'phone', '')), '') IS NOT NULL AND phone = trim(p_cmd->>'phone'))
         OR (NULLIF(lower(trim(COALESCE(p_cmd->>'email', ''))), '') IS NOT NULL AND lower(COALESCE(data->>'email', '')) = lower(trim(p_cmd->>'email')))
       )
     ORDER BY created_at DESC
     LIMIT 1;
   END IF;
   IF tid IS NULL THEN
     claims:=current_setting('request.jwt.claims',true);
     PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
     tid:=crm_suite_intake(c.location_id,(p_cmd-ARRAY['kind','key','starts_at','thread_id'])||jsonb_build_object(
       'source','lead calendar','source_id',p_cmd->>'key','program',c.data->>'name'));
     PERFORM set_config('request.jwt.claims',COALESCE(claims,'{}'),true);
   END IF;
   UPDATE crm_threads SET data=data||jsonb_build_object('email',p_cmd->>'email') WHERE id=tid;
   ident:=gen_random_uuid();
   INSERT INTO crm_lead_appointments VALUES(ident,c.id,tid,p_hash,(p_cmd->>'key')::uuid,p_cmd,
     (c.data->>'before')::int,(c.data->>'after')::int,bid,c.data);
   INSERT INTO bookings(id,tenant_id,location_id,crm_prospect_id,coach_id,session_type_id,cage_number,
     scheduled_start,scheduled_end,status,lead_appointment_id)
   VALUES(bid,c.tenant_id,c.location_id,tid,host,(c.data->>'service_id')::uuid,c.data->>'cage',
     starts,starts+make_interval(mins=>(c.data->>'duration')::int),'confirmed',ident);
   PERFORM public.crm_suite_emit(
     c.location_id,
     'appointment_status',
     tid,
     'appt-status:' || bid::text || ':confirmed',
     jsonb_build_object(
       'appointment_id', ident,
       'booking_id', bid,
       'calendar_id', c.id,
       'calendar_name', COALESCE(c.data->>'name', ''),
       'event_type', CASE WHEN lower(COALESCE(c.data->>'kind', '')) = 'recurring' THEN 'Recurring' ELSE 'Normal' END,
       'status', 'confirmed',
       'is_guest', false
     )
   );
 ELSE
   SELECT * INTO a FROM crm_lead_appointments WHERE token_hash=p_hash AND calendar_id=c.id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Management link invalid'; END IF;
   IF p_cmd->>'kind'='manage' THEN RETURN crm_lead_summary(a.id); END IF;
   SELECT * INTO r FROM crm_lead_receipts WHERE appointment_id=a.id AND key=(p_cmd->>'key')::uuid;
   IF FOUND THEN
     IF r.payload<>p_cmd THEN RAISE EXCEPTION 'Action key reused'; END IF;
     RETURN r.result;
   END IF;
   IF NOT EXISTS(SELECT 1 FROM bookings WHERE id=a.booking_id AND status='confirmed' AND scheduled_start>now())
   THEN RAISE EXCEPTION 'Only upcoming confirmed appointments can change'; END IF;
   IF p_cmd->>'kind'='cancel' THEN
     UPDATE bookings SET status='cancelled',cancelled_at=now(),cancellation_reason='Prospect management link' WHERE id=a.booking_id;
   ELSIF p_cmd->>'kind'='reschedule' THEN
     starts:=(p_cmd->>'starts_at')::timestamptz;
     SELECT * INTO host FROM crm_calendar_hosts(c.id,starts,a.booking_id) LIMIT 1;
     IF host IS NULL THEN RAISE EXCEPTION 'Slot no longer available'; END IF;
     -- Snapshot new buffers; conflict check runs on the following booking write.
     UPDATE crm_lead_appointments SET before_minutes=(c.data->>'before')::int,after_minutes=(c.data->>'after')::int WHERE id=a.id;
     UPDATE bookings SET scheduled_start=starts,scheduled_end=starts+make_interval(mins=>(c.data->>'duration')::int),
       coach_id=host,session_type_id=(c.data->>'service_id')::uuid,cage_number=c.data->>'cage' WHERE id=a.booking_id;
   ELSE RAISE EXCEPTION 'Unknown appointment action'; END IF;
   ident:=a.id;
   INSERT INTO crm_lead_receipts VALUES(a.id,(p_cmd->>'key')::uuid,p_cmd,crm_lead_summary(a.id));
 END IF;
 RETURN crm_lead_summary(ident);
END; $function$;
