-- Phase 1 Custom Workflow & Bulk-Drip Engine:
-- 1. Outbound message attribution on crm_messaging_attempts (workflow_id, workflow_run_id, bulk_batch_id)
-- 2. Safe merge tokens in workflow validation ({{contact.name}}, {{contact.first_name}}, {{location.name}}, {{custom.<uuid>}}, {{custom.<key>}})
-- 3. Workflow settings: time_window (evaluated in location IANA timezone) and stop_on_response (wired into crm_messaging_receive)
-- 4. Multi-location workflow advancement (crm_suite_advance_all) and atomic pending SMS claiming
-- Additive only: preserves all existing tables, rows, and RPC signatures.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Outbound Message Attribution on crm_messaging_attempts
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_messaging_attempts
  ADD COLUMN IF NOT EXISTS workflow_id uuid REFERENCES public.crm_suite_records(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS workflow_run_id uuid REFERENCES public.crm_suite_records(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bulk_batch_id uuid REFERENCES public.crm_bulk_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS crm_messaging_attempts_loc_workflow_idx
  ON public.crm_messaging_attempts(location_id, workflow_id)
  WHERE workflow_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_messaging_attempts_loc_bulk_batch_idx
  ON public.crm_messaging_attempts(location_id, bulk_batch_id)
  WHERE bulk_batch_id IS NOT NULL;

-- Update crm_messaging_control so 'read' returns attribution metadata + names
-- and 'prepare' persists workflow_id, workflow_run_id, and bulk_batch_id.
CREATE OR REPLACE FUNCTION public.crm_messaging_control(
  p_tenant uuid,
  p_actor uuid,
  p_role text,
  p_location uuid,
  p_channel text,
  p_action text,
  p_args jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c crm_messaging_channels%ROWTYPE;
  t crm_threads%ROWTYPE;
  a crm_messaging_attempts%ROWTYPE;
  g text;
  tid uuid;
  k uuid;
  fp text;
  reason text;
  r jsonb;
  v_wf_id uuid;
  v_wf_run_id uuid;
  v_batch_id uuid;
BEGIN
  IF p_channel NOT IN ('sms','email') OR p_role NOT IN ('owner','admin','super_admin')
     OR NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
     OR NOT EXISTS(SELECT 1 FROM staff_locations WHERE user_id=p_actor AND location_id=p_location)
  THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location||':'||p_channel,0));
  g := crm_messaging_generation(p_location, p_channel);
  SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel FOR UPDATE;

  IF p_action = 'read' THEN
    tid := NULLIF(p_args->>'thread_id','')::uuid;
    IF tid IS NOT NULL THEN
      SELECT * INTO t FROM crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant;
    END IF;
    RETURN jsonb_build_object(
      'mode', COALESCE(c.mode,'off'),
      'revision', COALESCE(c.revision,0),
      'sender', c.sender,
      'expires_at', c.expires_at,
      'policy', COALESCE(c.policy,'{}'),
      'connection_current', g IS NOT NULL AND (c.location_id IS NULL OR c.generation = g),
      'recipients', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'endpoint', tr.endpoint,
          'thread_id', tr.thread_id,
          'thread_revision', (th.data->>'revision')::int
        ))
        FROM crm_messaging_test_recipients tr
        JOIN crm_threads th ON th.id = tr.thread_id
        WHERE tr.location_id=p_location AND tr.channel=p_channel AND tr.generation=c.generation
      ), '[]'::jsonb),
      'conversation', CASE WHEN t.id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', t.id,
        'revision', (t.data->>'revision')::int,
        'email', t.data->>'email',
        'email_consent', COALESCE((t.data->>'email_consent')::boolean, false),
        'timezone', t.data->>'recipient_timezone',
        'contact_kind', t.data->>'contact_kind',
        'identity_reviewed', COALESCE((t.data->>'identity_reviewed')::boolean, false)
      ) END,
      'messages', COALESCE((
        SELECT jsonb_agg(x) FROM (
          SELECT
            ma.id,
            ma.body,
            ma.subject,
            ma.status,
            ma.mode,
            ma.created_at,
            ma.provider_id,
            CASE WHEN ma.status='received' THEN 'inbound' ELSE 'outbound' END AS direction,
            ma.workflow_id,
            ma.workflow_run_id,
            ma.bulk_batch_id,
            (SELECT wf.data->>'name' FROM crm_suite_records wf WHERE wf.id = ma.workflow_id AND wf.location_id = p_location LIMIT 1) AS workflow_name,
            (SELECT bb.name FROM crm_bulk_batches bb WHERE bb.id = ma.bulk_batch_id AND bb.location_id = p_location LIMIT 1) AS bulk_batch_name
          FROM crm_messaging_attempts ma
          WHERE ma.location_id=p_location AND ma.channel=p_channel AND (tid IS NULL OR ma.thread_id=tid)
          ORDER BY ma.created_at ASC
          LIMIT 200
        ) x
      ), '[]'::jsonb),
      'attempts', COALESCE((
        SELECT jsonb_agg(x) FROM (
          SELECT id, status, thread_id, mode, created_at, workflow_id, workflow_run_id, bulk_batch_id
          FROM crm_messaging_attempts
          WHERE location_id=p_location AND channel=p_channel
          ORDER BY created_at DESC
          LIMIT 30
        ) x
      ), '[]'::jsonb),
      'test_passed', EXISTS(
        SELECT 1 FROM crm_messaging_attempts
        WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status IN ('accepted','delivered')
      ) AND EXISTS(
        SELECT 1 FROM crm_messaging_attempts
        WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status='received'
      ) AND NOT EXISTS(
        SELECT 1 FROM crm_messaging_attempts
        WHERE location_id=p_location AND channel=p_channel AND generation=g AND status IN ('attempting','unknown')
      )
    );
  END IF;

  k := (p_args->>'key')::uuid;
  fp := md5(p_action||':'||(p_args-'key')::text);
  IF p_action NOT IN ('prepare','begin','finish') THEN
    INSERT INTO crm_messaging_actions VALUES(k,p_location,p_channel,p_actor,p_action,fp) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      IF EXISTS(SELECT 1 FROM crm_messaging_actions WHERE location_id=p_location AND channel=p_channel AND id=k AND (actor_id<>p_actor OR action<>p_action OR fingerprint<>fp))
      THEN RAISE EXCEPTION 'Action identity reused'; END IF;
      RETURN '{"duplicate":true}'::jsonb;
    END IF;
  END IF;

  IF p_action = 'email_consent' THEN
    IF p_channel<>'email' OR length(trim(COALESCE(p_args->>'reason',''))) NOT BETWEEN 3 AND 240 THEN RAISE EXCEPTION 'Consent reason required'; END IF;
    tid := (p_args->>'thread_id')::uuid;
    SELECT * INTO t FROM crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant FOR UPDATE;
    IF t.id IS NULL THEN RAISE EXCEPTION 'Thread not found'; END IF;
    UPDATE crm_threads SET data=data||jsonb_build_object(
      'email', lower(trim(p_args->>'email')),
      'email_consent', COALESCE((p_args->>'consent')::boolean, false),
      'email_consent_at', now(),
      'email_consent_by', p_actor,
      'email_consent_reason', trim(p_args->>'reason'),
      'email_consent_address', lower(trim(p_args->>'email')),
      'revision', (data->>'revision')::int + 1
    ) WHERE id=tid;
    RETURN '{"saved":true}'::jsonb;
  END IF;

  IF p_action IN ('test','live','pause','resume','off') THEN
    IF p_role NOT IN ('owner','super_admin') AND NOT EXISTS(
      SELECT 1 FROM crm_operators WHERE location_id=p_location AND user_id=p_actor AND role='manager' AND revoked_at IS NULL
    ) THEN RAISE EXCEPTION 'Channel manager permission required'; END IF;
    IF c.location_id IS NOT NULL AND (p_args->>'revision')::int IS DISTINCT FROM c.revision THEN RAISE EXCEPTION 'Channel changed; refresh'; END IF;
  END IF;

  IF p_action = 'test' THEN
    IF g IS NULL THEN RAISE EXCEPTION 'Current connected account required'; END IF;
    IF c.mode = 'paused' AND c.resume_mode = 'test' THEN RAISE EXCEPTION 'Turn off paused testing and start a fresh bounded test'; END IF;
    IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND status IN ('attempting','unknown'))
    THEN RAISE EXCEPTION 'Reconcile uncertain attempts before changing test scope'; END IF;
    INSERT INTO crm_messaging_channels VALUES(
      p_location, p_tenant, p_channel, 'test', NULL, g, 1, now(), now(), now()+interval '24 hours',
      p_args->'policy', p_args->>'sender', p_args->>'callback_url', p_args->>'number_sid', now()
    ) ON CONFLICT (location_id,channel) DO UPDATE SET
      mode='test', resume_mode=NULL, generation=g, revision=crm_messaging_channels.revision+1,
      enabled_after=now(), evidence_after=now(), expires_at=now()+interval '24 hours',
      policy=EXCLUDED.policy, sender=EXCLUDED.sender, callback_url=EXCLUDED.callback_url, number_sid=EXCLUDED.number_sid, updated_at=now();
    DELETE FROM crm_messaging_test_recipients WHERE location_id=p_location AND channel=p_channel;
    FOR r IN SELECT * FROM jsonb_array_elements(p_args->'recipients') LOOP
      IF p_channel='sms' AND EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND phone=r->>'endpoint' AND COALESCE(data->>'contact_kind','')<>'staff_test')
         OR p_channel='email' AND EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND lower(data->>'email')=lower(r->>'endpoint') AND COALESCE(data->>'contact_kind','')<>'staff_test')
      THEN RAISE EXCEPTION 'Use a staff-only endpoint, not an existing customer contact'; END IF;
      SELECT id INTO tid FROM crm_threads WHERE location_id=p_location
        AND ((p_channel='sms' AND phone=r->>'endpoint') OR (p_channel='email' AND lower(data->>'email')=lower(r->>'endpoint')))
        AND data->>'contact_kind'='staff_test' LIMIT 1;
      IF tid IS NULL THEN
        INSERT INTO crm_threads(tenant_id,location_id,phone,data) VALUES(
          p_tenant, p_location,
          CASE WHEN p_channel='sms' THEN r->>'endpoint' ELSE 'staff-email:'||md5(lower(r->>'endpoint')) END,
          jsonb_build_object('parent',r->>'name','athlete','Staff test','stage','New inquiry','revision',1,'events','[]'::jsonb,
            'contact_kind','staff_test','verified',true,'identity_reviewed',true,'consent',p_channel='sms',
            'email',CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE NULL END,
            'email_consent',p_channel='email','email_consent_address',CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE NULL END,
            'recipient_timezone',r->>'timezone')
        ) RETURNING id INTO tid;
      ELSE
        UPDATE crm_threads SET data=data||jsonb_build_object(
          'recipient_timezone',r->>'timezone','verified',true,'identity_reviewed',true,
          'consent',COALESCE((data->>'consent')::boolean,false) OR p_channel='sms',
          'email_consent',COALESCE((data->>'email_consent')::boolean,false) OR p_channel='email',
          'email_consent_address',CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE data->>'email_consent_address' END
        ) WHERE id=tid;
      END IF;
      INSERT INTO crm_messaging_test_recipients VALUES(
        p_location, p_channel, tid, CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE r->>'endpoint' END, g, r->>'timezone', p_actor, now()
      );
    END LOOP;
    RETURN '{"mode":"test"}'::jsonb;
  ELSIF p_action = 'live' THEN
    IF c.location_id IS NULL OR g IS NULL OR c.generation<>g THEN RAISE EXCEPTION 'Repeat testing for current connection'; END IF;
    IF NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status IN ('accepted','delivered'))
       OR NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status='received')
       OR EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g AND status IN ('attempting','unknown'))
    THEN RAISE EXCEPTION 'Current provider test and reply evidence required'; END IF;
    UPDATE crm_messaging_channels SET mode='live', resume_mode=NULL, revision=revision+1, enabled_after=now(), expires_at=NULL,
      policy=p_args->'policy', updated_at=now() WHERE location_id=p_location AND channel=p_channel;
    RETURN '{"mode":"live"}'::jsonb;
  ELSIF p_action IN ('pause','resume','off') THEN
    IF c.location_id IS NULL THEN RAISE EXCEPTION 'Channel not configured'; END IF;
    IF p_action='resume' AND (c.mode<>'paused' OR g IS NULL OR c.generation<>g OR (c.resume_mode='test' AND (c.expires_at IS NULL OR c.expires_at<=now())))
    THEN RAISE EXCEPTION 'Channel cannot resume without current connection'; END IF;
    UPDATE crm_messaging_channels SET
      mode = CASE WHEN p_action='pause' THEN 'paused' WHEN p_action='off' THEN 'off' ELSE c.resume_mode END,
      resume_mode = CASE WHEN p_action='pause' AND c.mode IN ('test','live') THEN c.mode ELSE NULL END,
      revision=revision+1, enabled_after=CASE WHEN p_action='resume' THEN now() ELSE enabled_after END, updated_at=now()
    WHERE location_id=p_location AND channel=p_channel;
    UPDATE crm_messaging_attempts SET status='failed' WHERE location_id=p_location AND channel=p_channel AND status='queued';
    RETURN jsonb_build_object('mode', p_action);
  ELSIF p_action = 'prepare' THEN
    SELECT * INTO a FROM crm_messaging_attempts WHERE id=k;
    IF FOUND THEN
      IF a.location_id<>p_location OR a.channel<>p_channel OR a.actor_id<>p_actor OR a.fingerprint<>p_args->>'fingerprint'
      THEN RAISE EXCEPTION 'Send identity reused'; END IF;
      RETURN to_jsonb(a);
    END IF;
    tid := (p_args->>'thread_id')::uuid;
    SELECT * INTO t FROM crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant;
    endpoint := CASE WHEN p_channel='sms' THEN t.phone ELSE lower(t.data->>'email') END;
    reason := crm_messaging_policy_reason(p_location, p_channel, tid, endpoint);
    IF reason IS NOT NULL THEN RAISE EXCEPTION '%', reason; END IF;
    IF (t.data->>'revision')::int IS DISTINCT FROM (p_args->>'thread_revision')::int THEN RAISE EXCEPTION 'Conversation changed'; END IF;
    IF p_args->>'text' IS NULL OR length(trim(p_args->>'text')) NOT BETWEEN 1 AND (CASE WHEN p_channel='sms' THEN 1600 ELSE 4000 END) THEN
      RAISE EXCEPTION 'Message length invalid';
    END IF;
    v_wf_id := NULLIF(trim(COALESCE(p_args->>'workflow_id','')), '')::uuid;
    v_wf_run_id := NULLIF(trim(COALESCE(p_args->>'workflow_run_id','')), '')::uuid;
    v_batch_id := NULLIF(trim(COALESCE(p_args->>'bulk_batch_id','')), '')::uuid;
    INSERT INTO crm_messaging_attempts(
      id, tenant_id, location_id, channel, generation, lifecycle_revision, thread_id, actor_id, mode, endpoint,
      fingerprint, body, subject, rfc_message_id, sender, callback_url, status,
      workflow_id, workflow_run_id, bulk_batch_id
    ) VALUES (
      k, p_tenant, p_location, p_channel, c.generation, c.revision, tid, p_actor, c.mode, endpoint,
      p_args->>'fingerprint', p_args->>'text', left(p_args->>'subject',200), p_args->>'rfc_message_id',
      c.sender, c.callback_url, 'queued',
      v_wf_id, v_wf_run_id, v_batch_id
    ) RETURNING * INTO a;
    RETURN to_jsonb(a);
  ELSIF p_action = 'begin' THEN
    SELECT * INTO a FROM crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel AND actor_id=p_actor FOR UPDATE;
    IF a.id IS NULL OR a.status<>'queued' OR a.lifecycle_revision<>c.revision OR a.generation IS DISTINCT FROM g
       OR a.created_at<c.enabled_after THEN RAISE EXCEPTION 'Send requires fresh review'; END IF;
    reason := crm_messaging_policy_reason(p_location, p_channel, a.thread_id, a.endpoint);
    IF reason IS NOT NULL THEN RAISE EXCEPTION '%', reason; END IF;
    UPDATE crm_messaging_attempts SET status='attempting', attempted_at=now() WHERE id=k RETURNING * INTO a;
    UPDATE crm_threads SET data=data||jsonb_build_object(
      'sms_draft', '',
      'revision', (data->>'revision')::int + 1,
      'events', COALESCE(data->'events','[]') || (
        crm_event(p_channel||' outbound','staff',a.body,'attempting; not delivered',false)
        || jsonb_build_object('attempt_id', a.id)
      )
    ) WHERE id=a.thread_id AND location_id=p_location;
    RETURN to_jsonb(a) || jsonb_build_object('sender', c.sender, 'callback_url', c.callback_url, 'number_sid', c.number_sid);
  ELSIF p_action = 'finish' THEN
    SELECT * INTO a FROM crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel FOR UPDATE;
    IF a.actor_id IS DISTINCT FROM p_actor AND NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Channel manager reconciliation required'; END IF;
    IF a.id IS NULL OR a.status NOT IN ('attempting','unknown') THEN RETURN '{"preserved":true}'::jsonb; END IF;
    IF p_args->>'status' NOT IN ('accepted','failed','unknown') THEN RAISE EXCEPTION 'Invalid provider result'; END IF;
    UPDATE crm_messaging_attempts SET status=p_args->>'status', provider_id=p_args->>'provider_id', provider_thread=p_args->>'provider_thread' WHERE id=k;
    UPDATE crm_threads SET data=data||jsonb_build_object(
      'events', COALESCE(data->'events','[]') || crm_event(p_channel||' result','provider','Message status',p_args->>'status',false)
    ) WHERE id=a.thread_id AND location_id=p_location;
    RETURN '{"recorded":true}'::jsonb;
  END IF;

  RAISE EXCEPTION 'Unsupported channel action';
END;
$$;
REVOKE ALL ON FUNCTION public.crm_messaging_control(uuid,uuid,text,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_control(uuid,uuid,text,uuid,text,text,jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Merge Token Validation for Workflows
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_suite_validate_tokens(p_text text, p_location uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stripped text;
  v_match text[];
  v_ref text;
  v_custom_ref text;
BEGIN
  IF p_text IS NULL THEN RETURN; END IF;
  IF p_text ~ '\[[^]]*\]' THEN
    RAISE EXCEPTION 'Bracket placeholders are not allowed; use safe merge tokens';
  END IF;

  -- Strip every well-formed {{...}} token (containing no nested braces) and verify no stray braces remain.
  v_stripped := regexp_replace(p_text, '\{\{[^{}]+\}\}', '', 'g');
  IF v_stripped ~ '\{\{|\}\}' THEN
    RAISE EXCEPTION 'Malformed, unclosed, or nested merge token';
  END IF;

  FOR v_match IN SELECT regexp_matches(p_text, '\{\{([^{}]+)\}\}', 'g') LOOP
    v_ref := trim(v_match[1]);
    IF v_ref IN ('contact.name', 'contact.first_name', 'location.name') THEN
      CONTINUE;
    ELSIF v_ref LIKE 'custom.%' THEN
      v_custom_ref := substr(v_ref, 8);
      IF v_custom_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        IF p_location IS NOT NULL AND to_regclass('public.crm_custom_catalog') IS NOT NULL THEN
          IF NOT EXISTS (
            SELECT 1 FROM public.crm_custom_catalog
            WHERE location_id = p_location
              AND kind = 'definition'
              AND id = v_custom_ref::uuid
              AND NOT COALESCE((data->>'archived')::boolean, false)
          ) THEN
            RAISE EXCEPTION 'Unknown or archived custom field reference: %', v_ref;
          END IF;
        END IF;
      ELSIF v_custom_ref ~ '^[a-z][a-z0-9_]{0,63}$' THEN
        IF p_location IS NOT NULL AND to_regclass('public.crm_custom_catalog') IS NOT NULL THEN
          IF NOT EXISTS (
            SELECT 1 FROM public.crm_custom_catalog
            WHERE location_id = p_location
              AND kind = 'definition'
              AND data->>'key' = v_custom_ref
              AND NOT COALESCE((data->>'archived')::boolean, false)
          ) THEN
            RAISE EXCEPTION 'Unknown or archived custom field key: %', v_ref;
          END IF;
        END IF;
      ELSE
        RAISE EXCEPTION 'Invalid custom merge token: %', v_ref;
      END IF;
    ELSE
      RAISE EXCEPTION 'Unknown merge token: %', v_ref;
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_suite_validate_tokens(text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.crm_suite_validate(p_steps jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE s jsonb; target text;
BEGIN
  IF jsonb_typeof(p_steps)<>'array' OR jsonb_array_length(p_steps) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'A workflow requires 1–40 steps'; END IF;
  IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_steps) x)<>jsonb_array_length(p_steps) THEN
    RAISE EXCEPTION 'Every step requires a unique identifier'; END IF;
  FOR s IN SELECT * FROM jsonb_array_elements(p_steps) LOOP
    IF COALESCE(s->>'id','')!~'^[a-zA-Z0-9_-]{1,60}$' OR COALESCE(s->>'type','') NOT IN
       ('wait','branch','reply_or_timeout','task','tag','draft','sms','exit') THEN
      RAISE EXCEPTION 'Unsupported step or channel'; END IF;
    IF s->>'type' IN ('wait','reply_or_timeout') AND COALESCE((s->>'minutes')::int,0) NOT BETWEEN 1 AND 43200 THEN
      RAISE EXCEPTION 'Wait must be 1–43200 minutes'; END IF;
    IF s->>'type' IN ('task','draft','sms') THEN
      IF COALESCE(length(trim(s->>'text')),0) NOT BETWEEN 1 AND 1600 THEN
        RAISE EXCEPTION 'Nonblank step wording required'; END IF;
      PERFORM public.crm_suite_validate_tokens(s->>'text', NULL);
    END IF;
    IF s->>'type'='branch' AND (COALESCE(s->>'field','') NOT IN ('stage','consent','verified','hold') OR
       NOT (s ? 'yes' AND s ? 'no' AND s ? 'unknown')) THEN
      RAISE EXCEPTION 'Branch requires field, yes, no and unknown paths'; END IF;
    IF s->>'type'='reply_or_timeout' AND NOT(s?'yes' AND s?'no') THEN
      RAISE EXCEPTION 'Reply-or-timeout requires reply and timeout targets'; END IF;
    FOR target IN SELECT value FROM jsonb_each_text(s) WHERE key IN ('yes','no','unknown','next') LOOP
      IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id'=target) THEN
        RAISE EXCEPTION 'Branch target not found'; END IF;
    END LOOP;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_suite_validate(jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.crm_suite_validate_location(p_steps jsonb, p_location uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE s jsonb;
BEGIN
  PERFORM public.crm_suite_validate(p_steps);
  FOR s IN SELECT * FROM jsonb_array_elements(p_steps) LOOP
    IF s->>'type' IN ('task','draft','sms') THEN
      PERFORM public.crm_suite_validate_tokens(s->>'text', p_location);
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_suite_validate_location(jsonb,uuid) FROM PUBLIC,anon,authenticated;

-- ---------------------------------------------------------------------------
-- 3. Workflow Time Window Calculation & Validation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_workflow_validate_time_window(p_window jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_enabled boolean;
  v_start text;
  v_end text;
  v_days jsonb;
  v_day int;
  v_clean_days int[] := '{}';
BEGIN
  IF p_window IS NULL OR p_window = 'null'::jsonb THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_window) <> 'object' THEN
    RAISE EXCEPTION 'time_window must be an object';
  END IF;
  v_enabled := COALESCE((p_window->>'enabled')::boolean, false);
  v_start := COALESCE(p_window->>'start_time', '09:00');
  v_end := COALESCE(p_window->>'end_time', '17:00');
  v_days := COALESCE(p_window->'days', '[1,2,3,4,5]'::jsonb);
  IF v_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR v_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'time_window start_time and end_time must use HH:MM 24-hour format';
  END IF;
  IF v_enabled AND v_start::time >= v_end::time THEN
    RAISE EXCEPTION 'time_window start_time must be before end_time';
  END IF;
  IF jsonb_typeof(v_days) <> 'array' THEN
    RAISE EXCEPTION 'time_window days must be an array of integers 0-6';
  END IF;
  FOR v_day IN SELECT DISTINCT (value#>>'{}')::int FROM jsonb_array_elements(v_days) ORDER BY 1 LOOP
    IF v_day < 0 OR v_day > 6 THEN
      RAISE EXCEPTION 'time_window days must be between 0 (Sun) and 6 (Sat)';
    END IF;
    v_clean_days := array_append(v_clean_days, v_day);
  END LOOP;
  IF v_enabled AND COALESCE(array_length(v_clean_days, 1), 0) = 0 THEN
    RAISE EXCEPTION 'time_window requires at least one enabled day';
  END IF;
  RETURN jsonb_build_object(
    'enabled', v_enabled,
    'start_time', v_start,
    'end_time', v_end,
    'days', to_jsonb(v_clean_days)
  );
END;
$$;

-- Returns NULL when p_now is inside the workflow's time_window (or window is disabled).
-- Otherwise returns the next valid window start timestamp in UTC for the given IANA timezone.
CREATE OR REPLACE FUNCTION public.crm_workflow_next_window_start(
  p_now timestamptz,
  p_tz text,
  p_window jsonb
) RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tz text := COALESCE(NULLIF(trim(COALESCE(p_tz, '')), ''), 'America/Chicago');
  v_local timestamp;
  v_time time;
  v_dow int;
  v_start time;
  v_end time;
  v_days int[];
  v_offset int;
  v_cand_date date;
  v_cand_dow int;
BEGIN
  IF p_window IS NULL OR p_window = 'null'::jsonb OR NOT COALESCE((p_window->>'enabled')::boolean, false) THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
    v_tz := 'America/Chicago';
  END IF;

  v_start := (p_window->>'start_time')::time;
  v_end := (p_window->>'end_time')::time;
  SELECT COALESCE(array_agg((value#>>'{}')::int), '{}'::int[])
    INTO v_days
    FROM jsonb_array_elements(COALESCE(p_window->'days', '[]'::jsonb));

  IF COALESCE(array_length(v_days, 1), 0) = 0 OR v_start >= v_end THEN
    RETURN NULL;
  END IF;

  v_local := p_now AT TIME ZONE v_tz;
  v_time := v_local::time;
  v_dow := EXTRACT(DOW FROM v_local)::int;

  IF v_dow = ANY(v_days) AND v_time >= v_start AND v_time < v_end THEN
    RETURN NULL;
  END IF;

  FOR v_offset IN 0..7 LOOP
    v_cand_date := v_local::date + v_offset;
    v_cand_dow := EXTRACT(DOW FROM v_cand_date)::int;
    IF v_cand_dow = ANY(v_days) AND (v_offset > 0 OR v_time < v_start) THEN
      RETURN ((v_cand_date + v_start) AT TIME ZONE v_tz);
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Update crm_suite_advance + Multi-location crm_suite_advance_all + Claiming
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_suite_advance(p_location uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
<<advance>>
DECLARE
  r crm_suite_records%ROWTYPE;
  w crm_suite_records%ROWTYPE;
  t crm_threads%ROWTYPE;
  d jsonb;
  steps jsonb;
  s jsonb;
  visits jsonb;
  cursor int;
  n int;
  target text;
  result text;
  reason text;
  v_tz text;
  v_next_window timestamptz;
BEGIN
  SELECT COALESCE(NULLIF(trim(cl.timezone), ''), NULLIF(trim(l.timezone), ''), 'America/Chicago')
    INTO v_tz
    FROM crm_locations cl
    LEFT JOIN locations l ON l.id = cl.location_id
   WHERE cl.location_id = p_location;
  v_tz := COALESCE(v_tz, 'America/Chicago');

  FOR r IN
    SELECT * FROM crm_suite_records
    WHERE location_id = p_location
      AND kind = 'run'
      AND data->>'status' IN ('active', 'waiting')
      AND COALESCE((data->>'next_run_at')::timestamptz, (data->>'next_at')::timestamptz) <= now()
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 100
  LOOP
    SELECT * INTO t FROM crm_threads WHERE id = (r.data->>'thread_id')::uuid AND location_id = p_location FOR UPDATE;
    SELECT * INTO w FROM crm_suite_records WHERE id = (r.data->>'workflow_id')::uuid AND location_id = p_location AND kind = 'workflow';
    d := r.data;
    steps := d->'snapshot'->'published_steps';
    cursor := (d->>'cursor')::int;
    reason := NULL;

    IF t.id IS NULL OR w.id IS NULL THEN
      reason := 'Missing authoritative thread/workflow';
    ELSIF t.data->>'hold' = 'STOP' THEN
      reason := 'STOP';
    ELSIF t.data->>'hold' IS NOT NULL THEN
      reason := 'Human/identity hold';
    ELSIF COALESCE((w.data->>'pause_outbound')::boolean, true) THEN
      CONTINUE;
    ELSIF t.data->'booking'->>'status' = 'confirmed'
      AND (d->'snapshot'->>'trigger') NOT IN ('booking','attendance','enrollment')
      AND (d->>'entry_booking_id') IS DISTINCT FROM (t.data->'booking'->>'id') THEN
      reason := 'Authoritative booking goal';
    END IF;

    IF reason IS NOT NULL THEN
      d := d || jsonb_build_object(
        'status', CASE WHEN reason = 'Authoritative booking goal' THEN 'exited' ELSE 'held' END,
        'reason', reason
      );
      UPDATE crm_outbox SET status = 'suppressed', reason = advance.reason
      WHERE location_id = p_location AND logical_key LIKE 'run:' || r.id || ':%' AND status IN ('queued','held');
    ELSE
      FOR n IN 1..16 LOOP
        s := steps->cursor;
        IF s IS NULL THEN
          d := d || '{"status":"exited","reason":"End of pinned version"}'::jsonb;
          EXIT;
        END IF;

        -- Enforce workflow time_window before outbound SMS steps (do not increment visits or fail).
        IF s->>'type' = 'sms' THEN
          v_next_window := public.crm_workflow_next_window_start(now(), v_tz, d->'snapshot'->'time_window');
          IF v_next_window IS NOT NULL THEN
            d := d || jsonb_build_object(
              'status', 'waiting',
              'next_at', v_next_window,
              'next_run_at', v_next_window,
              'reason', 'Deferred outside workflow time window (' || v_tz || ')'
            );
            d := jsonb_set(
              d,
              '{history}',
              COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'type', 'sms',
                  'result', 'Deferred outside time_window until ' || to_char(v_next_window AT TIME ZONE v_tz, 'YYYY-MM-DD HH24:MI') || ' ' || v_tz,
                  'at', now()
                )
              )
            );
            EXIT;
          END IF;
        END IF;

        visits := COALESCE(d->'visits', '{}'::jsonb);
        result := '';
        target := NULL;
        IF COALESCE((visits->>(s->>'id'))::int, 0) >= 3 THEN
          d := d || '{"status":"held","reason":"Bounded loop limit: staff review"}'::jsonb;
          EXIT;
        END IF;
        visits := jsonb_set(visits, ARRAY[s->>'id'], to_jsonb(COALESCE((visits->>(s->>'id'))::int, 0) + 1));
        d := jsonb_set(d, '{visits}', visits);

        CASE s->>'type'
        WHEN 'exit' THEN
          d := d || '{"status":"exited","reason":"Goal/exit step"}'::jsonb;
          result := 'Exited';
        WHEN 'wait','reply_or_timeout' THEN
          IF d->>'waiting_step' IS DISTINCT FROM s->>'id' THEN
            d := d || jsonb_build_object(
              'status', 'waiting',
              'waiting_step', s->>'id',
              'wait_started', now(),
              'next_at', now() + make_interval(mins => (s->>'minutes')::int),
              'next_run_at', now() + make_interval(mins => (s->>'minutes')::int)
            );
            result := 'Waiting from first execution; no backdated catch-up';
          ELSE
            IF s->>'type' = 'reply_or_timeout' THEN
              IF EXISTS (
                SELECT 1 FROM jsonb_array_elements(t.data->'events') e
                WHERE e->>'author' IN ('parent', 'contact')
                  AND (e->>'at')::timestamptz > (d->>'wait_started')::timestamptz
              ) THEN
                target := s->>'yes'; result := 'Parent replied';
              ELSE
                target := s->>'no'; result := 'Timeout elapsed';
              END IF;
            END IF;
            d := (d - 'waiting_step') || '{"status":"active"}'::jsonb;
          END IF;
        WHEN 'branch' THEN
          result := CASE WHEN s->>'field' = 'verified' THEN 'guardian_verified' ELSE s->>'field' END;
          IF NOT (t.data ? result) OR t.data->result = 'null'::jsonb THEN
            target := s->>'unknown'; result := 'Unknown path';
          ELSIF t.data->>result = s->>'equals' THEN
            target := s->>'yes'; result := 'Matched path';
          ELSE
            target := s->>'no'; result := 'Not matched path';
          END IF;
        WHEN 'task' THEN
          PERFORM crm_execute(p_location, jsonb_build_object(
            'kind', 'callback', 'key', 'run:' || r.id || ':' || cursor,
            'thread_id', t.id, 'revision', (t.data->>'revision')::int, 'text', s->>'text'
          ));
          result := 'One durable staff callback; human hold set';
        WHEN 'tag' THEN
          IF NOT EXISTS (
            SELECT 1 FROM crm_suite_records
            WHERE id = (s->>'tag_id')::uuid AND location_id = p_location
              AND kind = 'tag' AND NOT COALESCE((data->>'archived')::boolean, false)
              AND data->>'entity' = 'opportunity'
          ) THEN
            d := d || '{"status":"held","reason":"Active opportunity tag required"}'::jsonb;
            EXIT;
          END IF;
          PERFORM crm_suite_record(
            p_location, 'tagging', (s->>'tag_id') || ':' || t.id,
            jsonb_build_object('tag_id', s->>'tag_id', 'entity_type', 'opportunity', 'entity_id', t.id, 'thread_id', t.id, 'reason', 'Pinned workflow step')
          );
          result := 'Opportunity tag applied';
        WHEN 'draft','sms' THEN
          IF EXISTS (
            SELECT 1 FROM crm_outbox
            WHERE location_id = p_location AND logical_key = 'run:' || r.id || ':' || cursor AND status = 'unknown'
          ) THEN
            d := d || '{"status":"held","reason":"Provider outcome unknown; never automatically resend"}'::jsonb;
            EXIT;
          END IF;
          IF s->>'type' = 'sms'
            AND d->'snapshot'->>'authority' = 'delegated'
            AND COALESCE((d->'snapshot'->>'approved_sms')::boolean, false)
          THEN
            -- Queue for fail-closed token resolution + attributed live dispatch via crm_messaging_attempts.
            d := d || jsonb_build_object(
              'status', 'pending_sms',
              'pending_sms', jsonb_build_object(
                'step_id', s->>'id',
                'cursor', cursor,
                'text', s->>'text',
                'attempt_key', gen_random_uuid(),
                'queued_at', now()
              ),
              'next_at', now() + interval '1 minute',
              'next_run_at', now() + interval '1 minute'
            );
            result := 'Queued for merge-token resolution and SMS dispatch';
            d := jsonb_set(d, '{history}', COALESCE(d->'history','[]'::jsonb) || jsonb_build_array(
              jsonb_build_object('id', s->>'id', 'type', s->>'type', 'result', result, 'at', now())
            ));
            EXIT;
          ELSE
            IF COALESCE(t.data->>'sms_draft', '') <> '' THEN
              PERFORM crm_suite_record(
                p_location, 'assistant_draft', r.id || ':' || cursor,
                jsonb_build_object('thread_id', t.id, 'text', s->>'text', 'version', d->'version', 'reason', 'Preserved existing human draft')
              );
              result := 'Suggestion saved separately; human draft preserved';
            ELSE
              PERFORM crm_execute(p_location, jsonb_build_object(
                'kind', 'save_sms', 'key', 'run:' || r.id || ':' || cursor,
                'thread_id', t.id, 'revision', (t.data->>'revision')::int, 'text', s->>'text'
              ));
              result := 'Editable draft only; no outreach';
            END IF;
          END IF;
          d := d || jsonb_build_object('next_at', now() + interval '1 minute', 'next_run_at', now() + interval '1 minute');
        ELSE
          d := d || '{"status":"held","reason":"Unsupported node"}'::jsonb;
          result := 'Unsupported';
        END CASE;

        d := jsonb_set(d, '{history}', COALESCE(d->'history','[]'::jsonb) || jsonb_build_array(
          jsonb_build_object('id', s->>'id', 'type', s->>'type', 'result', result, 'at', now())
        ));
        IF d->>'status' IN ('held','exited','pending_sms') OR d->>'waiting_step' = s->>'id' THEN EXIT; END IF;
        IF target IS NOT NULL THEN
          SELECT ordinality::int - 1 INTO cursor FROM jsonb_array_elements(steps) WITH ORDINALITY x WHERE value->>'id' = target;
        ELSIF s ? 'next' THEN
          SELECT ordinality::int - 1 INTO cursor FROM jsonb_array_elements(steps) WITH ORDINALITY WHERE value->>'id' = s->>'next';
        ELSE
          cursor := cursor + 1;
        END IF;
        d := jsonb_set(d, '{cursor}', to_jsonb(cursor));
        SELECT * INTO t FROM crm_threads WHERE id = t.id;
        IF s->>'type' IN ('draft','sms','task') THEN EXIT; END IF;
      END LOOP;
    END IF;

    UPDATE crm_suite_records SET data = d, updated_at = now() WHERE id = r.id;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_suite_advance(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_advance(uuid) TO service_role;

-- Advance due runs across ALL active locations (or a single location when p_location is given).
CREATE OR REPLACE FUNCTION public.crm_suite_advance_all(p_location uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_loc uuid;
  v_locations_processed int := 0;
  v_pending_sms int := 0;
BEGIN
  FOR v_loc IN
    SELECT DISTINCT r.location_id
    FROM public.crm_suite_records r
    WHERE r.kind = 'run'
      AND r.data->>'status' IN ('active', 'waiting')
      AND COALESCE((r.data->>'next_run_at')::timestamptz, (r.data->>'next_at')::timestamptz) <= now()
      AND (p_location IS NULL OR r.location_id = p_location)
  LOOP
    PERFORM public.crm_suite_advance(v_loc);
    v_locations_processed := v_locations_processed + 1;
  END LOOP;

  SELECT count(*)::int INTO v_pending_sms
  FROM public.crm_suite_records r
  WHERE r.kind = 'run'
    AND r.data->>'status' = 'pending_sms'
    AND (p_location IS NULL OR r.location_id = p_location);

  RETURN jsonb_build_object(
    'locations_processed', v_locations_processed,
    'pending_sms_count', v_pending_sms
  );
END;
$$;
REVOKE ALL ON FUNCTION public.crm_suite_advance_all(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_advance_all(uuid) TO service_role;

-- Atomically claim pending_sms workflow runs across all locations (or one location) with SKIP LOCKED.
CREATE OR REPLACE FUNCTION public.crm_workflow_claim_pending_sms(
  p_location uuid DEFAULT NULL,
  p_limit int DEFAULT 20,
  p_worker_id text DEFAULT 'workflow-worker'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit int := GREATEST(1, LEAST(COALESCE(p_limit, 20), 50));
  v_claimed jsonb := '[]'::jsonb;
BEGIN
  WITH due AS (
    SELECT r.id
    FROM public.crm_suite_records r
    WHERE r.kind = 'run'
      AND r.data->>'status' = 'pending_sms'
      AND (p_location IS NULL OR r.location_id = p_location)
    ORDER BY r.updated_at ASC
    LIMIT v_limit
    FOR UPDATE OF r SKIP LOCKED
  ),
  marked AS (
    UPDATE public.crm_suite_records r
    SET data = r.data || jsonb_build_object(
          'status', 'dispatching_sms',
          'claimed_by', left(COALESCE(p_worker_id, 'workflow-worker'), 80),
          'claimed_at', now()
        ),
        updated_at = now()
    FROM due
    WHERE r.id = due.id
    RETURNING r.*
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'run_id', m.id,
    'tenant_id', m.tenant_id,
    'location_id', m.location_id,
    'workflow_id', (m.data->>'workflow_id')::uuid,
    'workflow_name', COALESCE(m.data->'snapshot'->>'name', 'Workflow'),
    'thread_id', (m.data->>'thread_id')::uuid,
    'cursor', (m.data->>'cursor')::int,
    'step_id', m.data->'pending_sms'->>'step_id',
    'text', m.data->'pending_sms'->>'text',
    'attempt_key', m.data->'pending_sms'->>'attempt_key',
    'actor_id', COALESCE(
      NULLIF(m.data->'snapshot'->>'published_by', '')::uuid,
      (SELECT sl.user_id FROM staff_locations sl WHERE sl.location_id = m.location_id LIMIT 1)
    ),
    'contact_id', CASE
      WHEN th.family_id IS NOT NULL THEN 'family:' || th.family_id::text
      ELSE 'thread:' || th.id::text
    END,
    'contact_name', COALESCE(NULLIF(th.data->>'parent', ''), 'Contact'),
    'thread_revision', COALESCE((th.data->>'revision')::int, 1),
    'location_name', COALESCE(l.name, 'Location'),
    'location_timezone', COALESCE(NULLIF(trim(cl.timezone), ''), NULLIF(trim(l.timezone), ''), 'America/Chicago')
  )), '[]'::jsonb)
  INTO v_claimed
  FROM marked m
  JOIN public.crm_threads th ON th.id = (m.data->>'thread_id')::uuid AND th.location_id = m.location_id
  LEFT JOIN public.crm_locations cl ON cl.location_id = m.location_id
  LEFT JOIN public.locations l ON l.id = m.location_id;

  RETURN v_claimed;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_workflow_claim_pending_sms(uuid,int,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_claim_pending_sms(uuid,int,text) TO service_role;

-- Finalize a claimed workflow SMS dispatch (advance cursor on success, or fail closed with audit log).
CREATE OR REPLACE FUNCTION public.crm_workflow_finish_sms(
  p_run_id uuid,
  p_ok boolean,
  p_reason text DEFAULT NULL,
  p_rendered_body text DEFAULT NULL,
  p_attempt_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r crm_suite_records%ROWTYPE;
  d jsonb;
  steps jsonb;
  s jsonb;
  cursor int;
  next_cursor int;
BEGIN
  SELECT * INTO r FROM public.crm_suite_records WHERE id = p_run_id AND kind = 'run' FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Workflow run not found'; END IF;
  d := r.data;
  steps := d->'snapshot'->'published_steps';
  cursor := COALESCE((d->>'cursor')::int, 0);
  s := steps->cursor;

  IF p_ok THEN
    IF s ? 'next' THEN
      SELECT ordinality::int - 1 INTO next_cursor FROM jsonb_array_elements(steps) WITH ORDINALITY WHERE value->>'id' = s->>'next';
    ELSE
      next_cursor := cursor + 1;
    END IF;
    d := (d - 'pending_sms' - 'claimed_by' - 'claimed_at') || jsonb_build_object(
      'status', 'active',
      'cursor', next_cursor,
      'next_at', now() + interval '1 minute',
      'next_run_at', now() + interval '1 minute',
      'reason', COALESCE(p_reason, 'SMS sent')
    );
    d := jsonb_set(d, '{history}', COALESCE(d->'history','[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'id', COALESCE(s->>'id', ''),
        'type', 'sms',
        'status', 'sent',
        'attempt_id', p_attempt_id,
        'result', COALESCE(p_reason, 'SMS dispatched'),
        'at', now()
      )
    ));
  ELSE
    d := (d - 'pending_sms' - 'claimed_by' - 'claimed_at') || jsonb_build_object(
      'status', 'failed',
      'reason', COALESCE(p_reason, 'Workflow SMS failed')
    );
    d := jsonb_set(d, '{history}', COALESCE(d->'history','[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'id', COALESCE(s->>'id', ''),
        'type', 'sms',
        'status', 'failed',
        'result', COALESCE(p_reason, 'Workflow SMS failed'),
        'at', now()
      )
    ));
    INSERT INTO public.crm_suite_records(tenant_id, location_id, kind, external_key, data)
    VALUES (
      r.tenant_id,
      r.location_id,
      'audit',
      'sms_failed:' || r.id || ':' || cursor || ':' || extract(epoch from now())::bigint,
      jsonb_build_object(
        'kind', 'workflow_sms_failed',
        'workflow_id', d->>'workflow_id',
        'run_id', r.id,
        'thread_id', d->>'thread_id',
        'step_id', COALESCE(s->>'id', ''),
        'reason', COALESCE(p_reason, 'Workflow SMS failed')
      )
    ) ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.crm_suite_records SET data = d, updated_at = now() WHERE id = r.id;
  RETURN jsonb_build_object('run_id', r.id, 'status', d->>'status');
END;
$$;
REVOKE ALL ON FUNCTION public.crm_workflow_finish_sms(uuid,boolean,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_finish_sms(uuid,boolean,text,text,uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Update crm_messaging_receive: stop_on_response for inbound SMS
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_messaging_receive(
  p_location uuid,
  p_channel text,
  p_attempt uuid,
  p_provider_id text,
  p_endpoint text,
  p_body text,
  p_status text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  a crm_messaging_attempts%ROWTYPE;
  c crm_messaging_channels%ROWTYPE;
  eid uuid;
  v_run crm_suite_records%ROWTYPE;
  v_stopped int := 0;
BEGIN
  IF p_channel NOT IN ('sms','email') OR length(p_provider_id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid evidence';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location,0));
  SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel;

  IF p_status IN ('accepted','delivered','failed') THEN
    SELECT * INTO a FROM crm_messaging_attempts WHERE id=p_attempt AND location_id=p_location AND channel=p_channel FOR UPDATE;
    IF a.id IS NULL OR (a.provider_id IS NOT NULL AND a.provider_id<>p_provider_id)
       OR a.endpoint IS DISTINCT FROM p_endpoint OR a.status='queued' THEN
      RAISE EXCEPTION 'Receipt scope mismatch';
    END IF;
    INSERT INTO crm_messaging_receipts VALUES(p_location,p_channel,p_provider_id,p_status,now()) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN '{"duplicate":true}'::jsonb; END IF;
    UPDATE crm_messaging_attempts SET provider_id=p_provider_id,
      status=CASE WHEN status IN ('delivered','failed') THEN status ELSE p_status END
    WHERE id=a.id;
    UPDATE crm_threads SET data=data||jsonb_build_object(
      'events', COALESCE(data->'events','[]') || (
        crm_event(p_channel||' result','provider','Provider status',p_status,false)
        || jsonb_build_object('attempt_id', a.id)
      )
    ) WHERE id=a.thread_id AND location_id=p_location;
  ELSE
    IF p_status<>'received' OR length(p_body) NOT BETWEEN 1 AND 4000 THEN
      RAISE EXCEPTION 'Invalid inbound message';
    END IF;
    IF p_channel='email' THEN
      SELECT * INTO a FROM crm_messaging_attempts WHERE id=p_attempt AND location_id=p_location AND channel=p_channel;
      IF EXISTS(
        SELECT 1 FROM crm_messaging_attempts
        WHERE tenant_id=c.tenant_id AND location_id=p_location AND channel='email'
          AND provider_id=p_provider_id AND status<>'received'
      ) THEN RAISE EXCEPTION 'An outbound message is not a received reply'; END IF;
      IF c.mode NOT IN ('test','live') OR c.generation IS DISTINCT FROM crm_messaging_generation(p_location,p_channel)
         OR (c.mode='test' AND (c.expires_at IS NULL OR c.expires_at<=now()))
         OR a.generation<>c.generation OR a.created_at<c.enabled_after
         OR a.endpoint IS DISTINCT FROM p_endpoint THEN
        RAISE EXCEPTION 'Mailbox polling is off or reply scope changed';
      END IF;
    ELSE
      SELECT * INTO a FROM crm_messaging_attempts
      WHERE location_id=p_location AND channel=p_channel AND endpoint=p_endpoint
        AND status NOT IN ('queued','received')
      ORDER BY created_at DESC LIMIT 1;
    END IF;

    IF a.id IS NULL THEN RETURN '{"ignored":true}'::jsonb; END IF;

    INSERT INTO crm_messaging_receipts VALUES(p_location,p_channel,p_provider_id,'received',now()) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN '{"duplicate":true}'::jsonb; END IF;

    IF p_channel='sms' AND upper(trim(p_body)) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT') THEN
      UPDATE crm_threads SET data=data||'{"hold":"STOP","consent":false,"email_consent":false}'::jsonb
      WHERE location_id=p_location AND phone=p_endpoint;
    END IF;

    eid := gen_random_uuid();
    INSERT INTO crm_messaging_attempts(
      id, tenant_id, location_id, channel, generation, lifecycle_revision, thread_id, actor_id, mode, endpoint,
      fingerprint, body, sender, provider_id, status
    ) VALUES (
      eid, a.tenant_id, p_location, p_channel, a.generation, a.lifecycle_revision, a.thread_id, a.actor_id, a.mode, p_endpoint,
      md5(p_provider_id), p_body, a.sender, p_provider_id, 'received'
    );

    UPDATE crm_threads SET data=data||jsonb_build_object(
      'revision', (data->>'revision')::int + 1,
      'events', COALESCE(data->'events','[]') || (
        crm_event(p_channel||' inbound','contact',p_body,'received',false)
        || jsonb_build_object('attempt_id', eid)
      )
    ) WHERE id=a.thread_id AND location_id=p_location;

    -- Stop active/waiting workflow runs with stop_on_response = true on inbound SMS.
    IF p_channel = 'sms' AND to_regclass('public.crm_suite_records') IS NOT NULL THEN
      FOR v_run IN
        SELECT * FROM public.crm_suite_records
        WHERE location_id = p_location
          AND kind = 'run'
          AND data->>'thread_id' = a.thread_id::text
          AND data->>'status' IN ('active', 'waiting', 'pending_sms')
          AND COALESCE((data->'snapshot'->>'stop_on_response')::boolean, false) = true
        FOR UPDATE
      LOOP
        UPDATE public.crm_suite_records
        SET data = (data - 'pending_sms' - 'waiting_step') || jsonb_build_object(
              'status', 'stopped_on_response',
              'reason', 'Stopped on inbound SMS reply',
              'stopped_at', now(),
              'history', COALESCE(data->'history','[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'type', 'stop_on_response',
                  'status', 'stopped_on_response',
                  'result', 'Stopped on inbound SMS reply',
                  'inbound_attempt_id', eid,
                  'at', now()
                )
              )
            ),
            updated_at = now()
        WHERE id = v_run.id;

        UPDATE public.crm_outbox
        SET status = 'suppressed',
            reason = 'Stopped on inbound SMS reply'
        WHERE location_id = p_location
          AND logical_key LIKE 'run:' || v_run.id || ':%'
          AND status IN ('queued', 'held');

        INSERT INTO public.crm_suite_records(tenant_id, location_id, kind, external_key, data)
        VALUES (
          v_run.tenant_id,
          p_location,
          'audit',
          'stop_on_response:' || v_run.id || ':' || eid,
          jsonb_build_object(
            'kind', 'stopped_on_response',
            'workflow_id', v_run.data->>'workflow_id',
            'run_id', v_run.id,
            'thread_id', a.thread_id,
            'inbound_attempt_id', eid,
            'reason', 'Stopped on inbound SMS reply'
          )
        ) ON CONFLICT DO NOTHING;

        v_stopped := v_stopped + 1;
      END LOOP;
    END IF;
  END IF;

  RETURN jsonb_build_object('recorded', true, 'stopped_runs', v_stopped);
END;
$$;
REVOKE ALL ON FUNCTION public.crm_messaging_receive(uuid,text,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_receive(uuid,text,uuid,text,text,text,text) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Preserve time_window & stop_on_response in workflow_save & snapshot
-- ---------------------------------------------------------------------------
-- Additive wrapper helper called by portal or future RPC updates; also patch
-- crm_suite_command's workflow_save handling via a clean trigger on crm_suite_records
-- so time_window validation is always enforced when workflow records are written.
CREATE OR REPLACE FUNCTION public.crm_suite_workflow_settings_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_window jsonb;
BEGIN
  IF NEW.kind = 'workflow' THEN
    IF NEW.data ? 'time_window' THEN
      v_window := public.crm_workflow_validate_time_window(NEW.data->'time_window');
      IF v_window IS NULL THEN
        NEW.data := NEW.data - 'time_window';
      ELSE
        NEW.data := jsonb_set(NEW.data, '{time_window}', v_window, true);
      END IF;
    END IF;
    IF NOT (NEW.data ? 'stop_on_response') THEN
      NEW.data := jsonb_set(NEW.data, '{stop_on_response}', 'false'::jsonb, true);
    ELSE
      NEW.data := jsonb_set(NEW.data, '{stop_on_response}', to_jsonb(COALESCE((NEW.data->>'stop_on_response')::boolean, false)), true);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_crm_suite_workflow_settings_guard ON public.crm_suite_records;
CREATE TRIGGER trg_crm_suite_workflow_settings_guard
  BEFORE INSERT OR UPDATE ON public.crm_suite_records
  FOR EACH ROW
  EXECUTE FUNCTION public.crm_suite_workflow_settings_guard();

-- Persist optional Phase 1 workflow settings (time_window, stop_on_response)
-- and validate location-scoped custom field keys on a saved workflow.
CREATE OR REPLACE FUNCTION public.crm_workflow_save_settings(
  p_location uuid,
  p_workflow_id uuid,
  p_time_window jsonb DEFAULT NULL,
  p_stop_on_response boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l crm_locations%ROWTYPE;
  r crm_suite_records%ROWTYPE;
  v_window jsonb;
  v_next jsonb;
BEGIN
  SELECT * INTO l FROM public.crm_locations WHERE location_id = p_location;
  IF NOT FOUND OR (auth.jwt()->>'role' IS DISTINCT FROM 'service_role' AND NOT COALESCE(public.crm_can_access(l.tenant_id, p_location), false)) THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;

  SELECT * INTO r FROM public.crm_suite_records
  WHERE id = p_workflow_id AND location_id = p_location AND kind = 'workflow'
  FOR UPDATE;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'Workflow not found';
  END IF;

  PERFORM public.crm_suite_validate_location(r.data->'steps', p_location);
  v_window := public.crm_workflow_validate_time_window(p_time_window);

  v_next := r.data || jsonb_build_object('stop_on_response', COALESCE(p_stop_on_response, false));
  IF v_window IS NULL THEN
    v_next := v_next - 'time_window';
  ELSE
    v_next := jsonb_set(v_next, '{time_window}', v_window, true);
  END IF;

  UPDATE public.crm_suite_records
  SET data = v_next, updated_at = now()
  WHERE id = r.id;

  RETURN jsonb_build_object('id', r.id, 'time_window', v_window, 'stop_on_response', COALESCE(p_stop_on_response, false));
END;
$$;
REVOKE ALL ON FUNCTION public.crm_workflow_save_settings(uuid,uuid,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_workflow_save_settings(uuid,uuid,jsonb,boolean) TO authenticated,service_role;

COMMIT;
