-- Applied by the private rehearsal runner only. No shared target is authorized.
BEGIN;
CREATE TABLE public.crm_lead_calendars (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
 location_id uuid NOT NULL REFERENCES crm_locations(location_id), slug text NOT NULL UNIQUE,
 data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.crm_lead_appointments (
 id uuid PRIMARY KEY, calendar_id uuid NOT NULL REFERENCES crm_lead_calendars(id),
 thread_id uuid NOT NULL REFERENCES crm_threads(id), token_hash text NOT NULL UNIQUE,
 request_key uuid NOT NULL UNIQUE, payload jsonb NOT NULL,
 before_minutes integer NOT NULL, after_minutes integer NOT NULL,
 booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id) DEFERRABLE INITIALLY DEFERRED,
 calendar_snapshot jsonb NOT NULL
);
CREATE TABLE public.crm_lead_receipts (
 appointment_id uuid NOT NULL REFERENCES crm_lead_appointments(id), key uuid NOT NULL,
 payload jsonb NOT NULL, result jsonb NOT NULL, PRIMARY KEY(appointment_id,key)
);
ALTER TABLE public.bookings ADD COLUMN lead_appointment_id uuid REFERENCES crm_lead_appointments(id);
ALTER TABLE public.crm_lead_calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_lead_appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_lead_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_lead_calendars,public.crm_lead_appointments,public.crm_lead_receipts FROM PUBLIC,anon,authenticated;

-- A public submission is NOT guardian verification. Permit only a reservation
-- prepared by the private adapter, whose tables have no direct client grants.
CREATE OR REPLACE FUNCTION public.crm_prospect_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.kid_id IS NULL AND NOT EXISTS(
   SELECT 1 FROM public.crm_lead_appointments a JOIN public.crm_lead_calendars c ON c.id=a.calendar_id
   WHERE a.id=NEW.lead_appointment_id AND a.booking_id=NEW.id AND a.thread_id=NEW.crm_prospect_id
     AND c.tenant_id=NEW.tenant_id AND c.location_id=NEW.location_id)
 AND (NEW.crm_prospect_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.crm_threads t WHERE t.id=NEW.crm_prospect_id
     AND t.tenant_id=NEW.tenant_id AND t.location_id=NEW.location_id AND (t.data->>'verified')::boolean))
 THEN RAISE EXCEPTION 'verified_prospect_required'; END IF;
 RETURN NEW;
END; $$;

-- Runs for member and lead reservations, including direct legacy writes.
-- The common tenant lock serializes both directions and cross-location hosts.
CREATE FUNCTION public.crm_lead_conflict_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE pre integer:=0; post integer:=0;
BEGIN
 IF NEW.status IN ('cancelled','no_show') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND ROW(NEW.coach_id,NEW.cage_number,NEW.location_id,NEW.scheduled_start,NEW.scheduled_end,NEW.status,NEW.lead_appointment_id)
   IS NOT DISTINCT FROM ROW(OLD.coach_id,OLD.cage_number,OLD.location_id,OLD.scheduled_start,OLD.scheduled_end,OLD.status,OLD.lead_appointment_id)
 THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||NEW.tenant_id::text,0));
 SELECT before_minutes,after_minutes INTO pre,post FROM crm_lead_appointments WHERE id=NEW.lead_appointment_id;
 IF EXISTS(SELECT 1 FROM bookings b LEFT JOIN crm_lead_appointments a ON a.id=b.lead_appointment_id
   WHERE b.tenant_id=NEW.tenant_id AND b.id<>NEW.id AND b.status NOT IN ('cancelled','no_show')
   AND (NEW.lead_appointment_id IS NOT NULL OR b.lead_appointment_id IS NOT NULL)
   AND (b.coach_id=NEW.coach_id OR (b.location_id=NEW.location_id AND b.cage_number=NEW.cage_number))
   AND b.scheduled_start-make_interval(mins=>COALESCE(a.before_minutes,0))<NEW.scheduled_end+make_interval(mins=>COALESCE(post,0))
   AND b.scheduled_end+make_interval(mins=>COALESCE(a.after_minutes,0))>NEW.scheduled_start-make_interval(mins=>COALESCE(pre,0)))
 THEN RAISE EXCEPTION 'lead_or_member_resource_conflict'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER aa_crm_lead_conflicts BEFORE INSERT OR UPDATE ON bookings
 FOR EACH ROW EXECUTE FUNCTION crm_lead_conflict_guard();

CREATE FUNCTION public.crm_calendar_snapshot(p_location uuid) RETURNS jsonb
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
   'ends_at',b.scheduled_end,'host',h.first_name||' '||h.last_name,'status',b.status) ORDER BY b.scheduled_start DESC)
   FROM crm_lead_appointments a JOIN crm_lead_calendars c ON c.id=a.calendar_id
   JOIN bookings b ON b.id=a.booking_id JOIN crm_threads t ON t.id=a.thread_id JOIN coaches h ON h.id=b.coach_id
   WHERE c.location_id=p_location),'[]'));
END; $$;

CREATE FUNCTION public.crm_calendar_save(p_location uuid,p_data jsonb) RETURNS jsonb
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
 OR COALESCE(p_data->>'mode','') NOT IN ('Personal','Shared pool')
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
 IF jsonb_typeof(p_data->'hosts') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'hosts')<1
 OR (p_data->>'mode'='Personal' AND jsonb_array_length(p_data->'hosts')<>1)
 THEN RAISE EXCEPTION 'Choose one personal host or a shared pool'; END IF;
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

-- Availability iterates real UTC instants then checks wall-clock windows.
-- Spring gaps never exist; both fall-fold instants have distinct UTC identities.
CREATE FUNCTION public.crm_calendar_hosts(p_calendar uuid,p_start timestamptz,p_exclude uuid DEFAULT NULL)
RETURNS SETOF uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_lead_calendars%ROWTYPE; h text; wall timestamp; ending timestamp; finish timestamptz;
 localwall timestamp; localend timestamp;
 windows jsonb; specific jsonb; pre integer; post integer;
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
 FOR h IN SELECT jsonb_array_elements_text(c.data->'hosts') ORDER BY 1 LOOP
   SELECT value->'windows' INTO specific FROM jsonb_array_elements(c.data->'exceptions')
   WHERE value->>'date'=wall::date::text AND value->>'host_id'=h;
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(specific,windows)) w
     WHERE wall::time>=(w->>'start')::time AND ending::time<=(w->>'end')::time
     AND mod((extract(epoch FROM (wall::time-(w->>'start')::time))/60)::int,(c.data->>'duration')::int)=0) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM coaches co JOIN coach_locations cl ON cl.coach_id=co.id
     WHERE co.id=h::uuid AND co.tenant_id=c.tenant_id AND co.is_active AND cl.location_id=c.location_id) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM coach_availability a WHERE a.coach_id=h::uuid AND a.tenant_id=c.tenant_id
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
     AND (b.coach_id=h::uuid OR (b.location_id=c.location_id AND b.cage_number=c.data->>'cage'))
     AND b.scheduled_start-make_interval(mins=>COALESCE(a.before_minutes,0))<finish+make_interval(mins=>post)
     AND b.scheduled_end+make_interval(mins=>COALESCE(a.after_minutes,0))>p_start-make_interval(mins=>pre)) THEN CONTINUE; END IF;
   RETURN NEXT h::uuid;
 END LOOP;
END; $$;

CREATE FUNCTION public.crm_calendar_public(p_slug text,p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_lead_calendars%ROWTYPE; slots jsonb;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE slug=p_slug AND (data->>'active')::boolean;
 IF NOT FOUND THEN RAISE EXCEPTION 'Calendar unavailable'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('starts_at',s,'ends_at',s+make_interval(mins=>(c.data->>'duration')::int)) ORDER BY s),'[]')
 INTO slots FROM generate_series(p_date::timestamp AT TIME ZONE (c.data->>'timezone'),
   (p_date+1)::timestamp AT TIME ZONE (c.data->>'timezone')-interval '1 minute',interval '1 minute') s
 WHERE EXISTS(SELECT 1 FROM crm_calendar_hosts(c.id,s));
 RETURN jsonb_build_object('name',c.data->>'name','description',c.data->>'description',
   'kind',c.data->>'kind','duration',c.data->'duration','timezone',c.data->>'timezone','active',true,
   'location',(SELECT name FROM locations WHERE id=c.location_id),'slots',slots);
END; $$;

CREATE FUNCTION public.crm_lead_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('id',a.id,'starts_at',b.scheduled_start,'status',b.status,
   'calendar_name',a.calendar_snapshot->>'name','location',l.name,'host',h.first_name||' '||h.last_name)
 FROM crm_lead_appointments a JOIN bookings b ON b.id=a.booking_id JOIN crm_lead_calendars c ON c.id=a.calendar_id
 JOIN locations l ON l.id=c.location_id JOIN coaches h ON h.id=b.coach_id WHERE a.id=p_id;
$$;
CREATE FUNCTION public.crm_lead_execute(p_slug text,p_cmd jsonb,p_hash text) RETURNS jsonb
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
   IF host IS NULL THEN RAISE EXCEPTION 'Slot no longer available'; END IF;
   -- Service-role claims are scoped to this internal intake only, restored before return.
   -- No workflow emit: calendar booking must never start live outreach.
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
END; $$;

CREATE FUNCTION public.crm_calendar_outcome(p_location uuid,p_id uuid,p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; a crm_lead_appointments%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 SELECT a0.* INTO a FROM crm_lead_appointments a0 JOIN crm_lead_calendars c ON c.id=a0.calendar_id WHERE a0.id=p_id AND c.location_id=p_location;
 IF NOT FOUND OR p_status NOT IN ('cancelled','completed','no_show') THEN RAISE EXCEPTION 'Valid location appointment and outcome required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE id=a.booking_id AND (status=p_status OR
   (status='confirmed' AND (p_status='cancelled' OR scheduled_start<=now()))))
 THEN RAISE EXCEPTION 'Outcome not valid for current appointment state'; END IF;
 UPDATE bookings SET status=p_status WHERE id=a.booking_id;
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
 VALUES(l.tenant_id,p_location,a.thread_id,auth.uid(),'appointment_outcome',jsonb_build_object('appointment_id',a.id,'status',p_status));
 RETURN crm_calendar_snapshot(p_location);
END; $$;
REVOKE ALL ON FUNCTION crm_lead_conflict_guard(),crm_calendar_snapshot(uuid),crm_calendar_save(uuid,jsonb),
 crm_calendar_hosts(uuid,timestamptz,uuid),crm_calendar_public(text,date),crm_lead_summary(uuid),
 crm_lead_execute(text,jsonb,text),crm_calendar_outcome(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_calendar_snapshot(uuid),crm_calendar_save(uuid,jsonb),crm_calendar_outcome(uuid,uuid,text) TO authenticated;
COMMIT;
