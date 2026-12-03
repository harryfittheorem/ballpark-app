-- Prepared for review. Never applied to a shared target by the rehearsal.
BEGIN;
CREATE TABLE public.crm_operators (
 user_id uuid NOT NULL REFERENCES auth.users(id),tenant_id uuid NOT NULL REFERENCES tenants(id),
 location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 access_role text NOT NULL CHECK(access_role IN ('front_desk','manager','corporate')),
 can_export boolean NOT NULL DEFAULT false,PRIMARY KEY(user_id,location_id)
);
CREATE TABLE public.crm_suite_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES tenants(id),
 location_id uuid NOT NULL REFERENCES crm_locations(location_id),
  kind text NOT NULL CHECK(kind IN ('opportunity','workflow','run','tag','tagging','template','proposal','import','import_task','policy','source','mailbox','email','match','audit','stage','lead_event','assistant_draft')),
 external_key text,data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(location_id,kind,external_key)
);
CREATE INDEX crm_suite_location_kind ON crm_suite_records(location_id,kind,created_at);
ALTER TABLE crm_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_suite_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_operators,crm_suite_records FROM PUBLIC,anon,authenticated;
GRANT ALL ON crm_operators,crm_suite_records TO service_role;
GRANT SELECT ON crm_operators,crm_suite_records TO authenticated;
CREATE POLICY crm_operator_self ON crm_operators FOR SELECT TO authenticated
 USING(user_id=auth.uid() AND tenant_id=(auth.jwt()->>'tenant_id')::uuid);

-- Ordinary staff use an explicitly provisioned CRM capability, not owner access.
-- Existing owners/admins keep their explicit location-grant requirement.
CREATE OR REPLACE FUNCTION public.crm_can_access(p_tenant uuid,p_location uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT COALESCE(auth.uid() IS NOT NULL AND p_tenant=(auth.jwt()->>'tenant_id')::uuid
 AND EXISTS(SELECT 1 FROM locations WHERE id=p_location AND tenant_id=p_tenant)
 AND EXISTS(SELECT 1 FROM staff_locations WHERE user_id=auth.uid() AND location_id=p_location)
 AND NOT EXISTS(SELECT 1 FROM crm_operators WHERE user_id=auth.uid() AND location_id=p_location AND access_role='corporate')
 AND (auth.jwt()->>'app_role' IN ('owner','admin') OR
 (auth.jwt()->>'app_role'='coach' AND EXISTS(SELECT 1 FROM crm_operators WHERE user_id=auth.uid()
 AND tenant_id=p_tenant AND location_id=p_location AND access_role IN ('front_desk','manager')))),false);
$$;
CREATE FUNCTION public.crm_suite_corporate(p_location uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT COALESCE(auth.jwt()->>'app_role' IN ('owner','admin','coach') AND EXISTS(
 SELECT 1 FROM crm_operators o JOIN staff_locations g ON g.user_id=o.user_id AND g.location_id=o.location_id
 WHERE o.user_id=auth.uid() AND o.location_id=p_location AND o.tenant_id=(auth.jwt()->>'tenant_id')::uuid AND o.access_role='corporate'),false);
$$;
CREATE FUNCTION public.crm_suite_manager(p_location uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT crm_can_access((auth.jwt()->>'tenant_id')::uuid,p_location) AND
 (auth.jwt()->>'app_role'='owner' OR EXISTS(SELECT 1 FROM crm_operators WHERE user_id=auth.uid()
 AND location_id=p_location AND access_role='manager'));
$$;
CREATE POLICY crm_suite_read ON crm_suite_records FOR SELECT TO authenticated USING(
 crm_can_access(tenant_id,location_id) OR (kind IN ('template','proposal') AND crm_suite_corporate(location_id)));
CREATE FUNCTION public.crm_authorized_locations() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',name)),'[]') FROM locations
 WHERE crm_can_access(tenant_id,id) OR crm_suite_corporate(id);
$$;
CREATE OR REPLACE FUNCTION public.crm_pilot_operator_allowed(p_operator uuid,p_tenant uuid,p_location uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT COALESCE(claims->>'tenant_id'=p_tenant::text
 AND EXISTS(SELECT 1 FROM staff_locations WHERE user_id=p_operator AND location_id=p_location)
 AND (claims->>'app_role' IN ('owner','admin') OR (claims->>'app_role'='coach' AND EXISTS(
 SELECT 1 FROM crm_operators WHERE user_id=p_operator AND tenant_id=p_tenant AND location_id=p_location
 AND access_role IN ('front_desk','manager'))))
 AND NOT EXISTS(SELECT 1 FROM crm_operators WHERE user_id=p_operator AND location_id=p_location AND access_role='corporate'),false)
 FROM (SELECT custom_access_token_hook(jsonb_build_object('user_id',p_operator,'claims','{}'::jsonb))->'claims' claims) authority;
$$;
ALTER FUNCTION crm_pilot_status(uuid) RENAME TO crm_pilot_status_inquiry;
REVOKE ALL ON FUNCTION crm_pilot_status_inquiry(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.crm_pilot_status(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 result:=crm_pilot_status_inquiry(p_location); -- retains the location gate
 RETURN result||jsonb_build_object('location_id',p_location,
  'sender',(SELECT sender FROM crm_locations WHERE location_id=p_location),
  'callback_url',(SELECT webhook_url FROM crm_locations WHERE location_id=p_location),
  'staff_handset',(SELECT staff_handset FROM crm_pilot_config WHERE location_id=p_location),
  'approved_numbers',COALESCE((SELECT to_jsonb(approved_numbers) FROM crm_pilot_config WHERE location_id=p_location),'[]'));
END; $$;
REVOKE ALL ON FUNCTION crm_pilot_status(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_pilot_status(uuid) TO authenticated;

-- A shared phone is not an identity key. Ambiguous inbound is quarantined below.
ALTER TABLE crm_threads DROP CONSTRAINT crm_threads_location_id_phone_key;
CREATE INDEX crm_thread_phone ON crm_threads(location_id,phone);
ALTER TABLE crm_threads ADD COLUMN created_at timestamptz;
ALTER TABLE crm_threads ALTER COLUMN created_at SET DEFAULT now();

CREATE FUNCTION public.crm_suite_record(p_location uuid,p_kind text,p_key text,p_data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result uuid;
BEGIN
 INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data)
 SELECT tenant_id,p_location,p_kind,p_key,p_data FROM crm_locations WHERE location_id=p_location
 ON CONFLICT(location_id,kind,external_key) DO UPDATE SET data=EXCLUDED.data,updated_at=now() RETURNING id INTO result;
 RETURN result;
END; $$;

CREATE FUNCTION public.crm_suite_intake(p_location uuid,p_data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; existing crm_suite_records%ROWTYPE; tid uuid; shared boolean;
 sid text:=p_data->>'source_id'; source text:=COALESCE(NULLIF(p_data->>'source',''),'manual');
 adult text:=trim(p_data->>'adult_name'); athlete text:=trim(p_data->>'athlete_name'); v_phone text:=p_data->>'phone';
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) AND auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF COALESCE(length(adult),0) NOT BETWEEN 1 AND 120 OR COALESCE(length(athlete),0) NOT BETWEEN 1 AND 120
 OR COALESCE(v_phone,'')!~'^\+[1-9][0-9]{7,14}$' OR COALESCE(length(sid),0) NOT BETWEEN 1 AND 180
 OR COALESCE((p_data->>'age')::int,0) NOT BETWEEN 1 AND 120 OR length(source)>80
 THEN RAISE EXCEPTION 'Adult, athlete, age, E.164 phone and stable source ID required'; END IF;
 SELECT * INTO existing FROM crm_suite_records WHERE location_id=p_location AND kind='lead_event' AND external_key=source||':'||sid;
 IF FOUND THEN
  IF existing.data->'input' IS DISTINCT FROM p_data THEN RAISE EXCEPTION 'Source event reused with different fields'; END IF;
  RETURN (existing.data->>'thread_id')::uuid;
 END IF;
 shared:=EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND phone=v_phone);
 INSERT INTO crm_threads(tenant_id,location_id,phone,data) VALUES(l.tenant_id,p_location,v_phone,
 jsonb_build_object('parent',adult,'athlete',athlete,'age',(p_data->>'age')::int,'stage','New inquiry',
 'revision',0,'hold',CASE WHEN shared THEN 'identity review' ELSE NULL END,'consent',false,'voice_consent',false,
 'verified',false,'owner',auth.uid(),'sms_draft','','note_draft','','selection',NULL,'booking',NULL,'callback',
 jsonb_build_object('id',gen_random_uuid(),'reason','Review new inquiry; consent not assumed','question','Verify guardian and athlete',
 'due',now()+interval '1 hour','status','due','owner',auth.uid()),'offered','[]'::jsonb,
 'recipient_timezone',NULL,'events',jsonb_build_array(crm_event('intake','staff','Inquiry recorded from '||source||'; guardian and channel consent require verification.','internal only',l.connection='simulated')),
 'nurture',jsonb_build_object('status','review','reason','Missing consent permits an internal task, not outreach',
 'version',l.workflow->'version','wording',l.workflow->>'wording','due',now()+interval '1 hour'))) RETURNING id INTO tid;
 PERFORM crm_suite_record(p_location,'lead_event',source||':'||sid,jsonb_build_object('input',p_data,'thread_id',tid,'source',source,'source_id',sid));
 PERFORM crm_suite_record(p_location,'opportunity',tid::text,jsonb_build_object('thread_id',tid,'source',source,
 'program',left(COALESCE(NULLIF(p_data->>'program',''),'Evaluation'),100),'next_action','Verify guardian and contact permission',
 'due_at',now()+interval '1 hour','original_at',COALESCE(p_data->>'original_at',now()::text),'appointment_outcome','awaiting reconciliation'));
 IF shared THEN
  PERFORM crm_suite_record(p_location,'match',tid::text,jsonb_build_object('thread_id',tid,'status','unresolved',
  'reason','Shared endpoint: do not merge guardians or disclose another private conversation','next_action','Verify adult and canonical family/athlete links'));
 END IF;
 RETURN tid;
END; $$;

-- Intake may create sibling/opportunity threads sharing a phone. Never attach
-- inbound content to whichever row happens to be first. STOP suppresses ALL
-- matching endpoint threads; ordinary ambiguous inbound stays in recovery.
ALTER FUNCTION crm_provider_event(text,text,jsonb) RENAME TO crm_provider_event_inquiry;
REVOKE ALL ON FUNCTION crm_provider_event_inquiry(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.crm_provider_event(p_account text,p_destination text,p_event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; sid text; stopped boolean; t crm_threads%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE account_sid=p_account AND sender=p_destination AND connection<>'missing';
 IF l.location_id IS NULL THEN RAISE EXCEPTION 'Provider binding denied'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||l.location_id::text,0));
 IF p_event->>'kind' IN ('inbound','inbound_call') AND
 (SELECT count(*) FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From')>1 THEN
  sid:=COALESCE(p_event->>'MessageSid',p_event->>'CallSid');
  IF NULLIF(sid,'') IS NULL THEN RAISE EXCEPTION 'Provider event identity required'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=l.location_id AND kind='match' AND external_key='inbound:'||sid)
   THEN RETURN jsonb_build_object('duplicate',true); END IF;
  stopped:=upper(trim(p_event->>'Body')) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPTOUT');
  IF stopped THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('hold','STOP','consent',false,'voice_consent',false,
    'revision',(data->>'revision')::int+1) WHERE location_id=l.location_id AND phone=p_event->>'From';
   UPDATE crm_outbox SET status='suppressed',reason='STOP on shared endpoint' WHERE location_id=l.location_id
    AND thread_id IN (SELECT id FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From') AND status IN ('queued','held');
  END IF;
  PERFORM crm_suite_record(l.location_id,'match','inbound:'||sid,jsonb_build_object('status','unresolved','provider_sid',sid,
   'reason',CASE WHEN stopped THEN 'STOP applied to every matching endpoint; private identity still unresolved' ELSE 'Inbound quarantined: endpoint belongs to multiple private threads' END,
   'event',p_event,'next_action','Staff must verify the intended adult before attaching this content'));
  RETURN jsonb_build_object('recorded',true,'quarantined',true,'stop_applied',COALESCE(stopped,false));
 END IF;
 result:=crm_provider_event_inquiry(p_account,p_destination,p_event);
 IF p_event->>'kind'='inbound' THEN
  UPDATE crm_suite_records r SET data=data||jsonb_build_object('next_at',now()),updated_at=now()
  WHERE location_id=l.location_id AND kind='run' AND data->>'status'='waiting'
  AND data->'snapshot'->'published_steps'->((data->>'cursor')::int)->>'type'='reply_or_timeout'
  AND data->>'thread_id' IN (SELECT id::text FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From');
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION crm_provider_event(text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_provider_event(text,text,jsonb) TO service_role;

-- Keep one existing authoritative booking/dispatch implementation. Wrap its
-- management action and fix contact caps to cover a shared adult endpoint.
DO $$ DECLARE f text; BEGIN
 SELECT pg_get_functiondef('crm_execute_core(uuid,jsonb)'::regprocedure) INTO f;
 IF position('AND thread_id=t.id AND attempted_at' IN f)=0 THEN RAISE EXCEPTION 'Unexpected inquiry engine; review cap upgrade'; END IF;
 f:=replace(f,'AND thread_id=t.id AND attempted_at','AND thread_id IN (SELECT id FROM crm_threads WHERE location_id=p_location AND phone=t.phone) AND attempted_at');
 EXECUTE f;
 SELECT pg_get_functiondef('crm_pilot_reason(crm_locations,crm_threads,crm_outbox,crm_pilot_config)'::regprocedure) INTO f;
 IF position('AND thread_id=t.id' IN f)=0 THEN RAISE EXCEPTION 'Unexpected pilot cap contract'; END IF;
 EXECUTE replace(f,'AND thread_id=t.id','AND thread_id IN (SELECT id FROM crm_threads WHERE location_id=l.location_id AND phone=t.phone)');
END $$;
ALTER FUNCTION crm_execute(uuid,jsonb) RENAME TO crm_execute_inquiry;
REVOKE ALL ON FUNCTION crm_execute_inquiry(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.crm_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF p_command->>'kind'='workflow' AND NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 RETURN crm_execute_inquiry(p_location,p_command);
END; $$;
REVOKE ALL ON FUNCTION crm_suite_record(uuid,text,text,jsonb),crm_suite_intake(uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_authorized_locations(),crm_suite_corporate(uuid),crm_suite_manager(uuid),crm_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_authorized_locations(),crm_suite_corporate(uuid),crm_suite_manager(uuid),crm_execute(uuid,jsonb) TO authenticated;
COMMIT;
