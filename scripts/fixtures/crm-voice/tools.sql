BEGIN;
-- Thin extension to the existing lead-calendar service: use an explicitly
-- authorized existing thread instead of the public form's phone-based intake.
-- Availability, host/resource buffers, booking guards and receipts stay there.
DO $$ DECLARE f text; before_text text; after_text text; BEGIN
 SELECT pg_get_functiondef('crm_lead_execute_reservation(text,jsonb,text)'::regprocedure) INTO f;
 before_text:=$old$claims:=current_setting('request.jwt.claims',true);
   PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
   tid:=crm_suite_intake(c.location_id,(p_cmd-ARRAY['kind','key','starts_at'])||jsonb_build_object(
     'source','lead calendar','source_id',p_cmd->>'key','program',c.data->>'name'));
   PERFORM set_config('request.jwt.claims',COALESCE(claims,'{}'),true);$old$;
 after_text:=$new$IF p_cmd ? '_staff_thread_id' THEN
    IF auth.uid() IS NULL OR NOT COALESCE(crm_can_access(c.tenant_id,c.location_id),false) THEN
     RAISE EXCEPTION 'Explicit staff thread not authorized'; END IF;
    SELECT id INTO tid FROM crm_threads WHERE id=(p_cmd->>'_staff_thread_id')::uuid
     AND tenant_id=c.tenant_id AND location_id=c.location_id;
    IF tid IS NULL THEN RAISE EXCEPTION 'Explicit staff thread not authorized'; END IF;
   ELSE
    claims:=current_setting('request.jwt.claims',true);
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    tid:=crm_suite_intake(c.location_id,(p_cmd-ARRAY['kind','key','starts_at'])||jsonb_build_object(
      'source','lead calendar','source_id',p_cmd->>'key','program',c.data->>'name'));
    PERFORM set_config('request.jwt.claims',COALESCE(claims,'{}'),true);
   END IF;$new$;
 IF position('_staff_thread_id' IN f)=0 THEN
  IF position(before_text IN f)=0 THEN RAISE EXCEPTION 'Existing calendar intake contract changed; do not guess a thread adapter'; END IF;
  EXECUTE replace(f,before_text,after_text);
 END IF;
END; $$;
-- A call attempt reserves one cap unit. Rechecking the customer leg must not
-- count that same logical call against itself.
DO $$ DECLARE f text; BEGIN
 SELECT pg_get_functiondef('crm_pilot_reason(crm_locations,crm_threads,crm_outbox,crm_pilot_config)'::regprocedure) INTO f;
 IF position('id IS DISTINCT FROM o.id' IN f)=0 THEN
  EXECUTE replace(f,'AND attempted_at>now()','AND id IS DISTINCT FROM o.id AND attempted_at>now()');
 END IF;
END; $$;

CREATE OR REPLACE FUNCTION crm_voice_tool(p_call uuid,p_epoch integer,p_name text,p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v crm_voice_calls%ROWTYPE; calendar crm_lead_calendars%ROWTYPE; t crm_threads%ROWTYPE;
 available jsonb; payload jsonb; details jsonb; hash text; proposal crm_voice_proposals%ROWTYPE; starts timestamptz;
BEGIN
 v:=crm_voice_authorized(p_call,true);
 IF v.epoch<>p_epoch OR v.mode='off' OR v.paused OR NOT v.listening OR v.presence_until<=now() THEN RAISE EXCEPTION 'Call assistance is no longer active'; END IF;
 SELECT * INTO t FROM crm_threads WHERE id=v.thread_id AND location_id=v.location_id AND tenant_id=v.tenant_id;
 IF p_name='get_call_booking_options' THEN
  RETURN jsonb_build_object('calendars',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',data->>'name',
   'kind',data->>'kind','timezone',data->>'timezone','duration',data->'duration')),'[]')
   FROM crm_lead_calendars WHERE location_id=v.location_id AND tenant_id=v.tenant_id AND (data->>'active')::boolean),
   'identity',jsonb_build_object('contact',t.data->>'parent','athlete',t.data->>'athlete',
    'verified',COALESCE((t.data->>'verified')::boolean,false),'reviewed',COALESCE((t.data->>'contact_reviewed')::boolean,false)),
   'scope','Lead calendar appointments only. Member lessons, rentals and other appointment types use the normal calendar.');
 END IF;
 IF p_name NOT IN ('get_call_availability','propose_call_booking') THEN RAISE EXCEPTION 'Tool not available in a call'; END IF;
 SELECT * INTO calendar FROM crm_lead_calendars WHERE id=(p_args->>'calendar_id')::uuid
  AND location_id=v.location_id AND tenant_id=v.tenant_id AND (data->>'active')::boolean;
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active appointment type from this facility'; END IF;
 IF p_name='get_call_availability' THEN
  IF p_args->>'date'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Resolve an exact date in the appointment timezone first'; END IF;
  RETURN crm_calendar_public(calendar.slug,(p_args->>'date')::date)||jsonb_build_object('calendar_id',calendar.id);
 END IF;
 IF COALESCE(t.data->>'email','')!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
  RETURN jsonb_build_object('needs','Save and verify this contact’s email in the normal contact profile first. No booking was prepared.');
 END IF;
 IF COALESCE(t.data->>'athlete','') IN ('','Athlete not yet verified') OR
  NOT (COALESCE((t.data->>'verified')::boolean,false) OR COALESCE((t.data->>'contact_reviewed')::boolean,false)) THEN
  RETURN jsonb_build_object('needs','Resolve the exact contact and athlete in this conversation before preparing a booking.');
 END IF;
 IF p_args->>'starts_at'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$' THEN RAISE EXCEPTION 'An exact time with timezone offset is required'; END IF;
 starts:=(p_args->>'starts_at')::timestamptz;
 available:=crm_calendar_public(calendar.slug,(starts AT TIME ZONE (calendar.data->>'timezone'))::date);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(available->'slots') s WHERE (s->>'starts_at')::timestamptz=starts)
  THEN RETURN jsonb_build_object('conflict',true,'message','That time is not available. Look up alternatives.'); END IF;
 payload:=jsonb_build_object('kind','book','key',v.id,'starts_at',starts,'adult_name',t.data->>'parent',
  'athlete_name',t.data->>'athlete','age',t.data->'age','email',t.data->>'email','phone',t.phone,
  '_staff_thread_id',t.id,'_thread_revision',t.data->'revision','calendar_id',calendar.id);
 hash:=encode(sha256(convert_to(payload::text,'UTF8')),'hex');
 details:=jsonb_build_object('calendar',calendar.data->>'name','timezone',calendar.data->>'timezone','duration',calendar.data->'duration',
  'starts_at',starts,'contact',t.data->>'parent','athlete',t.data->>'athlete','location',available->>'location');
 PERFORM 1 FROM crm_voice_calls WHERE id=v.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM crm_voice_proposals WHERE call_id=v.id AND status='confirmed') THEN
  RETURN jsonb_build_object('message','This call already has one confirmed booking. Use the normal calendar for another appointment.'); END IF;
 UPDATE crm_voice_proposals SET status='cancelled' WHERE call_id=v.id AND status='proposed' AND payload_hash<>hash;
 INSERT INTO crm_voice_proposals(call_id,operation_id,epoch,review_version,payload,payload_hash,details)
  VALUES(v.id,v.id,v.epoch,v.transcript_version,payload,hash,details)
  ON CONFLICT(call_id,epoch,payload_hash) DO UPDATE SET review_version=EXCLUDED.review_version,status='proposed',error=NULL RETURNING * INTO proposal;
 RETURN jsonb_build_object('proposal_id',proposal.id,'payload_hash',proposal.payload_hash,'review_version',proposal.review_version,
  'details',details,'status','Prepared for staff review. Not booked.');
END; $$;
REVOKE ALL ON FUNCTION crm_voice_tool(uuid,integer,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_tool(uuid,integer,text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION crm_voice_confirm(p_call uuid,p_epoch integer,p_proposal uuid,p_hash text,p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v crm_voice_calls%ROWTYPE; p crm_voice_proposals%ROWTYPE; calendar crm_lead_calendars%ROWTYPE;
 result jsonb; actual uuid; command jsonb;
BEGIN
 v:=crm_voice_authorized(p_call,true);
 PERFORM 1 FROM crm_voice_calls WHERE id=v.id FOR UPDATE;
 SELECT * INTO v FROM crm_voice_calls WHERE id=v.id;
 SELECT * INTO p FROM crm_voice_proposals WHERE id=p_proposal AND call_id=v.id FOR UPDATE;
 IF NOT FOUND OR p.payload_hash IS DISTINCT FROM p_hash THEN RAISE EXCEPTION 'Reviewed booking payload does not match'; END IF;
 IF p.status='confirmed' THEN RETURN crm_voice_session(v.id); END IF;
 IF v.epoch<>p_epoch OR p.epoch<>v.epoch OR NOT v.listening OR v.paused OR v.mode='off' OR p.status<>'proposed'
  THEN RAISE EXCEPTION 'Booking proposal is no longer active'; END IF;
 IF p.review_version IS DISTINCT FROM p_version OR p.review_version<>v.transcript_version THEN
  UPDATE crm_voice_proposals SET status='conflict',error='New speech arrived. Review the exact date, athlete and time again before confirming.' WHERE id=p.id;
  RETURN crm_voice_session(v.id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM crm_threads t WHERE t.id=v.thread_id AND t.location_id=v.location_id
  AND t.data->'revision'=p.payload->'_thread_revision') THEN
  UPDATE crm_voice_proposals SET status='conflict',error='The contact changed. Verify the exact contact and athlete, then prepare a new review card.' WHERE id=p.id;
  RETURN crm_voice_session(v.id);
 END IF;
 IF EXISTS(SELECT 1 FROM crm_voice_proposals WHERE call_id=v.id AND status='confirmed') THEN RAISE EXCEPTION 'This call already completed a booking'; END IF;
 SELECT * INTO calendar FROM crm_lead_calendars WHERE id=(p.payload->>'calendar_id')::uuid AND location_id=v.location_id AND tenant_id=v.tenant_id;
 -- The existing service rechecks host/cage capacity and all calendar rules.
 BEGIN
  command:=p.payload-'calendar_id';
  result:=crm_lead_execute(calendar.slug,command,encode(sha256(convert_to('call-booking:'||p.operation_id::text,'UTF8')),'hex'));
  SELECT b.id INTO actual FROM crm_lead_appointments a JOIN bookings b ON b.id=a.booking_id
   WHERE a.request_key=p.operation_id AND a.thread_id=v.thread_id AND b.location_id=v.location_id
    AND b.tenant_id=v.tenant_id AND b.status='confirmed' AND a.payload=command;
  IF actual IS NULL THEN RAISE EXCEPTION 'Domain booking outcome not confirmed'; END IF;
  UPDATE crm_voice_proposals SET status='confirmed',booking_id=actual,error=NULL WHERE id=p.id;
 EXCEPTION WHEN OTHERS THEN
  UPDATE crm_voice_proposals SET status='conflict',error=CASE WHEN SQLERRM~*'slot|available|capacity|resource' THEN
   'The selected slot is no longer available. Look up alternatives.' ELSE
   'Booking was not confirmed. Review the contact and appointment details or use the normal calendar.' END WHERE id=p.id;
 END;
 RETURN crm_voice_session(v.id);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_confirm(uuid,integer,uuid,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_confirm(uuid,integer,uuid,text,integer) TO authenticated;

-- A worker can use only the exact persisted call actor, never an owner/default
-- identity. It cannot invoke arbitrary database functions.
CREATE OR REPLACE FUNCTION crm_voice_worker_tool(p_job uuid,p_name text,p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE j crm_voice_jobs%ROWTYPE; c crm_voice_calls%ROWTYPE; claims jsonb;
BEGIN
 SELECT * INTO j FROM crm_voice_jobs WHERE id=p_job FOR UPDATE;
 SELECT * INTO c FROM crm_voice_calls WHERE id=j.call_id FOR UPDATE;
 IF j.phase<>'processing' OR j.epoch<>c.epoch OR j.review_version IS DISTINCT FROM c.transcript_version
  OR c.presence_until<=now() OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
  THEN RAISE EXCEPTION 'Call worker authority expired'; END IF;
 SELECT public.custom_access_token_hook(jsonb_build_object('user_id',c.actor_id,'claims','{}'::jsonb))->'claims' INTO claims;
 PERFORM set_config('request.jwt.claims',(claims||jsonb_build_object('sub',c.actor_id,'role','authenticated'))::text,true);
 RETURN crm_voice_tool(c.id,j.epoch,p_name,p_args);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_worker_tool(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_worker_tool(uuid,text,jsonb) TO service_role;
COMMIT;
