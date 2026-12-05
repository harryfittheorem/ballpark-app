BEGIN;
CREATE TABLE public.crm_messaging_channels (
 location_id uuid NOT NULL REFERENCES crm_locations(location_id), tenant_id uuid NOT NULL REFERENCES tenants(id),
 channel text NOT NULL CHECK(channel IN ('sms','email')), mode text NOT NULL DEFAULT 'off' CHECK(mode IN ('off','test','live','paused')),
 resume_mode text CHECK(resume_mode IN ('test','live')), generation text NOT NULL,
 revision integer NOT NULL DEFAULT 1, enabled_after timestamptz NOT NULL DEFAULT now(), evidence_after timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz, policy jsonb NOT NULL DEFAULT '{}', sender text NOT NULL,
 callback_url text, number_sid text, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(location_id,channel)
);
CREATE TABLE public.crm_messaging_test_recipients (
 location_id uuid NOT NULL, channel text NOT NULL, thread_id uuid NOT NULL REFERENCES crm_threads(id),
 endpoint text NOT NULL, generation text NOT NULL, timezone text NOT NULL, approved_by uuid NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(location_id,channel,endpoint),
 FOREIGN KEY(location_id,channel) REFERENCES crm_messaging_channels(location_id,channel)
);
CREATE TABLE public.crm_messaging_attempts (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, location_id uuid NOT NULL, channel text NOT NULL,
 generation text NOT NULL, lifecycle_revision integer NOT NULL, thread_id uuid NOT NULL REFERENCES crm_threads(id),
 actor_id uuid NOT NULL, mode text NOT NULL CHECK(mode IN ('test','live')), endpoint text NOT NULL,
 fingerprint text NOT NULL, body text NOT NULL, subject text, rfc_message_id text, sender text NOT NULL, callback_url text,
 provider_id text, provider_thread text, created_at timestamptz NOT NULL DEFAULT now(), attempted_at timestamptz,
 status text NOT NULL CHECK(status IN ('queued','attempting','accepted','delivered','failed','unknown','received')),
 FOREIGN KEY(location_id,channel) REFERENCES crm_messaging_channels(location_id,channel)
);
CREATE UNIQUE INDEX crm_messaging_provider_dedupe ON crm_messaging_attempts(location_id,channel,provider_id) WHERE provider_id IS NOT NULL;
CREATE TABLE public.crm_messaging_actions (
 id uuid NOT NULL, location_id uuid NOT NULL, channel text NOT NULL, actor_id uuid NOT NULL,
 action text NOT NULL, fingerprint text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(location_id,channel,id)
);
CREATE TABLE public.crm_messaging_receipts (
 location_id uuid NOT NULL, channel text NOT NULL, provider_id text NOT NULL, event_kind text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(location_id,channel,provider_id,event_kind)
);
ALTER TABLE crm_messaging_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_messaging_test_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_messaging_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_messaging_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_messaging_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_messaging_channels,crm_messaging_test_recipients,crm_messaging_attempts,crm_messaging_actions,crm_messaging_receipts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON crm_messaging_channels,crm_messaging_test_recipients,crm_messaging_attempts,crm_messaging_actions,crm_messaging_receipts TO service_role;

CREATE OR REPLACE FUNCTION public.crm_messaging_generation(p_location uuid,p_channel text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE g text;
BEGIN
 IF p_channel='sms' THEN
  SELECT COALESCE(info->>'generation',revision::text) INTO g FROM crm_channel_connections
   WHERE location_id=p_location AND info->>'state' IN ('authorized','routed') AND encrypted_credential IS NOT NULL;
 ELSIF p_channel='email' THEN
  SELECT epoch::text INTO g FROM crm_google_mailboxes WHERE location_id=p_location
   AND info->>'state'='connected' AND encrypted_grant IS NOT NULL;
 END IF;
 RETURN g;
END; $$;
REVOKE ALL ON FUNCTION crm_messaging_generation(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_messaging_generation(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_messaging_policy_reason(p_location uuid,p_channel text,p_thread uuid,p_endpoint text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_messaging_channels%ROWTYPE; t crm_threads%ROWTYPE; tz text; h integer; attempts integer; cap integer;
BEGIN
 SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel;
 SELECT * INTO t FROM crm_threads WHERE location_id=p_location AND id=p_thread AND tenant_id=c.tenant_id;
 IF c.mode NOT IN ('test','live') OR c.mode IS NULL THEN RETURN 'Messaging is off or paused'; END IF;
 IF c.generation IS DISTINCT FROM crm_messaging_generation(p_location,p_channel) THEN RETURN 'Connection changed; repeat testing'; END IF;
 IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND status IN ('attempting','unknown'))
  THEN RETURN 'Reconcile uncertain sends before sending another message'; END IF;
 IF c.mode='test' AND (c.expires_at IS NULL OR c.expires_at<=now()) THEN RETURN 'Testing expired'; END IF;
 IF t.id IS NULL OR NULLIF(t.data->>'hold','') IS NOT NULL THEN RETURN 'Contact is suppressed or unresolved'; END IF;
 IF p_channel='sms' AND t.phone IS DISTINCT FROM p_endpoint THEN RETURN 'Recipient identity changed'; END IF;
 IF p_channel='email' AND lower(t.data->>'email') IS DISTINCT FROM p_endpoint THEN RETURN 'Recipient email identity changed'; END IF;
 IF c.mode='test' THEN
  SELECT timezone INTO tz FROM crm_messaging_test_recipients WHERE location_id=p_location AND channel=p_channel
   AND generation=c.generation AND thread_id=p_thread AND endpoint=p_endpoint;
  IF tz IS NULL THEN RETURN 'Only explicitly approved staff test recipients are allowed'; END IF;
 ELSE
  IF t.data->>'contact_kind'='staff_test' THEN RETURN 'Staff test messages cannot be promoted to live'; END IF;
  IF NOT crm_reply_identity_allowed(t.data) THEN RETURN 'Review recipient identity before sending'; END IF;
  IF NOT COALESCE((t.data->>CASE WHEN p_channel='sms' THEN 'consent' ELSE 'email_consent' END)::boolean,false)
   THEN RETURN 'Recorded channel consent is required'; END IF;
  IF p_channel='email' AND t.data->>'email_consent_address' IS DISTINCT FROM p_endpoint THEN RETURN 'Email consent must match the current address'; END IF;
  tz:=t.data->>'recipient_timezone';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=tz) THEN RETURN 'Recipient timezone is unresolved'; END IF;
 h:=extract(hour FROM now() AT TIME ZONE tz);
 IF h<(c.policy->>'start_hour')::int OR h>=(c.policy->>'end_hour')::int THEN RETURN 'Outside recipient contact hours'; END IF;
 SELECT extract(hour FROM now() AT TIME ZONE timezone) INTO h FROM crm_locations WHERE location_id=p_location;
 IF h<(c.policy->>'start_hour')::int OR h>=(c.policy->>'end_hour')::int THEN RETURN 'Outside facility contact hours'; END IF;
 cap:=CASE WHEN c.mode='test' THEN LEAST(5,(c.policy->>'daily_cap')::int) ELSE (c.policy->>'daily_cap')::int END;
 SELECT count(*) INTO attempts FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel
  AND attempted_at IS NOT NULL AND created_at>now()-interval '24 hours';
 IF attempts>=cap THEN RETURN 'Location channel daily limit reached'; END IF;
 -- Preserve the normal shared-contact budget across legacy SMS/email and these sends.
 SELECT count(*)+crm_contact_attempt_count(p_location,p_thread,t.phone,CASE WHEN p_channel='email' THEN p_endpoint END)
  INTO attempts FROM crm_messaging_attempts WHERE location_id=p_location AND thread_id=p_thread
  AND attempted_at IS NOT NULL AND created_at>now()-interval '24 hours';
 IF attempts>=cap THEN RETURN 'Shared contact limit reached'; END IF;
 RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION crm_messaging_policy_reason(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_messaging_policy_reason(uuid,text,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_messaging_control(p_tenant uuid,p_actor uuid,p_role text,p_location uuid,p_channel text,p_action text,p_args jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_messaging_channels%ROWTYPE; t crm_threads%ROWTYPE; a crm_messaging_attempts%ROWTYPE;
 g text; policy jsonb; r jsonb; tid uuid; endpoint text; k uuid; reason text; existing crm_messaging_actions%ROWTYPE;
BEGIN
 IF p_role NOT IN ('owner','admin','coach') OR p_channel NOT IN ('sms','email') THEN RAISE EXCEPTION 'Staff permission required'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'tenant_id',p_tenant,'app_role',p_role,'role','authenticated')::text,true);
 IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
  OR NOT COALESCE(crm_can_access(p_tenant,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_action NOT IN ('read','prepare','begin','finish','email_consent') AND NOT COALESCE(crm_suite_manager(p_location),false)
  THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 -- Same location lock serializes contact limits across both channels.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location,0));
 SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel FOR UPDATE;
 g:=crm_messaging_generation(p_location,p_channel);
 IF p_action='read' THEN
  RETURN jsonb_build_object('mode',COALESCE(c.mode,'off'),'resume_mode',c.resume_mode,'revision',COALESCE(c.revision,0),'sender',c.sender,
   'expires_at',c.expires_at,'policy',c.policy,'connection_current',g IS NOT NULL AND g=c.generation,
   'recipients',COALESCE((SELECT jsonb_agg(jsonb_build_object('endpoint',r.endpoint,'thread_id',r.thread_id,'thread_revision',(tr.data->>'revision')::int))
    FROM crm_messaging_test_recipients r JOIN crm_threads tr ON tr.id=r.thread_id AND tr.location_id=r.location_id
    WHERE r.location_id=p_location AND r.channel=p_channel),'[]'::jsonb),
   'conversation',CASE WHEN p_args ? 'thread_id' THEN (SELECT jsonb_build_object('id',id,'revision',(data->>'revision')::int,
    'email',data->>'email','email_consent',COALESCE((data->>'email_consent')::boolean,false),'timezone',data->>'recipient_timezone',
    'contact_kind',data->>'contact_kind','identity_reviewed',crm_reply_identity_allowed(data))
    FROM crm_threads WHERE id=(p_args->>'thread_id')::uuid AND location_id=p_location AND tenant_id=p_tenant) ELSE NULL END,
   'messages',CASE WHEN p_args ? 'thread_id' THEN COALESCE((SELECT jsonb_agg(x) FROM (SELECT id,body,subject,status,created_at,
    CASE WHEN status='received' THEN 'inbound' ELSE 'outbound' END direction FROM crm_messaging_attempts
    WHERE location_id=p_location AND channel=p_channel AND thread_id=(p_args->>'thread_id')::uuid ORDER BY created_at DESC LIMIT 40)x),'[]') ELSE '[]'::jsonb END,
   'attempts',COALESCE((SELECT jsonb_agg(x) FROM (SELECT id,status,thread_id,mode,created_at FROM crm_messaging_attempts
    WHERE location_id=p_location AND channel=p_channel ORDER BY created_at DESC LIMIT 20)x),'[]'::jsonb),
   'test_passed',EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
    AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status=CASE WHEN p_channel='sms' THEN 'delivered' ELSE 'accepted' END)
    AND EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status='received')
    AND NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND created_at>=c.evidence_after AND attempted_at IS NOT NULL AND mode='test' AND status IN ('failed','unknown','attempting')));
 END IF;
 k:=(p_args->>'key')::uuid;
 IF p_action='email_consent' THEN
  SELECT * INTO t FROM crm_threads WHERE id=(p_args->>'thread_id')::uuid AND location_id=p_location AND tenant_id=p_tenant FOR UPDATE;
  IF p_channel<>'email' OR t.id IS NULL OR NOT crm_reply_identity_allowed(t.data) OR t.data->>'contact_kind'='staff_test'
   OR NULLIF(t.data->>'hold','') IS NOT NULL OR p_args->>'confirm_consent' IS DISTINCT FROM 'true'
   OR length(trim(p_args->>'reason')) NOT BETWEEN 1 AND 500 OR NOT (p_args ? 'reason')
   OR p_args->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   OR NOT (p_args ? 'email') THEN RAISE EXCEPTION 'Reviewed contact and documented email consent required'; END IF;
  IF NULLIF(t.data->>'email','') IS NOT NULL AND t.data->>'email' IS DISTINCT FROM lower(p_args->>'email') THEN RAISE EXCEPTION 'Review changed recipient email in contact details first'; END IF;
  UPDATE crm_threads SET data=data||jsonb_build_object('email',lower(p_args->>'email'),'email_consent',true,
   'email_consent_address',lower(p_args->>'email'),'revision',(data->>'revision')::int+1,
   'events',COALESCE(data->'events','[]')||crm_event('permission','staff',p_args->>'reason','email consent recorded',false))
   WHERE id=t.id;
  RETURN '{"recorded":true}'::jsonb;
 ELSIF p_action IN ('test','activate','resume','pause','off') THEN
  SELECT * INTO existing FROM crm_messaging_actions WHERE location_id=p_location AND channel=p_channel AND id=k;
  IF FOUND THEN
   IF existing.actor_id<>p_actor OR existing.fingerprint<>md5(p_args::text) OR existing.action<>p_action THEN RAISE EXCEPTION 'Action identity reused'; END IF;
   RETURN '{"replayed":true}'::jsonb;
  END IF;
  IF COALESCE(c.revision,0) IS DISTINCT FROM (p_args->>'revision')::integer THEN RAISE EXCEPTION 'Channel changed; refresh'; END IF;
  IF p_action IN ('test','activate','resume') AND (g IS NULL OR p_args->>'generation' IS DISTINCT FROM g)
   THEN RAISE EXCEPTION 'Connection readiness changed'; END IF;
  IF p_action='test' THEN
   IF p_args->>'confirm_charges' IS DISTINCT FROM 'true' OR p_args->>'confirm_consent' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Approve real messages, charges and staff consent'; END IF;
   policy:=p_args->'policy';
   IF jsonb_typeof(policy) IS DISTINCT FROM 'object'
    OR (policy->>'start_hour')::int NOT BETWEEN 0 AND 23 OR (policy->>'end_hour')::int NOT BETWEEN 1 AND 24
    OR (policy->>'end_hour')::int<=(policy->>'start_hour')::int OR (policy->>'daily_cap')::int NOT BETWEEN 1 AND 5
    OR NOT COALESCE(policy ?& ARRAY['start_hour','end_hour','daily_cap'],false) THEN RAISE EXCEPTION 'Invalid bounded contact policy'; END IF;
   IF jsonb_typeof(p_args->'recipients')<>'array' OR jsonb_array_length(p_args->'recipients') NOT BETWEEN 1 AND 3
    OR NOT (p_args ? 'recipients') THEN RAISE EXCEPTION 'Approve one to three staff recipients'; END IF;
   IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND status IN ('attempting','unknown'))
    THEN RAISE EXCEPTION 'Reconcile uncertain attempts before changing test scope'; END IF;
   INSERT INTO crm_messaging_channels(location_id,tenant_id,channel,mode,generation,revision,expires_at,policy,sender,callback_url,number_sid)
    VALUES(p_location,p_tenant,p_channel,'test',g,COALESCE(c.revision,0)+1,now()+interval '1 hour',policy,p_args->>'sender',p_args->>'callback_url',p_args->>'number_sid')
    ON CONFLICT(location_id,channel) DO UPDATE SET mode='test',generation=g,revision=EXCLUDED.revision,
     expires_at=EXCLUDED.expires_at,enabled_after=now(),evidence_after=now(),policy=EXCLUDED.policy,sender=EXCLUDED.sender,callback_url=EXCLUDED.callback_url,number_sid=EXCLUDED.number_sid,updated_at=now();
   DELETE FROM crm_messaging_test_recipients WHERE location_id=p_location AND channel=p_channel;
   FOR r IN SELECT * FROM jsonb_array_elements(p_args->'recipients') LOOP
    endpoint:=lower(r->>'endpoint');
    IF endpoint IS NULL OR NULLIF(trim(r->>'name'),'') IS NULL OR length(r->>'name') NOT BETWEEN 1 AND 100 OR
     (p_channel='sms' AND endpoint !~ '^\+[1-9][0-9]{7,14}$') OR
     (p_channel='email' AND endpoint !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
     OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=r->>'timezone')
     THEN RAISE EXCEPTION 'Staff recipient details invalid'; END IF;
    IF endpoint=p_args->>'sender' THEN RAISE EXCEPTION 'Test recipient must differ from sender'; END IF;
    SELECT * INTO t FROM crm_threads WHERE location_id=p_location AND phone=CASE WHEN p_channel='sms' THEN endpoint ELSE 'email:'||endpoint END;
    IF t.id IS NOT NULL AND t.data->>'contact_kind' IS DISTINCT FROM 'staff_test' THEN RAISE EXCEPTION 'Use a staff-only endpoint, not an existing customer contact'; END IF;
    tid:=COALESCE(t.id,gen_random_uuid());
    INSERT INTO crm_threads(id,tenant_id,location_id,phone,data)
     VALUES(tid,p_tenant,p_location,CASE WHEN p_channel='sms' THEN endpoint ELSE 'email:'||endpoint END,jsonb_build_object(
      'parent','Test · '||(r->>'name'),'athlete','','age',0,'stage','new','revision',1,'hold',NULL,'consent',false,
      'verified',false,'contact_reviewed',false,'contact_kind','staff_test','recipient_timezone',r->>'timezone',
      'email',CASE WHEN p_channel='email' THEN endpoint END,'sms_draft','','note_draft','','events','[]'::jsonb,
      'offered','[]'::jsonb,'nurture',jsonb_build_object('status','stopped','reason','Staff test contact','version',1)))
     ON CONFLICT(id) DO NOTHING;
    INSERT INTO crm_messaging_test_recipients(location_id,channel,thread_id,endpoint,generation,timezone,approved_by)
     VALUES(p_location,p_channel,tid,endpoint,g,r->>'timezone',p_actor);
   END LOOP;
  ELSIF p_action IN ('activate','resume') THEN
   IF c.generation IS DISTINCT FROM g OR (p_action='resume' AND c.mode<>'paused') THEN RAISE EXCEPTION 'Repeat testing for current connection'; END IF;
   IF p_action='resume' AND c.resume_mode IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'Turn off paused testing and start a fresh bounded test'; END IF;
   IF p_args->>'confirm_live' IS DISTINCT FROM 'true' OR p_args->>'confirm_consent' IS DISTINCT FROM 'true' OR p_args->>'confirm_restrictions' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Review sender, consent, contact policy and provider restrictions'; END IF;
   IF NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status=CASE WHEN p_channel='sms' THEN 'delivered' ELSE 'accepted' END)
    OR NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status='received')
    OR EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND created_at>=c.evidence_after AND attempted_at IS NOT NULL AND mode='test' AND status IN ('failed','unknown','attempting'))
    THEN RAISE EXCEPTION 'Current provider test and reply evidence required'; END IF;
   UPDATE crm_messaging_channels SET mode='live',resume_mode=NULL,enabled_after=now(),expires_at=NULL,
    revision=revision+1,updated_at=now() WHERE location_id=p_location AND channel=p_channel;
  ELSIF p_action IN ('pause','off') THEN
   UPDATE crm_messaging_channels SET mode=CASE WHEN p_action='pause' THEN 'paused' ELSE 'off' END,
    resume_mode=CASE WHEN mode IN ('test','live') THEN mode ELSE resume_mode END,revision=revision+1,updated_at=now()
    WHERE location_id=p_location AND channel=p_channel;
  END IF;
  -- No transitions release queues, promote test contacts or enable workflows.
  UPDATE crm_messaging_attempts SET status='failed' WHERE location_id=p_location AND channel=p_channel AND status='queued';
  INSERT INTO crm_messaging_actions VALUES(k,p_location,p_channel,p_actor,p_action,md5(p_args::text),now());
  RETURN '{"saved":true}'::jsonb;
 ELSIF p_action='prepare' THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=k;
  IF FOUND THEN
   IF a.location_id<>p_location OR a.channel<>p_channel OR a.actor_id<>p_actor OR a.fingerprint<>p_args->>'fingerprint'
    THEN RAISE EXCEPTION 'Send identity reused'; END IF;
   RETURN to_jsonb(a);
  END IF;
  tid:=(p_args->>'thread_id')::uuid;
  SELECT * INTO t FROM crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant;
  endpoint:=CASE WHEN p_channel='sms' THEN t.phone ELSE lower(t.data->>'email') END;
  reason:=crm_messaging_policy_reason(p_location,p_channel,tid,endpoint);
  IF reason IS NOT NULL THEN RAISE EXCEPTION '%',reason; END IF;
  IF (t.data->>'revision')::int IS DISTINCT FROM (p_args->>'thread_revision')::int THEN RAISE EXCEPTION 'Conversation changed'; END IF;
  IF p_args->>'text' IS NULL OR length(trim(p_args->>'text')) NOT BETWEEN 1 AND (CASE WHEN p_channel='sms' THEN 1600 ELSE 4000 END) THEN RAISE EXCEPTION 'Message length invalid'; END IF;
  INSERT INTO crm_messaging_attempts(id,tenant_id,location_id,channel,generation,lifecycle_revision,thread_id,actor_id,mode,endpoint,fingerprint,body,subject,rfc_message_id,sender,callback_url,status)
   VALUES(k,p_tenant,p_location,p_channel,c.generation,c.revision,tid,p_actor,c.mode,endpoint,p_args->>'fingerprint',
    p_args->>'text',left(p_args->>'subject',200),p_args->>'rfc_message_id',c.sender,c.callback_url,'queued') RETURNING * INTO a;
  RETURN to_jsonb(a);
 ELSIF p_action='begin' THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel AND actor_id=p_actor FOR UPDATE;
  IF a.id IS NULL OR a.status<>'queued' OR a.lifecycle_revision<>c.revision OR a.generation IS DISTINCT FROM g
   OR a.created_at<c.enabled_after THEN RAISE EXCEPTION 'Send requires fresh review'; END IF;
  reason:=crm_messaging_policy_reason(p_location,p_channel,a.thread_id,a.endpoint);
  IF reason IS NOT NULL THEN RAISE EXCEPTION '%',reason; END IF;
  UPDATE crm_messaging_attempts SET status='attempting',attempted_at=now() WHERE id=k RETURNING * INTO a;
  UPDATE crm_threads SET data=data||jsonb_build_object('sms_draft','','revision',(data->>'revision')::int+1,
   'events',COALESCE(data->'events','[]')||(crm_event(p_channel||' outbound','staff',a.body,'attempting; not delivered',false)||jsonb_build_object('attempt_id',a.id)))
   WHERE id=a.thread_id AND location_id=p_location;
  RETURN to_jsonb(a)||jsonb_build_object('sender',c.sender,'callback_url',c.callback_url,'number_sid',c.number_sid);
 ELSIF p_action='finish' THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel FOR UPDATE;
  IF a.actor_id IS DISTINCT FROM p_actor AND NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Channel manager reconciliation required'; END IF;
  IF a.id IS NULL OR a.status NOT IN ('attempting','unknown') THEN RETURN '{"preserved":true}'::jsonb; END IF;
  IF p_args->>'status' NOT IN ('accepted','failed','unknown') THEN RAISE EXCEPTION 'Invalid provider result'; END IF;
  UPDATE crm_messaging_attempts SET status=p_args->>'status',provider_id=p_args->>'provider_id',provider_thread=p_args->>'provider_thread' WHERE id=k;
  UPDATE crm_threads SET data=data||jsonb_build_object('events',COALESCE(data->'events','[]')||
   crm_event(p_channel||' result','provider','Message status',p_args->>'status',false)) WHERE id=a.thread_id AND location_id=p_location;
  RETURN '{"recorded":true}'::jsonb;
 END IF;
 RAISE EXCEPTION 'Unsupported channel action';
END; $$;
REVOKE ALL ON FUNCTION crm_messaging_control(uuid,uuid,text,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_messaging_control(uuid,uuid,text,uuid,text,text,jsonb) TO service_role;
-- The server verifies provider signatures (SMS) or the exact authorized Gmail
-- thread/from/time before invoking this service-only evidence function.
CREATE OR REPLACE FUNCTION public.crm_messaging_receive(p_location uuid,p_channel text,p_attempt uuid,p_provider_id text,p_endpoint text,p_body text,p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a crm_messaging_attempts%ROWTYPE; c crm_messaging_channels%ROWTYPE; tid uuid; eid uuid;
BEGIN
 IF p_channel NOT IN ('sms','email') OR length(p_provider_id) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location,0));
 SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel;
 IF p_status IN ('accepted','delivered','failed') THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=p_attempt AND location_id=p_location AND channel=p_channel FOR UPDATE;
  IF a.id IS NULL OR (a.provider_id IS NOT NULL AND a.provider_id<>p_provider_id)
   OR a.endpoint IS DISTINCT FROM p_endpoint OR a.status='queued' THEN RAISE EXCEPTION 'Receipt scope mismatch'; END IF;
  INSERT INTO crm_messaging_receipts VALUES(p_location,p_channel,p_provider_id,p_status,now()) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN '{"duplicate":true}'; END IF;
  -- A delayed accepted event cannot overwrite delivered/failed evidence.
  UPDATE crm_messaging_attempts SET provider_id=p_provider_id,
   status=CASE WHEN status IN ('delivered','failed') THEN status ELSE p_status END WHERE id=a.id;
  UPDATE crm_threads SET data=data||jsonb_build_object('events',COALESCE(data->'events','[]')||
    (crm_event(p_channel||' result','provider','Provider status',p_status,false)||jsonb_build_object('attempt_id',a.id))) WHERE id=a.thread_id AND location_id=p_location;
 ELSE
  IF p_status<>'received' OR length(p_body) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid inbound message'; END IF;
  IF p_channel='email' THEN
   SELECT * INTO a FROM crm_messaging_attempts WHERE id=p_attempt AND location_id=p_location AND channel=p_channel;
   IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE tenant_id=c.tenant_id AND location_id=p_location
     AND channel='email' AND provider_id=p_provider_id AND status<>'received') THEN
    RAISE EXCEPTION 'An outbound message is not a received reply'; END IF;
   IF c.mode NOT IN ('test','live') OR c.generation IS DISTINCT FROM crm_messaging_generation(p_location,p_channel)
    OR (c.mode='test' AND (c.expires_at IS NULL OR c.expires_at<=now())) OR a.generation<>c.generation OR a.created_at<c.enabled_after
    OR a.endpoint IS DISTINCT FROM p_endpoint THEN RAISE EXCEPTION 'Mailbox polling is off or reply scope changed'; END IF;
  ELSE
   SELECT * INTO a FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND endpoint=p_endpoint
    AND status NOT IN ('queued','received') ORDER BY created_at DESC LIMIT 1;
  END IF;
  IF a.id IS NULL THEN RETURN '{"ignored":true}'; END IF;
  INSERT INTO crm_messaging_receipts VALUES(p_location,p_channel,p_provider_id,'received',now()) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN '{"duplicate":true}'; END IF;
  IF p_channel='sms' AND upper(trim(p_body)) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT') THEN
   UPDATE crm_threads SET data=data||'{"hold":"STOP","consent":false,"email_consent":false}'
    WHERE location_id=p_location AND phone=p_endpoint;
  END IF;
  eid:=gen_random_uuid();
  INSERT INTO crm_messaging_attempts(id,tenant_id,location_id,channel,generation,lifecycle_revision,thread_id,actor_id,mode,endpoint,
   fingerprint,body,sender,provider_id,status)
   VALUES(eid,a.tenant_id,p_location,p_channel,a.generation,a.lifecycle_revision,a.thread_id,a.actor_id,a.mode,p_endpoint,
    md5(p_provider_id),p_body,a.sender,p_provider_id,'received');
  UPDATE crm_threads SET data=data||jsonb_build_object('revision',(data->>'revision')::int+1,
    'events',COALESCE(data->'events','[]')||(crm_event(p_channel||' inbound','contact',p_body,'received',false)||jsonb_build_object('attempt_id',eid)))
   WHERE id=a.thread_id AND location_id=p_location;
 END IF;
 RETURN '{"recorded":true}'::jsonb;
END; $$;
REVOKE ALL ON FUNCTION crm_messaging_receive(uuid,text,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_messaging_receive(uuid,text,uuid,text,text,text,text) TO service_role;
-- Legacy draft/workflow queues are never promoted into the new transport.
-- Keep calls outside this guard; signed status updates do not change attempted_at.
CREATE OR REPLACE FUNCTION public.crm_messaging_old_queue_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.purpose IS DISTINCT FROM 'call' AND NEW.attempted_at IS NOT NULL
  AND (TG_OP='INSERT' OR OLD.attempted_at IS NULL)
  THEN RAISE EXCEPTION 'Fresh intentional message review required in Conversations'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION crm_messaging_old_queue_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER crm_messaging_old_queue_guard BEFORE INSERT OR UPDATE ON crm_outbox
 FOR EACH ROW EXECUTE FUNCTION crm_messaging_old_queue_guard();
COMMIT;
