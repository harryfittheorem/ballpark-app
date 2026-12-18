-- Private PostgreSQL rehearsal only. NOT a shared migration or activation.
BEGIN;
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
  jsonb_build_object('ready',ready AND COALESCE((base->'eligibility'->>'ready')::boolean,(base->'methods'->'phone'->>'ready')::boolean,false),
   'reason',CASE WHEN NOT ready THEN why
    WHEN COALESCE((base->'eligibility'->>'ready')::boolean,(base->'methods'->'phone'->>'ready')::boolean,false) THEN NULL
    ELSE COALESCE(base->'eligibility'->>'reason',base->'methods'->'phone'->>'reason') END)),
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
COMMIT;
