BEGIN;

-- An additive enable path: optional diagnostics remain available through the
-- existing lifecycle RPC. No prior migration or dispatch policy is rewritten.
CREATE OR REPLACE FUNCTION public.crm_messaging_onboarding_version()
RETURNS integer LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$ SELECT 1; $$;
REVOKE ALL ON FUNCTION public.crm_messaging_onboarding_version() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_onboarding_version() TO service_role;

CREATE OR REPLACE FUNCTION public.crm_messaging_enable(
 p_tenant uuid,p_actor uuid,p_role text,p_location uuid,p_channel text,p_args jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
 c crm_messaging_channels%ROWTYPE;
 previous crm_messaging_actions%ROWTYPE;
 g text; k uuid; v_sender text; policy jsonb; info jsonb;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('owner','admin','coach')
  OR p_channel IS NULL OR p_channel NOT IN ('sms','email') THEN
  RAISE EXCEPTION 'Staff permission required';
 END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object(
  'sub',p_actor,'tenant_id',p_tenant,'app_role',p_role,'role','authenticated')::text,true);
 IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
  OR NOT COALESCE(crm_can_access(p_tenant,p_location),false)
  OR NOT COALESCE(crm_suite_manager(p_location),false) THEN
  RAISE EXCEPTION 'Connection manager permission required';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location,0));
 k:=(p_args->>'key')::uuid;
 IF k IS NULL THEN RAISE EXCEPTION 'Action identity required'; END IF;
 SELECT * INTO previous FROM crm_messaging_actions
  WHERE location_id=p_location AND channel=p_channel AND id=k;
 IF FOUND THEN
  IF previous.actor_id IS DISTINCT FROM p_actor OR previous.action<>'enable'
   OR previous.fingerprint IS DISTINCT FROM md5(p_args::text) THEN
   RAISE EXCEPTION 'Action identity reused';
  END IF;
  RETURN '{"replayed":true}'::jsonb;
 END IF;
 SELECT * INTO c FROM crm_messaging_channels
  WHERE location_id=p_location AND channel=p_channel FOR UPDATE;
 IF COALESCE(c.revision,0) IS DISTINCT FROM (p_args->>'revision')::integer THEN
  RAISE EXCEPTION 'Channel changed; refresh';
 END IF;
 g:=crm_messaging_generation(p_location,p_channel);
 IF g IS NULL OR p_args->>'generation' IS DISTINCT FROM g THEN
  RAISE EXCEPTION 'Connection readiness changed';
 END IF;
 IF p_args->>'confirm_enable' IS DISTINCT FROM 'true'
  OR p_args->>'confirm_live' IS DISTINCT FROM 'true'
  OR p_args->>'confirm_charges' IS DISTINCT FROM 'true'
  OR p_args->>'confirm_consent' IS DISTINCT FROM 'true'
  OR p_args->>'confirm_restrictions' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'Review sender, consent, normal charges and provider restrictions';
 END IF;
 IF EXISTS(SELECT 1 FROM crm_messaging_attempts
  WHERE location_id=p_location AND channel=p_channel AND status IN ('attempting','unknown')) THEN
  RAISE EXCEPTION 'Reconcile uncertain attempts before enabling messaging';
 END IF;
 v_sender:=NULLIF(p_args->>'sender','');
 IF p_channel='sms' THEN
  SELECT cc.info INTO info FROM crm_channel_connections cc
   WHERE cc.location_id=p_location AND cc.tenant_id=p_tenant;
  IF v_sender IS NULL OR v_sender !~ '^\+[1-9][0-9]{7,14}$'
   OR p_args->>'confirm_dedicated' IS DISTINCT FROM 'true'
   OR p_args->>'confirm_sms_callback' IS DISTINCT FROM 'true'
   OR info->>'sms_routing_pending' IS DISTINCT FROM 'false'
   OR info->>'sms_sender' IS DISTINCT FROM v_sender
   OR NULLIF(p_args->>'number_sid','') IS NULL
   OR info->>'sms_number_sid' IS DISTINCT FROM p_args->>'number_sid'
   OR NULLIF(p_args->>'callback_url','') IS NULL
   OR info->>'sms_callback_url' IS DISTINCT FROM p_args->>'callback_url' THEN
   RAISE EXCEPTION 'Approved SMS sender and callback are required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-sender:'||v_sender,0));
  IF EXISTS(SELECT 1 FROM crm_messaging_channels mc
   WHERE mc.channel='sms' AND mc.sender=v_sender AND mc.location_id<>p_location) THEN
   RAISE EXCEPTION 'Sender belongs to another location';
  END IF;
 ELSE
  IF v_sender IS NULL OR NOT EXISTS(SELECT 1 FROM crm_google_mailboxes m
   WHERE m.location_id=p_location AND m.tenant_id=p_tenant
    AND m.info->>'mailbox'=v_sender AND m.info->>'state'='connected'
    AND m.encrypted_grant IS NOT NULL) THEN
   RAISE EXCEPTION 'Connect the facility mailbox first';
  END IF;
 END IF;
 -- Reuse a valid existing contact policy; never widen limits when enabling.
 -- Initial defaults are deliberately explicit and match the former test setup.
 policy:=COALESCE(c.policy,'{"start_hour":9,"end_hour":18,"daily_cap":3}'::jsonb);
 IF NOT COALESCE(policy ?& ARRAY['start_hour','end_hour','daily_cap'],false)
  OR (policy->>'start_hour')::int NOT BETWEEN 0 AND 23
  OR (policy->>'end_hour')::int NOT BETWEEN 1 AND 24
  OR (policy->>'end_hour')::int<=(policy->>'start_hour')::int
  OR (policy->>'daily_cap')::int<1 THEN RAISE EXCEPTION 'Invalid contact policy'; END IF;
 INSERT INTO crm_messaging_channels(location_id,tenant_id,channel,mode,generation,revision,
  expires_at,policy,sender,callback_url,number_sid)
 VALUES(p_location,p_tenant,p_channel,'live',g,COALESCE(c.revision,0)+1,NULL,
  policy,v_sender,p_args->>'callback_url',p_args->>'number_sid')
 ON CONFLICT(location_id,channel) DO UPDATE SET
  mode='live',generation=EXCLUDED.generation,revision=EXCLUDED.revision,
  resume_mode=NULL,expires_at=NULL,enabled_after=now(),evidence_after=now(),
  policy=EXCLUDED.policy,sender=EXCLUDED.sender,callback_url=EXCLUDED.callback_url,
  number_sid=EXCLUDED.number_sid,updated_at=now();
 -- Enabling never releases old queues, promotes staff contacts, or starts workflows.
 UPDATE crm_messaging_attempts SET status='failed'
  WHERE location_id=p_location AND channel=p_channel AND status='queued';
 INSERT INTO crm_messaging_actions VALUES(k,p_location,p_channel,p_actor,'enable',md5(p_args::text),now());
 RETURN '{"saved":true}'::jsonb;
END; $$;
REVOKE ALL ON FUNCTION public.crm_messaging_enable(uuid,uuid,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_enable(uuid,uuid,text,uuid,text,jsonb) TO service_role;

COMMIT;
