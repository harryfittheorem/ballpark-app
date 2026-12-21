-- Fix Customer Replied trigger evaluation & enrollment re-entry checks:
-- 1. Exclude test runs, test SMS logs, and reply-skip logs from reentry='never' / duplicate-enrollment checks
--    so running "Test workflow" on a contact never blocks real Customer Replied (or other) triggers.
-- 2. In crm_suite_customer_replied_eval, match specific-workflow filters when the contact is currently
--    enrolled in OR has a real run in that workflow (including completed / stopped_on_response runs).
-- 3. In crm_messaging_receive, prefer the latest outbound SMS with a workflow_id for workflow attribution
--    so a manual SMS sent after a workflow SMS does not erase workflow attribution.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_suite_enroll_with_meta(
  p_location uuid,
  p_workflow uuid,
  p_thread uuid,
  p_event text,
  p_meta jsonb DEFAULT '{}'::jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  rid uuid;
  identity_key text;
  filters jsonb;
  op jsonb;
  v_meta jsonb := COALESCE(p_meta, '{}'::jsonb);
  v_is_test boolean := COALESCE((COALESCE(p_meta, '{}'::jsonb)->>'is_test_run')::boolean, false);
  v_source text;
  v_trigger_type text;
  v_trigger_id text;
  v_trigger_label text;
  v_source_wf_id text;
  v_source_wf_name text;
  v_enrollment_reason text;
  v_trigger_payload jsonb;
  v_steps jsonb;
  v_run_snapshot jsonb;
  v_first_step jsonb;
  v_first_step_id text;
  v_first_step_type text;
  v_first_step_label text;
  v_contact_name text;
  v_contact_athlete text;
  v_contact_email text;
  v_external_key text;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO w FROM public.crm_suite_records WHERE id = p_workflow AND location_id = p_location AND kind = 'workflow';
  SELECT * INTO t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
  IF w.id IS NULL OR t.id IS NULL THEN
    RAISE EXCEPTION 'Workflow or thread not available in this location';
  END IF;

  IF NOT v_is_test THEN
    filters := COALESCE(w.data->'filters', '{}'::jsonb);
    SELECT data INTO op FROM public.crm_suite_records WHERE location_id = p_location AND kind = 'opportunity' AND external_key = t.id::text;
    IF (NULLIF(filters->>'source', '') IS NOT NULL AND COALESCE(op->>'source', '') <> filters->>'source') OR
       (NULLIF(filters->>'program', '') IS NOT NULL AND COALESCE(op->>'program', '') <> filters->>'program') OR
       (NULLIF(filters->>'stage', '') IS NOT NULL AND t.data->>'stage' <> filters->>'stage') THEN
      RAISE EXCEPTION 'Workflow filter excluded this opportunity';
    END IF;

    IF w.data->>'status' <> 'published' OR COALESCE((w.data->>'pause_new')::boolean, true) THEN
      RAISE EXCEPTION 'Workflow is not accepting new entries';
    END IF;

    IF COALESCE(w.data->>'reentry', 'never') = 'never' AND EXISTS (
      SELECT 1 FROM public.crm_suite_records
      WHERE location_id = p_location AND kind = 'run'
        AND data->>'workflow_id' = w.id::text
        AND data->>'thread_id' = t.id::text
        AND COALESCE((data->>'is_test_run')::boolean, false) = false
        AND COALESCE((data->>'is_test_sms')::boolean, false) = false
        AND COALESCE((data->>'is_reply_log')::boolean, false) = false
        AND (
          COALESCE(p_meta->>'trigger_type', '') IS DISTINCT FROM 'appointment_status'
          OR (
            COALESCE(data->>'entry_booking_id', '') = COALESCE(p_meta->'trigger_payload'->>'booking_id', '')
            AND (
              COALESCE(data->>'entry_appointment_status', '') = public.crm_normalize_appointment_status(p_meta->'trigger_payload'->>'status')
              OR (
                COALESCE(data->>'entry_appointment_status', '') = ''
                AND public.crm_normalize_appointment_status(p_meta->'trigger_payload'->>'status') = 'confirmed'
              )
            )
          )
        )
    ) THEN
      RAISE EXCEPTION 'Re-entry disabled for this workflow';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.crm_suite_records
    WHERE location_id = p_location AND kind = 'run'
      AND data->>'workflow_id' = w.id::text
      AND data->>'thread_id' = t.id::text
      AND COALESCE((data->>'is_test_run')::boolean, false) = false
      AND COALESCE((data->>'is_test_sms')::boolean, false) = false
      AND COALESCE((data->>'is_reply_log')::boolean, false) = false
      AND data->>'status' IN ('active', 'waiting', 'held', 'pending_sms', 'pending_email')
      AND (
        COALESCE(p_meta->>'trigger_type', '') IS DISTINCT FROM 'appointment_status'
        OR (
          COALESCE(data->>'entry_booking_id', '') = COALESCE(p_meta->'trigger_payload'->>'booking_id', '')
          AND COALESCE(data->>'entry_appointment_status', 'confirmed') = public.crm_normalize_appointment_status(COALESCE(p_meta->'trigger_payload'->>'status', 'confirmed'))
        )
      )
  ) THEN
    RAISE EXCEPTION 'An active enrollment already exists';
  END IF;

  identity_key := w.id::text || ':' || COALESCE(t.family_id::text, t.phone) || ':' ||
    CASE
      WHEN COALESCE(p_meta->>'trigger_type', '') = 'appointment_status' THEN
        'appt:' || COALESCE(NULLIF(p_meta->'trigger_payload'->>'booking_id', ''), t.data->'booking'->>'id', t.id::text)
        || ':' || public.crm_normalize_appointment_status(COALESCE(p_meta->'trigger_payload'->>'status', ''))
      WHEN w.data->>'intent' = 'appointment' THEN COALESCE(t.data->'booking'->>'id', t.id::text)
      ELSE 'campaign'
    END;

  IF NOT v_is_test THEN
    IF EXISTS (
      SELECT 1 FROM public.crm_suite_records
      WHERE location_id = p_location AND kind = 'run'
        AND COALESCE((data->>'is_test_run')::boolean, false) = false
        AND COALESCE((data->>'is_test_sms')::boolean, false) = false
        AND COALESCE((data->>'is_reply_log')::boolean, false) = false
        AND (external_key = identity_key OR data->>'intent_scope' = identity_key)
        AND (data->>'status' IN ('active', 'waiting', 'held', 'pending_sms', 'pending_email') OR w.data->>'reentry' = 'never')
    ) THEN
      RAISE EXCEPTION 'Household already entered this campaign intent';
    END IF;
  END IF;

  -- Resolve enrollment origin & trigger metadata
  v_source := NULLIF(trim(COALESCE(v_meta->>'source', '')), '');
  v_trigger_type := NULLIF(trim(COALESCE(v_meta->>'trigger_type', '')), '');
  v_trigger_id := NULLIF(trim(COALESCE(v_meta->>'trigger_id', '')), '');
  v_trigger_label := NULLIF(trim(COALESCE(v_meta->>'trigger_label', v_meta->>'trigger_name', '')), '');
  v_source_wf_id := NULLIF(trim(COALESCE(v_meta->>'source_workflow_id', '')), '');
  v_source_wf_name := NULLIF(trim(COALESCE(v_meta->>'source_workflow_name', '')), '');
  v_trigger_payload := COALESCE(v_meta->'trigger_payload', '{}'::jsonb);

  IF v_is_test THEN
    v_source := 'test';
  ELSIF v_source IS NULL THEN
    IF p_event LIKE 'manual:%' THEN
      v_source := 'manual';
    ELSIF p_event LIKE 'bulk:%' THEN
      v_source := 'bulk';
    ELSIF p_event LIKE 'workflow-action:%' THEN
      v_source := 'workflow_action';
    ELSIF p_event LIKE 'facebook_lead_form:%' THEN
      v_source := 'trigger';
      v_trigger_type := COALESCE(v_trigger_type, 'facebook_lead_form_submitted');
    ELSIF p_event LIKE 'form:%' OR p_event LIKE 'lead_form:%' THEN
      v_source := 'form';
    ELSE
      v_source := 'trigger';
      v_trigger_type := COALESCE(v_trigger_type, NULLIF(trim(COALESCE(w.data->>'trigger', '')), ''));
    END IF;
  END IF;

  IF v_trigger_label IS NULL AND v_trigger_type IS NOT NULL THEN
    v_trigger_label := public.crm_workflow_trigger_default_label(v_trigger_type);
  END IF;

  v_enrollment_reason := NULLIF(trim(COALESCE(v_meta->>'enrollment_reason', '')), '');
  IF v_enrollment_reason IS NULL THEN
    v_enrollment_reason := CASE v_source
      WHEN 'test' THEN
        CASE WHEN w.data->>'status' = 'published' THEN 'Test workflow run' ELSE 'Test workflow run (Draft)' END
      WHEN 'manual' THEN 'Manual enrollment'
      WHEN 'bulk' THEN 'Bulk enrollment'
      WHEN 'workflow_action' THEN
        CASE WHEN v_source_wf_name IS NOT NULL THEN 'Added by workflow: ' || v_source_wf_name ELSE 'Added by another workflow' END
      WHEN 'form' THEN 'Form submitted'
      ELSE COALESCE(v_trigger_label, public.crm_workflow_trigger_default_label(w.data->>'trigger'))
    END;
  END IF;

  IF v_is_test THEN
    v_steps := CASE
      WHEN w.data->>'status' = 'published' AND jsonb_typeof(w.data->'published_steps') = 'array' AND jsonb_array_length(w.data->'published_steps') > 0
        THEN w.data->'published_steps'
      ELSE COALESCE(w.data->'steps', '[]'::jsonb)
    END;
    IF jsonb_typeof(v_steps) <> 'array' OR jsonb_array_length(v_steps) = 0 THEN
      RAISE EXCEPTION 'Add at least one step before testing this workflow';
    END IF;
    PERFORM public.crm_suite_validate(v_steps);
    v_run_snapshot := w.data || jsonb_build_object('published_steps', v_steps, 'is_test_run', true);
    v_external_key := identity_key || ':test:' || p_event;
  ELSE
    v_steps := COALESCE(w.data->'published_steps', w.data->'steps', '[]'::jsonb);
    v_run_snapshot := w.data;
    v_external_key := identity_key || CASE WHEN w.data->>'reentry' = 'after_exit' THEN ':' || p_event ELSE '' END;
  END IF;

  v_first_step := v_steps->0;
  v_first_step_id := NULLIF(trim(COALESCE(v_first_step->>'id', '')), '');
  v_first_step_type := NULLIF(trim(COALESCE(v_first_step->>'type', '')), '');
  v_first_step_label := CASE
    WHEN v_first_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(v_first_step->>'label', '')), ''), public.crm_workflow_step_default_label(v_first_step_type))
    ELSE NULL
  END;

  v_contact_name := COALESCE(
    NULLIF(trim(COALESCE(t.data->>'parent', '')), ''),
    NULLIF(trim(COALESCE(t.data->>'name', '')), ''),
    NULLIF(trim(COALESCE(t.data->>'athlete', '')), ''),
    NULLIF(trim(COALESCE(t.phone, '')), ''),
    'Contact'
  );
  v_contact_athlete := NULLIF(trim(COALESCE(t.data->>'athlete', '')), '');
  v_contact_email := NULLIF(trim(COALESCE(t.data->>'email', '')), '');

  rid := public.crm_suite_record(
    p_location,
    'run',
    v_external_key,
    jsonb_build_object(
      'intent_scope', identity_key,
      'workflow_id', w.id,
      'version', w.data->'version',
      'thread_id', t.id,
      'contact_name', v_contact_name,
      'contact_athlete', v_contact_athlete,
      'contact_phone', t.phone,
      'contact_email', v_contact_email,
      'status', 'active',
      'cursor', 0,
      'current_step_id', v_first_step_id,
      'current_step_label', v_first_step_label,
      'current_step_type', v_first_step_type,
      'next_at', v_now,
      'entered_at', v_now,
      'event', p_event,
      'is_test_run', v_is_test,
      'enrollment_source', v_source,
      'enrollment_reason', v_enrollment_reason,
      'reason', v_enrollment_reason,
      'trigger_type', v_trigger_type,
      'trigger_id', v_trigger_id,
      'trigger_label', v_trigger_label,
      'trigger_payload', v_trigger_payload,
      'source_workflow_id', v_source_wf_id,
      'source_workflow_name', v_source_wf_name,
      'entry_booking_id', t.data->'booking'->>'id',
      'snapshot', v_run_snapshot,
      'history', jsonb_build_array(
        jsonb_build_object(
          'id', 'add_to_workflow',
          'step', 'add_to_workflow',
          'type', 'add_to_workflow_entry',
          'label', 'Add to workflow',
          'status', 'added_to_workflow',
          'result', v_enrollment_reason,
          'details', jsonb_build_object(
            'source', v_source,
            'is_test_run', v_is_test,
            'trigger_type', v_trigger_type,
            'trigger_id', v_trigger_id,
            'trigger_label', v_trigger_label,
            'trigger_payload', v_trigger_payload,
            'source_workflow_id', v_source_wf_id,
            'source_workflow_name', v_source_wf_name,
            'event_key', p_event
          ),
          'at', v_now
        )
      ),
      'visits', '{}'::jsonb
    )
  );
  RETURN rid;
END;
$$;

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

  -- Check replied_to_workflow_id filter:
  -- Matches if the contact replied to this workflow, is currently enrolled in it,
  -- or has any real (non-test, non-reply-log) enrollment run in this workflow.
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
          AND COALESCE((r.data->>'is_test_run')::boolean, false) = false
          AND COALESCE((r.data->>'is_test_sms')::boolean, false) = false
          AND COALESCE((r.data->>'is_reply_log')::boolean, false) = false
          AND r.data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email', 'completed', 'stopped_on_response')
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

COMMIT;
