-- Fix Customer Replied trigger emission, outbound workflow attribution, case-insensitive
-- multi-keyword matching, and full inbound reply evaluation logging (matched + unmatched reasons).
-- Additive and idempotent.
BEGIN;

-- 1. Ensure outbound workflow attribution columns exist on crm_messaging_attempts.
ALTER TABLE public.crm_messaging_attempts
  ADD COLUMN IF NOT EXISTS workflow_id uuid REFERENCES public.crm_suite_records(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS workflow_run_id uuid REFERENCES public.crm_suite_records(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bulk_batch_id uuid;

CREATE INDEX IF NOT EXISTS crm_messaging_attempts_loc_workflow_idx
  ON public.crm_messaging_attempts(location_id, workflow_id)
  WHERE workflow_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_messaging_attempts_loc_bulk_batch_idx
  ON public.crm_messaging_attempts(location_id, bulk_batch_id)
  WHERE bulk_batch_id IS NOT NULL;

-- 2. Update crm_messaging_control so 'prepare' persists workflow_id, workflow_run_id, and bulk_batch_id
--    and 'read' returns them. Uses crm_operators.access_role = 'manager'.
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
  c public.crm_messaging_channels%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  a public.crm_messaging_attempts%ROWTYPE;
  g text;
  tid uuid;
  k uuid;
  fp text;
  endpoint text;
  reason text;
  r jsonb;
  v_wf_id uuid;
  v_wf_run_id uuid;
  v_batch_id uuid;
BEGIN
  IF p_channel NOT IN ('sms','email') OR p_role NOT IN ('owner','admin','super_admin')
     OR NOT EXISTS(SELECT 1 FROM public.crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
     OR NOT EXISTS(SELECT 1 FROM public.staff_locations WHERE user_id=p_actor AND location_id=p_location)
  THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location||':'||p_channel,0));
  g := public.crm_messaging_generation(p_location, p_channel);
  SELECT * INTO c FROM public.crm_messaging_channels WHERE location_id=p_location AND channel=p_channel FOR UPDATE;

  IF p_action = 'read' THEN
    tid := NULLIF(p_args->>'thread_id','')::uuid;
    IF tid IS NOT NULL THEN
      SELECT * INTO t FROM public.crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant;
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
        FROM public.crm_messaging_test_recipients tr
        JOIN public.crm_threads th ON th.id = tr.thread_id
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
            (SELECT wf.data->>'name' FROM public.crm_suite_records wf WHERE wf.id = ma.workflow_id AND wf.location_id = p_location LIMIT 1) AS workflow_name
          FROM public.crm_messaging_attempts ma
          WHERE ma.location_id=p_location AND ma.channel=p_channel AND (tid IS NULL OR ma.thread_id=tid)
          ORDER BY ma.created_at ASC
          LIMIT 200
        ) x
      ), '[]'::jsonb),
      'attempts', COALESCE((
        SELECT jsonb_agg(x) FROM (
          SELECT id, status, thread_id, mode, created_at, workflow_id, workflow_run_id, bulk_batch_id
          FROM public.crm_messaging_attempts
          WHERE location_id=p_location AND channel=p_channel
          ORDER BY created_at DESC
          LIMIT 30
        ) x
      ), '[]'::jsonb),
      'test_passed', EXISTS(
        SELECT 1 FROM public.crm_messaging_attempts
        WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status IN ('accepted','delivered')
      ) AND EXISTS(
        SELECT 1 FROM public.crm_messaging_attempts
        WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status='received'
      ) AND NOT EXISTS(
        SELECT 1 FROM public.crm_messaging_attempts
        WHERE location_id=p_location AND channel=p_channel AND generation=g AND status IN ('attempting','unknown')
      )
    );
  END IF;

  k := (p_args->>'key')::uuid;
  fp := md5(p_action||':'||(p_args-'key')::text);
  IF p_action NOT IN ('prepare','begin','finish') THEN
    INSERT INTO public.crm_messaging_actions VALUES(k,p_location,p_channel,p_actor,p_action,fp) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      IF EXISTS(SELECT 1 FROM public.crm_messaging_actions WHERE location_id=p_location AND channel=p_channel AND id=k AND (actor_id<>p_actor OR action<>p_action OR fingerprint<>fp))
      THEN RAISE EXCEPTION 'Action identity reused'; END IF;
      RETURN '{"duplicate":true}'::jsonb;
    END IF;
  END IF;

  IF p_action = 'email_consent' THEN
    IF p_channel<>'email' OR length(trim(COALESCE(p_args->>'reason',''))) NOT BETWEEN 3 AND 240 THEN RAISE EXCEPTION 'Consent reason required'; END IF;
    tid := (p_args->>'thread_id')::uuid;
    SELECT * INTO t FROM public.crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant FOR UPDATE;
    IF t.id IS NULL THEN RAISE EXCEPTION 'Thread not found'; END IF;
    UPDATE public.crm_threads SET data=data||jsonb_build_object(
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
    IF p_role NOT IN ('owner','admin','super_admin') AND NOT EXISTS(
      SELECT 1 FROM public.crm_operators WHERE location_id=p_location AND user_id=p_actor AND access_role='manager'
    ) THEN RAISE EXCEPTION 'Channel manager permission required'; END IF;
    IF c.location_id IS NOT NULL AND (p_args->>'revision')::int IS DISTINCT FROM c.revision THEN RAISE EXCEPTION 'Channel changed; refresh'; END IF;
  END IF;

  IF p_action = 'test' THEN
    IF g IS NULL THEN RAISE EXCEPTION 'Current connected account required'; END IF;
    IF c.mode = 'paused' AND c.resume_mode = 'test' THEN RAISE EXCEPTION 'Turn off paused testing and start a fresh bounded test'; END IF;
    IF EXISTS(SELECT 1 FROM public.crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND status IN ('attempting','unknown'))
    THEN RAISE EXCEPTION 'Reconcile uncertain attempts before changing test scope'; END IF;
    INSERT INTO public.crm_messaging_channels VALUES(
      p_location, p_tenant, p_channel, 'test', NULL, g, 1, now(), now(), now()+interval '24 hours',
      p_args->'policy', p_args->>'sender', p_args->>'callback_url', p_args->>'number_sid', now()
    ) ON CONFLICT (location_id,channel) DO UPDATE SET
      mode='test', resume_mode=NULL, generation=g, revision=public.crm_messaging_channels.revision+1,
      enabled_after=now(), evidence_after=now(), expires_at=now()+interval '24 hours',
      policy=EXCLUDED.policy, sender=EXCLUDED.sender, callback_url=EXCLUDED.callback_url, number_sid=EXCLUDED.number_sid, updated_at=now();
    DELETE FROM public.crm_messaging_test_recipients WHERE location_id=p_location AND channel=p_channel;
    FOR r IN SELECT * FROM jsonb_array_elements(p_args->'recipients') LOOP
      IF p_channel='sms' AND EXISTS(SELECT 1 FROM public.crm_threads WHERE location_id=p_location AND phone=r->>'endpoint' AND COALESCE(data->>'contact_kind','')<>'staff_test')
         OR p_channel='email' AND EXISTS(SELECT 1 FROM public.crm_threads WHERE location_id=p_location AND lower(data->>'email')=lower(r->>'endpoint') AND COALESCE(data->>'contact_kind','')<>'staff_test')
      THEN RAISE EXCEPTION 'Use a staff-only endpoint, not an existing customer contact'; END IF;
      SELECT id INTO tid FROM public.crm_threads WHERE location_id=p_location
        AND ((p_channel='sms' AND phone=r->>'endpoint') OR (p_channel='email' AND lower(data->>'email')=lower(r->>'endpoint')))
        AND data->>'contact_kind'='staff_test' LIMIT 1;
      IF tid IS NULL THEN
        INSERT INTO public.crm_threads(tenant_id,location_id,phone,data) VALUES(
          p_tenant, p_location,
          CASE WHEN p_channel='sms' THEN r->>'endpoint' ELSE 'staff-email:'||md5(lower(r->>'endpoint')) END,
          jsonb_build_object('parent',r->>'name','athlete','Staff test','stage','New inquiry','revision',1,'events','[]'::jsonb,
            'contact_kind','staff_test','verified',true,'identity_reviewed',true,'consent',p_channel='sms',
            'email',CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE NULL END,
            'email_consent',p_channel='email','email_consent_address',CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE NULL END,
            'recipient_timezone',r->>'timezone')
        ) RETURNING id INTO tid;
      ELSE
        UPDATE public.crm_threads SET data=data||jsonb_build_object(
          'recipient_timezone',r->>'timezone','verified',true,'identity_reviewed',true,
          'consent',COALESCE((data->>'consent')::boolean,false) OR p_channel='sms',
          'email_consent',COALESCE((data->>'email_consent')::boolean,false) OR p_channel='email',
          'email_consent_address',CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE data->>'email_consent_address' END
        ) WHERE id=tid;
      END IF;
      INSERT INTO public.crm_messaging_test_recipients VALUES(
        p_location, p_channel, tid, CASE WHEN p_channel='email' THEN lower(r->>'endpoint') ELSE r->>'endpoint' END, g, r->>'timezone', p_actor, now()
      );
    END LOOP;
    RETURN '{"mode":"test"}'::jsonb;
  ELSIF p_action = 'live' THEN
    IF c.location_id IS NULL OR g IS NULL OR c.generation<>g THEN RAISE EXCEPTION 'Repeat testing for current connection'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status IN ('accepted','delivered'))
       OR NOT EXISTS(SELECT 1 FROM public.crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g AND mode='test' AND status='received')
       OR EXISTS(SELECT 1 FROM public.crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g AND status IN ('attempting','unknown'))
    THEN RAISE EXCEPTION 'Current provider test and reply evidence required'; END IF;
    UPDATE public.crm_messaging_channels SET mode='live', resume_mode=NULL, revision=revision+1, enabled_after=now(), expires_at=NULL,
      policy=p_args->'policy', updated_at=now() WHERE location_id=p_location AND channel=p_channel;
    RETURN '{"mode":"live"}'::jsonb;
  ELSIF p_action IN ('pause','resume','off') THEN
    IF c.location_id IS NULL THEN RAISE EXCEPTION 'Channel not configured'; END IF;
    IF p_action='resume' AND (c.mode<>'paused' OR g IS NULL OR c.generation<>g OR (c.resume_mode='test' AND (c.expires_at IS NULL OR c.expires_at<=now())))
    THEN RAISE EXCEPTION 'Channel cannot resume without current connection'; END IF;
    UPDATE public.crm_messaging_channels SET
      mode = CASE WHEN p_action='pause' THEN 'paused' WHEN p_action='off' THEN 'off' ELSE c.resume_mode END,
      resume_mode = CASE WHEN p_action='pause' AND c.mode IN ('test','live') THEN c.mode ELSE NULL END,
      revision=revision+1, enabled_after=CASE WHEN p_action='resume' THEN now() ELSE enabled_after END, updated_at=now()
    WHERE location_id=p_location AND channel=p_channel;
    UPDATE public.crm_messaging_attempts SET status='failed' WHERE location_id=p_location AND channel=p_channel AND status='queued';
    RETURN jsonb_build_object('mode', p_action);
  ELSIF p_action = 'prepare' THEN
    SELECT * INTO a FROM public.crm_messaging_attempts WHERE id=k;
    IF FOUND THEN
      IF a.location_id<>p_location OR a.channel<>p_channel OR a.actor_id<>p_actor OR a.fingerprint<>p_args->>'fingerprint'
      THEN RAISE EXCEPTION 'Send identity reused'; END IF;
      RETURN to_jsonb(a);
    END IF;
    tid := (p_args->>'thread_id')::uuid;
    SELECT * INTO t FROM public.crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant;
    endpoint := CASE WHEN p_channel='sms' THEN t.phone ELSE lower(t.data->>'email') END;
    reason := public.crm_messaging_policy_reason(p_location, p_channel, tid, endpoint);
    IF reason IS NOT NULL THEN RAISE EXCEPTION '%', reason; END IF;
    IF (t.data->>'revision')::int IS DISTINCT FROM (p_args->>'thread_revision')::int THEN RAISE EXCEPTION 'Conversation changed'; END IF;
    IF p_args->>'text' IS NULL OR length(trim(p_args->>'text')) NOT BETWEEN 1 AND (CASE WHEN p_channel='sms' THEN 1600 ELSE 4000 END) THEN
      RAISE EXCEPTION 'Message length invalid';
    END IF;
    v_wf_id := NULLIF(trim(COALESCE(p_args->>'workflow_id','')), '')::uuid;
    v_wf_run_id := NULLIF(trim(COALESCE(p_args->>'workflow_run_id','')), '')::uuid;
    v_batch_id := NULLIF(trim(COALESCE(p_args->>'bulk_batch_id','')), '')::uuid;
    INSERT INTO public.crm_messaging_attempts(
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
    SELECT * INTO a FROM public.crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel AND actor_id=p_actor FOR UPDATE;
    IF a.id IS NULL OR a.status<>'queued' OR a.lifecycle_revision<>c.revision OR a.generation IS DISTINCT FROM g
       OR a.created_at<c.enabled_after THEN RAISE EXCEPTION 'Send requires fresh review'; END IF;
    reason := public.crm_messaging_policy_reason(p_location, p_channel, a.thread_id, a.endpoint);
    IF reason IS NOT NULL THEN RAISE EXCEPTION '%', reason; END IF;
    UPDATE public.crm_messaging_attempts SET status='attempting', attempted_at=now() WHERE id=k RETURNING * INTO a;
    UPDATE public.crm_threads SET data=data||jsonb_build_object(
      'sms_draft', '',
      'revision', (data->>'revision')::int + 1,
      'events', COALESCE(data->'events','[]') || (
        public.crm_event(p_channel||' outbound','staff',a.body,'attempting; not delivered',false)
        || jsonb_build_object('attempt_id', a.id)
      )
    ) WHERE id=a.thread_id AND location_id=p_location;
    RETURN to_jsonb(a) || jsonb_build_object('sender', c.sender, 'callback_url', c.callback_url, 'number_sid', c.number_sid);
  ELSIF p_action = 'finish' THEN
    SELECT * INTO a FROM public.crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel FOR UPDATE;
    IF a.actor_id IS DISTINCT FROM p_actor AND NOT COALESCE(public.crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Channel manager reconciliation required'; END IF;
    IF a.id IS NULL OR a.status NOT IN ('attempting','unknown') THEN RETURN '{"preserved":true}'::jsonb; END IF;
    IF p_args->>'status' NOT IN ('accepted','failed','unknown') THEN RAISE EXCEPTION 'Invalid provider result'; END IF;
    UPDATE public.crm_messaging_attempts SET status=p_args->>'status', provider_id=p_args->>'provider_id', provider_thread=p_args->>'provider_thread' WHERE id=k;
    UPDATE public.crm_threads SET data=data||jsonb_build_object(
      'events', COALESCE(data->'events','[]') || public.crm_event(p_channel||' result','provider','Message status',p_args->>'status',false)
    ) WHERE id=a.thread_id AND location_id=p_location;
    RETURN '{"recorded":true}'::jsonb;
  END IF;

  RAISE EXCEPTION 'Unsupported channel action';
END;
$$;
REVOKE ALL ON FUNCTION public.crm_messaging_control(uuid,uuid,text,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_control(uuid,uuid,text,uuid,text,text,jsonb) TO service_role;

-- 3. Detailed evaluator for customer_replied triggers returning matched boolean + human-readable reason.
CREATE OR REPLACE FUNCTION public.crm_suite_customer_replied_eval(
  p_location uuid,
  p_thread uuid,
  p_trigger jsonb,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_filters jsonb := COALESCE(p_trigger->'filters', '{}'::jsonb);
  v_req_wf text := NULLIF(trim(COALESCE(v_filters->>'replied_to_workflow_id', '')), '');
  v_actual_wf text := NULLIF(trim(COALESCE(p_payload->>'replied_to_workflow_id', '')), '');
  v_req_wf_name text;
  v_actual_wf_name text;
  v_wf_matched boolean := true;
  v_phrases jsonb := v_filters->'contains_phrases';
  v_phrase text;
  v_body text := lower(COALESCE(p_payload->>'message_body', ''));
  v_matched_kw text := NULL;
  v_expected_kws text[];
  v_req_tags jsonb := v_filters->'contact_has_tags';
  v_contact_tags text[];
  v_tag text;
  v_missing_tags text[] := ARRAY[]::text[];
BEGIN
  IF COALESCE(p_trigger->>'type', '') <> 'customer_replied' THEN
    RETURN jsonb_build_object('matched', false, 'reason', 'Trigger type is not customer_replied');
  END IF;

  -- Check replied_to_workflow_id filter
  IF v_req_wf IS NOT NULL THEN
    v_wf_matched := COALESCE(
      COALESCE(v_actual_wf, '') = v_req_wf
      OR (
        COALESCE(jsonb_typeof(p_payload->'enrolled_workflow_ids'), '') = 'array'
        AND COALESCE((p_payload->'enrolled_workflow_ids') ? v_req_wf, false)
      )
      OR EXISTS (
        SELECT 1
        FROM public.crm_suite_records r
        WHERE r.location_id = p_location
          AND r.kind = 'run'
          AND r.data->>'thread_id' = p_thread::text
          AND r.data->>'workflow_id' = v_req_wf
          AND r.data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email')
      ),
      false
    );
    IF NOT v_wf_matched THEN
      SELECT COALESCE(NULLIF(trim(data->>'name'), ''), v_req_wf) INTO v_req_wf_name
        FROM public.crm_suite_records WHERE id::text = v_req_wf AND location_id = p_location AND kind = 'workflow' LIMIT 1;
      IF v_actual_wf IS NOT NULL THEN
        SELECT COALESCE(NULLIF(trim(data->>'name'), ''), v_actual_wf) INTO v_actual_wf_name
          FROM public.crm_suite_records WHERE id::text = v_actual_wf AND location_id = p_location AND kind = 'workflow' LIMIT 1;
      END IF;
      RETURN jsonb_build_object(
        'matched', false,
        'reason', 'Different workflow: trigger expects "' || COALESCE(v_req_wf_name, v_req_wf) || '", reply was to ' ||
          CASE WHEN v_actual_wf_name IS NOT NULL THEN '"' || v_actual_wf_name || '"' ELSE 'no attributed workflow' END,
        'expected_workflow', COALESCE(v_req_wf_name, v_req_wf),
        'replied_to_workflow', COALESCE(v_actual_wf_name, 'None')
      );
    END IF;
  END IF;

  -- Check case-insensitive multi-keyword contains_phrases (matches ANY listed keyword)
  IF jsonb_typeof(v_phrases) = 'array' AND jsonb_array_length(v_phrases) > 0 THEN
    SELECT COALESCE(array_agg(trim(x)), ARRAY[]::text[])
      INTO v_expected_kws
      FROM jsonb_array_elements_text(v_phrases) x
     WHERE length(trim(x)) > 0;

    IF COALESCE(array_length(v_expected_kws, 1), 0) > 0 THEN
      FOR v_phrase IN SELECT unnest(v_expected_kws) LOOP
        IF position(lower(v_phrase) IN v_body) > 0 THEN
          v_matched_kw := v_phrase;
          EXIT;
        END IF;
      END LOOP;
      IF v_matched_kw IS NULL THEN
        RETURN jsonb_build_object(
          'matched', false,
          'reason', 'Keyword did not match: reply "' || left(trim(COALESCE(p_payload->>'message_body', '')), 120) ||
            '" did not contain any of [' || array_to_string(v_expected_kws, ', ') || ']',
          'expected_keywords', to_jsonb(v_expected_kws)
        );
      END IF;
    END IF;
  END IF;

  -- Check required contact tags (case-insensitive, all required)
  IF jsonb_typeof(v_req_tags) = 'array' AND jsonb_array_length(v_req_tags) > 0 THEN
    v_contact_tags := public.crm_suite_contact_tag_names(p_location, p_thread);
    FOR v_tag IN SELECT value FROM jsonb_array_elements_text(v_req_tags) LOOP
      IF length(trim(v_tag)) > 0 AND NOT (lower(trim(v_tag)) = ANY(v_contact_tags)) THEN
        v_missing_tags := array_append(v_missing_tags, trim(v_tag));
      END IF;
    END LOOP;
    IF COALESCE(array_length(v_missing_tags, 1), 0) > 0 THEN
      RETURN jsonb_build_object(
        'matched', false,
        'reason', 'Missing required contact tag(s): ' || array_to_string(v_missing_tags, ', ')
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'matched', true,
    'matched_keyword', v_matched_kw,
    'reason', CASE WHEN v_matched_kw IS NOT NULL THEN 'Matched keyword "' || v_matched_kw || '"' ELSE 'Matched inbound reply' END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.crm_suite_customer_replied_eval(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- 4. Update crm_messaging_receive to emit customer_replied with workflow attribution
--    (falling back to the contact's most recent workflow run if last outbound attempt had no workflow_id).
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
  a public.crm_messaging_attempts%ROWTYPE;
  c public.crm_messaging_channels%ROWTYPE;
  v_last_out public.crm_messaging_attempts%ROWTYPE;
  v_run public.crm_suite_records%ROWTYPE;
  v_wait_step jsonb;
  eid uuid;
  v_stopped int := 0;
  v_resumed_replies int := 0;
  v_is_stop boolean := false;
  v_enrolled_wf_ids jsonb := '[]'::jsonb;
  v_replied_wf_id text := NULL;
BEGIN
  IF p_channel NOT IN ('sms', 'email') OR length(COALESCE(p_provider_id, '')) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid evidence';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:' || p_location, 0));
  SELECT * INTO c FROM public.crm_messaging_channels WHERE location_id = p_location AND channel = p_channel;

  IF p_status IN ('accepted', 'delivered', 'failed') THEN
    SELECT * INTO a FROM public.crm_messaging_attempts
    WHERE id = p_attempt AND location_id = p_location AND channel = p_channel FOR UPDATE;
    IF a.id IS NULL OR (a.provider_id IS NOT NULL AND a.provider_id <> p_provider_id)
       OR a.endpoint IS DISTINCT FROM p_endpoint OR a.status = 'queued' THEN
      RAISE EXCEPTION 'Receipt scope mismatch';
    END IF;
    INSERT INTO public.crm_messaging_receipts VALUES (p_location, p_channel, p_provider_id, p_status, now()) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN '{"duplicate":true}'::jsonb; END IF;
    UPDATE public.crm_messaging_attempts
    SET provider_id = p_provider_id,
        status = CASE WHEN status IN ('delivered', 'failed') THEN status ELSE p_status END
    WHERE id = a.id;
    UPDATE public.crm_threads
    SET data = data || jsonb_build_object(
      'events', COALESCE(data->'events', '[]'::jsonb) || (
        public.crm_event(p_channel || ' result', 'provider', 'Provider status', p_status, false)
        || jsonb_build_object('attempt_id', a.id)
      )
    )
    WHERE id = a.thread_id AND location_id = p_location;
    RETURN '{"recorded":true}'::jsonb;
  END IF;

  IF p_status <> 'received' OR length(COALESCE(p_body, '')) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'Invalid inbound message';
  END IF;

  IF p_channel = 'email' THEN
    SELECT * INTO a FROM public.crm_messaging_attempts
    WHERE id = p_attempt AND location_id = p_location AND channel = p_channel;
    IF EXISTS (
      SELECT 1 FROM public.crm_messaging_attempts
      WHERE tenant_id = c.tenant_id AND location_id = p_location
        AND channel = 'email' AND provider_id = p_provider_id AND status <> 'received'
    ) THEN
      RAISE EXCEPTION 'An outbound message is not a received reply';
    END IF;
    IF c.mode NOT IN ('test', 'live') OR c.generation IS DISTINCT FROM public.crm_messaging_generation(p_location, p_channel)
       OR (c.mode = 'test' AND (c.expires_at IS NULL OR c.expires_at <= now()))
       OR a.generation <> c.generation OR a.created_at < c.enabled_after
       OR a.endpoint IS DISTINCT FROM p_endpoint THEN
      RAISE EXCEPTION 'Mailbox polling is off or reply scope changed';
    END IF;
  ELSE
    SELECT * INTO a FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND endpoint = p_endpoint
      AND status NOT IN ('queued', 'received')
    ORDER BY created_at DESC LIMIT 1;
  END IF;

  IF a.id IS NULL THEN RETURN '{"ignored":true}'::jsonb; END IF;

  INSERT INTO public.crm_messaging_receipts VALUES (p_location, p_channel, p_provider_id, 'received', now()) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN '{"duplicate":true}'::jsonb; END IF;

  v_is_stop := (p_channel = 'sms' AND upper(trim(p_body)) IN ('STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT'));
  IF v_is_stop THEN
    UPDATE public.crm_threads SET data = data || '{"hold":"STOP","consent":false,"email_consent":false}'::jsonb
    WHERE location_id = p_location AND phone = p_endpoint;
  END IF;

  eid := gen_random_uuid();
  INSERT INTO public.crm_messaging_attempts(
    id, tenant_id, location_id, channel, generation, lifecycle_revision, thread_id, actor_id, mode, endpoint,
    fingerprint, body, sender, provider_id, status
  ) VALUES (
    eid, a.tenant_id, p_location, p_channel, a.generation, a.lifecycle_revision, a.thread_id, a.actor_id, a.mode, p_endpoint,
    md5(p_provider_id), p_body, a.sender, p_provider_id, 'received'
  );

  UPDATE public.crm_threads SET data = data || jsonb_build_object(
    'revision', (data->>'revision')::int + 1,
    'events', COALESCE(data->'events', '[]'::jsonb) || (
      public.crm_event(p_channel || ' inbound', 'contact', p_body, 'received', false)
      || jsonb_build_object('attempt_id', eid)
    )
  ) WHERE id = a.thread_id AND location_id = p_location;

  IF p_channel = 'sms' AND to_regclass('public.crm_suite_records') IS NOT NULL THEN
    -- Snapshot all workflows this contact is currently enrolled in BEFORE stop_on_response marks them stopped.
    SELECT COALESCE(jsonb_agg(DISTINCT r.data->>'workflow_id'), '[]'::jsonb)
    INTO v_enrolled_wf_ids
    FROM public.crm_suite_records r
    WHERE r.location_id = p_location
      AND r.kind = 'run'
      AND r.data->>'thread_id' = a.thread_id::text
      AND r.data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email')
      AND NULLIF(r.data->>'workflow_id', '') IS NOT NULL;

    -- Stop active/waiting workflow runs with stop_on_response = true on inbound SMS.
    FOR v_run IN
      SELECT * FROM public.crm_suite_records
      WHERE location_id = p_location
        AND kind = 'run'
        AND data->>'thread_id' = a.thread_id::text
        AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email')
        AND COALESCE((data->'snapshot'->>'stop_on_response')::boolean, false) = true
      FOR UPDATE
    LOOP
      UPDATE public.crm_suite_records
      SET data = (data - 'pending_sms' - 'pending_email' - 'waiting_step' - 'reply_received_step' - 'reply_received_at' - 'reply_attempt_id') || jsonb_build_object(
            'status', 'stopped_on_response',
            'reason', 'Stopped on inbound SMS reply',
            'stopped_at', now(),
            'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(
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

    IF NOT v_is_stop THEN
      -- Wake any waiting reply_or_timeout runs on this thread so the timeout is cancelled and the Replied branch runs.
      FOR v_run IN
        SELECT * FROM public.crm_suite_records
        WHERE location_id = p_location
          AND kind = 'run'
          AND data->>'thread_id' = a.thread_id::text
          AND data->>'status' = 'waiting'
          AND NULLIF(data->>'waiting_step', '') IS NOT NULL
        FOR UPDATE
      LOOP
        SELECT elem INTO v_wait_step
        FROM jsonb_array_elements(
          COALESCE(v_run.data->'snapshot'->'published_steps', v_run.data->'snapshot'->'steps', '[]'::jsonb)
        ) elem
        WHERE elem->>'id' = v_run.data->>'waiting_step'
        LIMIT 1;

        IF v_wait_step IS NOT NULL AND v_wait_step->>'type' = 'reply_or_timeout' THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object(
                'status', 'active',
                'next_at', now(),
                'reply_received_step', v_wait_step->>'id',
                'reply_received_at', now(),
                'reply_attempt_id', eid,
                'reason', 'Inbound reply received; resuming Replied branch'
              ),
              updated_at = now()
          WHERE id = v_run.id;
          v_resumed_replies := v_resumed_replies + 1;
        END IF;
      END LOOP;

      IF v_resumed_replies > 0 THEN
        PERFORM public.crm_suite_advance(p_location);
      END IF;

      -- Determine which workflow sent the message being replied to:
      -- 1) workflow_id on the latest outbound crm_messaging_attempts row for this thread
      -- 2) fallback: most recent workflow run on this thread (active, waiting, stopped, or completed)
      SELECT * INTO v_last_out
      FROM public.crm_messaging_attempts
      WHERE location_id = p_location
        AND thread_id = a.thread_id
        AND status <> 'received'
      ORDER BY created_at DESC
      LIMIT 1;

      v_replied_wf_id := NULLIF(trim(COALESCE(to_jsonb(v_last_out)->>'workflow_id', '')), '');
      IF v_replied_wf_id IS NULL THEN
        SELECT r.data->>'workflow_id' INTO v_replied_wf_id
        FROM public.crm_suite_records r
        WHERE r.location_id = p_location
          AND r.kind = 'run'
          AND r.data->>'thread_id' = a.thread_id::text
          AND COALESCE((r.data->>'is_test_sms')::boolean, false) = false
          AND COALESCE((r.data->>'is_reply_log')::boolean, false) = false
          AND NULLIF(r.data->>'workflow_id', '') IS NOT NULL
        ORDER BY r.updated_at DESC
        LIMIT 1;
      END IF;

      PERFORM public.crm_suite_emit(
        p_location,
        'customer_replied',
        a.thread_id,
        'reply:' || eid::text,
        jsonb_build_object(
          'message_body', p_body,
          'inbound_attempt_id', eid::text,
          'replied_to_workflow_id', v_replied_wf_id,
          'enrolled_workflow_ids', v_enrolled_wf_ids,
          'bulk_batch_id', to_jsonb(v_last_out)->>'bulk_batch_id'
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('recorded', true, 'stopped_runs', v_stopped, 'resumed_reply_runs', v_resumed_replies);
END;
$$;
REVOKE ALL ON FUNCTION public.crm_messaging_receive(uuid, text, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_receive(uuid, text, uuid, text, text, text, text) TO service_role;

-- 5. Update crm_suite_emit to log every inbound customer_replied evaluation
--    (matched and unmatched with exact reason) without polluting Enrollment History.
CREATE OR REPLACE FUNCTION public.crm_suite_emit(
  p_location uuid,
  p_event text,
  p_thread uuid,
  p_key text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  op jsonb;
  v_triggers jsonb;
  v_trig jsonb;
  v_matched_trig jsonb;
  v_matched boolean;
  v_booking_id text := NULLIF(trim(COALESCE(p_payload->>'booking_id', '')), '');
  v_run_id uuid;
  v_trigger_label text;
  v_meta jsonb;
  -- customer_replied evaluation logging
  v_has_reply_trigger boolean;
  v_eval jsonb;
  v_eval_reasons text[];
  v_matched_eval jsonb;
  v_reply_evaluations jsonb := '[]'::jsonb;
  v_contact_name text;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
  IF NOT FOUND THEN RETURN; END IF;

  v_contact_name := COALESCE(
    NULLIF(trim(COALESCE(t.data->>'parent', '')), ''),
    NULLIF(trim(COALESCE(t.data->>'adult', '')), ''),
    NULLIF(trim(COALESCE(t.data->>'athlete', '')), ''),
    t.phone,
    'Contact'
  );

  SELECT data INTO op FROM public.crm_suite_records
  WHERE location_id = p_location AND kind = 'opportunity' AND external_key = p_thread::text;

  FOR w IN
    SELECT * FROM public.crm_suite_records
    WHERE location_id = p_location
      AND kind = 'workflow'
      AND data->>'status' = 'published'
      AND NOT COALESCE((data->>'pause_new')::boolean, true)
  LOOP
    v_matched := false;
    v_matched_trig := NULL;
    v_has_reply_trigger := false;
    v_eval_reasons := ARRAY[]::text[];
    v_matched_eval := NULL;
    v_triggers := w.data->'triggers';

    IF jsonb_typeof(v_triggers) = 'array' AND jsonb_array_length(v_triggers) > 0 THEN
      FOR v_trig IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
        IF p_event = 'customer_replied' AND COALESCE(v_trig->>'type', '') = 'customer_replied' THEN
          v_has_reply_trigger := true;
          v_eval := public.crm_suite_customer_replied_eval(p_location, p_thread, v_trig, COALESCE(p_payload, '{}'::jsonb));
          IF COALESCE((v_eval->>'matched')::boolean, false) THEN
            v_matched := true;
            v_matched_trig := v_trig;
            v_matched_eval := v_eval;
            EXIT;
          ELSE
            v_eval_reasons := array_append(v_eval_reasons, COALESCE(v_eval->>'reason', 'Trigger did not match'));
          END IF;
        ELSIF public.crm_suite_trigger_matches(p_location, p_thread, v_trig, p_event, COALESCE(p_payload, '{}'::jsonb)) THEN
          v_matched := true;
          v_matched_trig := v_trig;
          EXIT;
        END IF;
      END LOOP;
    ELSE
      IF w.data->>'trigger' = p_event THEN
        IF p_event = 'customer_replied' THEN
          v_has_reply_trigger := true;
          v_trig := jsonb_build_object('id', 'primary-trigger', 'type', p_event, 'filters', COALESCE(w.data->'filters', '{}'::jsonb));
          v_eval := public.crm_suite_customer_replied_eval(p_location, p_thread, v_trig, COALESCE(p_payload, '{}'::jsonb));
          IF COALESCE((v_eval->>'matched')::boolean, false) THEN
            v_matched := true;
            v_matched_trig := v_trig;
            v_matched_eval := v_eval;
          ELSE
            v_eval_reasons := array_append(v_eval_reasons, COALESCE(v_eval->>'reason', 'Trigger did not match'));
          END IF;
        ELSIF p_event IN ('tag_changed', 'stage_changed', 'appointment_status', 'facebook_lead_form_submitted', 'form_submitted', 'lead_created') THEN
          v_matched := public.crm_suite_trigger_matches(
            p_location,
            p_thread,
            jsonb_build_object('type', p_event, 'filters', COALESCE(w.data->'filters', '{}'::jsonb)),
            p_event,
            COALESCE(p_payload, '{}'::jsonb)
          );
          IF v_matched THEN
            v_matched_trig := jsonb_build_object('id', 'primary-trigger', 'type', p_event, 'filters', COALESCE(w.data->'filters', '{}'::jsonb));
          END IF;
        ELSE
          v_matched := true;
          v_matched_trig := jsonb_build_object('id', 'primary-trigger', 'type', p_event, 'filters', COALESCE(w.data->'filters', '{}'::jsonb));
        END IF;
      END IF;
    END IF;

    IF v_matched THEN
      IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND COALESCE(w.data->>'reentry', 'never') = 'never' THEN
        IF EXISTS (
          SELECT 1
          FROM public.crm_suite_records r
          WHERE r.location_id = p_location
            AND r.kind = 'run'
            AND r.data->>'workflow_id' = w.id::text
            AND r.data->>'thread_id' = p_thread::text
            AND r.data->>'entry_booking_id' = v_booking_id
        ) THEN
          PERFORM public.crm_suite_record(
            p_location,
            'workflow_log',
            'dedupe:' || w.id::text || ':' || p_thread::text || ':' || v_booking_id,
            jsonb_build_object(
              'workflow_id', w.id,
              'thread_id', p_thread,
              'booking_id', v_booking_id,
              'event', p_event,
              'result', 'skipped_same_appointment_reentry_disabled'
            )
          );
          CONTINUE;
        END IF;
      END IF;

      v_trigger_label := COALESCE(
        NULLIF(trim(COALESCE(v_matched_trig->>'name', '')), ''),
        public.crm_workflow_trigger_default_label(p_event)
      );
      v_meta := jsonb_build_object(
        'source', 'trigger',
        'trigger_type', p_event,
        'trigger_id', COALESCE(v_matched_trig->>'id', ''),
        'trigger_label', v_trigger_label,
        'enrollment_reason', CASE
          WHEN v_matched_eval IS NOT NULL AND NULLIF(v_matched_eval->>'matched_keyword', '') IS NOT NULL
          THEN v_trigger_label || ' (matched "' || (v_matched_eval->>'matched_keyword') || '")'
          ELSE v_trigger_label
        END,
        'trigger_payload', COALESCE(p_payload, '{}'::jsonb)
      );

      BEGIN
        v_run_id := public.crm_suite_enroll_with_meta(p_location, w.id, p_thread, p_key, v_meta);
        IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND v_run_id IS NOT NULL THEN
          UPDATE public.crm_suite_records
          SET data = jsonb_set(data, '{entry_booking_id}', to_jsonb(v_booking_id), true),
              updated_at = now()
          WHERE id = v_run_id;
        END IF;
        IF p_event = 'customer_replied' THEN
          v_reply_evaluations := v_reply_evaluations || jsonb_build_array(jsonb_build_object(
            'workflow_id', w.id,
            'workflow_name', w.data->>'name',
            'matched', true,
            'run_id', v_run_id,
            'reason', COALESCE(v_matched_eval->>'reason', 'Matched')
          ));
        END IF;
      EXCEPTION WHEN raise_exception THEN
        PERFORM public.crm_suite_record(
          p_location,
          'audit',
          'entry:' || w.id::text || ':' || p_key,
          jsonb_build_object('kind', 'entry excluded', 'workflow_id', w.id, 'thread_id', p_thread, 'event', p_event, 'reason', SQLERRM)
        );
        IF p_event = 'customer_replied' THEN
          v_reply_evaluations := v_reply_evaluations || jsonb_build_array(jsonb_build_object(
            'workflow_id', w.id,
            'workflow_name', w.data->>'name',
            'matched', false,
            'reason', 'Matched trigger but enrollment excluded: ' || SQLERRM
          ));
        END IF;
      END;
    ELSIF p_event = 'customer_replied' AND v_has_reply_trigger THEN
      -- Record why this inbound reply did not start this workflow in Execution Logs (without polluting Enrollment History).
      INSERT INTO public.crm_suite_records(tenant_id, location_id, kind, external_key, data)
      VALUES (
        w.tenant_id,
        p_location,
        'run',
        'reply-skip:' || w.id::text || ':' || p_key,
        jsonb_build_object(
          'workflow_id', w.id::text,
          'thread_id', '',
          'is_reply_log', true,
          'enrollment_source', 'customer_replied_skipped',
          'enrollment_reason', 'Inbound reply did not match trigger',
          'trigger_label', 'Customer Replied',
          'status', 'skipped',
          'contact_name', v_contact_name,
          'contact_phone', t.phone,
          'entered_at', v_now,
          'history', jsonb_build_array(
            jsonb_build_object(
              'step', 'customer_replied',
              'type', 'customer_replied_skipped',
              'label', 'Customer Replied (Not Matched)',
              'status', 'skipped',
              'at', v_now,
              'result', array_to_string(v_eval_reasons, ' · '),
              'details', jsonb_build_object(
                'inbound_body', left(COALESCE(p_payload->>'message_body', ''), 500),
                'replied_to_workflow_id', p_payload->>'replied_to_workflow_id',
                'skip_reason', array_to_string(v_eval_reasons, ' · '),
                'matched_thread_id', p_thread::text
              )
            )
          )
        )
      ) ON CONFLICT DO NOTHING;

      v_reply_evaluations := v_reply_evaluations || jsonb_build_array(jsonb_build_object(
        'workflow_id', w.id,
        'workflow_name', w.data->>'name',
        'matched', false,
        'reason', array_to_string(v_eval_reasons, ' · ')
      ));
    END IF;
  END LOOP;

  -- Always log every inbound reply evaluation to crm_activity so unmatched replies are auditable even with 0 workflows.
  IF p_event = 'customer_replied' THEN
    INSERT INTO public.crm_activity(tenant_id, location_id, thread_id, kind, evidence)
    VALUES (
      t.tenant_id,
      p_location,
      p_thread,
      'inbound_reply_evaluated',
      jsonb_build_object(
        'key', p_key,
        'message_body', left(COALESCE(p_payload->>'message_body', ''), 500),
        'replied_to_workflow_id', p_payload->>'replied_to_workflow_id',
        'enrolled_workflow_ids', COALESCE(p_payload->'enrolled_workflow_ids', '[]'::jsonb),
        'evaluations', v_reply_evaluations
      )
    );
  END IF;
END;
$$;

COMMIT;
