-- Coach-free lead calendars still reserve a real service, location resource,
-- and time slot. They do not assign a coach to the booking.
BEGIN;

ALTER TABLE public.bookings ALTER COLUMN coach_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.crm_calendar_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 RETURN jsonb_build_object('timezone',l.timezone,'manage',crm_suite_manager(p_location),
 'calendars',COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'slug',slug) ORDER BY data->>'name')
   FROM crm_lead_calendars WHERE location_id=p_location),'[]'),
 'hosts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.first_name||' '||c.last_name))
   FROM coaches c WHERE c.tenant_id=l.tenant_id AND c.is_active AND EXISTS(
   SELECT 1 FROM coach_locations cl WHERE cl.coach_id=c.id AND cl.location_id=p_location)),'[]'),
 'services',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'duration',s.duration_minutes))
   FROM session_types s JOIN crm_evaluation_services e ON e.session_type_id=s.id AND e.tenant_id=s.tenant_id
   WHERE e.location_id=p_location AND s.is_active),'[]'),
 'resources',COALESCE((SELECT jsonb_agg(jsonb_build_object('cage',cage_number)) FROM scheduling_resources
   WHERE location_id=p_location AND tenant_id=l.tenant_id AND is_active AND purpose IN ('instruction','both')),'[]'),
 'appointments',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'calendar_id',c.id,
   'calendar_name',a.calendar_snapshot->>'name','kind',a.calendar_snapshot->>'kind','thread_id',a.thread_id,
   'parent',t.data->>'parent','athlete',t.data->>'athlete','starts_at',b.scheduled_start,
   'ends_at',b.scheduled_end,'host',NULLIF(btrim(COALESCE(h.first_name,'')||' '||COALESCE(h.last_name,'')),''),
   'status',b.status) ORDER BY b.scheduled_start DESC)
   FROM crm_lead_appointments a JOIN crm_lead_calendars c ON c.id=a.calendar_id
   JOIN bookings b ON b.id=a.booking_id JOIN crm_threads t ON t.id=a.thread_id
   LEFT JOIN coaches h ON h.id=b.coach_id
   WHERE c.location_id=p_location),'[]'));
END; $$;

CREATE OR REPLACE FUNCTION public.crm_calendar_save(p_location uuid,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; cid uuid; host text; d jsonb; w jsonb; x jsonb; slugtext text; previous jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) OR NOT crm_suite_manager(p_location)
 THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 cid:=COALESCE(NULLIF(p_data->>'id','')::uuid,gen_random_uuid());
 IF NULLIF(p_data->>'id','') IS NULL AND EXISTS(SELECT 1 FROM crm_lead_calendars
   WHERE location_id=p_location AND slug=p_data->>'slug' AND data-'revision'=p_data-'id'-'slug'-'revision')
 THEN RETURN crm_calendar_snapshot(p_location); END IF;
 IF NULLIF(p_data->>'id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM crm_lead_calendars WHERE id=cid AND location_id=p_location)
 THEN RAISE EXCEPTION 'Calendar not available in this location'; END IF;
 SELECT data INTO previous FROM crm_lead_calendars WHERE id=cid;
 IF previous IS NOT NULL AND EXISTS(SELECT 1 FROM crm_lead_calendars WHERE id=cid AND slug<>p_data->>'slug')
 THEN RAISE EXCEPTION 'Existing public links cannot change; deactivate and create another calendar.'; END IF;
 IF previous IS NOT NULL AND previous-'revision'=p_data-'id'-'slug'-'revision'
   AND EXISTS(SELECT 1 FROM crm_lead_calendars WHERE id=cid AND slug=p_data->>'slug')
 THEN RETURN crm_calendar_snapshot(p_location); END IF;
 IF previous IS NOT NULL AND COALESCE((previous->>'revision')::int,0)<>COALESCE((p_data->>'revision')::int,0)
 THEN RAISE EXCEPTION 'Calendar changed. Refresh before editing again.'; END IF;
 IF COALESCE(length(trim(p_data->>'name')),0) NOT BETWEEN 1 AND 120
 OR COALESCE(p_data->>'kind','') NOT IN ('Assessment','Reassessment','Custom')
 OR COALESCE(p_data->>'mode','') NOT IN ('Personal','Shared pool','Calendar only')
 OR jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean'
 OR COALESCE(length(p_data->>'description'),0)>2000
 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_data->>'timezone')
 THEN RAISE EXCEPTION 'Valid name, type, assignment, timezone and status required'; END IF;
 FOREACH host IN ARRAY ARRAY['duration','before','after','notice','horizon'] LOOP
   IF COALESCE(p_data->>host,'')!~'^[0-9]+$' THEN RAISE EXCEPTION 'Explicit nonnegative booking rules required'; END IF;
 END LOOP;
 IF (p_data->>'duration')::int<=0 OR (p_data->>'horizon')::int<=0 THEN RAISE EXCEPTION 'Duration and horizon must be positive'; END IF;
 IF NOT EXISTS(SELECT 1 FROM session_types s JOIN crm_evaluation_services e ON e.session_type_id=s.id AND e.tenant_id=s.tenant_id
   WHERE s.id=(p_data->>'service_id')::uuid AND e.location_id=p_location AND s.tenant_id=l.tenant_id AND s.is_active
   AND s.duration_minutes=(p_data->>'duration')::int AND s.type_category<>'cage')
 THEN RAISE EXCEPTION 'Configured evaluation service with matching duration required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM scheduling_resources WHERE tenant_id=l.tenant_id AND location_id=p_location
   AND cage_number=p_data->>'cage' AND is_active AND purpose IN ('instruction','both'))
 THEN RAISE EXCEPTION 'Configured instruction resource required'; END IF;
 IF jsonb_typeof(p_data->'hosts') IS DISTINCT FROM 'array'
 OR (p_data->>'mode'='Calendar only' AND jsonb_array_length(p_data->'hosts')<>0)
 OR (p_data->>'mode'<>'Calendar only' AND jsonb_array_length(p_data->'hosts')<1)
 OR (p_data->>'mode'='Personal' AND jsonb_array_length(p_data->'hosts')<>1)
 THEN RAISE EXCEPTION 'Choose calendar-only scheduling or valid staff hosts'; END IF;
 FOR host IN SELECT jsonb_array_elements_text(p_data->'hosts') LOOP
   IF NOT EXISTS(SELECT 1 FROM coaches c JOIN coach_locations cl ON cl.coach_id=c.id WHERE c.id=host::uuid
     AND c.tenant_id=l.tenant_id AND c.is_active AND cl.location_id=p_location)
   THEN RAISE EXCEPTION 'Host not available in this location'; END IF;
 END LOOP;
 IF (SELECT count(*)<>count(DISTINCT value) FROM jsonb_array_elements_text(p_data->'hosts'))
 THEN RAISE EXCEPTION 'Duplicate host'; END IF;
 IF jsonb_typeof(p_data->'weekly') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'weekly')<>7
 OR (SELECT count(DISTINCT value->>'day') FROM jsonb_array_elements(p_data->'weekly'))<>7
 OR jsonb_typeof(p_data->'exceptions') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Seven distinct weekly days and dated exceptions required'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_data->'weekly') LOOP
   IF COALESCE(d->>'day','')!~'^[0-6]$' THEN RAISE EXCEPTION 'Invalid weekday'; END IF;
 END LOOP;
 FOR d IN SELECT value FROM jsonb_array_elements(p_data->'exceptions') LOOP
   IF COALESCE(d->>'date','')!~'^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Invalid exception date'; END IF;
   PERFORM (d->>'date')::date;
   IF NULLIF(d->>'host_id','') IS NOT NULL AND NOT (p_data->'hosts' ? (d->>'host_id'))
   THEN RAISE EXCEPTION 'Exception host must belong to this calendar'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_data->'exceptions') e GROUP BY e->>'date',COALESCE(e->>'host_id','') HAVING count(*)>1)
 THEN RAISE EXCEPTION 'Duplicate dated exception'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements((p_data->'weekly')||(p_data->'exceptions')) LOOP
   IF jsonb_typeof(d->'windows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Availability windows required'; END IF;
   IF (SELECT count(*)<>count(DISTINCT value) FROM jsonb_array_elements(d->'windows'))
   THEN RAISE EXCEPTION 'Duplicate availability window'; END IF;
   FOR w IN SELECT value FROM jsonb_array_elements(d->'windows') LOOP
     IF COALESCE(w->>'start','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR COALESCE(w->>'end','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR w->>'start'>=w->>'end' THEN RAISE EXCEPTION 'Window end must follow start'; END IF;
     FOR x IN SELECT value FROM jsonb_array_elements(d->'windows') LOOP
       IF w<>x AND w->>'start'<x->>'end' AND w->>'end'>x->>'start' THEN RAISE EXCEPTION 'Overlapping availability windows'; END IF;
     END LOOP;
   END LOOP;
 END LOOP;
 slugtext:=p_data->>'slug';
 IF COALESCE(slugtext,'')!~'^[a-z0-9][a-z0-9-]{2,99}$' THEN RAISE EXCEPTION 'Use a unique 3–100 character lowercase link slug'; END IF;
 INSERT INTO crm_lead_calendars(id,tenant_id,location_id,slug,data) VALUES(cid,l.tenant_id,p_location,slugtext,
   (p_data-'id'-'slug')||jsonb_build_object('revision',COALESCE((previous->>'revision')::int,0)+1))
 ON CONFLICT(id) DO UPDATE SET slug=EXCLUDED.slug,data=EXCLUDED.data,updated_at=now();
 INSERT INTO crm_activity(tenant_id,location_id,actor,kind,evidence)
 VALUES(l.tenant_id,p_location,auth.uid(),'calendar_saved',jsonb_build_object('calendar_id',cid,'configuration',p_data));
 RETURN crm_calendar_snapshot(p_location);
END; $$;

CREATE OR REPLACE FUNCTION public.crm_calendar_hosts(p_calendar uuid,p_start timestamptz,p_exclude uuid DEFAULT NULL)
RETURNS SETOF uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_lead_calendars%ROWTYPE; h text; wall timestamp; ending timestamp; finish timestamptz;
 localwall timestamp; localend timestamp; windows jsonb; specific jsonb; pre integer; post integer;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE id=p_calendar AND (data->>'active')::boolean;
 IF NOT FOUND OR p_start IS NULL OR NOT isfinite(p_start) THEN RETURN; END IF;
 wall:=p_start AT TIME ZONE (c.data->>'timezone');
 finish:=p_start+make_interval(mins=>(c.data->>'duration')::int);
 ending:=finish AT TIME ZONE (c.data->>'timezone');
 SELECT p_start AT TIME ZONE timezone,finish AT TIME ZONE timezone INTO localwall,localend
 FROM locations WHERE id=c.location_id;
 pre:=(c.data->>'before')::int; post:=(c.data->>'after')::int;
 IF p_start<now()+make_interval(hours=>(c.data->>'notice')::int)
 OR wall::date>(now() AT TIME ZONE (c.data->>'timezone'))::date+(c.data->>'horizon')::int
 OR wall::date<>ending::date OR ending-wall<>make_interval(mins=>(c.data->>'duration')::int)
 OR extract(second FROM wall)<>0 THEN RETURN; END IF;
 SELECT value->'windows' INTO windows FROM jsonb_array_elements(c.data->'weekly') WHERE (value->>'day')::int=extract(dow FROM wall)::int;
 SELECT value->'windows' INTO specific FROM jsonb_array_elements(c.data->'exceptions')
 WHERE value->>'date'=wall::date::text AND NULLIF(value->>'host_id','') IS NULL;
 windows:=COALESCE(specific,windows,'[]');
 FOR h IN
   SELECT jsonb_array_elements_text(c.data->'hosts')
   UNION ALL SELECT NULL::text WHERE c.data->>'mode'='Calendar only'
 LOOP
   SELECT value->'windows' INTO specific FROM jsonb_array_elements(c.data->'exceptions')
   WHERE value->>'date'=wall::date::text AND value->>'host_id'=h;
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(specific,windows)) w
     WHERE wall::time>=(w->>'start')::time AND ending::time<=(w->>'end')::time
     AND mod((extract(epoch FROM (wall::time-(w->>'start')::time))/60)::int,(c.data->>'duration')::int)=0) THEN CONTINUE; END IF;
   IF h IS NOT NULL AND NOT EXISTS(SELECT 1 FROM coaches co JOIN coach_locations cl ON cl.coach_id=co.id
     WHERE co.id=h::uuid AND co.tenant_id=c.tenant_id AND co.is_active AND cl.location_id=c.location_id) THEN CONTINUE; END IF;
   IF h IS NOT NULL AND NOT EXISTS(SELECT 1 FROM coach_availability a WHERE a.coach_id=h::uuid AND a.tenant_id=c.tenant_id
     AND a.location_id=c.location_id AND a.day_of_week=extract(dow FROM localwall)::int
     AND a.start_time<=localwall::time AND a.end_time>=localend::time AND localwall::date=localend::date
     AND (a.effective_from IS NULL OR a.effective_from<=localwall::date) AND (a.effective_until IS NULL OR a.effective_until>=localwall::date)) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM scheduling_resources WHERE tenant_id=c.tenant_id AND location_id=c.location_id
     AND cage_number=c.data->>'cage' AND is_active AND purpose IN ('instruction','both')) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM session_types WHERE id=(c.data->>'service_id')::uuid AND tenant_id=c.tenant_id
     AND is_active AND duration_minutes=(c.data->>'duration')::int) THEN CONTINUE; END IF;
   IF NOT booking_capacity_has_room(c.tenant_id,c.location_id,false,p_start,finish,p_exclude,1) THEN CONTINUE; END IF;
   IF NOT is_scheduling_resource_free(c.tenant_id,c.location_id,c.data->>'cage',
     p_start-make_interval(mins=>pre),finish+make_interval(mins=>post),p_exclude,NULL) THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM bookings b LEFT JOIN crm_lead_appointments a ON a.id=b.lead_appointment_id
     WHERE b.tenant_id=c.tenant_id AND b.id IS DISTINCT FROM p_exclude AND b.status NOT IN ('cancelled','no_show')
     AND ((h IS NOT NULL AND b.coach_id=h::uuid) OR (b.location_id=c.location_id AND b.cage_number=c.data->>'cage'))
     AND b.scheduled_start-make_interval(mins=>COALESCE(a.before_minutes,0))<finish+make_interval(mins=>post)
     AND b.scheduled_end+make_interval(mins=>COALESCE(a.after_minutes,0))>p_start-make_interval(mins=>pre)) THEN CONTINUE; END IF;
   RETURN NEXT h::uuid;
 END LOOP;
END; $$;

CREATE OR REPLACE FUNCTION public.crm_lead_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('id',a.id,'starts_at',b.scheduled_start,'status',b.status,
   'duration',round(extract(epoch FROM b.scheduled_end-b.scheduled_start)/60)::int,
   'calendar_name',a.calendar_snapshot->>'name','location',l.name,
   'host',NULLIF(btrim(COALESCE(h.first_name,'')||' '||COALESCE(h.last_name,'')),''))
 FROM crm_lead_appointments a JOIN bookings b ON b.id=a.booking_id JOIN crm_lead_calendars c ON c.id=a.calendar_id
 JOIN locations l ON l.id=c.location_id LEFT JOIN coaches h ON h.id=b.coach_id WHERE a.id=p_id;
$$;

-- Replace only the private reservation implementation. Public/staff wrappers
-- retain their cancellation gates, locking, token checks and grants.
CREATE OR REPLACE FUNCTION public.crm_lead_execute_reservation(p_slug text,p_cmd jsonb,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_lead_calendars%ROWTYPE; a crm_lead_appointments%ROWTYPE; r crm_lead_receipts%ROWTYPE;
 bid uuid:=gen_random_uuid(); tid uuid; host uuid; starts timestamptz; ident uuid; claims text;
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
   IF NOT FOUND OR (host IS NULL AND c.data->>'mode'<>'Calendar only') THEN RAISE EXCEPTION 'Slot no longer available'; END IF;
   claims:=current_setting('request.jwt.claims',true);
   PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
   tid:=crm_suite_intake(c.location_id,(p_cmd-ARRAY['kind','key','starts_at'])||jsonb_build_object(
     'source','lead calendar','source_id',p_cmd->>'key','program',c.data->>'name'));
   PERFORM set_config('request.jwt.claims',COALESCE(claims,'{}'),true);
   UPDATE crm_threads SET data=data||jsonb_build_object('email',p_cmd->>'email') WHERE id=tid;
   ident:=gen_random_uuid();
   INSERT INTO crm_lead_appointments VALUES(ident,c.id,tid,p_hash,(p_cmd->>'key')::uuid,p_cmd,
     (c.data->>'before')::int,(c.data->>'after')::int,bid,c.data);
   INSERT INTO bookings(id,tenant_id,location_id,crm_prospect_id,coach_id,session_type_id,cage_number,
     scheduled_start,scheduled_end,status,lead_appointment_id)
   VALUES(bid,c.tenant_id,c.location_id,tid,host,(c.data->>'service_id')::uuid,c.data->>'cage',
     starts,starts+make_interval(mins=>(c.data->>'duration')::int),'confirmed',ident);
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
     IF NOT FOUND OR (host IS NULL AND c.data->>'mode'<>'Calendar only') THEN RAISE EXCEPTION 'Slot no longer available'; END IF;
     UPDATE crm_lead_appointments SET before_minutes=(c.data->>'before')::int,after_minutes=(c.data->>'after')::int WHERE id=a.id;
     UPDATE bookings SET scheduled_start=starts,scheduled_end=starts+make_interval(mins=>(c.data->>'duration')::int),
       coach_id=host,session_type_id=(c.data->>'service_id')::uuid,cage_number=c.data->>'cage' WHERE id=a.booking_id;
   ELSE RAISE EXCEPTION 'Unknown appointment action'; END IF;
   ident:=a.id;
   INSERT INTO crm_lead_receipts VALUES(a.id,(p_cmd->>'key')::uuid,p_cmd,crm_lead_summary(a.id));
 END IF;
 RETURN crm_lead_summary(ident);
END; $$;

CREATE OR REPLACE FUNCTION public.record_booking_attendance(
 p_booking_id uuid,p_action text,p_actual_coach_id uuid DEFAULT NULL,p_reason text DEFAULT NULL
) RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE b public.bookings%ROWTYPE; v_category text; v_coach public.coaches%ROWTYPE; v_delta integer;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking_id FOR UPDATE;
 IF NOT FOUND OR NOT COALESCE(public.can_manage_booking_location(b.tenant_id,b.location_id),false)
 THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
 IF p_action='correct' AND NOT public.can_correct_booking_instructor(b.tenant_id,b.location_id)
 THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
 IF auth.jwt()->>'app_role'='coach' THEN
   SELECT * INTO v_coach FROM public.coaches WHERE user_id=auth.uid() AND tenant_id=b.tenant_id AND is_active;
   IF v_coach.id IS NULL OR (v_coach.capabilities->>'preset' IS DISTINCT FROM 'staff'
     AND b.coach_id IS NOT NULL AND b.coach_id<>v_coach.id AND b.actual_coach_id IS DISTINCT FROM v_coach.id)
   THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
 END IF;
 SELECT type_category INTO v_category FROM public.session_types WHERE id=b.session_type_id;
 PERFORM set_config('app.booking_attendance','on',true);
 PERFORM set_config('app.booking_instructor_reason',COALESCE(NULLIF(trim(p_reason),''),'Manual check-in'),true);
 IF p_action='checkin' THEN
   IF b.status='completed' THEN
     IF COALESCE(p_actual_coach_id,b.coach_id) IS DISTINCT FROM b.actual_coach_id THEN RAISE EXCEPTION 'use_instructor_correction'; END IF;
     PERFORM set_config('app.booking_attendance','off',true);
     RETURN row_to_json(b);
   END IF;
   IF b.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
   IF b.kid_id IS NOT NULL AND v_category<>'cage' AND COALESCE(p_actual_coach_id,b.coach_id) IS NULL
   THEN RAISE EXCEPTION 'actual_instructor_required'; END IF;
   UPDATE public.bookings SET status='completed',attended_at=now(),
     actual_coach_id=COALESCE(p_actual_coach_id,b.coach_id) WHERE id=b.id RETURNING * INTO b;
   IF b.kid_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sessions WHERE booking_id=b.id) THEN
     INSERT INTO public.sessions(tenant_id,kid_id,coach_id,booking_id,capture_source,started_at,ended_at)
     VALUES(b.tenant_id,b.kid_id,b.actual_coach_id,b.id,'none',b.scheduled_start,b.scheduled_end);
   END IF;
 ELSIF p_action='correct' THEN
   IF b.status<>'completed' OR p_actual_coach_id IS NULL OR NULLIF(trim(p_reason),'') IS NULL
   THEN RAISE EXCEPTION 'completed_booking_instructor_and_reason_required'; END IF;
   UPDATE public.bookings SET actual_coach_id=p_actual_coach_id WHERE id=b.id RETURNING * INTO b;
   UPDATE public.sessions SET coach_id=b.actual_coach_id WHERE booking_id=b.id;
 ELSIF p_action='noshow' THEN
   IF b.status='no_show' THEN
     PERFORM set_config('app.booking_attendance','off',true);
     RETURN row_to_json(b);
   END IF;
   IF b.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
   UPDATE public.bookings SET status='no_show',attended_at=NULL WHERE id=b.id RETURNING * INTO b;
 ELSIF p_action='undo' THEN
   IF b.status<>'completed' THEN RAISE EXCEPTION 'NOT_CHECKED_IN'; END IF;
   IF b.attended_at IS NULL OR b.attended_at<now()-interval '5 minutes' THEN RAISE EXCEPTION 'UNDO_WINDOW_EXPIRED'; END IF;
   PERFORM set_config('app.booking_instructor_reason','Check-in undone',true);
   UPDATE public.bookings SET status='confirmed',attended_at=NULL,actual_coach_id=NULL WHERE id=b.id RETURNING * INTO b;
   DELETE FROM public.sessions WHERE booking_id=b.id;
   SELECT sum(delta) INTO v_delta FROM public.points_ledger
     WHERE kid_id=b.kid_id AND reference_type='booking' AND reference_id=b.id
       AND reason IN ('weekly_visit_bonus','session_attended');
   IF v_delta IS NOT NULL THEN
     DELETE FROM public.points_ledger WHERE kid_id=b.kid_id AND reference_type='booking' AND reference_id=b.id
       AND reason IN ('weekly_visit_bonus','session_attended');
     UPDATE public.kids SET points_balance=GREATEST(0,points_balance-v_delta) WHERE id=b.kid_id;
   END IF;
 ELSE RAISE EXCEPTION 'invalid_attendance_action'; END IF;
 PERFORM set_config('app.booking_attendance','off',true);
 RETURN row_to_json(b);
END; $$;
REVOKE ALL ON FUNCTION public.record_booking_attendance(uuid,text,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.record_booking_attendance(uuid,text,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_staff_checkin_roster(p_start timestamptz,p_end timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT COALESCE(jsonb_agg(entry
   || CASE WHEN e.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
     'camp_event_id',e.id,'camp_day_id',d.id,'offering_category',e.offering_category,
     'session_type_name',initcap(e.offering_category)||': '||e.name||' · Day '||d.day_number,
     'cage_number',d.cage_number) END
   || jsonb_build_object(
     'is_lead',la.id IS NOT NULL OR b.crm_prospect_id IS NOT NULL,
     'lead_parent_name',NULLIF(btrim(t.data->>'parent'),''),
     'lead_athlete_name',NULLIF(btrim(t.data->>'athlete'),''))
   ORDER BY entry->>'scheduled_start',entry->>'id'),'[]'::jsonb)
 FROM jsonb_array_elements(public.get_bookings_staff_checkin_roster(p_start,p_end)) entry
 LEFT JOIN public.bookings b ON b.id=(entry->>'id')::uuid
 LEFT JOIN public.crm_lead_appointments la ON la.booking_id=b.id
 LEFT JOIN public.crm_threads t ON t.id=COALESCE(la.thread_id,b.crm_prospect_id)
 LEFT JOIN public.camp_roster_entries r ON r.booking_id=(entry->>'id')::uuid
 LEFT JOIN public.camp_event_days d ON d.id=r.day_id
 LEFT JOIN public.camp_events e ON e.id=d.event_id;
$$;
REVOKE ALL ON FUNCTION public.get_staff_checkin_roster(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_staff_checkin_roster(timestamptz,timestamptz) TO authenticated;

COMMENT ON FUNCTION public.crm_calendar_save(uuid,jsonb) IS 'Calendar-only lead bookings reserve time and location resources without coach assignment';

COMMIT;
