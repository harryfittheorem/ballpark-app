-- Voice and contact calling schema for hosted Supabase (Postgres 17).
-- Production objects only: tables, functions, RLS, and grants.
-- No fixture seed data. Do not apply until Harry approves; dev and prod share one database.
-- Idempotent: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE FUNCTION, and guarded rewrites.

BEGIN;

-- Source: scripts/fixtures/crm-voice/schema.sql
CREATE TABLE IF NOT EXISTS crm_voice_config (
 location_id uuid PRIMARY KEY REFERENCES crm_locations(location_id),tenant_id uuid NOT NULL,
 enabled boolean NOT NULL DEFAULT false,state text NOT NULL DEFAULT 'disabled',
 application_sid text,key_sid text,encrypted_credentials text,
 policy_version text NOT NULL DEFAULT 'staff-supervised-v1',
 disclosure text NOT NULL DEFAULT 'An AI assistant can listen and help our staff. It speaks only when our staff invite it. Recording and transcription are optional. May we proceed?',
 speech_approved boolean NOT NULL DEFAULT false,recording_approved boolean NOT NULL DEFAULT false,
 real_context_approved boolean NOT NULL DEFAULT false,retention_days integer NOT NULL DEFAULT 7 CHECK(retention_days BETWEEN 1 AND 30),
 updated_by uuid,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_voice_calls (
 id uuid PRIMARY KEY REFERENCES crm_outbox(id),tenant_id uuid NOT NULL,location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 thread_id uuid NOT NULL REFERENCES crm_threads(id),actor_id uuid NOT NULL,
 method text NOT NULL CHECK(method IN ('phone','browser')),requested_mode text NOT NULL CHECK(requested_mode IN ('off','listen','speak')),
 mode text NOT NULL DEFAULT 'off' CHECK(mode IN ('off','listen','speak')),epoch integer NOT NULL DEFAULT 0,
 initial_options jsonb NOT NULL DEFAULT '{}',
 phase text NOT NULL DEFAULT 'waiting',listening boolean NOT NULL DEFAULT false,paused boolean NOT NULL DEFAULT false,
 speech_silenced boolean NOT NULL DEFAULT true,consent jsonb,
 output_version integer NOT NULL DEFAULT 0,
 account_sid text NOT NULL,sender text NOT NULL,staff_handset text,recipient text NOT NULL,
 conference_sid text,staff_sid text,customer_sid text,agent_sid text,
 agent_media_sid text,
 staff_status text,customer_status text,agent_status text,
 staff_joined boolean NOT NULL DEFAULT false,customer_joined boolean NOT NULL DEFAULT false,
 browser_nonce_hash text,browser_expires_at timestamptz,
 transcript_version integer NOT NULL DEFAULT 0,notice text,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '60 minutes',
 ended_at timestamptz,deleted_at timestamptz,delete_after timestamptz NOT NULL,
 presence_until timestamptz NOT NULL DEFAULT now()+interval '30 seconds',
 simulated boolean NOT NULL DEFAULT true
);
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS output_version integer NOT NULL DEFAULT 0;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS initial_options jsonb NOT NULL DEFAULT '{}';
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS agent_media_sid text;
ALTER TABLE crm_voice_config ADD COLUMN IF NOT EXISTS media_origin text;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS media_origin text;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS presence_until timestamptz NOT NULL DEFAULT now()+interval '30 seconds';
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS staff_observed_at timestamptz;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS customer_observed_at timestamptz;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS staff_duration_seconds integer;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS customer_duration_seconds integer;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS model_requests integer NOT NULL DEFAULT 0;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS staff_joined boolean NOT NULL DEFAULT false;
ALTER TABLE crm_voice_calls ADD COLUMN IF NOT EXISTS customer_joined boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS crm_voice_effects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),call_id uuid NOT NULL REFERENCES crm_voice_calls(id),
 kind text NOT NULL,key text NOT NULL,epoch integer NOT NULL,phase text NOT NULL DEFAULT 'pending',
 payload jsonb NOT NULL DEFAULT '{}',provider_sid text,result jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(call_id,key)
);
CREATE TABLE IF NOT EXISTS crm_voice_utterances (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),call_id uuid NOT NULL REFERENCES crm_voice_calls(id),
 source_key text NOT NULL,speaker text NOT NULL CHECK(speaker IN ('staff','customer','agent')),
 text text NOT NULL CHECK(length(text)<=4000),final boolean NOT NULL,offset_ms integer,
 epoch integer NOT NULL,at timestamptz NOT NULL DEFAULT now(),UNIQUE(call_id,source_key)
);
ALTER TABLE crm_voice_effects ADD COLUMN IF NOT EXISTS cleanup_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE crm_voice_effects ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS crm_voice_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),call_id uuid NOT NULL REFERENCES crm_voice_calls(id),
 kind text NOT NULL,text text NOT NULL CHECK(length(text)<=4000),epoch integer NOT NULL,
 at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_voice_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),call_id uuid NOT NULL REFERENCES crm_voice_calls(id),
 epoch integer NOT NULL,source_key text NOT NULL,question text NOT NULL DEFAULT '',
 phase text NOT NULL DEFAULT 'pending',created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(call_id,epoch,source_key)
);
ALTER TABLE crm_voice_jobs ADD COLUMN IF NOT EXISTS review_version integer;
CREATE TABLE IF NOT EXISTS crm_voice_recordings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),call_id uuid NOT NULL REFERENCES crm_voice_calls(id),
 speaker text NOT NULL CHECK(speaker IN ('staff','customer')),sid text NOT NULL,
 status text NOT NULL DEFAULT 'processing',duration_seconds integer,transcription_id text,
 transcription_status text,created_at timestamptz NOT NULL DEFAULT now(),deleted_at timestamptz,
 UNIQUE(call_id,sid)
);
ALTER TABLE crm_voice_recordings ADD COLUMN IF NOT EXISTS epoch integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS crm_voice_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),call_id uuid NOT NULL REFERENCES crm_voice_calls(id),
 operation_id uuid NOT NULL,epoch integer NOT NULL,review_version integer NOT NULL,
 payload jsonb NOT NULL,payload_hash text NOT NULL,details jsonb NOT NULL,
 status text NOT NULL DEFAULT 'proposed',booking_id uuid,error text,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(call_id,epoch,payload_hash)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_voice_single_booking ON crm_voice_proposals(call_id) WHERE status='confirmed';
CREATE INDEX IF NOT EXISTS crm_voice_jobs_pending ON crm_voice_jobs(created_at) WHERE phase='pending';
-- Retain resource identities and outcomes for reconciliation, never conversation text.
CREATE OR REPLACE FUNCTION crm_voice_effect_metadata(p_value jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT COALESCE(jsonb_object_agg(key,value),'{}'::jsonb)
 FROM jsonb_each(CASE WHEN jsonb_typeof(p_value)='object' THEN p_value ELSE '{}'::jsonb END)
 WHERE key IN ('recording_id','sid','leg','type','message_id','output_version','phase','status','error_code');
$$;
CREATE OR REPLACE FUNCTION crm_voice_scrub_content(p_call uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 DELETE FROM crm_voice_utterances WHERE call_id=p_call;
 DELETE FROM crm_voice_messages WHERE call_id=p_call;
 UPDATE crm_voice_jobs SET question='',phase=CASE WHEN phase IN ('pending','processing') THEN 'cancelled' ELSE phase END WHERE call_id=p_call;
 UPDATE crm_voice_effects SET payload=crm_voice_effect_metadata(payload),
  result=CASE WHEN result IS NULL THEN NULL ELSE crm_voice_effect_metadata(result) END,
  phase=CASE WHEN phase='pending' AND kind NOT IN ('delete_recording','delete_transcript','sync','stop_media','stop_agent') THEN 'cancelled' ELSE phase END
  WHERE call_id=p_call;
 UPDATE crm_voice_proposals SET payload='{}',details='{}',error=NULL,status=CASE WHEN status='confirmed' THEN status ELSE 'cancelled' END WHERE call_id=p_call;
END; $$;
REVOKE ALL ON FUNCTION crm_voice_effect_metadata(jsonb),crm_voice_scrub_content(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_effect_metadata(jsonb),crm_voice_scrub_content(uuid) TO service_role;
-- Reconcile tombstones created before content scrubbing was introduced.
DO $$ BEGIN
 PERFORM crm_voice_scrub_content(id) FROM crm_voice_calls WHERE deleted_at IS NOT NULL;
END; $$;
CREATE INDEX IF NOT EXISTS crm_voice_effects_pending ON crm_voice_effects(created_at) WHERE phase='pending';
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['crm_voice_config','crm_voice_calls','crm_voice_effects','crm_voice_utterances',
  'crm_voice_messages','crm_voice_jobs','crm_voice_recordings','crm_voice_proposals'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,anon,authenticated',n);
  EXECUTE format('GRANT ALL ON %I TO service_role',n);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION crm_voice_authorized(p_call uuid,p_write boolean DEFAULT true)
RETURNS crm_voice_calls LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE;
BEGIN
  IF p_write THEN SELECT * INTO c FROM crm_voice_calls WHERE id=p_call FOR UPDATE;
  ELSE SELECT * INTO c FROM crm_voice_calls WHERE id=p_call; END IF;
 IF NOT FOUND OR c.actor_id IS DISTINCT FROM auth.uid() OR NOT COALESCE(crm_can_access(c.tenant_id,c.location_id),false)
  OR NOT crm_pilot_operator_allowed(auth.uid(),c.tenant_id,c.location_id)
  THEN RAISE EXCEPTION 'Call session not authorized'; END IF;
 IF p_write AND (c.ended_at IS NOT NULL OR c.deleted_at IS NOT NULL OR c.expires_at<=now())
  THEN RAISE EXCEPTION 'Call session ended or expired'; END IF;
 RETURN c;
END; $$;
REVOKE ALL ON FUNCTION crm_voice_authorized(uuid,boolean) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION crm_voice_session(p_call uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE; cfg crm_voice_config%ROWTYPE; result jsonb; visible boolean;
BEGIN
 c:=crm_voice_authorized(p_call,false);
 visible:=c.deleted_at IS NULL AND c.delete_after>now();
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=c.location_id;
 result:=to_jsonb(c)-ARRAY['account_sid','sender','staff_handset','recipient','conference_sid','staff_sid','customer_sid','agent_sid','agent_media_sid',
  'staff_status','customer_status','agent_status','browser_nonce_hash','browser_expires_at','tenant_id','delete_after','simulated'];
 IF NOT visible THEN
  result:=result||jsonb_build_object('consent',NULL,'mode','off','listening',false,'paused',true,'speech_silenced',true,
   'notice','Call content is unavailable because it was deleted or its retention period expired.');
 END IF;
  RETURN result||jsonb_build_object('simulated',c.simulated,'policy_version',cfg.policy_version,'disclosure',cfg.disclosure,
   'agent_ready',visible AND c.agent_sid IS NOT NULL AND c.agent_media_sid IS NOT NULL AND c.agent_status='in-progress' AND c.mode='speak' AND NOT c.paused,
   'requested_recording',COALESCE((c.initial_options->>'request_recording')::boolean,false),
   'requested_transcript',COALESCE((c.initial_options->>'request_transcript')::boolean,false),
  'deletion_pending',c.deleted_at IS NOT NULL AND EXISTS(SELECT 1 FROM crm_voice_effects WHERE call_id=c.id AND
    ((kind LIKE 'delete_%' AND phase<>'succeeded') OR (kind LIKE 'record_%' AND phase IN ('dispatched','unknown')))),
  'cleanup_error',CASE WHEN EXISTS(SELECT 1 FROM crm_voice_effects WHERE call_id=c.id AND kind='delete_recording'
    AND phase IN ('failed','unknown') AND cleanup_attempts>=5)
   THEN 'Provider recording deletion could not be confirmed after five attempts. Check the facility connection, then retry provider deletion. Playback remains unavailable.' ELSE NULL END,
  'messages',CASE WHEN NOT visible THEN '[]'::jsonb ELSE (
   SELECT COALESCE(jsonb_agg(to_jsonb(m)-'call_id' ORDER BY m.at),'[]') FROM
    (SELECT * FROM crm_voice_messages WHERE call_id=c.id AND epoch=c.epoch ORDER BY at DESC LIMIT 30) m) END,
  'transcript',CASE WHEN NOT visible THEN '[]'::jsonb ELSE (
   SELECT COALESCE(jsonb_agg(to_jsonb(u)-ARRAY['call_id','source_key','epoch'] ORDER BY u.at),'[]') FROM
    (SELECT * FROM crm_voice_utterances WHERE call_id=c.id ORDER BY at DESC LIMIT 80) u) END,
  'recordings',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',r.id,'speaker',r.speaker,'status',r.status,
    'duration_seconds',r.duration_seconds)),'[]') FROM crm_voice_recordings r WHERE r.call_id=c.id AND r.deleted_at IS NULL AND visible),
  'proposals',(SELECT COALESCE(jsonb_agg(to_jsonb(p)-ARRAY['call_id','payload','operation_id','epoch','created_at'] ORDER BY p.created_at),'[]')
    FROM crm_voice_proposals p WHERE p.call_id=c.id AND p.status IN ('proposed','confirmed','conflict','unknown') AND visible),
  'pending_jobs',(SELECT count(*) FROM crm_voice_jobs WHERE call_id=c.id AND epoch=c.epoch AND phase IN ('pending','processing') AND visible));
END; $$;
REVOKE ALL ON FUNCTION crm_voice_session(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_session(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION crm_voice_snapshot(p_location uuid,p_thread uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE base jsonb; cfg crm_voice_config%ROWTYPE; session_id uuid; ready boolean; caps jsonb; why text;
BEGIN
 base:=crm_contact_call_status(p_location,p_thread);
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=p_location;
 ready:=COALESCE(cfg.enabled AND cfg.state='ready' AND cfg.application_sid IS NOT NULL AND cfg.key_sid IS NOT NULL AND cfg.media_origin LIKE 'https://%',false);
 why:=CASE WHEN ready THEN NULL ELSE 'Voice setup is not enabled for this facility. Ask a location manager to connect it.' END;
 caps:=jsonb_build_object('browser',jsonb_build_object('ready',ready,'reason',why),
  'listen',jsonb_build_object('ready',ready AND cfg.speech_approved,'reason',CASE WHEN ready AND cfg.speech_approved THEN NULL ELSE 'AI listening needs approved speech setup and consent.' END),
  'speak',jsonb_build_object('ready',ready AND cfg.speech_approved,'reason',CASE WHEN ready AND cfg.speech_approved THEN NULL ELSE 'AI speech needs approved speech setup and consent.' END),
  'recording',jsonb_build_object('ready',ready AND cfg.recording_approved,'reason',CASE WHEN ready AND cfg.recording_approved THEN NULL ELSE 'Call recording has not been enabled under the facility policy.' END),
  'transcription',jsonb_build_object('ready',ready AND cfg.recording_approved AND cfg.speech_approved,'reason',CASE WHEN ready AND cfg.recording_approved AND cfg.speech_approved THEN NULL ELSE 'Post-call transcription needs approved recording and speech processing.' END));
 SELECT id INTO session_id FROM crm_voice_calls WHERE actor_id=auth.uid() AND location_id=p_location
   AND (p_thread IS NULL OR thread_id=p_thread) AND (deleted_at IS NULL OR ended_at IS NULL) ORDER BY created_at DESC LIMIT 1;
 -- Metadata history remains one logical outbox entry, with actual native leg evidence.
 base:=jsonb_set(base,'{calls}',COALESCE((SELECT jsonb_agg(item||COALESCE((
   SELECT jsonb_build_object('method',v.method,'mode',v.mode,'simulated',v.simulated,
     'staff',CASE WHEN v.staff_status IS NULL THEN NULL ELSE jsonb_build_object('status',v.staff_status,'at',COALESCE(v.staff_observed_at,v.created_at),'duration_seconds',v.staff_duration_seconds) END,
     'recipient',CASE WHEN v.customer_status IS NULL THEN NULL ELSE jsonb_build_object('status',v.customer_status,'at',COALESCE(v.customer_observed_at,v.created_at),'duration_seconds',v.customer_duration_seconds) END)
   FROM crm_voice_calls v WHERE v.id=(item->>'id')::uuid),'{}'::jsonb))
   FROM jsonb_array_elements(base->'calls') item),'[]'::jsonb));
 RETURN base||jsonb_build_object('methods',(base->'methods')||jsonb_build_object('browser',
  jsonb_build_object('ready',ready AND COALESCE((base->'methods'->'phone'->>'ready')::boolean,false),
   'reason',CASE WHEN NOT ready THEN why ELSE base->'methods'->'phone'->>'reason' END)),
  'agent',caps->'listen','voice',jsonb_build_object('capabilities',caps,
   'setup',jsonb_build_object('configured',cfg.location_id IS NOT NULL,'enabled',COALESCE(cfg.enabled,false),
    'state',COALESCE(cfg.state,'disabled'),'manager',crm_suite_manager(p_location),'policy_version',COALESCE(cfg.policy_version,'staff-supervised-v1'),
    'disclosure',COALESCE(cfg.disclosure,''),'retention_days',COALESCE(cfg.retention_days,7),
    'speech_approved',COALESCE(cfg.speech_approved,false),'recording_approved',COALESCE(cfg.recording_approved,false),
    'real_context_approved',COALESCE(cfg.real_context_approved,false),'reason',why),
   'test_eligible',p_thread IS NULL OR EXISTS(SELECT 1 FROM crm_threads t JOIN crm_pilot_config p ON p.location_id=t.location_id
    WHERE t.id=p_thread AND t.location_id=p_location AND t.data->>'contact_kind'='staff_test'
     AND COALESCE((t.data->>'contact_reviewed')::boolean,false) AND t.phone=ANY(p.approved_numbers) AND p.operator_id=auth.uid()),
   'session',CASE WHEN session_id IS NULL THEN NULL ELSE crm_voice_session(session_id) END));
END; $$;
REVOKE ALL ON FUNCTION crm_voice_snapshot(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_snapshot(uuid,uuid) TO authenticated;

-- Source: scripts/fixtures/crm-contact-calls.sql
CREATE OR REPLACE FUNCTION public.crm_contact_call_status(p_location uuid,p_thread uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; t crm_threads%ROWTYPE;
 calls jsonb; blocked text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN
  RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_thread IS NOT NULL THEN
  SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location AND tenant_id=l.tenant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found at this location'; END IF;
 END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 blocked:=CASE
  WHEN p.location_id IS NULL OR l.connection NOT IN ('simulated','rehearsal') THEN 'Calling is not connected for this location.'
  WHEN p.operator_id IS DISTINCT FROM auth.uid() OR NOT crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location)
   THEN 'Calling is not enabled for your staff account at this location.'
  WHEN NOT p.active OR p.paused THEN 'Calling is paused for this location.'
  WHEN p.staff_handset IS NULL THEN 'Your callback phone needs to be connected.'
  WHEN p.last_worker_at IS NULL OR p.last_worker_at<now()-interval '90 seconds'
   THEN 'The calling service is unavailable. Try refreshing shortly.'
  WHEN p_thread IS NOT NULL AND NOT t.phone=ANY(p.approved_numbers) THEN 'This recipient is not approved for the current calling connection.'
  WHEN p_thread IS NOT NULL AND t.data->>'hold'='STOP' THEN 'Calling is blocked for this contact.'
  WHEN p_thread IS NOT NULL AND NOT COALESCE((t.data->>'voice_consent')::boolean,false) THEN 'Voice call permission has not been recorded.'
  ELSE NULL END;
 SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.created_at DESC),'[]') INTO calls FROM (
  SELECT o.id,o.thread_id,o.logical_key AS operation_key,COALESCE(ct.data->>'parent','Contact') AS contact_name,ct.phone,
   a.actor AS actor_id,o.status,o.reason,o.created_at,o.attempted_at,
   COALESCE(pa.request->>'account_sid' LIKE 'AC_SYNTH_%',l.connection='simulated') AS simulated,
   COALESCE(a.actor=auth.uid() AND p.operator_id=auth.uid()
    AND crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location),false) AS can_control,
   (SELECT jsonb_build_object('status',e.status,'at',e.received_at,
     'duration_seconds',CASE WHEN e.evidence->>'CallDuration'~'^[0-9]{1,7}$' THEN (e.evidence->>'CallDuration')::int ELSE NULL END)
    FROM crm_provider_events e WHERE e.location_id=p_location AND e.tenant_id=l.tenant_id
     AND e.kind='call_staff_status' AND e.evidence->>'attempt_id'=pa.id::text
    ORDER BY CASE WHEN e.status IN ('completed','busy','no-answer','failed','canceled') THEN 0 ELSE 1 END,
     CASE e.status WHEN 'in-progress' THEN 0 WHEN 'ringing' THEN 1 ELSE 2 END,e.received_at DESC LIMIT 1) AS staff,
   (SELECT jsonb_build_object('status',e.status,'at',e.received_at,
     'duration_seconds',CASE WHEN e.evidence->>'CallDuration'~'^[0-9]{1,7}$' THEN (e.evidence->>'CallDuration')::int ELSE NULL END)
    FROM crm_provider_events e WHERE e.location_id=p_location AND e.tenant_id=l.tenant_id
     AND e.kind='call_recipient_status' AND e.evidence->>'attempt_id'=pa.id::text
    ORDER BY CASE WHEN e.status IN ('completed','busy','no-answer','failed','canceled') THEN 0 ELSE 1 END,
     CASE e.status WHEN 'in-progress' THEN 0 WHEN 'ringing' THEN 1 ELSE 2 END,e.received_at DESC LIMIT 1) AS recipient
  FROM crm_outbox o JOIN crm_threads ct ON ct.id=o.thread_id AND ct.location_id=p_location
   JOIN crm_actions a ON a.location_id=o.location_id AND a.key=o.logical_key AND a.thread_id=o.thread_id
   LEFT JOIN crm_pilot_attempts pa ON pa.outbox_id=o.id
  WHERE o.location_id=p_location AND o.tenant_id=l.tenant_id AND o.purpose='call'
   AND (p_thread IS NULL AND a.actor=auth.uid() OR o.thread_id=p_thread)
  ORDER BY o.created_at DESC LIMIT 50
 ) c;
 RETURN jsonb_build_object('actor_id',auth.uid(),'location_id',p_location,'caller',l.sender,
  'thread',CASE WHEN p_thread IS NULL THEN NULL ELSE jsonb_build_object(
    'id',t.id,'name',t.data->>'parent','phone',t.phone,'revision',(t.data->>'revision')::int,
    'voice_consent',COALESCE((t.data->>'voice_consent')::boolean,false)) END,
  'methods',jsonb_build_object('phone',jsonb_build_object('ready',blocked IS NULL,'reason',blocked),
    'browser',jsonb_build_object('ready',false,'reason','Browser calling is not connected yet. Use My phone when available.')),
  'agent',jsonb_build_object('ready',false,'reason','Live call assistance is not connected yet. You can still make an ordinary call.'),
  'calls',calls);
END; $$;
REVOKE ALL ON FUNCTION public.crm_contact_call_status(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_contact_call_status(uuid,uuid) TO authenticated;
-- Prevent a second call across contacts/tabs/locations atomically. Dispatch
-- still runs through the unchanged staff review, consent and transport rules.
CREATE OR REPLACE FUNCTION public.crm_contact_call_start(p_location uuid,p_thread uuid,p_key text,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; current_state jsonb; previous crm_actions%ROWTYPE;
 command jsonb:=jsonb_build_object('kind','call','key',p_key,'thread_id',p_thread,'revision',p_revision);
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN RAISE EXCEPTION 'Stable call action key required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-call:'||l.tenant_id::text||':'||auth.uid()::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO previous FROM crm_actions WHERE location_id=p_location AND key=p_key;
 IF FOUND THEN
  IF previous.actor IS DISTINCT FROM auth.uid() OR previous.payload IS DISTINCT FROM command
   THEN RAISE EXCEPTION 'Call action key does not match the reviewed request'; END IF;
  RETURN crm_contact_call_status(p_location,p_thread);
 END IF;
 current_state:=crm_contact_call_status(p_location,p_thread);
 IF NOT COALESCE((current_state#>>'{methods,phone,ready}')::boolean,false)
  THEN RAISE EXCEPTION '%',current_state#>>'{methods,phone,reason}'; END IF;
 IF EXISTS(
  SELECT 1 FROM crm_outbox o JOIN crm_actions a ON a.location_id=o.location_id AND a.key=o.logical_key
   LEFT JOIN crm_pilot_attempts pa ON pa.outbox_id=o.id
  WHERE o.tenant_id=l.tenant_id AND o.purpose='call' AND a.actor=auth.uid()
   AND o.status NOT IN ('suppressed','failed')
   AND NOT EXISTS(SELECT 1 FROM crm_provider_events e WHERE e.location_id=o.location_id
    AND e.tenant_id=l.tenant_id AND e.kind='call_staff_status' AND e.evidence->>'attempt_id'=pa.id::text
    AND e.status IN ('completed','busy','no-answer','failed','canceled'))
 ) THEN RAISE EXCEPTION 'A call is already pending, active or uncertain. Check it before dialing again.'; END IF;
 PERFORM crm_execute(p_location,command);
 RETURN crm_contact_call_status(p_location,p_thread);
END; $$;
REVOKE ALL ON FUNCTION public.crm_contact_call_start(uuid,uuid,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_contact_call_start(uuid,uuid,text,integer) TO authenticated;

-- Current original operator only. Provider identities come from the immutable
-- dispatch claim, never from an HTTP-supplied account, recipient, SID or URL.
CREATE OR REPLACE FUNCTION public.crm_contact_call_target(p_location uuid,p_call uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; target jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false)
  OR NOT crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location) THEN RAISE EXCEPTION 'Call control not authorized'; END IF;
 SELECT jsonb_build_object('thread_id',o.thread_id,'account',pa.request->>'account_sid',
  'sender',pa.request->>'sender','staff_handset',pa.request->>'staff_handset','recipient',pa.request->>'recipient',
  'staff_sid',o.provider_sid,'simulated',COALESCE(pa.request->>'account_sid' LIKE 'AC_SYNTH_%',l.connection='simulated'),
  'recipient_sid',(SELECT e.provider_sid FROM crm_provider_events e
   WHERE e.location_id=p_location AND e.tenant_id=l.tenant_id AND e.kind='call_recipient_status'
    AND e.evidence->>'attempt_id'=pa.id::text
   ORDER BY e.received_at DESC LIMIT 1)) INTO target
 FROM crm_outbox o JOIN crm_actions a ON a.location_id=o.location_id AND a.key=o.logical_key
  JOIN crm_pilot_attempts pa ON pa.outbox_id=o.id JOIN crm_pilot_config p ON p.location_id=o.location_id
 WHERE o.id=p_call AND o.location_id=p_location AND o.tenant_id=l.tenant_id
  AND o.purpose='call' AND a.actor=auth.uid() AND p.operator_id=auth.uid();
 IF target IS NULL THEN RAISE EXCEPTION 'Call control not authorized'; END IF;
 RETURN target;
END; $$;
REVOKE ALL ON FUNCTION public.crm_contact_call_target(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_contact_call_target(uuid,uuid) TO authenticated;

-- Source: scripts/fixtures/crm-voice/commands.sql
CREATE OR REPLACE FUNCTION crm_voice_start(p_location uuid,p_thread uuid,p_key text,p_revision integer,p_options jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE base jsonb; c crm_voice_calls%ROWTYPE; cfg crm_voice_config%ROWTYPE; o crm_outbox%ROWTYPE;
 l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; method text:=p_options->>'method'; mode text:=p_options->>'mode';
BEGIN
 IF method NOT IN ('phone','browser') OR mode NOT IN ('off','listen','speak') OR method IS NULL OR mode IS NULL THEN RAISE EXCEPTION 'Invalid call options'; END IF;
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=p_location;
 IF NOT COALESCE(cfg.enabled AND cfg.state='ready' AND cfg.media_origin LIKE 'https://%',false) THEN RAISE EXCEPTION 'Voice setup is not ready'; END IF;
 IF mode<>'off' AND NOT cfg.speech_approved THEN RAISE EXCEPTION 'Speech processing has not been approved'; END IF;
 IF COALESCE((p_options->>'request_recording')::boolean,false) AND NOT cfg.recording_approved THEN RAISE EXCEPTION 'Recording has not been approved'; END IF;
 SELECT * INTO o FROM crm_outbox WHERE location_id=p_location AND logical_key=p_key;
 IF FOUND THEN
  c:=crm_voice_authorized(o.id,false);
  IF c.thread_id<>p_thread OR c.initial_options IS DISTINCT FROM p_options THEN RAISE EXCEPTION 'Call action key does not match the reviewed request'; END IF;
  RETURN crm_voice_snapshot(p_location,p_thread);
 END IF;
 -- Same durable outbox and authoritative ordinary calling rules, not another dial queue.
 base:=crm_contact_call_start(p_location,p_thread,p_key,p_revision);
 SELECT * INTO o FROM crm_outbox WHERE location_id=p_location AND logical_key=p_key;
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 IF mode<>'off' OR COALESCE((p_options->>'request_recording')::boolean,false) OR COALESCE((p_options->>'request_transcript')::boolean,false) THEN
  IF NOT EXISTS(SELECT 1 FROM crm_threads t WHERE t.id=p_thread AND t.location_id=p_location
   AND t.data->>'contact_kind'='staff_test' AND COALESCE((t.data->>'contact_reviewed')::boolean,false)
   AND t.phone=ANY(p.approved_numbers) AND p.operator_id=auth.uid()) THEN RAISE EXCEPTION 'Staff audio test identity not authorized'; END IF;
 END IF;
 INSERT INTO crm_voice_calls(id,tenant_id,location_id,thread_id,actor_id,method,requested_mode,initial_options,
  account_sid,sender,staff_handset,recipient,simulated,delete_after,media_origin,notice)
 SELECT o.id,l.tenant_id,p_location,p_thread,auth.uid(),method,mode,p_options,l.account_sid,l.sender,p.staff_handset,t.phone,
  l.connection='simulated',now()+make_interval(days=>cfg.retention_days),cfg.media_origin,
  CASE WHEN mode<>'off' OR COALESCE((p_options->>'request_recording')::boolean,false)
   THEN 'Ordinary call first. Assistance and recording wait for the required disclosure and both people’s consent.' ELSE NULL END
 FROM crm_threads t WHERE t.id=p_thread AND t.location_id=p_location;
 IF method='browser' THEN
  UPDATE crm_outbox SET status='held',reason='Waiting for the signed-in staff browser to join' WHERE id=o.id;
 END IF;
 RETURN crm_voice_snapshot(p_location,p_thread);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_start(uuid,uuid,text,integer,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_start(uuid,uuid,text,integer,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION crm_voice_command(p_call uuid,p_key uuid,p_epoch integer,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE; cfg crm_voice_config%ROWTYPE; previous crm_voice_effects%ROWTYPE;
 item crm_voice_messages%ROWTYPE; next_mode text; command jsonb:=jsonb_build_object('action',p_action,'epoch',p_epoch,'data',p_payload);
 next_epoch integer; evidence text;
BEGIN
 c:=crm_voice_authorized(p_call,false);
  IF p_action='delete' OR c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN
   command:=jsonb_build_object('action',p_action,'epoch',p_epoch);
  END IF;
 PERFORM 1 FROM crm_voice_calls WHERE id=c.id FOR UPDATE;
 SELECT * INTO c FROM crm_voice_calls WHERE id=c.id;
 SELECT * INTO previous FROM crm_voice_effects WHERE call_id=c.id AND key='command:'||p_key::text;
 IF FOUND THEN
  IF previous.payload IS DISTINCT FROM command THEN RAISE EXCEPTION 'Operation key does not match'; END IF;
  RETURN crm_voice_session(c.id);
 END IF;
 IF p_action NOT IN ('consent','mode','pause','resume','remove','silence','ask','speak','recap','delete')
  THEN RAISE EXCEPTION 'Unknown call action'; END IF;
  IF p_action NOT IN ('delete','recap','remove') AND NOT (p_action='silence' AND COALESCE((p_payload->>'silenced')::boolean,false))
   AND (c.ended_at IS NOT NULL OR c.expires_at<=now() OR c.deleted_at IS NOT NULL)
  THEN RAISE EXCEPTION 'Call session ended or expired'; END IF;
 IF c.epoch IS DISTINCT FROM p_epoch THEN RAISE EXCEPTION 'Call assistance changed. Refresh before continuing'; END IF;
  IF c.epoch>=24 AND (p_action IN ('resume','mode') AND p_payload->>'mode' IS DISTINCT FROM 'off')
    THEN RAISE EXCEPTION 'Assistance session limit reached. Continue the ordinary human call.'; END IF;
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=c.location_id;
 next_epoch:=c.epoch;
 IF p_action IN ('consent','mode','pause','resume','remove','delete') THEN next_epoch:=next_epoch+1; END IF;
 IF p_action='consent' THEN
  evidence:=trim(p_payload->>'evidence');
  IF p_payload->>'policy_version' IS DISTINCT FROM cfg.policy_version OR length(COALESCE(evidence,'')) NOT BETWEEN 5 AND 500
   THEN RAISE EXCEPTION 'Approved disclosure and explicit consent evidence required'; END IF;
   IF c.staff_status<>'in-progress' OR c.customer_status<>'in-progress' OR c.staff_status IS NULL OR c.customer_status IS NULL OR NOT c.staff_joined OR NOT c.customer_joined
   THEN RAISE EXCEPTION 'Both human call legs must be connected before consent is attested'; END IF;
  IF (COALESCE((p_payload->>'listening')::boolean,false) OR COALESCE((p_payload->>'speaking')::boolean,false)) AND NOT cfg.speech_approved
   THEN RAISE EXCEPTION 'Speech processing has not been approved'; END IF;
  IF COALESCE((p_payload->>'recording')::boolean,false) AND NOT cfg.recording_approved THEN RAISE EXCEPTION 'Recording has not been approved'; END IF;
  IF COALESCE((p_payload->>'post_transcript')::boolean,false) AND
   (NOT cfg.recording_approved OR NOT cfg.speech_approved OR NOT COALESCE((p_payload->>'recording')::boolean,false))
   THEN RAISE EXCEPTION 'Post-call transcription needs separate recording and transcription consent'; END IF;
  c.consent:=jsonb_build_object('recording_at',CASE WHEN COALESCE((c.consent->>'recording')::boolean,false)
    AND COALESCE((p_payload->>'recording')::boolean,false) THEN COALESCE(c.consent->>'recording_at',c.consent->>'at') ELSE now()::text END,
   'listening',COALESCE((p_payload->>'listening')::boolean,false),
   'speaking',COALESCE((p_payload->>'speaking')::boolean,false),'recording',COALESCE((p_payload->>'recording')::boolean,false),
   'post_transcript',COALESCE((p_payload->>'post_transcript')::boolean,false),'evidence',evidence,
   'policy_version',cfg.policy_version,'at',now());
  c.mode:=CASE WHEN c.requested_mode='speak' AND (c.consent->>'speaking')::boolean AND (c.consent->>'listening')::boolean THEN 'speak'
   WHEN c.requested_mode<>'off' AND (c.consent->>'listening')::boolean THEN 'listen' ELSE 'off' END;
  c.paused:=false;
 ELSIF p_action='mode' THEN
  next_mode:=p_payload->>'mode';
  IF next_mode NOT IN ('off','listen','speak') OR next_mode IS NULL THEN RAISE EXCEPTION 'Invalid assistance mode'; END IF;
  c.requested_mode:=next_mode;c.paused:=false;
  c.mode:=CASE WHEN next_mode='speak' AND COALESCE((c.consent->>'listening')::boolean,false) AND COALESCE((c.consent->>'speaking')::boolean,false) THEN 'speak'
   WHEN next_mode<>'off' AND COALESCE((c.consent->>'listening')::boolean,false) THEN 'listen' ELSE 'off' END;
 ELSIF p_action='pause' THEN c.paused:=true;
 ELSIF p_action='resume' THEN
  IF c.mode='off' OR NOT COALESCE((c.consent->>'listening')::boolean,false) THEN RAISE EXCEPTION 'Invite and obtain consent before resuming'; END IF;
  c.paused:=false;
 ELSIF p_action='remove' THEN c.mode:='off';c.requested_mode:='off';c.paused:=true;
 ELSIF p_action='silence' THEN
  c.speech_silenced:=COALESCE((p_payload->>'silenced')::boolean,true);
  IF c.speech_silenced THEN c.output_version:=c.output_version+1; END IF;
 ELSIF p_action='ask' THEN
  IF c.mode='off' OR c.paused OR NOT COALESCE((c.consent->>'listening')::boolean,false) THEN RAISE EXCEPTION 'Call assistance is not listening'; END IF;
  IF length(trim(COALESCE(p_payload->>'text',''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'A short private question is required'; END IF;
  INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question) VALUES(c.id,c.epoch,'staff:'||p_key,p_payload->>'text') ON CONFLICT DO NOTHING;
  INSERT INTO crm_voice_messages(call_id,kind,text,epoch) VALUES(c.id,'staff',p_payload->>'text',c.epoch);
 ELSIF p_action='speak' THEN
  IF c.mode<>'speak' OR c.paused OR c.speech_silenced OR NOT COALESCE((c.consent->>'speaking')::boolean,false)
   THEN RAISE EXCEPTION 'Speaking is not currently invited'; END IF;
  SELECT * INTO item FROM crm_voice_messages WHERE id=(p_payload->>'message_id')::uuid AND call_id=c.id AND kind='public_candidate' AND epoch=c.epoch;
  IF NOT FOUND OR item.text IS DISTINCT FROM p_payload->>'expected_text' OR length(item.text)>700 THEN RAISE EXCEPTION 'Review the exact current public response before speaking'; END IF;
  IF EXISTS(SELECT 1 FROM crm_voice_effects e WHERE call_id=c.id AND kind='speak' AND phase IN ('pending','dispatched','unknown')
   AND epoch=c.epoch AND COALESCE((e.payload->>'output_version')::integer,0)=c.output_version)
   THEN RAISE EXCEPTION 'Earlier speech is pending. Silence it before inviting another response'; END IF;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'speak','speech:'||p_key,c.epoch,
   jsonb_build_object('message_id',item.id,'text',item.text,'output_version',c.output_version));
 ELSIF p_action='recap' THEN
  IF c.deleted_at IS NOT NULL OR (c.ended_at IS NOT NULL AND NOT COALESCE((c.consent->>'post_transcript')::boolean,false))
   THEN RAISE EXCEPTION 'No consented transcript is available. Use the normal manual note or composer'; END IF;
  INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question) VALUES(c.id,c.epoch,'recap:'||p_key,
   'Prepare a private recap and a separate follow-up draft. Do not send or create anything.') ON CONFLICT DO NOTHING;
 ELSIF p_action='delete' THEN
  c.deleted_at:=COALESCE(c.deleted_at,now());c.mode:='off';c.requested_mode:='off';c.paused:=true;c.consent:=NULL;
  PERFORM crm_voice_scrub_content(c.id);
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_recording','delete-recording:'||r.id,next_epoch,jsonb_build_object('recording_id',r.id,'sid',r.sid)
    FROM crm_voice_recordings r WHERE r.call_id=c.id AND r.deleted_at IS NULL
   ON CONFLICT(call_id,key) DO UPDATE SET phase='pending',cleanup_attempts=0,next_attempt_at=now(),updated_at=now()
    WHERE crm_voice_effects.phase IN ('failed','unknown') AND crm_voice_effects.cleanup_attempts>=5;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_transcript','delete-transcript:'||r.id,next_epoch,jsonb_build_object('recording_id',r.id,'sid',r.transcription_id)
    FROM crm_voice_recordings r WHERE r.call_id=c.id AND r.transcription_id IS NOT NULL ON CONFLICT DO NOTHING;
 END IF;
 IF next_epoch<>c.epoch THEN
  UPDATE crm_voice_jobs SET phase='cancelled' WHERE call_id=c.id AND phase='pending';
  UPDATE crm_voice_effects SET phase='cancelled',updated_at=now() WHERE call_id=c.id AND kind='speak' AND phase='pending';
  UPDATE crm_voice_proposals SET status='cancelled' WHERE call_id=c.id AND status='proposed';
  c.speech_silenced:=true;
 END IF;
 c.listening:=c.mode<>'off' AND NOT c.paused AND COALESCE((c.consent->>'listening')::boolean,false) AND c.ended_at IS NULL;
 UPDATE crm_voice_calls SET mode=c.mode,requested_mode=c.requested_mode,epoch=next_epoch,listening=c.listening,
  paused=c.paused,speech_silenced=c.speech_silenced,output_version=c.output_version,consent=c.consent,deleted_at=c.deleted_at,
  presence_until=CASE WHEN p_action IN ('consent','mode','resume') THEN now()+interval '30 seconds' ELSE presence_until END WHERE id=c.id;
 IF c.epoch>=24 AND p_action='consent' THEN
  UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true WHERE id=c.id;
 END IF;
 IF p_action IN ('consent','mode','pause','resume','remove','silence','delete') THEN
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','sync:'||p_key,next_epoch);
 END IF;
 INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload,phase) VALUES(c.id,'command','command:'||p_key,p_epoch,command,'succeeded');
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
 VALUES(c.tenant_id,c.location_id,c.thread_id,auth.uid(),'call_control',jsonb_build_object('call_id',c.id,'action',p_action,'epoch',next_epoch));
 RETURN crm_voice_session(c.id);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_command(uuid,uuid,integer,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_command(uuid,uuid,integer,text,jsonb) TO authenticated;

-- Source: scripts/fixtures/crm-voice/events.sql
-- Service-only functions below are reached only after signature/worker checks.
CREATE OR REPLACE FUNCTION crm_voice_event(p_call uuid,p_leg text,p_kind text,p_epoch integer,p_event jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE; sid text:=p_event->>'CallSid'; status text:=p_event->>'CallStatus';
 expected text; utterance text; final boolean; inserted uuid; source text; attempt uuid; r crm_voice_recordings%ROWTYPE;
 transcription crm_voice_effects%ROWTYPE; sequence bigint;
BEGIN
 SELECT * INTO c FROM crm_voice_calls WHERE id=p_call FOR UPDATE;
 IF NOT FOUND OR p_event->>'AccountSid' IS DISTINCT FROM c.account_sid OR p_leg NOT IN ('staff','customer','agent')
  THEN RAISE EXCEPTION 'Provider call binding rejected'; END IF;
 IF p_kind='entry' THEN
  IF c.ended_at IS NOT NULL OR c.expires_at<=now() OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
   OR EXISTS(SELECT 1 FROM crm_outbox WHERE id=c.id AND crm_outbox.status='suppressed')
   OR (p_leg='agent' AND (c.mode<>'speak' OR p_epoch<>c.epoch))
   THEN RETURN '{"allowed":false}'; END IF;
  IF p_leg='staff' AND c.method='browser' THEN
   IF (c.staff_sid IS NULL AND (c.browser_expires_at<=now() OR c.browser_nonce_hash IS DISTINCT FROM encode(sha256(convert_to(COALESCE(p_event->>'call_permit',''),'UTF8')),'hex')))
    OR p_event->>'From' IS DISTINCT FROM 'client:crm_'||replace(c.actor_id::text,'-','')||'_'||replace(c.id::text,'-','')
    THEN RAISE EXCEPTION 'Browser call permit rejected'; END IF;
  ELSIF p_leg IN ('staff','customer') THEN
   expected:=CASE WHEN p_leg='staff' THEN c.staff_handset ELSE c.recipient END;
   IF p_event->>'From' IS DISTINCT FROM c.sender OR p_event->>'To' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Provider human leg rejected'; END IF;
  ELSIF NOT EXISTS(SELECT 1 FROM crm_voice_effects WHERE call_id=c.id AND kind='agent' AND phase IN ('dispatched','succeeded')
    AND epoch=c.epoch AND id::text=p_event->>'voice_effect')
   THEN RAISE EXCEPTION 'Agent participant not invited'; END IF;
  IF sid !~ '^CA[0-9a-fA-F]{32}$' AND NOT c.simulated THEN RAISE EXCEPTION 'Provider call identity rejected'; END IF;
  IF p_leg='staff' THEN
   IF c.staff_sid IS NOT NULL AND c.staff_sid<>sid THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET staff_sid=sid,staff_status='in-progress',phase='ringing' WHERE id=c.id;
   UPDATE crm_outbox SET provider_sid=COALESCE(provider_sid,sid),status=CASE WHEN crm_outbox.status='unknown' THEN 'accepted' ELSE crm_outbox.status END WHERE id=c.id;
   IF c.method='browser' THEN UPDATE crm_outbox SET status='queued',reason=NULL WHERE id=c.id AND crm_outbox.status='held' AND attempted_at IS NULL; END IF;
  ELSIF p_leg='customer' THEN
   IF c.customer_sid IS NOT NULL AND c.customer_sid<>sid THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET customer_sid=sid,customer_status='in-progress' WHERE id=c.id;
   UPDATE crm_voice_effects SET phase='succeeded',provider_sid=sid,result=COALESCE(result,'{}')||'{"signed_answer":true}'
    WHERE call_id=c.id AND kind='recipient' AND phase IN ('dispatched','unknown');
  ELSE
   IF c.agent_media_sid IS NOT NULL AND c.agent_media_sid<>sid THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET agent_media_sid=sid,agent_status='in-progress' WHERE id=c.id;
  END IF;
  RETURN '{"allowed":true}';
 END IF;
 expected:=CASE p_leg WHEN 'staff' THEN c.staff_sid WHEN 'customer' THEN c.customer_sid ELSE c.agent_sid END;
 IF (p_leg='agent' AND sid IS DISTINCT FROM c.agent_sid AND sid IS DISTINCT FROM c.agent_media_sid)
  OR (p_leg<>'agent' AND (expected IS NULL OR sid IS DISTINCT FROM expected)) THEN RAISE EXCEPTION 'Provider call identity rejected'; END IF;
 IF p_kind='conference' THEN
  IF p_event->>'FriendlyName' IS DISTINCT FROM 'crm-call-'||c.id::text OR
   (c.conference_sid IS NOT NULL AND p_event->>'ConferenceSid' IS DISTINCT FROM c.conference_sid)
   THEN RAISE EXCEPTION 'Conference identity rejected'; END IF;
  UPDATE crm_voice_calls SET conference_sid=p_event->>'ConferenceSid',
   staff_joined=staff_joined OR (p_leg='staff' AND p_event->>'StatusCallbackEvent'='participant-join'),
   customer_joined=customer_joined OR (p_leg='customer' AND p_event->>'StatusCallbackEvent'='participant-join')
   WHERE id=c.id;
  IF p_event->>'StatusCallbackEvent'='participant-join' AND p_leg='staff' THEN
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'recipient','recipient',c.epoch) ON CONFLICT DO NOTHING;
  END IF;
  UPDATE crm_voice_calls SET phase='connected' WHERE id=c.id AND staff_joined AND customer_joined AND ended_at IS NULL;
 ELSIF p_kind='status' THEN
  IF status NOT IN ('queued','initiated','ringing','in-progress','completed','busy','no-answer','failed','canceled')
   THEN RAISE EXCEPTION 'Unknown provider status'; END IF;
  IF COALESCE(p_event->>'CallDuration','')~'^[0-9]{1,6}$' THEN
   IF p_leg='staff' THEN UPDATE crm_voice_calls SET staff_duration_seconds=(p_event->>'CallDuration')::integer WHERE id=c.id;
   ELSIF p_leg='customer' THEN UPDATE crm_voice_calls SET customer_duration_seconds=(p_event->>'CallDuration')::integer WHERE id=c.id; END IF;
  END IF;
  IF status IN ('queued','initiated','ringing') AND
   COALESCE(array_position(ARRAY['queued','initiated','ringing','in-progress'],status),0)<
   COALESCE(array_position(ARRAY['queued','initiated','ringing','in-progress'],CASE p_leg WHEN 'staff' THEN c.staff_status WHEN 'customer' THEN c.customer_status ELSE c.agent_status END),0)
   THEN RETURN '{"ignored_late_status":true}'; END IF;
  IF p_leg='staff' AND COALESCE(c.staff_status,'') NOT IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_voice_calls SET staff_status=status,staff_observed_at=now() WHERE id=c.id;
  ELSIF p_leg='customer' AND COALESCE(c.customer_status,'') NOT IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_voice_calls SET customer_status=status,customer_observed_at=now() WHERE id=c.id;
  ELSIF p_leg='agent' AND COALESCE(c.agent_status,'') NOT IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_voice_calls SET agent_status=status,
    agent_sid=CASE WHEN status IN ('completed','busy','no-answer','failed','canceled') THEN NULL ELSE agent_sid END,
    agent_media_sid=CASE WHEN status IN ('completed','busy','no-answer','failed','canceled') THEN NULL ELSE agent_media_sid END WHERE id=c.id;
   IF status IN ('completed','busy','no-answer','failed','canceled') AND c.mode='speak' AND NOT c.paused THEN
    UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
     notice='The invited agent disconnected. The human call continues normally.' WHERE id=c.id;
    INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','agent-failed:'||sid,c.epoch+1) ON CONFLICT DO NOTHING;
   END IF;
  END IF;
  SELECT id INTO attempt FROM crm_pilot_attempts WHERE outbox_id=c.id;
  IF p_leg IN ('staff','customer') AND attempt IS NOT NULL THEN
   INSERT INTO crm_provider_events(tenant_id,location_id,event_key,provider_sid,kind,status,evidence)
    VALUES(c.tenant_id,c.location_id,'voice:'||sid||':'||status,sid,
     CASE WHEN p_leg='staff' THEN 'call_staff_status' ELSE 'call_recipient_status' END,status,
     jsonb_build_object('attempt_id',attempt,'CallDuration',p_event->>'CallDuration')) ON CONFLICT DO NOTHING;
  END IF;
  IF p_leg='staff' AND status IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_outbox SET status=CASE WHEN crm_outbox.status='suppressed' THEN crm_outbox.status ELSE 'completed' END,
    reason='Staff leg ended; customer outcome is recorded separately' WHERE id=c.id;
  END IF;
  IF status IN ('completed','busy','no-answer','failed','canceled') AND p_leg IN ('staff','customer') AND c.ended_at IS NULL THEN
   UPDATE crm_voice_calls SET phase='ended',ended_at=now(),listening=false,mode='off',paused=true,
    speech_silenced=true,epoch=epoch+1 WHERE id=c.id;
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE call_id=c.id AND phase='pending';
   UPDATE crm_voice_effects SET phase='cancelled' WHERE call_id=c.id AND kind='speak' AND phase='pending';
   UPDATE crm_voice_proposals vp SET status='cancelled' WHERE call_id=c.id AND vp.status='proposed';
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','ended',c.epoch+1) ON CONFLICT DO NOTHING;
   IF NOT COALESCE((c.consent->>'post_transcript')::boolean,false) THEN
    DELETE FROM crm_voice_utterances WHERE call_id=c.id;
    DELETE FROM crm_voice_messages WHERE call_id=c.id;
   END IF;
  END IF;
 ELSIF p_kind='transcript' THEN
  IF c.deleted_at IS NOT NULL OR c.ended_at IS NOT NULL OR c.presence_until<=now() OR NOT c.listening OR c.paused OR c.epoch<>p_epoch OR
   NOT COALESCE((c.consent->>'listening')::boolean,false) OR p_leg='agent' THEN RETURN '{"ignored":true}'; END IF;
  IF NOT c.speech_silenced AND EXISTS(SELECT 1 FROM crm_voice_effects e WHERE e.call_id=c.id AND e.kind='speak'
    AND e.epoch=c.epoch AND COALESCE((e.payload->>'output_version')::integer,0)=c.output_version
    AND (e.phase='dispatched' OR (e.phase='succeeded' AND e.updated_at>now()-interval '2 seconds')))
   THEN RETURN '{"ignored_ai_speech_window":true}'; END IF;
  IF p_event->>'Track' IS DISTINCT FROM 'inbound_track' THEN RAISE EXCEPTION 'Human input track required'; END IF;
  utterance:=left(trim(p_event->>'text'),4000); final:=p_event->>'Final'='true';
  IF COALESCE(p_event->>'SequenceId','')!~'^[0-9]{1,12}$' THEN RETURN '{"ignored":true}'; END IF;
  sequence:=(p_event->>'SequenceId')::bigint;
  SELECT * INTO transcription FROM crm_voice_effects e WHERE e.call_id=c.id AND e.kind='stt_'||p_leg AND e.epoch=c.epoch LIMIT 1;
  IF transcription.id IS NOT NULL THEN
   IF sequence<=COALESCE((transcription.result->>'last_sequence')::bigint,-1) THEN RETURN '{"duplicate":true}'; END IF;
   UPDATE crm_voice_effects SET result=COALESCE(result,'{}')||jsonb_build_object('last_sequence',sequence) WHERE id=transcription.id;
  END IF;
  source:=(p_event->>'TranscriptionSid')||':'||(p_event->>'SequenceId');
  IF source IS NULL OR utterance IS NULL OR utterance='' THEN RETURN '{"ignored":true}'; END IF;
  DELETE FROM crm_voice_utterances WHERE call_id=c.id AND source_key='partial:'||(p_event->>'TranscriptionSid')||':'||p_leg;
  IF NOT final THEN source:='partial:'||(p_event->>'TranscriptionSid')||':'||p_leg; END IF;
  IF (SELECT count(*) FROM crm_voice_utterances WHERE call_id=c.id)>=2000 THEN RETURN '{"buffer_full":true}'; END IF;
  INSERT INTO crm_voice_utterances(call_id,source_key,speaker,text,final,epoch,offset_ms)
   VALUES(c.id,source,CASE p_leg WHEN 'staff' THEN 'staff' ELSE 'customer' END,utterance,final,c.epoch,
    CASE WHEN p_event->>'offset_ms'~'^[0-9]{1,8}$' THEN (p_event->>'offset_ms')::integer ELSE NULL END)
   ON CONFLICT DO NOTHING RETURNING id INTO inserted;
  IF inserted IS NOT NULL AND final THEN
   UPDATE crm_voice_calls SET transcript_version=transcript_version+1 WHERE id=c.id;
   -- Partial packets never invoke a model or tool.
   INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question)
    SELECT c.id,c.epoch,'utterance:'||source,'Privately assist with the latest final utterance. Never execute a write or speak automatically.'
    WHERE (SELECT count(*) FROM crm_voice_jobs WHERE call_id=c.id AND epoch=c.epoch AND phase IN ('pending','processing'))<3
    ON CONFLICT DO NOTHING;
  END IF;
 ELSIF p_kind='recording' THEN
  IF p_leg='agent' OR p_event->>'RecordingSid'!~'^RE[0-9a-fA-F]{32}$' THEN RAISE EXCEPTION 'Recording identity rejected'; END IF;
   IF p_epoch<1 OR NOT EXISTS(SELECT 1 FROM crm_voice_effects ve WHERE ve.call_id=c.id AND ve.kind='record_'||p_leg
    AND ve.epoch=p_epoch AND ve.phase IN ('dispatched','succeeded','unknown')
    AND (ve.provider_sid IS NULL OR ve.provider_sid=p_event->>'RecordingSid')) THEN
     RAISE EXCEPTION 'Recording generation rejected'; END IF;
   IF EXISTS(SELECT 1 FROM crm_voice_recordings vr WHERE vr.call_id=c.id AND vr.sid=p_event->>'RecordingSid'
    AND (vr.speaker<>p_leg OR vr.epoch NOT IN (0,p_epoch))) THEN RAISE EXCEPTION 'Recording generation changed'; END IF;
  INSERT INTO crm_voice_recordings(call_id,speaker,sid,epoch,status,duration_seconds)
   VALUES(c.id,p_leg,p_event->>'RecordingSid',p_epoch,CASE WHEN p_event->>'RecordingStatus'='completed' THEN 'ready'
     WHEN p_event->>'RecordingStatus'='absent' THEN 'unavailable' ELSE 'processing' END,
    CASE WHEN p_event->>'RecordingDuration'~'^[0-9]{1,7}$' THEN (p_event->>'RecordingDuration')::integer ELSE NULL END)
    ON CONFLICT ON CONSTRAINT crm_voice_recordings_call_id_sid_key DO UPDATE SET epoch=EXCLUDED.epoch,status=CASE
    WHEN crm_voice_recordings.status IN ('ready','deleted') THEN crm_voice_recordings.status
    WHEN crm_voice_recordings.status='stopped' AND EXCLUDED.status='processing' THEN 'stopped' ELSE EXCLUDED.status END,
    duration_seconds=COALESCE(EXCLUDED.duration_seconds,crm_voice_recordings.duration_seconds) RETURNING * INTO r;
  IF c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'delete_recording','delete-recording:'||r.id,c.epoch,
     jsonb_build_object('recording_id',r.id,'sid',r.sid)) ON CONFLICT(call_id,key) DO UPDATE SET phase='pending',updated_at=now()
      WHERE crm_voice_effects.phase NOT IN ('pending','dispatched');
  ELSIF r.status='ready' AND COALESCE((c.consent->>'post_transcript')::boolean,false) AND NOT EXISTS(
    SELECT 1 FROM crm_voice_effects WHERE call_id=c.id AND epoch=r.epoch AND kind='stt_'||r.speaker AND phase IN ('succeeded','unknown','dispatched')) THEN
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'batch_config','batch-config:'||r.id,c.epoch,
    jsonb_build_object('recording_id',r.id,'sid',r.sid,'speaker',r.speaker)) ON CONFLICT DO NOTHING;
  END IF;
 ELSIF p_kind='speech_error' THEN
  IF c.epoch<>p_epoch OR c.ended_at IS NOT NULL THEN RETURN '{"ignored":true}'; END IF;
  UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
   notice='Live speech processing failed. The human call continues normally.' WHERE id=c.id;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','stt-failed:'||c.epoch,c.epoch+1) ON CONFLICT DO NOTHING;
 ELSE RAISE EXCEPTION 'Unknown provider event'; END IF;
 RETURN '{"recorded":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_event(uuid,text,text,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_event(uuid,text,text,integer,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION crm_voice_internal(p_operation text,p_id uuid,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE; e crm_voice_effects%ROWTYPE; j crm_voice_jobs%ROWTYPE; claims jsonb; reason text;
 l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; o crm_outbox%ROWTYPE; pc crm_pilot_config%ROWTYPE;
BEGIN
 IF p_operation IN ('effect_claim','effect_finish') THEN SELECT * INTO e FROM crm_voice_effects WHERE id=p_id FOR UPDATE; SELECT * INTO c FROM crm_voice_calls WHERE id=e.call_id FOR UPDATE;
  ELSIF p_operation IN ('job_claim','job_finish','model_dispatch') THEN SELECT * INTO j FROM crm_voice_jobs WHERE id=p_id FOR UPDATE; SELECT * INTO c FROM crm_voice_calls WHERE id=j.call_id FOR UPDATE;
 ELSIF p_operation IN ('from_attempt','settle_attempt') THEN
  SELECT v.* INTO c FROM crm_voice_calls v JOIN crm_pilot_attempts a ON a.outbox_id=v.id WHERE a.id=p_id FOR UPDATE OF v;
 ELSE SELECT * INTO c FROM crm_voice_calls WHERE id=p_id FOR UPDATE; END IF;
 IF p_operation='list' THEN
   RETURN jsonb_build_object('effects',(SELECT COALESCE(jsonb_agg(id),'[]') FROM (SELECT ve.id FROM crm_voice_effects ve
     JOIN crm_voice_calls v ON v.id=ve.call_id WHERE v.location_id=p_id AND ve.phase='pending' AND ve.next_attempt_at<=now() AND ve.kind<>'command' ORDER BY ve.created_at LIMIT 12) q),
    'jobs',(SELECT COALESCE(jsonb_agg(id),'[]') FROM (SELECT vj.id FROM crm_voice_jobs vj JOIN crm_voice_calls v ON v.id=vj.call_id
     WHERE v.location_id=p_id AND vj.phase='pending' ORDER BY vj.created_at LIMIT 3) q));
 END IF;
 IF c.id IS NULL AND p_operation IN ('binding','from_attempt') THEN RETURN NULL; END IF;
 IF c.id IS NULL THEN RAISE EXCEPTION 'Voice resource unavailable'; END IF;
 IF p_operation='settle_attempt' THEN
   IF c.staff_sid IS NULL AND c.customer_sid IS NULL AND EXISTS(SELECT 1 FROM crm_pilot_attempts a WHERE a.outbox_id=c.id AND a.phase='finished' AND a.result->>'status'='failed') THEN
    UPDATE crm_voice_calls SET phase='ended',ended_at=COALESCE(ended_at,now()),mode='off',listening=false,paused=true,speech_silenced=true,
     notice='Call dispatch was rejected before a human leg connected.' WHERE id=c.id;
   END IF;
  IF c.staff_status IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_outbox SET status=CASE WHEN status='suppressed' THEN status ELSE 'completed' END WHERE id=c.id;
  END IF;
  RETURN '{"recorded":true}';
 ELSIF p_operation IN ('binding','from_attempt') THEN
  RETURN jsonb_build_object('call',to_jsonb(c),'config',(SELECT to_jsonb(x) FROM crm_voice_config x WHERE x.location_id=c.location_id),
   'callback_url',c.media_origin,
    'processing_eligible',EXISTS(SELECT 1 FROM crm_threads ct JOIN crm_pilot_config cp ON cp.location_id=ct.location_id
     WHERE ct.id=c.thread_id AND ct.data->>'contact_kind'='staff_test' AND COALESCE((ct.data->>'contact_reviewed')::boolean,false)
      AND ct.phone=ANY(cp.approved_numbers) AND cp.operator_id=c.actor_id AND cp.approval<>'' AND cp.active AND NOT cp.paused
     AND crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)),
    'effects',(SELECT COALESCE(jsonb_agg(to_jsonb(ve)),'[]') FROM crm_voice_effects ve WHERE ve.call_id=c.id AND ve.kind<>'command'),
   'attempt',(SELECT to_jsonb(a)-ARRAY['request','result'] FROM crm_pilot_attempts a WHERE a.outbox_id=c.id),
   'recordings',(SELECT COALESCE(jsonb_agg(to_jsonb(r)),'[]') FROM crm_voice_recordings r WHERE r.call_id=c.id));
 ELSIF p_operation='bind_leg' THEN
  IF p_data->>'leg'='staff' AND c.method='phone' THEN
   UPDATE crm_voice_calls SET staff_sid=COALESCE(staff_sid,p_data->>'sid'),staff_status=COALESCE(staff_status,'queued') WHERE id=c.id;
  ELSIF p_data->>'leg'='customer' THEN
   UPDATE crm_voice_calls SET customer_sid=COALESCE(customer_sid,p_data->>'sid'),customer_status=COALESCE(customer_status,'queued') WHERE id=c.id;
  ELSIF p_data->>'leg'='agent' THEN
   UPDATE crm_voice_calls SET agent_sid=COALESCE(agent_sid,p_data->>'sid'),agent_status=COALESCE(agent_status,'queued') WHERE id=c.id;
  ELSE RAISE EXCEPTION 'Leg binding rejected'; END IF;
  RETURN '{"bound":true}';
  ELSIF p_operation='agent_removed' THEN
   IF (c.agent_sid IS NOT NULL AND c.agent_sid=p_data->>'sid') OR
    (c.agent_sid IS NULL AND c.agent_media_sid IS NOT NULL AND c.agent_media_sid=p_data->>'media_sid') THEN
    UPDATE crm_voice_calls SET agent_sid=NULL,agent_media_sid=NULL,agent_status='completed' WHERE id=c.id;
    IF c.mode='speak' AND c.listening AND NOT c.paused AND c.ended_at IS NULL THEN
     INSERT INTO crm_voice_effects(call_id,kind,key,epoch)
      VALUES(c.id,'sync','agent-reconcile:'||COALESCE(p_data->>'sid',p_data->>'media_sid')||':'||c.epoch,c.epoch) ON CONFLICT DO NOTHING;
    END IF;
   END IF;
   RETURN '{"recorded":true}';
  ELSIF p_operation='record_stopped' THEN
   UPDATE crm_voice_recordings SET status='stopped' WHERE id=(p_data->>'recording_id')::uuid AND call_id=c.id AND status='processing';
   RETURN '{"recorded":true}';
  ELSIF p_operation='audit_playback' THEN
   IF c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN RAISE EXCEPTION 'Recording unavailable'; END IF;
   IF NOT EXISTS(SELECT 1 FROM crm_voice_recordings WHERE id=(p_data->>'recording_id')::uuid AND call_id=c.id AND deleted_at IS NULL)
     THEN RAISE EXCEPTION 'Recording unavailable'; END IF;
   IF NOT EXISTS(SELECT 1 FROM crm_activity WHERE thread_id=c.thread_id AND kind='call_playback'
     AND evidence->>'recording_id'=p_data->>'recording_id' AND created_at>now()-interval '1 minute') THEN
    INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
     VALUES(c.tenant_id,c.location_id,c.thread_id,c.actor_id,'call_playback',jsonb_build_object('call_id',c.id,'recording_id',p_data->>'recording_id'));
   END IF;
   RETURN '{"recorded":true}';
  ELSIF p_operation='speech_started' THEN
  SELECT * INTO e FROM crm_voice_effects WHERE id=(p_data->>'effect_id')::uuid AND call_id=c.id AND kind='speak';
   IF e.phase<>'dispatched' OR e.epoch<>c.epoch OR c.speech_silenced OR c.mode<>'speak' OR c.paused OR c.ended_at IS NOT NULL
    OR c.presence_until<=now() OR c.expires_at<=now() OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
   OR COALESCE((e.payload->>'output_version')::integer,0)<>c.output_version THEN RETURN '{"allowed":false}'; END IF;
  INSERT INTO crm_voice_utterances(call_id,source_key,speaker,text,final,epoch)
   VALUES(c.id,'ai:'||e.id,'agent',left(e.payload->>'text',700),true,c.epoch) ON CONFLICT DO NOTHING;
  RETURN '{"allowed":true}';
 ELSIF p_operation='browser_permit' THEN
  IF c.method<>'browser' OR c.staff_sid IS NOT NULL OR c.ended_at IS NOT NULL OR c.expires_at<=now() THEN RAISE EXCEPTION 'Browser call cannot reconnect automatically'; END IF;
  UPDATE crm_voice_calls SET browser_nonce_hash=p_data->>'hash',browser_expires_at=now()+interval '90 seconds' WHERE id=c.id;
  RETURN jsonb_build_object('expires_at',now()+interval '90 seconds');
 ELSIF p_operation='effect_claim' THEN
   IF e.phase<>'pending' OR e.next_attempt_at>now() THEN RETURN NULL; END IF;
   IF e.kind='delete_recording' AND e.cleanup_attempts>=5 THEN
    UPDATE crm_voice_effects SET phase='failed' WHERE id=e.id; RETURN NULL; END IF;
   IF e.kind NOT IN ('sync','delete_recording','delete_transcript','stop_agent','stop_media') AND (
   c.deleted_at IS NOT NULL OR (c.ended_at IS NOT NULL AND e.kind NOT IN ('batch','batch_config')) OR c.expires_at<=now() AND e.kind NOT IN ('batch','batch_config')
   OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id) OR
    (e.epoch<>c.epoch AND e.kind NOT IN ('batch','batch_config')))
   THEN UPDATE crm_voice_effects SET phase='cancelled' WHERE id=e.id; RETURN NULL; END IF;
  IF e.kind='recipient' THEN
   IF NOT EXISTS(SELECT 1 FROM crm_pilot_attempts WHERE outbox_id=c.id AND phase IN ('attempting','finished')) THEN RETURN NULL; END IF;
   SELECT * INTO l FROM crm_locations WHERE location_id=c.location_id;
   SELECT * INTO t FROM crm_threads WHERE id=c.thread_id;
   SELECT * INTO o FROM crm_outbox WHERE id=c.id;
   SELECT * INTO pc FROM crm_pilot_config WHERE location_id=c.location_id;
   reason:=crm_pilot_reason(l,t,o,pc);
   IF NOT c.staff_joined OR c.staff_status<>'in-progress' OR reason IS NOT NULL THEN
    UPDATE crm_voice_calls SET notice='Customer was not dialed. Review current permission, calling window and contact state.' WHERE id=c.id;
    UPDATE crm_voice_effects SET phase='failed',result=jsonb_build_object('reason','Current call eligibility could not be confirmed') WHERE id=e.id;
    RETURN NULL;
   END IF;
  END IF;
  IF e.kind LIKE 'record_%' AND (SELECT count(*) FROM crm_voice_recordings WHERE call_id=c.id)>=120 THEN
   UPDATE crm_voice_effects SET phase='failed',result='{"reason":"Recording segment limit reached"}' WHERE id=e.id;
   UPDATE crm_voice_calls SET notice='Recording segment limit reached. The human call can continue without additional capture.' WHERE id=c.id;
   RETURN NULL;
  END IF;
   UPDATE crm_voice_effects SET phase='dispatched',updated_at=now(),
    cleanup_attempts=cleanup_attempts+CASE WHEN kind='delete_recording' THEN 1 ELSE 0 END WHERE id=e.id;
  RETURN to_jsonb(e)||jsonb_build_object('call',to_jsonb(c));
 ELSIF p_operation='effect_finish' THEN
  IF e.phase<>'dispatched' THEN RETURN NULL; END IF;
  UPDATE crm_voice_effects SET phase=CASE WHEN p_data->>'phase' IN ('succeeded','unknown','failed') THEN p_data->>'phase' ELSE 'unknown' END,
   result=CASE WHEN c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN crm_voice_effect_metadata(p_data)
    ELSE COALESCE(result,'{}')||(p_data-'private') END,provider_sid=p_data->>'sid',updated_at=now(),
    next_attempt_at=CASE WHEN e.kind='delete_recording' AND p_data->>'phase'<>'succeeded'
     THEN now()+make_interval(secs=>LEAST(300,5*power(2,LEAST(e.cleanup_attempts,6)))::integer) ELSE next_attempt_at END WHERE id=e.id;
  IF p_data->>'phase'='succeeded' THEN
   IF e.kind='recipient' THEN UPDATE crm_voice_calls SET customer_sid=COALESCE(customer_sid,p_data->>'sid'),customer_status=COALESCE(customer_status,'queued') WHERE id=c.id;
    ELSIF e.kind='agent' THEN
     IF e.epoch=c.epoch AND c.mode='speak' AND NOT c.paused AND c.ended_at IS NULL THEN
      UPDATE crm_voice_calls SET agent_sid=COALESCE(agent_sid,p_data->>'sid'),agent_status='queued' WHERE id=c.id;
     ELSE INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
      VALUES(c.id,'stop_agent','stop-agent:'||(p_data->>'sid'),c.epoch,jsonb_build_object('sid',p_data->>'sid')) ON CONFLICT DO NOTHING; END IF;
    ELSIF e.kind LIKE 'record_%' AND p_data->>'sid'~'^RE[0-9a-fA-F]{32}$' THEN
     INSERT INTO crm_voice_recordings(call_id,speaker,sid,epoch,status)
      VALUES(c.id,e.payload->>'leg',p_data->>'sid',e.epoch,'processing') ON CONFLICT DO NOTHING;
     IF c.deleted_at IS NOT NULL THEN
      INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
       SELECT c.id,'delete_recording','delete-recording:'||r.id,c.epoch,jsonb_build_object('recording_id',r.id,'sid',r.sid)
       FROM crm_voice_recordings r WHERE r.call_id=c.id AND r.sid=p_data->>'sid' ON CONFLICT DO NOTHING;
     END IF;
   ELSIF e.kind='delete_recording' THEN UPDATE crm_voice_recordings SET deleted_at=now(),status='deleted' WHERE id=(e.payload->>'recording_id')::uuid;
   ELSIF e.kind='batch' THEN
    UPDATE crm_voice_recordings SET transcription_id=p_data->>'sid',transcription_status='pending' WHERE id=(e.payload->>'recording_id')::uuid;
    IF c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN
     INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
      VALUES(c.id,'delete_transcript','delete-transcript:'||(e.payload->>'recording_id'),c.epoch,
       jsonb_build_object('recording_id',e.payload->>'recording_id','sid',p_data->>'sid')) ON CONFLICT DO NOTHING;
    END IF;
   END IF;
  ELSE
   UPDATE crm_voice_calls SET notice=CASE WHEN p_data->>'phase'='unknown' THEN 'Provider outcome uncertain. Refresh; no automatic redial or duplicate operation will be made.'
    ELSE 'Optional call service failed. The human call can continue; use normal manual tools.' END WHERE id=c.id;
    IF (e.kind LIKE 'stt_%' OR e.kind IN ('agent','speak','sync')) AND e.epoch=c.epoch THEN
     UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1 WHERE id=c.id;
     IF e.kind<>'sync' THEN
      INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','optional-failed:'||e.id,c.epoch+1) ON CONFLICT DO NOTHING;
     END IF;
    END IF;
  END IF;
  RETURN '{"recorded":true}';
 ELSIF p_operation='enqueue' THEN
   IF (c.deleted_at IS NOT NULL OR c.delete_after<=now()) AND p_data->>'kind' NOT IN ('delete_recording','delete_transcript','sync','stop_media','stop_agent')
    THEN RETURN '{"ignored":true}'; END IF;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
    VALUES(c.id,p_data->>'kind',p_data->>'key',c.epoch,CASE WHEN c.deleted_at IS NOT NULL OR c.delete_after<=now()
     THEN crm_voice_effect_metadata(p_data->'payload') ELSE COALESCE(p_data->'payload','{}') END) ON CONFLICT DO NOTHING;
  RETURN '{"queued":true}';
  ELSIF p_operation='model_dispatch' THEN
    IF j.phase<>'processing' OR j.epoch<>c.epoch OR j.review_version IS DISTINCT FROM c.transcript_version OR c.deleted_at IS NOT NULL OR c.delete_after<=now() OR c.model_requests>=120
    OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
    OR (c.ended_at IS NULL AND (NOT c.listening OR c.paused OR c.mode='off' OR c.presence_until<=now() OR c.expires_at<=now()))
    OR (c.ended_at IS NOT NULL AND (j.source_key NOT LIKE 'recap:%' OR NOT COALESCE((c.consent->>'post_transcript')::boolean,false)))
    THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET model_requests=model_requests+1 WHERE id=c.id;
   RETURN '{"allowed":true}';
  ELSIF p_operation='job_claim' THEN
  IF j.phase<>'pending' THEN RETURN NULL; END IF;
   IF c.deleted_at IS NOT NULL OR c.delete_after<=now() OR j.epoch<>c.epoch OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
   OR (c.ended_at IS NULL AND (NOT c.listening OR c.paused OR c.mode='off' OR c.presence_until<=now())) OR
   (c.ended_at IS NOT NULL AND NOT COALESCE((c.consent->>'post_transcript')::boolean,false)) THEN
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE id=j.id; RETURN NULL;
  END IF;
  UPDATE crm_voice_jobs SET phase='processing',review_version=c.transcript_version WHERE id=j.id;
  j.review_version:=c.transcript_version;
  RETURN to_jsonb(j)||jsonb_build_object('call',to_jsonb(c),'config',(SELECT to_jsonb(v) FROM crm_voice_config v WHERE v.location_id=c.location_id),
   'transcript',(SELECT COALESCE(jsonb_agg(to_jsonb(u)-ARRAY['call_id','source_key'] ORDER BY u.at),'[]') FROM
     (SELECT * FROM crm_voice_utterances WHERE call_id=c.id AND final ORDER BY at DESC LIMIT 24) u));
 ELSIF p_operation='job_finish' THEN
  IF j.phase<>'processing' THEN RETURN NULL; END IF;
   IF j.epoch<>c.epoch OR j.review_version IS DISTINCT FROM c.transcript_version OR c.deleted_at IS NOT NULL OR c.delete_after<=now() OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id) THEN
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE id=j.id; RETURN NULL; END IF;
  UPDATE crm_voice_jobs SET phase=CASE WHEN p_data->>'error' IS NULL THEN 'completed' ELSE 'failed' END WHERE id=j.id;
  IF p_data->>'error' IS NOT NULL AND c.ended_at IS NULL THEN
   UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
    notice='Assistance failed and is stopping. The human call continues normally; use the ordinary calendar or composer.' WHERE id=c.id;
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE call_id=c.id AND phase='pending';
   UPDATE crm_voice_proposals SET status='cancelled' WHERE call_id=c.id AND status='proposed';
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','model-failed:'||j.id,c.epoch+1) ON CONFLICT DO NOTHING;
   c.epoch:=c.epoch+1;
  END IF;
  INSERT INTO crm_voice_messages(call_id,kind,text,epoch)
   SELECT c.id,CASE WHEN value->>'kind' IN ('suggestion','public_candidate','recap','followup','error') THEN value->>'kind' ELSE 'suggestion' END,
    left(value->>'text',4000),c.epoch FROM jsonb_array_elements(COALESCE(p_data->'messages','[]'))
    WHERE length(COALESCE(value->>'text',''))>0;
  RETURN '{"recorded":true}';
 ELSIF p_operation='worker_scope' THEN
  IF NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id) THEN RAISE EXCEPTION 'Staff permission revoked'; END IF;
  SELECT public.custom_access_token_hook(jsonb_build_object('user_id',c.actor_id,'claims','{}'::jsonb))->'claims' INTO claims;
  RETURN jsonb_build_object('user_id',c.actor_id,'role',claims->>'app_role','tenant_id',c.tenant_id,'location_id',c.location_id);
 ELSE RAISE EXCEPTION 'Unsupported voice store operation'; END IF;
END; $$;
REVOKE ALL ON FUNCTION crm_voice_internal(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_internal(text,uuid,jsonb) TO service_role;

-- Source: scripts/fixtures/crm-voice/setup.sql
CREATE OR REPLACE FUNCTION crm_voice_admin(p_tenant uuid,p_actor uuid,p_role text,p_location uuid,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE cfg crm_voice_config%ROWTYPE;
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated','app_role',p_role,'tenant_id',p_tenant)::text,true);
 IF NOT COALESCE(crm_can_access(p_tenant,p_location),false) OR NOT crm_suite_manager(p_location)
  OR NOT crm_pilot_operator_allowed(p_actor,p_tenant,p_location) THEN RAISE EXCEPTION 'Location manager not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-voice-setup:'||p_location::text,0));
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=p_location FOR UPDATE;
 IF p_action='begin' THEN
  IF cfg.state IN ('preparing','unknown') THEN RAISE EXCEPTION 'Provisioning outcome uncertain; reconcile existing resources before trying again'; END IF;
  IF cfg.state='ready' THEN RETURN to_jsonb(cfg); END IF;
  INSERT INTO crm_voice_config(location_id,tenant_id,state,updated_by) VALUES(p_location,p_tenant,'preparing',p_actor)
   ON CONFLICT(location_id) DO UPDATE SET state='preparing',updated_by=p_actor,updated_at=now() RETURNING * INTO cfg;
 ELSIF p_action='finish' THEN
  IF cfg.state<>'preparing' THEN RAISE EXCEPTION 'No setup operation is pending'; END IF;
  IF p_data->>'state'='ready' AND (
   p_data->>'application_sid'!~'^AP[0-9a-fA-F]{32}$' OR p_data->>'key_sid'!~'^SK[0-9a-fA-F]{32}$' OR
    p_data->>'encrypted_credentials'!~'^v1\.' OR COALESCE(p_data->>'media_origin','')!~'^https://[^/]+$') THEN RAISE EXCEPTION 'Protected voice credentials and verified media origin required'; END IF;
  UPDATE crm_voice_config SET state=CASE WHEN p_data->>'state' IN ('ready','failed','unknown') THEN p_data->>'state' ELSE 'unknown' END,
   application_sid=COALESCE(p_data->>'application_sid',application_sid),key_sid=COALESCE(p_data->>'key_sid',key_sid),
    encrypted_credentials=COALESCE(p_data->>'encrypted_credentials',encrypted_credentials),
    media_origin=COALESCE(p_data->>'media_origin',media_origin),enabled=p_data->>'state'='ready',updated_at=now()
   WHERE location_id=p_location RETURNING * INTO cfg;
  ELSIF p_action='verify_origin' THEN
   IF cfg.state<>'ready' OR COALESCE(p_data->>'media_origin','')!~'^https://[^/]+$'
    OR (cfg.media_origin IS NOT NULL AND cfg.media_origin IS DISTINCT FROM p_data->>'media_origin')
    THEN RAISE EXCEPTION 'Existing voice application must be reconciled for this environment'; END IF;
   UPDATE crm_voice_config SET media_origin=p_data->>'media_origin',updated_at=now()
    WHERE location_id=p_location RETURNING * INTO cfg;
  ELSIF p_action='policy' THEN
  IF length(trim(COALESCE(p_data->>'disclosure',''))) NOT BETWEEN 20 AND 700 OR
   length(COALESCE(p_data->>'policy_version','')) NOT BETWEEN 1 AND 80 OR
   COALESCE((p_data->>'retention_days')::integer,0) NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Approved disclosure, policy version and bounded retention required'; END IF;
  UPDATE crm_voice_config SET disclosure=p_data->>'disclosure',policy_version=p_data->>'policy_version',
   speech_approved=COALESCE((p_data->>'speech_approved')::boolean,false),
   recording_approved=COALESCE((p_data->>'recording_approved')::boolean,false),
   real_context_approved=COALESCE((p_data->>'real_context_approved')::boolean,false),
   retention_days=(p_data->>'retention_days')::integer,updated_by=p_actor,updated_at=now()
   WHERE location_id=p_location RETURNING * INTO cfg;
 ELSIF p_action='disable' THEN
  UPDATE crm_voice_config SET enabled=false,state='disabled',updated_by=p_actor,updated_at=now() WHERE location_id=p_location RETURNING * INTO cfg;
  UPDATE crm_voice_calls SET mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1 WHERE location_id=p_location AND ended_at IS NULL;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) SELECT id,'sync','disable:'||epoch,epoch FROM crm_voice_calls
   WHERE location_id=p_location AND ended_at IS NULL ON CONFLICT DO NOTHING;
 ELSE RAISE EXCEPTION 'Unknown voice setup action'; END IF;
 RETURN to_jsonb(cfg);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_admin(uuid,uuid,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_admin(uuid,uuid,text,uuid,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION crm_voice_batch_result(p_recording uuid,p_result jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r crm_voice_recordings%ROWTYPE; c crm_voice_calls%ROWTYPE; sentence jsonb; index integer:=0;
BEGIN
 SELECT * INTO r FROM crm_voice_recordings WHERE id=p_recording FOR UPDATE;
 SELECT * INTO c FROM crm_voice_calls WHERE id=r.call_id FOR UPDATE;
 IF r.id IS NULL OR p_result->>'account_sid' IS DISTINCT FROM c.account_sid OR
  p_result->>'source_id' IS DISTINCT FROM r.sid OR
  (r.transcription_id IS NOT NULL AND r.transcription_id IS DISTINCT FROM p_result->>'id')
  THEN RAISE EXCEPTION 'Batch transcription binding rejected'; END IF;
 IF c.deleted_at IS NOT NULL OR c.delete_after<=now() OR r.deleted_at IS NOT NULL THEN
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'delete_transcript','delete-transcript:'||r.id,c.epoch,
   jsonb_build_object('recording_id',r.id,'sid',p_result->>'id')) ON CONFLICT DO NOTHING;
  RETURN '{"ignored":true}';
 END IF;
 IF NOT COALESCE((c.consent->>'post_transcript')::boolean,false) THEN RETURN '{"ignored":true}'; END IF;
 IF r.transcription_status='completed' THEN RETURN '{"duplicate":true}'; END IF;
 UPDATE crm_voice_recordings SET transcription_id=p_result->>'id',transcription_status=p_result->>'status' WHERE id=r.id;
 IF p_result->>'status'<>'completed' THEN RETURN '{"recorded":true}'; END IF;
 FOR sentence IN SELECT value FROM jsonb_array_elements(COALESCE(p_result->'sentences','[]')) LOOP
  index:=index+1;
  IF index>500 THEN EXIT; END IF;
  INSERT INTO crm_voice_utterances(call_id,source_key,speaker,text,final,epoch,offset_ms)
   VALUES(c.id,'batch:'||r.id||':'||index,r.speaker,left(COALESCE(sentence->>'text',''),4000),true,c.epoch,
    CASE WHEN sentence->>'offset_ms'~'^[0-9]{1,8}$' THEN (sentence->>'offset_ms')::integer ELSE NULL END)
   ON CONFLICT DO NOTHING;
 END LOOP;
 UPDATE crm_voice_calls SET transcript_version=transcript_version+1 WHERE id=c.id;
 RETURN '{"recorded":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_batch_result(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_batch_result(uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION crm_voice_housekeeping(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE;
BEGIN
 FOR c IN SELECT v.* FROM crm_voice_calls v JOIN crm_outbox o ON o.id=v.id WHERE v.location_id=p_location
  AND v.ended_at IS NULL AND o.status='suppressed' FOR UPDATE OF v LOOP
  UPDATE crm_voice_calls SET ended_at=now(),phase='ended',mode='off',listening=false,paused=true,speech_silenced=true,
   epoch=epoch+1,browser_nonce_hash=NULL WHERE id=c.id;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','cancelled',c.epoch+1) ON CONFLICT DO NOTHING;
 END LOOP;
 FOR c IN SELECT v.* FROM crm_voice_calls v WHERE location_id=p_location AND ended_at IS NULL
  AND (NOT v.paused OR EXISTS(SELECT 1 FROM crm_voice_recordings r WHERE r.call_id=v.id AND r.status='processing'))
  AND NOT EXISTS(SELECT 1 FROM crm_voice_effects e WHERE e.call_id=v.id AND e.epoch=v.epoch AND e.key LIKE 'expiry:%' AND e.phase IN ('pending','dispatched','unknown'))
  AND (expires_at<=now() OR (v.listening AND v.presence_until<=now()) OR NOT crm_pilot_operator_allowed(actor_id,tenant_id,location_id)) FOR UPDATE LOOP
  UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
   notice='Assistance stopped because its session expired or staff access changed. The human call is not redialed.' WHERE id=c.id;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','expiry:'||c.epoch,c.epoch+1) ON CONFLICT DO NOTHING;
 END LOOP;
 FOR c IN SELECT * FROM crm_voice_calls WHERE location_id=p_location AND delete_after<=now() AND deleted_at IS NULL FOR UPDATE LOOP
  UPDATE crm_voice_calls SET deleted_at=now(),consent=NULL,listening=false,mode='off',paused=true,speech_silenced=true,epoch=epoch+1 WHERE id=c.id;
  PERFORM crm_voice_scrub_content(c.id);
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_recording','delete-recording:'||id,c.epoch+1,jsonb_build_object('recording_id',id,'sid',sid)
    FROM crm_voice_recordings WHERE call_id=c.id AND deleted_at IS NULL ON CONFLICT DO NOTHING;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_transcript','delete-transcript:'||id,c.epoch+1,jsonb_build_object('recording_id',id,'sid',transcription_id)
    FROM crm_voice_recordings WHERE call_id=c.id AND transcription_id IS NOT NULL ON CONFLICT DO NOTHING;
 END LOOP;
 -- Dispatched effects are never silently retried after a crash.
 UPDATE crm_voice_effects SET phase='unknown',updated_at=now() WHERE phase='dispatched' AND updated_at<now()-interval '90 seconds'
  AND call_id IN (SELECT id FROM crm_voice_calls WHERE location_id=p_location);
 -- Only exact-ID idempotent cleanup can retry; uncertain creates never do.
 UPDATE crm_voice_effects SET phase='pending',updated_at=now() WHERE kind='delete_recording'
  AND phase IN ('failed','unknown') AND cleanup_attempts<5 AND next_attempt_at<=now()
  AND call_id IN (SELECT id FROM crm_voice_calls WHERE location_id=p_location);
 UPDATE crm_voice_jobs SET phase='failed' WHERE phase='processing' AND created_at<now()-interval '2 minutes'
  AND call_id IN (SELECT id FROM crm_voice_calls WHERE location_id=p_location);
 RETURN '{"checked":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_housekeeping(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_housekeeping(uuid) TO service_role;
CREATE OR REPLACE FUNCTION crm_voice_touch(p_call uuid,p_epoch integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE;
BEGIN
 c:=crm_voice_authorized(p_call,true);
 IF c.epoch<>p_epoch OR NOT c.listening OR c.paused OR c.presence_until<=now() THEN RAISE EXCEPTION 'Call assistance changed'; END IF;
 UPDATE crm_voice_calls SET presence_until=now()+interval '30 seconds' WHERE id=c.id;
 RETURN '{"renewed":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_touch(uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_touch(uuid,integer) TO authenticated;
CREATE OR REPLACE FUNCTION crm_voice_schema_version() RETURNS integer LANGUAGE sql AS $$ SELECT 9 $$;

-- Source: scripts/fixtures/crm-voice/tools.sql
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
