-- Rolls back only the objects added by the 20261210 CRM database setup.
-- Does not drop pre-existing tables or delete rows that were not created by these migrations.
-- Restores the contact, calendar, and dispatch functions those migrations replaced.
-- Apply only with the same approval as the forward migrations. Not run by the agent.
--
-- Fail loudly. This file is one transaction. Run it with psql ON_ERROR_STOP so the
-- first error aborts the script and the transaction is not committed:
--   psql -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261210_crm_full_database_setup.sql
-- The setting below enforces that when the file is executed by psql.
\set ON_ERROR_STOP on
BEGIN;

-- Calendar functions, restored from 20261129000002_crm_lead_calendars.sql.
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
END; $$;;
CREATE OR REPLACE FUNCTION public.crm_calendar_hosts(p_calendar uuid,p_start timestamptz,p_exclude uuid DEFAULT NULL)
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
END; $$;;
REVOKE ALL ON FUNCTION public.crm_calendar_save(uuid,jsonb), public.crm_calendar_hosts(uuid,timestamptz,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_calendar_save(uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_calendar_hosts(uuid,timestamptz,uuid) FROM authenticated;

-- Drop every trigger that calls a function removed below, including the one on
-- the new opportunities table. Dropping that table later is too late: the
-- function drop fails while the trigger still depends on it.
DROP TRIGGER IF EXISTS crm_sales_event ON crm_sales_opportunities;
DROP TRIGGER IF EXISTS crm_sales_list_reference_guard ON crm_contact_lists;
DROP TRIGGER IF EXISTS crm_sales_thread_sync ON crm_threads;
DROP TRIGGER IF EXISTS crm_sales_legacy_details ON crm_suite_records;
DROP TRIGGER IF EXISTS crm_custom_outbound_wording ON crm_messaging_attempts;
DROP TRIGGER IF EXISTS crm_workspace_outbox_guard ON crm_outbox;
DROP TRIGGER IF EXISTS crm_workspace_attempt_guard ON crm_google_send_attempts;
DROP TRIGGER IF EXISTS crm_workspace_attempt_guard ON crm_messaging_attempts;

DROP VIEW IF EXISTS crm_workspace_normal_activity;

-- New sales, custom-data, workspace, and review functions.
DROP FUNCTION IF EXISTS crm_sales_execute(uuid,jsonb);
DROP FUNCTION IF EXISTS crm_sales_snapshot(uuid);
DROP FUNCTION IF EXISTS crm_sales_event_feed(uuid,timestamptz,uuid);
DROP FUNCTION IF EXISTS crm_sales_map_local(uuid);
DROP FUNCTION IF EXISTS crm_sales_impact(uuid,text,uuid);
DROP FUNCTION IF EXISTS crm_sales_contacts_for(uuid);
DROP FUNCTION IF EXISTS crm_sales_contact_ref(uuid,uuid);
DROP FUNCTION IF EXISTS crm_sales_list_references();
DROP FUNCTION IF EXISTS crm_sales_thread_sync();
DROP FUNCTION IF EXISTS crm_sales_legacy_details();
DROP FUNCTION IF EXISTS crm_sales_event();
DROP FUNCTION IF EXISTS crm_contacts_snapshot_before_sales(uuid);
DROP FUNCTION IF EXISTS crm_custom_execute(uuid,jsonb);
DROP FUNCTION IF EXISTS crm_custom_snapshot(uuid,text,text);
DROP FUNCTION IF EXISTS crm_custom_dependencies(uuid,uuid);
DROP FUNCTION IF EXISTS crm_custom_validate(jsonb,jsonb);
DROP FUNCTION IF EXISTS crm_custom_subject(uuid,text,text);
DROP FUNCTION IF EXISTS crm_custom_access(uuid);
DROP FUNCTION IF EXISTS crm_custom_outbound_wording();
DROP FUNCTION IF EXISTS crm_workspace_execute(uuid,jsonb);
DROP FUNCTION IF EXISTS crm_workspace_activity(uuid,text,jsonb);
DROP FUNCTION IF EXISTS crm_workspace_profile(uuid,text);
DROP FUNCTION IF EXISTS crm_workspace_contact_id(uuid,uuid);
DROP FUNCTION IF EXISTS crm_workspace_outbox_guard();
DROP FUNCTION IF EXISTS crm_workspace_attempt_guard();
DROP FUNCTION IF EXISTS crm_reviews_store(text,uuid,uuid,uuid,jsonb);
DROP FUNCTION IF EXISTS crm_reviews_purge();

-- Wrappers installed over the previous Contacts functions.
DROP FUNCTION IF EXISTS crm_contacts_snapshot(uuid);
DROP FUNCTION IF EXISTS crm_contacts_snapshot_before_custom(uuid);
DROP FUNCTION IF EXISTS crm_contacts_execute(uuid,jsonb);
DROP FUNCTION IF EXISTS crm_contacts_execute_before_custom(uuid,jsonb);
DROP FUNCTION IF EXISTS crm_contacts_validate_filters(jsonb);
DROP FUNCTION IF EXISTS crm_google_reply_reason(uuid,uuid,text,jsonb);

ALTER FUNCTION crm_contacts_snapshot_before_workspace(uuid) RENAME TO crm_contacts_snapshot;
ALTER FUNCTION crm_contacts_execute_before_workspace(uuid,jsonb) RENAME TO crm_contacts_execute;
ALTER FUNCTION crm_contacts_validate_filters_before_custom(jsonb) RENAME TO crm_contacts_validate_filters;
ALTER FUNCTION crm_google_reply_reason_before_workspace(uuid,uuid,text,jsonb) RENAME TO crm_google_reply_reason;

REVOKE ALL ON FUNCTION crm_contacts_snapshot(uuid), crm_contacts_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_contacts_snapshot(uuid), crm_contacts_execute(uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION crm_contacts_validate_filters(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_reply_identity_allowed(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT COALESCE((d->>'verified')::boolean,false) OR
   COALESCE((d->>'contact_reviewed')::boolean,false);
$$;
REVOKE ALL ON FUNCTION crm_reply_identity_allowed(jsonb) FROM PUBLIC,anon,authenticated;

DO $undo$ DECLARE f text; added text;
BEGIN
 SELECT pg_get_functiondef('crm_execute_core(uuid,jsonb)'::regprocedure) INTO f;
 added := $q$ELSIF d->>'crm_recipient_review_required'='true' THEN reason:='Corrected destination requires manager permission review'; $q$;
 IF position(added IN f)>0 THEN
  EXECUTE replace(f, added, '');
 END IF;
END $undo$;

DROP TABLE IF EXISTS crm_sales_commands;
DROP TABLE IF EXISTS crm_sales_events;
DROP TABLE IF EXISTS crm_sales_opportunities;
DROP TABLE IF EXISTS crm_sales_contacts;
DROP TABLE IF EXISTS crm_sales_stages;
DROP TABLE IF EXISTS crm_sales_pipelines;
DROP TABLE IF EXISTS crm_custom_history;
DROP TABLE IF EXISTS crm_custom_values;
DROP TABLE IF EXISTS crm_custom_catalog;
DROP SEQUENCE IF EXISTS crm_custom_revision;
DROP TABLE IF EXISTS crm_contact_workspace_events;
DROP TABLE IF EXISTS crm_review_connections;

ALTER TABLE crm_outbox DROP COLUMN IF EXISTS destination_snapshot;
DROP INDEX IF EXISTS crm_workspace_family_threads;

COMMIT;
