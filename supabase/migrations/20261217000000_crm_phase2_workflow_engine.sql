-- Phase 2: Custom Workflow & Bulk-Drip Engine
-- 1. Bulk drip into a Published workflow (`workflow_enroll`, `target_workflow_id`, `allowed_days`, `workflow_run_id`)
-- 2. Multi-trigger support & inbound SMS `customer_replied` trigger
-- 3. Bulk outreach & safety guard steps (`remove_tag`, `email`, `find_opportunity`, enhanced `branch`)
-- Additive migration; preserves all existing direct SMS/email bulk modes and non-CRM tables.

BEGIN;

-- ===========================================================================
-- 1. Bulk Drip Into a Workflow (`workflow_enroll`)
-- ===========================================================================

ALTER TABLE public.crm_bulk_batches
  ADD COLUMN IF NOT EXISTS target_workflow_id uuid,
  ADD COLUMN IF NOT EXISTS allowed_days integer[];

ALTER TABLE public.crm_bulk_batches
  DROP CONSTRAINT IF EXISTS crm_bulk_batches_channel_check;
ALTER TABLE public.crm_bulk_batches
  ADD CONSTRAINT crm_bulk_batches_channel_check
  CHECK (channel IN ('sms', 'email', 'workflow_enroll'));

ALTER TABLE public.crm_bulk_recipients
  ADD COLUMN IF NOT EXISTS workflow_run_id uuid;

ALTER TABLE public.crm_bulk_recipients
  DROP CONSTRAINT IF EXISTS crm_bulk_recipients_status_check;
ALTER TABLE public.crm_bulk_recipients
  ADD CONSTRAINT crm_bulk_recipients_status_check
  CHECK (status IN (
    'queued',
    'claiming',
    'sent',
    'skipped',
    'skipped_dnd',
    'skipped_missing_endpoint',
    'failed',
    'cancelled'
  ));

CREATE INDEX IF NOT EXISTS crm_bulk_batches_target_workflow_idx
  ON public.crm_bulk_batches (location_id, target_workflow_id)
  WHERE target_workflow_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_bulk_recipients_workflow_run_idx
  ON public.crm_bulk_recipients (workflow_run_id)
  WHERE workflow_run_id IS NOT NULL;

-- Update crm_bulk_create_batch to support channel = 'workflow_enroll', target_workflow_id, and allowed_days.
CREATE OR REPLACE FUNCTION public.crm_bulk_create_batch(
  p_tenant uuid,
  p_actor uuid,
  p_role text,
  p_location uuid,
  p_args jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_action_key uuid;
  v_existing public.crm_bulk_batches%ROWTYPE;
  v_batch public.crm_bulk_batches%ROWTYPE;
  v_channel text := p_args->>'channel';
  v_mode text := p_args->>'delivery_mode';
  v_name text := trim(COALESCE(p_args->>'name', ''));
  v_body text := COALESCE(p_args->>'body_template', '');
  v_subject text := NULLIF(trim(COALESCE(p_args->>'subject_template', '')), '');
  v_tz text := COALESCE(NULLIF(trim(p_args->>'location_timezone'), ''), 'UTC');
  v_scheduled_at timestamptz := NULLIF(p_args->>'scheduled_at', '')::timestamptz;
  v_drip_size integer := NULLIF(p_args->>'drip_batch_size', '')::integer;
  v_drip_interval integer := NULLIF(p_args->>'drip_interval_minutes', '')::integer;
  v_selection_mode text := COALESCE(NULLIF(p_args->>'selection_mode', ''), 'ids');
  v_selection_summary text := NULLIF(trim(COALESCE(p_args->>'selection_summary', '')), '');
  v_target_workflow_id uuid := NULLIF(trim(COALESCE(p_args->>'target_workflow_id', '')), '')::uuid;
  v_allowed_days integer[] := NULL;
  v_day integer;
  v_wf public.crm_suite_records%ROWTYPE;
  v_recipients jsonb := COALESCE(p_args->'recipients', '[]'::jsonb);
  v_item jsonb;
  v_total integer := 0;
  v_eligible integer := 0;
  v_skip_dnd integer := 0;
  v_skip_missing integer := 0;
BEGIN
  IF p_role NOT IN ('owner', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'Owner or Location Admin permission required for bulk messaging';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', p_actor::text,
      'tenant_id', p_tenant::text,
      'app_role', p_role
    )::text,
    true
  );

  IF NOT COALESCE(public.crm_can_access(p_tenant, p_location), false) THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;

  IF v_channel NOT IN ('sms', 'email', 'workflow_enroll') THEN
    RAISE EXCEPTION 'Channel must be sms, email, or workflow_enroll';
  END IF;

  IF v_mode NOT IN ('immediate', 'scheduled', 'drip') THEN
    RAISE EXCEPTION 'Delivery mode must be immediate, scheduled, or drip';
  END IF;

  IF length(v_name) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Action name must be 1 to 120 characters';
  END IF;

  IF v_channel = 'workflow_enroll' THEN
    IF v_target_workflow_id IS NULL THEN
      RAISE EXCEPTION 'A published target workflow is required for workflow enrollment';
    END IF;
    SELECT * INTO v_wf
    FROM public.crm_suite_records
    WHERE id = v_target_workflow_id
      AND location_id = p_location
      AND kind = 'workflow';
    IF NOT FOUND OR v_wf.data->>'status' IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'Target workflow must be published in this location';
    END IF;
    IF length(trim(v_body)) = 0 THEN
      v_body := 'Workflow enrollment: ' || COALESCE(v_wf.data->>'name', v_target_workflow_id::text);
    END IF;
  ELSE
    IF length(trim(v_body)) = 0 OR length(v_body) > CASE WHEN v_channel = 'sms' THEN 1600 ELSE 4000 END THEN
      RAISE EXCEPTION 'Message body length is invalid';
    END IF;
    IF v_channel = 'email' AND (v_subject IS NULL OR length(v_subject) > 200 OR v_subject ~ E'[\r\n]') THEN
      RAISE EXCEPTION 'Email subject is required (1 to 200 characters, single line)';
    END IF;
  END IF;

  IF jsonb_typeof(p_args->'allowed_days') = 'array' AND jsonb_array_length(p_args->'allowed_days') > 0 THEN
    SELECT array_agg(DISTINCT (x)::integer ORDER BY (x)::integer)
    INTO v_allowed_days
    FROM jsonb_array_elements_text(p_args->'allowed_days') AS x;
    FOREACH v_day IN ARRAY v_allowed_days LOOP
      IF v_day < 0 OR v_day > 6 THEN
        RAISE EXCEPTION 'allowed_days entries must be integers 0..6';
      END IF;
    END LOOP;
  END IF;

  IF v_mode = 'scheduled' AND v_scheduled_at IS NULL THEN
    RAISE EXCEPTION 'Scheduled delivery requires a target date and time';
  END IF;

  IF v_mode = 'drip' AND (v_drip_size IS NULL OR v_drip_size NOT BETWEEN 1 AND 500 OR v_drip_interval IS NULL OR v_drip_interval NOT BETWEEN 1 AND 10080) THEN
    RAISE EXCEPTION 'Drip mode requires batch size (1-500) and interval minutes (1-10080)';
  END IF;

  IF jsonb_typeof(v_recipients) <> 'array' OR jsonb_array_length(v_recipients) = 0 THEN
    RAISE EXCEPTION 'At least one contact must be selected';
  END IF;

  v_action_key := (p_args->>'action_key')::uuid;

  SELECT * INTO v_existing
  FROM public.crm_bulk_batches
  WHERE location_id = p_location AND action_key = v_action_key;

  IF FOUND THEN
    RETURN to_jsonb(v_existing);
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_recipients) LOOP
    v_total := v_total + 1;
    IF v_item->>'status' = 'queued' THEN
      v_eligible := v_eligible + 1;
    ELSIF v_item->>'status' = 'skipped_dnd' THEN
      v_skip_dnd := v_skip_dnd + 1;
    ELSIF v_item->>'status' = 'skipped_missing_endpoint' THEN
      v_skip_missing := v_skip_missing + 1;
    END IF;
  END LOOP;

  IF v_eligible = 0 THEN
    RAISE EXCEPTION 'No eligible recipients remain after skipping DND and missing contact details';
  END IF;

  INSERT INTO public.crm_bulk_batches (
    tenant_id, location_id, actor_id, action_key,
    name, channel, delivery_mode, status,
    subject_template, body_template, location_timezone,
    scheduled_at, drip_batch_size, drip_interval_minutes,
    selection_mode, selection_summary,
    target_workflow_id, allowed_days,
    total_selected, eligible_count, skipped_dnd_count, skipped_missing_endpoint_count,
    queued_count
  ) VALUES (
    p_tenant, p_location, p_actor, v_action_key,
    v_name, v_channel, v_mode, 'queued',
    v_subject, v_body, v_tz,
    v_scheduled_at, v_drip_size, v_drip_interval,
    CASE WHEN v_selection_mode IN ('ids', 'filters') THEN v_selection_mode ELSE 'ids' END,
    v_selection_summary,
    v_target_workflow_id, v_allowed_days,
    v_total, v_eligible, v_skip_dnd, v_skip_missing,
    v_eligible
  ) RETURNING * INTO v_batch;

  INSERT INTO public.crm_bulk_recipients (
    batch_id, tenant_id, location_id,
    contact_id, family_id, thread_id, contact_name, endpoint,
    status, skip_or_error_reason, scheduled_for
  )
  SELECT
    v_batch.id,
    p_tenant,
    p_location,
    COALESCE(NULLIF(trim(r->>'contact_id'), ''), gen_random_uuid()::text),
    NULLIF(r->>'family_id', '')::uuid,
    NULLIF(r->>'thread_id', '')::uuid,
    COALESCE(NULLIF(trim(r->>'contact_name'), ''), 'Contact'),
    NULLIF(trim(r->>'endpoint'), ''),
    CASE
      WHEN r->>'status' IN ('queued', 'skipped_dnd', 'skipped_missing_endpoint') THEN r->>'status'
      ELSE 'skipped_missing_endpoint'
    END,
    NULLIF(trim(r->>'reason'), ''),
    COALESCE(NULLIF(r->>'scheduled_for', '')::timestamptz, now())
  FROM jsonb_array_elements(v_recipients) AS r;

  RETURN to_jsonb(v_batch);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_create_batch(uuid, uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_create_batch(uuid, uuid, text, uuid, jsonb) TO service_role;

-- Update crm_bulk_claim_due to return target_workflow_id and allowed_days.
CREATE OR REPLACE FUNCTION public.crm_bulk_claim_due(
  p_location uuid DEFAULT NULL,
  p_limit integer DEFAULT 10,
  p_worker_id text DEFAULT 'worker'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
  v_claimed jsonb := '[]'::jsonb;
BEGIN
  UPDATE public.crm_bulk_recipients r
  SET status = 'queued', claimed_at = NULL, claimed_by = NULL, updated_at = now()
  WHERE r.status = 'claiming'
    AND r.claimed_at < now() - interval '5 minutes'
    AND r.attempt_id IS NULL
    AND r.workflow_run_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.crm_messaging_attempts a WHERE a.id = r.attempt_key
    )
    AND (p_location IS NULL OR r.location_id = p_location);

  WITH due AS (
    SELECT r.id
    FROM public.crm_bulk_recipients r
    JOIN public.crm_bulk_batches b ON b.id = r.batch_id
    WHERE r.status = 'queued'
      AND r.scheduled_for <= now()
      AND b.status IN ('queued', 'sending')
      AND (p_location IS NULL OR r.location_id = p_location)
    ORDER BY r.scheduled_for ASC, r.created_at ASC
    FOR UPDATE OF r SKIP LOCKED
    LIMIT v_limit
  ),
  marked AS (
    UPDATE public.crm_bulk_recipients r
    SET status = 'claiming',
        claimed_at = now(),
        claimed_by = p_worker_id,
        updated_at = now()
    FROM due
    WHERE r.id = due.id
    RETURNING r.*
  ),
  started_batches AS (
    UPDATE public.crm_bulk_batches b
    SET status = 'sending',
        started_at = COALESCE(b.started_at, now()),
        updated_at = now()
    WHERE b.id IN (SELECT DISTINCT batch_id FROM marked)
      AND b.status = 'queued'
    RETURNING b.id
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'recipient_id', m.id,
      'batch_id', m.batch_id,
      'tenant_id', m.tenant_id,
      'location_id', m.location_id,
      'contact_id', m.contact_id,
      'family_id', m.family_id,
      'thread_id', m.thread_id,
      'contact_name', m.contact_name,
      'endpoint', m.endpoint,
      'attempt_key', m.attempt_key,
      'channel', b.channel,
      'actor_id', b.actor_id,
      'subject_template', b.subject_template,
      'body_template', b.body_template,
      'batch_name', b.name,
      'target_workflow_id', b.target_workflow_id,
      'allowed_days', b.allowed_days
    )
    ORDER BY m.scheduled_for ASC, m.created_at ASC
  ), '[]'::jsonb)
  INTO v_claimed
  FROM marked m
  JOIN public.crm_bulk_batches b ON b.id = m.batch_id;

  RETURN v_claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_claim_due(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_claim_due(uuid, integer, text) TO service_role;

-- Update crm_bulk_finish_recipient to accept 'skipped' and optional p_workflow_run_id.
CREATE OR REPLACE FUNCTION public.crm_bulk_finish_recipient(
  p_recipient_id uuid,
  p_status text,
  p_thread_id uuid DEFAULT NULL,
  p_attempt_id uuid DEFAULT NULL,
  p_provider_id text DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_rendered_subject text DEFAULT NULL,
  p_rendered_body text DEFAULT NULL,
  p_pause_batch_reason text DEFAULT NULL,
  p_workflow_run_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_bulk_recipients%ROWTYPE;
  b public.crm_bulk_batches%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.crm_bulk_recipients WHERE id = p_recipient_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN '{"missing":true}'::jsonb;
  END IF;

  IF p_pause_batch_reason IS NOT NULL THEN
    UPDATE public.crm_bulk_recipients
    SET status = 'queued',
        claimed_at = NULL,
        claimed_by = NULL,
        updated_at = now()
    WHERE id = r.id;

    UPDATE public.crm_bulk_batches
    SET status = 'paused',
        pause_reason = left(p_pause_batch_reason, 300),
        updated_at = now()
    WHERE id = r.batch_id
      AND status IN ('queued', 'sending')
    RETURNING * INTO b;

    RETURN COALESCE(to_jsonb(b), '{}'::jsonb);
  END IF;

  IF p_status NOT IN ('sent', 'skipped', 'skipped_dnd', 'skipped_missing_endpoint', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid recipient terminal status';
  END IF;

  UPDATE public.crm_bulk_recipients
  SET status = p_status,
      thread_id = COALESCE(p_thread_id, thread_id),
      attempt_id = COALESCE(p_attempt_id, attempt_id),
      workflow_run_id = COALESCE(p_workflow_run_id, workflow_run_id),
      provider_id = COALESCE(p_provider_id, provider_id),
      skip_or_error_reason = COALESCE(left(p_reason, 300), skip_or_error_reason),
      rendered_subject = COALESCE(p_rendered_subject, rendered_subject),
      rendered_body = COALESCE(p_rendered_body, rendered_body),
      sent_at = CASE WHEN p_status = 'sent' THEN now() ELSE sent_at END,
      updated_at = now()
  WHERE id = r.id;

  SELECT * INTO b FROM public.crm_bulk_batches WHERE id = r.batch_id FOR UPDATE;

  UPDATE public.crm_bulk_batches
  SET sent_count = (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status = 'sent'),
      queued_count = (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status IN ('queued', 'claiming')),
      failed_count = (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status = 'failed'),
      skipped_dnd_count = (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status = 'skipped_dnd'),
      skipped_missing_endpoint_count = (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status = 'skipped_missing_endpoint'),
      status = CASE
        WHEN status IN ('paused', 'cancelled') THEN status
        WHEN (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status IN ('queued', 'claiming')) = 0
          THEN CASE
            WHEN (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status = 'sent') = 0
             AND (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status = 'failed') > 0
            THEN 'failed'
            ELSE 'completed'
          END
        ELSE 'sending'
      END,
      completed_at = CASE
        WHEN status NOT IN ('paused', 'cancelled')
         AND (SELECT count(*) FROM public.crm_bulk_recipients WHERE batch_id = r.batch_id AND status IN ('queued', 'claiming')) = 0
        THEN COALESCE(completed_at, now())
        ELSE completed_at
      END,
      updated_at = now()
  WHERE id = r.batch_id
  RETURNING * INTO b;

  RETURN to_jsonb(b);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_finish_recipient(uuid, text, uuid, uuid, text, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_finish_recipient(uuid, text, uuid, uuid, text, text, text, text, text, uuid) TO service_role;

-- Service helper to enroll a bulk recipient into a target Published workflow cleanly.
CREATE OR REPLACE FUNCTION public.crm_bulk_enroll_workflow(
  p_location uuid,
  p_workflow_id uuid,
  p_thread_id uuid,
  p_event_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_run_id uuid;
BEGIN
  BEGIN
    v_run_id := public.crm_suite_enroll(p_location, p_workflow_id, p_thread_id, p_event_key);
    RETURN jsonb_build_object('enrolled', true, 'skipped', false, 'run_id', v_run_id);
  EXCEPTION WHEN raise_exception THEN
    RETURN jsonb_build_object('enrolled', false, 'skipped', true, 'reason', SQLERRM);
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_enroll_workflow(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_enroll_workflow(uuid, uuid, uuid, text) TO service_role;

-- ===========================================================================
-- 2. Contact Tag Helper, Multi-Trigger Support & `customer_replied` Trigger
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.crm_suite_contact_tag_names(
  p_location uuid,
  p_thread uuid
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH t_info AS (
    SELECT id, family_id FROM public.crm_threads WHERE id = p_thread AND location_id = p_location
  ),
  taggings AS (
    SELECT r.data->>'tag_id' AS tag_id
    FROM public.crm_suite_records r, t_info
    WHERE r.location_id = p_location
      AND r.kind = 'tagging'
      AND (
        r.data->>'entity_id' = t_info.id::text
        OR r.data->>'entity_id' = 'thread:' || t_info.id::text
        OR (t_info.family_id IS NOT NULL AND (r.data->>'entity_id' = t_info.family_id::text OR r.data->>'entity_id' = 'family:' || t_info.family_id::text))
      )
  )
  SELECT COALESCE(array_agg(DISTINCT lower(trim(COALESCE(tag_rec.data->>'name', tg.tag_id)))), ARRAY[]::text[])
  FROM taggings tg
  LEFT JOIN public.crm_suite_records tag_rec
    ON tag_rec.location_id = p_location
   AND tag_rec.kind = 'tag'
   AND tag_rec.id::text = tg.tag_id;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_contact_tag_names(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_contact_tag_names(uuid, uuid) TO service_role;

-- Helper: evaluate whether a single trigger object matches an emitted event + payload.
CREATE OR REPLACE FUNCTION public.crm_suite_trigger_matches(
  p_location uuid,
  p_thread uuid,
  p_trigger jsonb,
  p_event text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_type text := COALESCE(p_trigger->>'type', '');
  v_filters jsonb := COALESCE(p_trigger->'filters', '{}'::jsonb);
  v_req_wf text;
  v_body text;
  v_phrases jsonb;
  v_phrase text;
  v_phrase_matched boolean;
  v_req_tags jsonb;
  v_contact_tags text[];
  v_tag text;
  v_t public.crm_threads%ROWTYPE;
  v_op jsonb;
BEGIN
  IF v_type <> p_event THEN
    RETURN false;
  END IF;

  -- Check standard source/program/stage filters if present on the trigger
  IF NULLIF(v_filters->>'source', '') IS NOT NULL
     OR NULLIF(v_filters->>'program', '') IS NOT NULL
     OR NULLIF(v_filters->>'stage', '') IS NOT NULL THEN
    SELECT * INTO v_t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
    SELECT data INTO v_op FROM public.crm_suite_records
    WHERE location_id = p_location AND kind = 'opportunity' AND external_key = p_thread::text;
    IF NULLIF(v_filters->>'source', '') IS NOT NULL AND COALESCE(v_op->>'source', '') <> v_filters->>'source' THEN
      RETURN false;
    END IF;
    IF NULLIF(v_filters->>'program', '') IS NOT NULL AND COALESCE(v_op->>'program', '') <> v_filters->>'program' THEN
      RETURN false;
    END IF;
    IF NULLIF(v_filters->>'stage', '') IS NOT NULL AND COALESCE(v_t.data->>'stage', '') <> v_filters->>'stage' THEN
      RETURN false;
    END IF;
  END IF;

  IF p_event = 'customer_replied' THEN
    v_req_wf := NULLIF(trim(COALESCE(v_filters->>'replied_to_workflow_id', '')), '');
    IF v_req_wf IS NOT NULL THEN
      IF COALESCE(p_payload->>'replied_to_workflow_id', '') <> v_req_wf
         AND NOT (
           jsonb_typeof(p_payload->'enrolled_workflow_ids') = 'array'
           AND (p_payload->'enrolled_workflow_ids') ? v_req_wf
         )
         AND NOT EXISTS (
           SELECT 1
           FROM public.crm_suite_records r
           WHERE r.location_id = p_location
             AND r.kind = 'run'
             AND r.data->>'thread_id' = p_thread::text
             AND r.data->>'workflow_id' = v_req_wf
             AND r.data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email')
         ) THEN
        RETURN false;
      END IF;
    END IF;

    v_phrases := v_filters->'contains_phrases';
    IF jsonb_typeof(v_phrases) = 'array' AND jsonb_array_length(v_phrases) > 0 THEN
      v_body := lower(COALESCE(p_payload->>'message_body', ''));
      v_phrase_matched := false;
      FOR v_phrase IN SELECT value FROM jsonb_array_elements_text(v_phrases) LOOP
        IF length(trim(v_phrase)) > 0 AND position(lower(trim(v_phrase)) IN v_body) > 0 THEN
          v_phrase_matched := true;
          EXIT;
        END IF;
      END LOOP;
      IF NOT v_phrase_matched THEN
        RETURN false;
      END IF;
    END IF;

    v_req_tags := v_filters->'contact_has_tags';
    IF jsonb_typeof(v_req_tags) = 'array' AND jsonb_array_length(v_req_tags) > 0 THEN
      v_contact_tags := public.crm_suite_contact_tag_names(p_location, p_thread);
      FOR v_tag IN SELECT value FROM jsonb_array_elements_text(v_req_tags) LOOP
        IF length(trim(v_tag)) > 0 AND NOT (lower(trim(v_tag)) = ANY(v_contact_tags)) THEN
          RETURN false;
        END IF;
      END LOOP;
    END IF;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_trigger_matches(uuid, uuid, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_trigger_matches(uuid, uuid, jsonb, text, jsonb) TO service_role;

-- Update crm_suite_emit to support multiple triggers per workflow and optional p_payload.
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
  v_triggers jsonb;
  v_trig jsonb;
  v_matched boolean;
BEGIN
  FOR w IN
    SELECT * FROM public.crm_suite_records
    WHERE location_id = p_location
      AND kind = 'workflow'
      AND data->>'status' = 'published'
      AND NOT COALESCE((data->>'pause_new')::boolean, true)
  LOOP
    v_matched := false;
    v_triggers := w.data->'triggers';

    IF jsonb_typeof(v_triggers) = 'array' AND jsonb_array_length(v_triggers) > 0 THEN
      FOR v_trig IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
        IF public.crm_suite_trigger_matches(p_location, p_thread, v_trig, p_event, COALESCE(p_payload, '{}'::jsonb)) THEN
          v_matched := true;
          EXIT;
        END IF;
      END LOOP;
    ELSE
      -- Backwards-compatible single trigger match
      IF w.data->>'trigger' = p_event THEN
        IF p_event = 'customer_replied' THEN
          v_matched := public.crm_suite_trigger_matches(
            p_location,
            p_thread,
            jsonb_build_object('type', p_event, 'filters', COALESCE(w.data->'filters', '{}'::jsonb)),
            p_event,
            COALESCE(p_payload, '{}'::jsonb)
          );
        ELSE
          v_matched := true;
        END IF;
      END IF;
    END IF;

    IF v_matched THEN
      BEGIN
        PERFORM public.crm_suite_enroll(p_location, w.id, p_thread, p_key);
      EXCEPTION WHEN raise_exception THEN
        PERFORM public.crm_suite_record(
          p_location,
          'audit',
          'entry:' || w.id || ':' || p_key,
          jsonb_build_object('kind', 'entry excluded', 'workflow_id', w.id, 'thread_id', p_thread, 'reason', SQLERRM)
        );
      END;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) TO service_role;

-- Update crm_messaging_receive: on non-STOP inbound SMS, emit customer_replied with last outbound workflow_id & bulk_batch_id.
CREATE OR REPLACE FUNCTION public.crm_messaging_receive(
  p_location uuid,
  p_channel text,
  p_attempt uuid,
  p_provider_id text,
  p_status text,
  p_endpoint text,
  p_body text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  a public.crm_messaging_attempts%ROWTYPE;
  v_last_out public.crm_messaging_attempts%ROWTYPE;
  eid uuid;
  v_run public.crm_suite_records%ROWTYPE;
  v_stopped integer := 0;
  v_is_stop boolean := false;
  v_enrolled_wf_ids jsonb := '[]'::jsonb;
BEGIN
  IF p_status IS NOT NULL THEN
    SELECT * INTO a FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel
      AND (id = p_attempt OR provider_id = p_provider_id)
    FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"ignored":true}'::jsonb; END IF;
    INSERT INTO public.crm_messaging_receipts VALUES (p_location, p_channel, p_provider_id || ':' || p_status, p_status, now()) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN '{"duplicate":true}'::jsonb; END IF;
    UPDATE public.crm_messaging_attempts SET status = p_status, provider_id = COALESCE(provider_id, p_provider_id) WHERE id = a.id;
    UPDATE public.crm_threads SET data = data || jsonb_build_object(
      'events', COALESCE(data->'events', '[]') || crm_event(p_channel || ' delivery', 'provider', 'Delivery status', p_status, false)
    ) WHERE id = a.thread_id AND location_id = p_location;
    RETURN '{"recorded":true}'::jsonb;
  END IF;

  IF p_body IS NOT NULL THEN
    SELECT * INTO a FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND endpoint = p_endpoint
    ORDER BY created_at DESC LIMIT 1;
    IF NOT FOUND THEN RETURN '{"unmatched":true}'::jsonb; END IF;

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
      'events', COALESCE(data->'events', '[]') || (
        crm_event(p_channel || ' inbound', 'contact', p_body, 'received', false)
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
        SET data = (data - 'pending_sms' - 'pending_email' - 'waiting_step') || jsonb_build_object(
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

      -- Phase 2: On non-STOP inbound SMS, emit customer_replied with last outbound workflow_id & bulk_batch_id.
      IF NOT v_is_stop THEN
        SELECT * INTO v_last_out
        FROM public.crm_messaging_attempts
        WHERE location_id = p_location
          AND thread_id = a.thread_id
          AND status <> 'received'
        ORDER BY created_at DESC
        LIMIT 1;

        PERFORM public.crm_suite_emit(
          p_location,
          'customer_replied',
          a.thread_id,
          'reply:' || eid::text,
          jsonb_build_object(
            'message_body', p_body,
            'replied_to_workflow_id', v_last_out.workflow_id,
            'enrolled_workflow_ids', v_enrolled_wf_ids,
            'bulk_batch_id', v_last_out.bulk_batch_id
          )
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('recorded', true, 'stopped_runs', v_stopped);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_messaging_receive(uuid, text, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_receive(uuid, text, uuid, text, text, text, text) TO service_role;

-- ===========================================================================
-- 3. Phase 2 Steps: remove_tag, email, find_opportunity, Enhanced branch
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.crm_suite_validate(p_steps jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  s jsonb;
  target text;
  v_field text;
BEGIN
  IF jsonb_typeof(p_steps) <> 'array' OR jsonb_array_length(p_steps) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'A workflow requires 1–40 steps';
  END IF;
  IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_steps) x) <> jsonb_array_length(p_steps) THEN
    RAISE EXCEPTION 'Every step requires a unique identifier';
  END IF;

  FOR s IN SELECT * FROM jsonb_array_elements(p_steps) LOOP
    IF COALESCE(s->>'id', '') !~ '^[a-zA-Z0-9_-]{1,60}$'
       OR COALESCE(s->>'type', '') NOT IN (
         'wait', 'branch', 'reply_or_timeout', 'task', 'tag', 'remove_tag',
         'draft', 'sms', 'email', 'find_opportunity', 'exit'
       ) THEN
      RAISE EXCEPTION 'Unsupported step or channel';
    END IF;

    IF s->>'type' IN ('wait', 'reply_or_timeout')
       AND COALESCE((s->>'minutes')::int, 0) NOT BETWEEN 1 AND 43200 THEN
      RAISE EXCEPTION 'Wait must be 1–43200 minutes';
    END IF;

    IF s->>'type' IN ('task', 'draft', 'sms') THEN
      IF COALESCE(length(trim(s->>'text')), 0) NOT BETWEEN 1 AND 1600 THEN
        RAISE EXCEPTION 'Nonblank step wording required';
      END IF;
      PERFORM public.crm_suite_validate_tokens(s->>'text', NULL);
    END IF;

    IF s->>'type' = 'email' THEN
      IF COALESCE(length(trim(s->>'subject')), 0) NOT BETWEEN 1 AND 200 OR COALESCE(s->>'subject', '') ~ E'[\r\n]' THEN
        RAISE EXCEPTION 'Email step requires a single-line subject (1-200 chars)';
      END IF;
      IF COALESCE(length(trim(s->>'text')), 0) NOT BETWEEN 1 AND 4000 THEN
        RAISE EXCEPTION 'Email step requires a body (1-4000 chars)';
      END IF;
      PERFORM public.crm_suite_validate_tokens(s->>'subject', NULL);
      PERFORM public.crm_suite_validate_tokens(s->>'text', NULL);
    END IF;

    IF s->>'type' = 'find_opportunity' THEN
      IF NULLIF(s->>'status', '') IS NOT NULL AND s->>'status' NOT IN ('Open', 'Won', 'Lost', 'Abandoned') THEN
        RAISE EXCEPTION 'Invalid opportunity status filter';
      END IF;
    END IF;

    IF s->>'type' = 'branch' THEN
      v_field := COALESCE(s->>'field', '');
      IF v_field NOT IN ('stage', 'consent', 'verified', 'hold', 'contact_tag', 'opportunity_found', 'opportunity_status') THEN
        RAISE EXCEPTION 'Unsupported branch field';
      END IF;
      IF NOT (s ? 'yes' AND s ? 'no') THEN
        RAISE EXCEPTION 'Branch requires yes and no paths';
      END IF;
      IF v_field IN ('stage', 'consent', 'verified', 'hold') AND NOT (s ? 'unknown') THEN
        RAISE EXCEPTION 'Branch requires field, yes, no and unknown paths';
      END IF;
      IF v_field = 'contact_tag' THEN
        IF COALESCE(s->>'operator', 'includes_any') NOT IN ('includes_any', 'excludes_all') THEN
          RAISE EXCEPTION 'contact_tag branch operator must be includes_any or excludes_all';
        END IF;
        IF jsonb_typeof(s->'tags') <> 'array' OR jsonb_array_length(s->'tags') = 0 THEN
          RAISE EXCEPTION 'contact_tag branch requires at least one tag';
        END IF;
      END IF;
    END IF;

    IF s->>'type' = 'reply_or_timeout' AND NOT (s ? 'yes' AND s ? 'no') THEN
      RAISE EXCEPTION 'Reply-or-timeout requires reply and timeout targets';
    END IF;

    FOR target IN SELECT value FROM jsonb_each_text(s) WHERE key IN ('yes', 'no', 'unknown', 'next') LOOP
      IF length(trim(COALESCE(target, ''))) > 0
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = target) THEN
        RAISE EXCEPTION 'Branch target not found';
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_validate(jsonb) FROM PUBLIC, anon, authenticated;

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
    IF s->>'type' IN ('task', 'draft', 'sms') THEN
      PERFORM public.crm_suite_validate_tokens(s->>'text', p_location);
    ELSIF s->>'type' = 'email' THEN
      PERFORM public.crm_suite_validate_tokens(s->>'subject', p_location);
      PERFORM public.crm_suite_validate_tokens(s->>'text', p_location);
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_validate_location(jsonb, uuid) FROM PUBLIC, anon, authenticated;

-- Update crm_suite_advance to execute remove_tag, find_opportunity, enhanced branch, and pending_email.
CREATE OR REPLACE FUNCTION public.crm_suite_advance(p_location uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
<<advance>>
DECLARE
  r public.crm_suite_records%ROWTYPE;
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  l public.crm_locations%ROWTYPE;
  d jsonb;
  steps jsonb;
  s jsonb;
  snap jsonb;
  visits jsonb;
  cursor int;
  n int;
  target text;
  result text;
  reason text;
  v_next_window timestamptz;
  v_attempt_key uuid;
  v_contact_tags text[];
  v_step_tags text[];
  v_op_rec record;
  v_last_op jsonb;
  v_field text;
  v_op text;
  v_bool_val boolean;
  v_str_val text;
  v_matched boolean;
BEGIN
  SELECT * INTO l FROM public.crm_locations WHERE location_id = p_location;

  FOR r IN
    SELECT * FROM public.crm_suite_records
    WHERE location_id = p_location
      AND kind = 'run'
      AND data->>'status' IN ('active', 'waiting')
      AND (data->>'next_at')::timestamptz <= now()
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 100
  LOOP
    SELECT * INTO w FROM public.crm_suite_records
    WHERE id = (r.data->>'workflow_id')::uuid AND location_id = p_location AND kind = 'workflow';
    SELECT * INTO t FROM public.crm_threads
    WHERE id = (r.data->>'thread_id')::uuid AND location_id = p_location;

    IF w.id IS NULL OR t.id IS NULL THEN
      UPDATE public.crm_suite_records
      SET data = data || '{"status":"exited","reason":"Workflow or thread missing"}'::jsonb, updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;

    IF COALESCE((w.data->>'pause_outbound')::boolean, false) THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object('next_at', now() + interval '5 minutes', 'reason', 'Workflow outbound paused'),
          updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;

    IF t.data->>'hold' IS NOT NULL THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
        'status', CASE WHEN t.data->>'hold' = 'STOP' THEN 'exited' ELSE 'held' END,
        'reason', 'Contact hold: ' || (t.data->>'hold')
      ), updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;

    d := r.data;
    snap := COALESCE(d->'snapshot', w.data);
    steps := COALESCE(snap->'published_steps', snap->'steps', '[]'::jsonb);
    cursor := COALESCE((d->>'cursor')::int, 0);
    visits := COALESCE(d->'visits', '{}'::jsonb);

    FOR n IN 1..20 LOOP
      s := steps->cursor;
      IF s IS NULL THEN
        d := d || '{"status":"completed","reason":"Completed all workflow steps"}'::jsonb;
        EXIT;
      END IF;

      IF COALESCE((visits->>(s->>'id'))::int, 0) >= 3 THEN
        d := d || '{"status":"held","reason":"Bounded loop reached; requires human review"}'::jsonb;
        EXIT;
      END IF;
      visits := jsonb_set(visits, ARRAY[s->>'id'], to_jsonb(COALESCE((visits->>(s->>'id'))::int, 0) + 1));

      target := NULL;
      result := NULL;

      IF s->>'type' = 'wait' THEN
        IF d->>'waiting_step' = s->>'id' THEN
          d := d - 'waiting_step';
          result := 'Wait elapsed';
        ELSE
          d := d || jsonb_build_object(
            'status', 'waiting',
            'waiting_step', s->>'id',
            'cursor', cursor,
            'next_at', now() + make_interval(mins => (s->>'minutes')::int),
            'reason', 'Waiting ' || (s->>'minutes') || ' minutes',
            'visits', visits
          );
          EXIT;
        END IF;

      ELSIF s->>'type' = 'tag' THEN
        IF NULLIF(s->>'tag_id', '') IS NOT NULL THEN
          PERFORM public.crm_suite_record(
            p_location,
            'tagging',
            'thread:' || t.id::text || ':' || (s->>'tag_id'),
            jsonb_build_object('entity_type', 'thread', 'entity_id', t.id::text, 'tag_id', s->>'tag_id')
          );
        END IF;
        result := 'Applied tag';

      ELSIF s->>'type' = 'remove_tag' THEN
        v_step_tags := ARRAY[]::text[];
        IF NULLIF(s->>'tag_id', '') IS NOT NULL THEN
          v_step_tags := array_append(v_step_tags, lower(trim(s->>'tag_id')));
        END IF;
        IF jsonb_typeof(s->'tags') = 'array' THEN
          SELECT COALESCE(array_agg(lower(trim(x))), ARRAY[]::text[]) || v_step_tags
          INTO v_step_tags
          FROM jsonb_array_elements_text(s->'tags') x;
        END IF;
        IF array_length(v_step_tags, 1) > 0 THEN
          DELETE FROM public.crm_suite_records tr
          WHERE tr.location_id = p_location
            AND tr.kind = 'tagging'
            AND (
              tr.data->>'entity_id' = t.id::text
              OR tr.data->>'entity_id' = 'thread:' || t.id::text
              OR (t.family_id IS NOT NULL AND (tr.data->>'entity_id' = t.family_id::text OR tr.data->>'entity_id' = 'family:' || t.family_id::text))
            )
            AND (
              lower(trim(COALESCE(tr.data->>'tag_id', ''))) = ANY(v_step_tags)
              OR EXISTS (
                SELECT 1 FROM public.crm_suite_records tag_rec
                WHERE tag_rec.location_id = p_location
                  AND tag_rec.kind = 'tag'
                  AND tag_rec.id::text = tr.data->>'tag_id'
                  AND lower(trim(COALESCE(tag_rec.data->>'name', ''))) = ANY(v_step_tags)
              )
            );
        END IF;
        result := 'Removed tag(s)';

      ELSIF s->>'type' = 'find_opportunity' THEN
        SELECT o.id, o.status, o.pipeline_id, o.stage_id
        INTO v_op_rec
        FROM public.crm_sales_opportunities o
        WHERE o.location_id = p_location
          AND (
            o.thread_id = t.id
            OR o.contact_id = 'thread:' || t.id::text
            OR (t.family_id IS NOT NULL AND o.contact_id = 'family:' || t.family_id::text)
          )
          AND (NULLIF(s->>'status', '') IS NULL OR o.status = s->>'status')
          AND (NULLIF(s->>'pipeline_id', '') IS NULL OR o.pipeline_id::text = s->>'pipeline_id')
          AND (NULLIF(s->>'stage_id', '') IS NULL OR o.stage_id::text = s->>'stage_id')
        ORDER BY o.updated_at DESC
        LIMIT 1;

        IF FOUND THEN
          v_last_op := jsonb_build_object(
            'found', true,
            'opportunity_id', v_op_rec.id,
            'status', v_op_rec.status,
            'pipeline_id', v_op_rec.pipeline_id,
            'stage_id', v_op_rec.stage_id
          );
          result := 'Found opportunity (' || v_op_rec.status || ')';
        ELSE
          v_last_op := jsonb_build_object(
            'found', false,
            'opportunity_id', NULL,
            'status', NULL,
            'pipeline_id', NULL,
            'stage_id', NULL
          );
          result := 'No matching opportunity found';
        END IF;
        d := jsonb_set(d, '{last_opportunity}', v_last_op, true);

      ELSIF s->>'type' = 'task' THEN
        PERFORM public.crm_suite_record(
          p_location,
          'task',
          'run:' || r.id::text || ':' || (s->>'id'),
          jsonb_build_object('thread_id', t.id, 'title', s->>'text', 'status', 'open', 'workflow_id', w.id)
        );
        result := 'Created staff task';

      ELSIF s->>'type' = 'draft' THEN
        UPDATE public.crm_threads
        SET data = data || jsonb_build_object('sms_draft', s->>'text', 'revision', (data->>'revision')::int + 1)
        WHERE id = t.id AND location_id = p_location;
        result := 'Saved draft message';

      ELSIF s->>'type' = 'sms' THEN
        v_next_window := public.crm_workflow_next_window_start(now(), COALESCE(l.timezone, 'America/Chicago'), snap->'time_window');
        IF v_next_window IS NOT NULL THEN
          d := d || jsonb_build_object(
            'status', 'waiting',
            'cursor', cursor,
            'next_at', v_next_window,
            'reason', 'Deferred outside workflow time window',
            'visits', visits
          );
          EXIT;
        END IF;

        v_attempt_key := gen_random_uuid();
        d := d || jsonb_build_object(
          'status', 'pending_sms',
          'cursor', cursor,
          'next_at', now(),
          'reason', 'Queued for workflow SMS dispatch',
          'visits', visits,
          'pending_sms', jsonb_build_object(
            'step_id', s->>'id',
            'cursor', cursor,
            'text', s->>'text',
            'attempt_key', v_attempt_key,
            'queued_at', now()
          )
        );
        EXIT;

      ELSIF s->>'type' = 'email' THEN
        v_next_window := public.crm_workflow_next_window_start(now(), COALESCE(l.timezone, 'America/Chicago'), snap->'time_window');
        IF v_next_window IS NOT NULL THEN
          d := d || jsonb_build_object(
            'status', 'waiting',
            'cursor', cursor,
            'next_at', v_next_window,
            'reason', 'Deferred outside workflow time window',
            'visits', visits
          );
          EXIT;
        END IF;

        v_attempt_key := gen_random_uuid();
        d := d || jsonb_build_object(
          'status', 'pending_email',
          'cursor', cursor,
          'next_at', now(),
          'reason', 'Queued for workflow email dispatch',
          'visits', visits,
          'pending_email', jsonb_build_object(
            'step_id', s->>'id',
            'cursor', cursor,
            'subject', s->>'subject',
            'text', s->>'text',
            'attempt_key', v_attempt_key,
            'queued_at', now()
          )
        );
        EXIT;

      ELSIF s->>'type' = 'branch' THEN
        v_field := COALESCE(s->>'field', 'stage');
        IF v_field = 'contact_tag' THEN
          v_contact_tags := public.crm_suite_contact_tag_names(p_location, t.id);
          v_op := COALESCE(s->>'operator', 'includes_any');
          SELECT COALESCE(array_agg(lower(trim(x))), ARRAY[]::text[])
          INTO v_step_tags
          FROM jsonb_array_elements_text(COALESCE(s->'tags', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;

          IF v_op = 'excludes_all' THEN
            v_matched := NOT (v_contact_tags && v_step_tags);
          ELSE
            v_matched := (v_contact_tags && v_step_tags);
          END IF;
          target := CASE WHEN v_matched THEN s->>'yes' ELSE s->>'no' END;
          result := 'contact_tag ' || v_op || ' -> ' || CASE WHEN v_matched THEN 'yes' ELSE 'no' END;

        ELSIF v_field = 'opportunity_found' THEN
          IF d ? 'last_opportunity' THEN
            v_bool_val := COALESCE((d->'last_opportunity'->>'found')::boolean, false);
          ELSE
            SELECT EXISTS (
              SELECT 1 FROM public.crm_sales_opportunities o
              WHERE o.location_id = p_location
                AND (o.thread_id = t.id OR o.contact_id = 'thread:' || t.id::text OR (t.family_id IS NOT NULL AND o.contact_id = 'family:' || t.family_id::text))
            ) INTO v_bool_val;
          END IF;
          v_matched := (lower(COALESCE(s->>'equals', 'true')) = CASE WHEN v_bool_val THEN 'true' ELSE 'false' END);
          target := CASE WHEN v_matched THEN s->>'yes' ELSE s->>'no' END;
          result := 'opportunity_found=' || v_bool_val::text || ' -> ' || CASE WHEN v_matched THEN 'yes' ELSE 'no' END;

        ELSIF v_field = 'opportunity_status' THEN
          IF d ? 'last_opportunity' THEN
            v_str_val := d->'last_opportunity'->>'status';
          ELSE
            SELECT o.status INTO v_str_val
            FROM public.crm_sales_opportunities o
            WHERE o.location_id = p_location
              AND (o.thread_id = t.id OR o.contact_id = 'thread:' || t.id::text OR (t.family_id IS NOT NULL AND o.contact_id = 'family:' || t.family_id::text))
            ORDER BY o.updated_at DESC LIMIT 1;
          END IF;
          v_matched := (lower(COALESCE(v_str_val, '')) = lower(COALESCE(s->>'equals', '')));
          target := CASE WHEN v_matched THEN s->>'yes' ELSE s->>'no' END;
          result := 'opportunity_status=' || COALESCE(v_str_val, 'none') || ' -> ' || CASE WHEN v_matched THEN 'yes' ELSE 'no' END;

        ELSE
          v_str_val := t.data->>(CASE WHEN v_field = 'verified' THEN 'guardian_verified' ELSE v_field END);
          IF v_str_val IS NULL THEN
            target := s->>'unknown';
            result := 'Branch unknown';
          ELSIF lower(v_str_val) = lower(COALESCE(s->>'equals', '')) THEN
            target := s->>'yes';
            result := 'Branch yes';
          ELSE
            target := s->>'no';
            result := 'Branch no';
          END IF;
        END IF;

      ELSIF s->>'type' = 'reply_or_timeout' THEN
        IF d->>'waiting_step' = s->>'id' THEN
          d := d - 'waiting_step';
          target := s->>'no';
          result := 'Wait expired; timeout path';
        ELSE
          d := d || jsonb_build_object(
            'status', 'waiting',
            'waiting_step', s->>'id',
            'cursor', cursor,
            'next_at', now() + make_interval(mins => (s->>'minutes')::int),
            'reason', 'Waiting for reply or timeout',
            'visits', visits
          );
          EXIT;
        END IF;

      ELSIF s->>'type' = 'exit' THEN
        d := d || jsonb_build_object(
          'status', 'completed',
          'reason', 'Exited workflow',
          'visits', visits,
          'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object('step', s->>'id', 'type', 'exit', 'result', 'Exited workflow', 'at', now())
          )
        );
        EXIT;
      END IF;

      d := jsonb_set(
        d,
        '{history}',
        COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object('step', s->>'id', 'type', s->>'type', 'result', COALESCE(result, 'Executed'), 'at', now())
        ),
        true
      );

      target := COALESCE(NULLIF(target, ''), NULLIF(s->>'next', ''));
      IF target IS NULL THEN
        cursor := cursor + 1;
      ELSE
        SELECT ordinality::int - 1 INTO cursor
        FROM jsonb_array_elements(steps) WITH ORDINALITY
        WHERE value->>'id' = target;
        IF cursor IS NULL THEN
          d := d || '{"status":"completed","reason":"Branch target exited"}'::jsonb;
          EXIT;
        END IF;
      END IF;
      d := d || jsonb_build_object('cursor', cursor, 'visits', visits);
    END LOOP;

    UPDATE public.crm_suite_records SET data = d, updated_at = now() WHERE id = r.id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_advance(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_advance(uuid) TO service_role;

-- Claim pending workflow email steps (mirrors crm_workflow_claim_pending_sms).
CREATE OR REPLACE FUNCTION public.crm_workflow_claim_pending_email(
  p_location uuid DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_worker_id text DEFAULT 'wf-worker'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 50));
  v_claimed jsonb := '[]'::jsonb;
BEGIN
  UPDATE public.crm_suite_records
  SET data = jsonb_set(data, '{pending_email,claimed_at}', 'null'::jsonb, true) - 'claimed_by',
      updated_at = now()
  WHERE kind = 'run'
    AND data->>'status' = 'pending_email'
    AND (data->'pending_email'->>'claimed_at') IS NOT NULL
    AND (data->'pending_email'->>'claimed_at')::timestamptz < now() - interval '5 minutes'
    AND (p_location IS NULL OR location_id = p_location);

  WITH due AS (
    SELECT r.id
    FROM public.crm_suite_records r
    WHERE r.kind = 'run'
      AND r.data->>'status' = 'pending_email'
      AND (r.data->'pending_email'->>'claimed_at' IS NULL OR r.data->'pending_email'->>'claimed_at' = 'null')
      AND (p_location IS NULL OR r.location_id = p_location)
    ORDER BY r.updated_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT v_limit
  ),
  marked AS (
    UPDATE public.crm_suite_records r
    SET data = jsonb_set(
          jsonb_set(r.data, '{pending_email,claimed_at}', to_jsonb(now()), true),
          '{pending_email,claimed_by}', to_jsonb(p_worker_id), true
        ),
        updated_at = now()
    FROM due
    WHERE r.id = due.id
    RETURNING r.*
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'run_id', m.id,
      'tenant_id', m.tenant_id,
      'location_id', m.location_id,
      'workflow_id', m.data->>'workflow_id',
      'workflow_name', COALESCE(m.data->'snapshot'->>'name', 'Workflow'),
      'thread_id', m.data->>'thread_id',
      'cursor', COALESCE((m.data->'pending_email'->>'cursor')::int, (m.data->>'cursor')::int, 0),
      'step_id', m.data->'pending_email'->>'step_id',
      'subject', COALESCE(m.data->'pending_email'->>'subject', ''),
      'text', COALESCE(m.data->'pending_email'->>'text', ''),
      'attempt_key', m.data->'pending_email'->>'attempt_key',
      'actor_id', COALESCE(
        NULLIF(m.data->'snapshot'->>'published_by', ''),
        (SELECT u.id::text FROM public.user_roles u WHERE u.tenant_id = m.tenant_id AND u.role IN ('owner', 'admin', 'super_admin') LIMIT 1)
      ),
      'contact_id', COALESCE('family:' || t.family_id::text, 'thread:' || t.id::text),
      'contact_name', COALESCE(t.data->>'parent', 'Contact'),
      'thread_revision', COALESCE((t.data->>'revision')::int, 1),
      'location_name', COALESCE(loc.name, 'Location'),
      'location_timezone', COALESCE(cl.timezone, loc.timezone, 'America/Chicago')
    )
  ), '[]'::jsonb)
  INTO v_claimed
  FROM marked m
  JOIN public.crm_threads t ON t.id = (m.data->>'thread_id')::uuid AND t.location_id = m.location_id
  LEFT JOIN public.locations loc ON loc.id = m.location_id
  LEFT JOIN public.crm_locations cl ON cl.location_id = m.location_id;

  RETURN v_claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_workflow_claim_pending_email(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_claim_pending_email(uuid, integer, text) TO service_role;

-- Complete a claimed workflow email step.
CREATE OR REPLACE FUNCTION public.crm_workflow_finish_email(
  p_run_id uuid,
  p_ok boolean,
  p_reason text DEFAULT NULL,
  p_rendered_subject text DEFAULT NULL,
  p_rendered_body text DEFAULT NULL,
  p_attempt_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_suite_records%ROWTYPE;
  v_cursor integer;
  v_step_id text;
  v_steps jsonb;
  v_next_status text;
  v_next_data jsonb;
BEGIN
  SELECT * INTO r FROM public.crm_suite_records WHERE id = p_run_id AND kind = 'run' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"missing":true}'::jsonb; END IF;
  IF r.data->>'status' IS DISTINCT FROM 'pending_email' THEN
    RETURN jsonb_build_object('preserved', true, 'status', r.data->>'status');
  END IF;

  v_cursor := COALESCE((r.data->'pending_email'->>'cursor')::int, (r.data->>'cursor')::int, 0);
  v_step_id := r.data->'pending_email'->>'step_id';
  v_steps := COALESCE(r.data->'snapshot'->'published_steps', r.data->'snapshot'->'steps', '[]'::jsonb);

  IF p_ok THEN
    v_next_status := CASE WHEN v_cursor + 1 >= jsonb_array_length(v_steps) THEN 'completed' ELSE 'active' END;
    v_next_data := (r.data - 'pending_email') || jsonb_build_object(
      'status', v_next_status,
      'cursor', v_cursor + 1,
      'next_at', now(),
      'reason', COALESCE(p_reason, 'Workflow email dispatched'),
      'history', COALESCE(r.data->'history', '[]'::jsonb) || jsonb_build_array(
        jsonb_build_object(
          'step', v_step_id,
          'type', 'email',
          'status', 'sent',
          'result', COALESCE(p_reason, 'Workflow email dispatched'),
          'rendered_subject', p_rendered_subject,
          'rendered_body', p_rendered_body,
          'attempt_id', p_attempt_id,
          'at', now()
        )
      )
    );
  ELSE
    v_next_data := (r.data - 'pending_email') || jsonb_build_object(
      'status', 'held',
      'cursor', v_cursor,
      'reason', COALESCE(left(p_reason, 300), 'Workflow email failed'),
      'history', COALESCE(r.data->'history', '[]'::jsonb) || jsonb_build_array(
        jsonb_build_object(
          'step', v_step_id,
          'type', 'email',
          'status', 'failed',
          'result', COALESCE(left(p_reason, 300), 'Workflow email failed'),
          'at', now()
        )
      )
    );
  END IF;

  UPDATE public.crm_suite_records SET data = v_next_data, updated_at = now() WHERE id = r.id;
  RETURN jsonb_build_object('run_id', r.id, 'status', v_next_data->>'status');
END;
$$;

REVOKE ALL ON FUNCTION public.crm_workflow_finish_email(uuid, boolean, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_finish_email(uuid, boolean, text, text, text, uuid) TO service_role;

-- Extend crm_workflow_save_settings with optional p_triggers jsonb DEFAULT NULL.
CREATE OR REPLACE FUNCTION public.crm_workflow_save_settings(
  p_location uuid,
  p_workflow_id uuid,
  p_time_window jsonb DEFAULT NULL,
  p_stop_on_response boolean DEFAULT false,
  p_triggers jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l public.crm_locations%ROWTYPE;
  r public.crm_suite_records%ROWTYPE;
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

  IF p_triggers IS NOT NULL AND jsonb_typeof(p_triggers) = 'array' THEN
    v_next := jsonb_set(v_next, '{triggers}', p_triggers, true);
  END IF;

  UPDATE public.crm_suite_records
  SET data = v_next, updated_at = now()
  WHERE id = r.id;

  RETURN jsonb_build_object(
    'id', r.id,
    'time_window', v_window,
    'stop_on_response', COALESCE(p_stop_on_response, false),
    'triggers', v_next->'triggers'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_workflow_save_settings(uuid, uuid, jsonb, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_workflow_save_settings(uuid, uuid, jsonb, boolean, jsonb) TO authenticated, service_role;

COMMIT;
