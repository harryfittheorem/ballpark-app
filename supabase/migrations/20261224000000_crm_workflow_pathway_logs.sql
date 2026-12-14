-- Task 775: Persist structured workflow enrollment origin and per-step contact pathway events
-- for GoHighLevel-style Enrollment history and Execution logs reporting.

BEGIN;

CREATE OR REPLACE FUNCTION public.crm_workflow_step_default_label(p_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(COALESCE(p_type, ''))
    WHEN 'wait' THEN 'Wait'
    WHEN 'branch' THEN 'If / Else'
    WHEN 'reply_or_timeout' THEN 'Wait for Reply'
    WHEN 'sms' THEN 'Send SMS'
    WHEN 'email' THEN 'Send Email'
    WHEN 'internal_notification' THEN 'Send Internal Notification'
    WHEN 'tag' THEN 'Add Contact Tag'
    WHEN 'remove_tag' THEN 'Remove Contact Tag'
    WHEN 'find_opportunity' THEN 'Find Opportunity'
    WHEN 'upsert_opportunity' THEN 'Create / Update Opportunity'
    WHEN 'add_to_workflow' THEN 'Add to Workflow'
    WHEN 'remove_from_workflow' THEN 'Remove from Workflow'
    WHEN 'task' THEN 'Create Task'
    WHEN 'draft' THEN 'Save Draft Message'
    WHEN 'exit' THEN 'End Workflow'
    ELSE COALESCE(NULLIF(initcap(replace(COALESCE(p_type, ''), '_', ' ')), ''), 'Workflow Step')
  END;
$$;

CREATE OR REPLACE FUNCTION public.crm_workflow_trigger_default_label(p_trigger text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(COALESCE(p_trigger, ''))
    WHEN 'lead_created' THEN 'Contact Created'
    WHEN 'stage_changed' THEN 'Pipeline Stage Changed'
    WHEN 'tag_changed' THEN 'Contact Tag'
    WHEN 'booking' THEN 'Booking Updated'
    WHEN 'appointment_status' THEN 'Appointment Status'
    WHEN 'facebook_lead_form_submitted' THEN 'Facebook Lead Form Submitted'
    WHEN 'customer_replied' THEN 'Customer Replied'
    WHEN 'attendance' THEN 'Attendance Updated'
    WHEN 'enrollment' THEN 'Enrollment Updated'
    ELSE COALESCE(NULLIF(initcap(replace(COALESCE(p_trigger, ''), '_', ' ')), ''), 'Workflow Trigger')
  END;
$$;

CREATE OR REPLACE FUNCTION public.crm_workflow_eval_condition_branches(
  p_location uuid,
  p_thread uuid,
  p_step jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_contact_tags text[];
  v_br jsonb;
  v_seg jsonb;
  v_rule jsonb;
  v_combinator text;
  v_op text;
  v_rule_tags text[];
  v_rule_ok boolean;
  v_seg_ok boolean;
  v_br_ok boolean;
  v_br_name text;
  v_none_label text;
BEGIN
  v_contact_tags := COALESCE(public.crm_suite_contact_tag_names(p_location, p_thread), ARRAY[]::text[]);

  FOR v_br IN SELECT * FROM jsonb_array_elements(COALESCE(p_step->'branches', '[]'::jsonb)) LOOP
    v_br_ok := false;
    FOR v_seg IN SELECT * FROM jsonb_array_elements(COALESCE(v_br->'segments', '[]'::jsonb)) LOOP
      v_combinator := lower(COALESCE(v_seg->>'combinator', 'and'));
      v_seg_ok := (v_combinator <> 'or');
      FOR v_rule IN SELECT * FROM jsonb_array_elements(COALESCE(v_seg->'rules', '[]'::jsonb)) LOOP
        v_op := lower(COALESCE(v_rule->>'operator', 'includes'));
        SELECT COALESCE(array_agg(lower(trim(x))), ARRAY[]::text[])
        INTO v_rule_tags
        FROM jsonb_array_elements_text(COALESCE(v_rule->'tags', '[]'::jsonb)) x
        WHERE length(trim(x)) > 0;

        IF COALESCE(array_length(v_rule_tags, 1), 0) = 0 THEN
          v_rule_ok := false;
        ELSIF v_op = 'does_not_include' THEN
          v_rule_ok := NOT (v_contact_tags @> v_rule_tags);
        ELSE
          v_rule_ok := (v_contact_tags @> v_rule_tags);
        END IF;

        IF v_combinator = 'or' THEN
          IF v_rule_ok THEN v_seg_ok := true; EXIT; END IF;
        ELSE
          IF NOT v_rule_ok THEN v_seg_ok := false; EXIT; END IF;
        END IF;
      END LOOP;

      IF v_seg_ok THEN
        v_br_ok := true;
        EXIT;
      END IF;
    END LOOP;

    IF v_br_ok THEN
      v_br_name := COALESCE(NULLIF(trim(v_br->>'name'), ''), 'Branch');
      RETURN jsonb_build_object(
        'matched', true,
        'branch_id', COALESCE(NULLIF(trim(v_br->>'id'), ''), ''),
        'branch_name', v_br_name,
        'target', COALESCE(trim(v_br->>'target'), ''),
        'contact_tags', to_jsonb(v_contact_tags),
        'evaluation_summary', 'Matched branch "' || v_br_name || '" against contact tags (' ||
          COALESCE(NULLIF(array_to_string(v_contact_tags, ', '), ''), 'no tags') || ')'
      );
    END IF;
  END LOOP;

  v_none_label := COALESCE(NULLIF(trim(p_step->>'none_label'), ''), 'None');
  RETURN jsonb_build_object(
    'matched', false,
    'branch_id', 'none',
    'branch_name', v_none_label,
    'target', COALESCE(trim(p_step->>'none_target'), ''),
    'contact_tags', to_jsonb(v_contact_tags),
    'evaluation_summary', 'No branch conditions matched; routed to "' || v_none_label || '" (contact tags: ' ||
      COALESCE(NULLIF(array_to_string(v_contact_tags, ', '), ''), 'no tags') || ')'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_workflow_eval_condition_branches(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_eval_condition_branches(uuid, uuid, jsonb) TO service_role;


CREATE OR REPLACE FUNCTION public.crm_suite_enroll_with_meta(
  p_location uuid,
  p_workflow uuid,
  p_thread uuid,
  p_event text,
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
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
  v_source text;
  v_trigger_type text;
  v_trigger_id text;
  v_trigger_label text;
  v_source_wf_id text;
  v_source_wf_name text;
  v_enrollment_reason text;
  v_trigger_payload jsonb;
  v_steps jsonb;
  v_first_step jsonb;
  v_first_step_id text;
  v_first_step_type text;
  v_first_step_label text;
  v_contact_name text;
  v_contact_athlete text;
  v_contact_email text;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO w FROM public.crm_suite_records WHERE id = p_workflow AND location_id = p_location AND kind = 'workflow';
  SELECT * INTO t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
  IF w.id IS NULL OR t.id IS NULL THEN
    RAISE EXCEPTION 'Workflow or thread not available in this location';
  END IF;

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
  ) THEN
    RAISE EXCEPTION 'Re-entry disabled for this workflow';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.crm_suite_records
    WHERE location_id = p_location AND kind = 'run'
      AND data->>'workflow_id' = w.id::text
      AND data->>'thread_id' = t.id::text
      AND data->>'status' IN ('active', 'waiting', 'held', 'pending_sms', 'pending_email')
  ) THEN
    RAISE EXCEPTION 'An active enrollment already exists';
  END IF;

  identity_key := w.id::text || ':' || COALESCE(t.family_id::text, t.phone) || ':' ||
    CASE WHEN w.data->>'intent' = 'appointment' THEN COALESCE(t.data->'booking'->>'id', t.id::text) ELSE 'campaign' END;
  IF EXISTS (
    SELECT 1 FROM public.crm_suite_records
    WHERE location_id = p_location AND kind = 'run'
      AND (external_key = identity_key OR data->>'intent_scope' = identity_key)
      AND (data->>'status' IN ('active', 'waiting', 'held', 'pending_sms', 'pending_email') OR w.data->>'reentry' = 'never')
  ) THEN
    RAISE EXCEPTION 'Household already entered this campaign intent';
  END IF;

  -- Resolve enrollment origin & trigger metadata
  v_source := NULLIF(trim(COALESCE(v_meta->>'source', '')), '');
  v_trigger_type := NULLIF(trim(COALESCE(v_meta->>'trigger_type', '')), '');
  v_trigger_id := NULLIF(trim(COALESCE(v_meta->>'trigger_id', '')), '');
  v_trigger_label := NULLIF(trim(COALESCE(v_meta->>'trigger_label', v_meta->>'trigger_name', '')), '');
  v_source_wf_id := NULLIF(trim(COALESCE(v_meta->>'source_workflow_id', '')), '');
  v_source_wf_name := NULLIF(trim(COALESCE(v_meta->>'source_workflow_name', '')), '');
  v_trigger_payload := COALESCE(v_meta->'trigger_payload', '{}'::jsonb);

  IF v_source IS NULL THEN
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
      WHEN 'manual' THEN 'Manual enrollment'
      WHEN 'bulk' THEN 'Bulk enrollment'
      WHEN 'workflow_action' THEN
        CASE WHEN v_source_wf_name IS NOT NULL THEN 'Added by workflow: ' || v_source_wf_name ELSE 'Added by another workflow' END
      WHEN 'form' THEN 'Form submitted'
      ELSE COALESCE(v_trigger_label, public.crm_workflow_trigger_default_label(w.data->>'trigger'))
    END;
  END IF;

  v_steps := COALESCE(w.data->'published_steps', w.data->'steps', '[]'::jsonb);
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
    identity_key || CASE WHEN w.data->>'reentry' = 'after_exit' THEN ':' || p_event ELSE '' END,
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
      'snapshot', w.data,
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

REVOKE ALL ON FUNCTION public.crm_suite_enroll_with_meta(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_enroll_with_meta(uuid, uuid, uuid, text, jsonb) TO service_role;


-- Preserve exact 4-arg signature for all existing callers and to_regprocedure checks.
CREATE OR REPLACE FUNCTION public.crm_suite_enroll(
  p_location uuid,
  p_workflow uuid,
  p_thread uuid,
  p_event text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public.crm_suite_enroll_with_meta(p_location, p_workflow, p_thread, p_event, '{}'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_enroll(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_enroll(uuid, uuid, uuid, text) TO service_role;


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
BEGIN
  SELECT * INTO t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
  IF NOT FOUND THEN RETURN; END IF;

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
    v_triggers := w.data->'triggers';

    IF jsonb_typeof(v_triggers) = 'array' AND jsonb_array_length(v_triggers) > 0 THEN
      FOR v_trig IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
        IF public.crm_suite_trigger_matches(p_location, p_thread, v_trig, p_event, COALESCE(p_payload, '{}'::jsonb)) THEN
          v_matched := true;
          v_matched_trig := v_trig;
          EXIT;
        END IF;
      END LOOP;
    ELSE
      IF w.data->>'trigger' = p_event THEN
        IF p_event IN ('customer_replied', 'tag_changed', 'stage_changed', 'appointment_status', 'facebook_lead_form_submitted', 'lead_created') THEN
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
        IF v_matched THEN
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
        'enrollment_reason', v_trigger_label,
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
      EXCEPTION WHEN raise_exception THEN
        PERFORM public.crm_suite_record(
          p_location,
          'audit',
          'entry:' || w.id::text || ':' || p_key,
          jsonb_build_object('kind', 'entry excluded', 'workflow_id', w.id, 'thread_id', p_thread, 'event', p_event, 'reason', SQLERRM)
        );
      END;
    END IF;
  END LOOP;
END;
$$;


CREATE OR REPLACE FUNCTION public.crm_suite_advance(p_location uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_suite_records%ROWTYPE;
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  l public.crm_locations%ROWTYPE;
  d jsonb;
  snap jsonb;
  steps jsonb;
  s jsonb;
  next_step jsonb;
  visits jsonb;
  cursor int;
  n int;
  target text;
  result text;
  v_step_label text;
  v_step_status text;
  v_step_branch text;
  v_step_details jsonb;
  v_wait_minutes int;
  v_wait_wake timestamptz;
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
  v_cond_eval jsonb;
  v_target_wf_id uuid;
  v_target_wf_name text;
  v_remove_scope text;
  v_wf_name text;
  v_removed_entry jsonb;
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
      SET data = data || jsonb_build_object(
        'status', 'exited',
        'reason', 'Workflow or thread missing',
        'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object(
            'id', 'workflow_missing',
            'step', 'workflow_missing',
            'type', 'exit',
            'label', 'Workflow exited',
            'status', 'removed',
            'result', 'Workflow or thread missing',
            'at', now()
          )
        )
      ), updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;

    IF t.data->>'hold' IS NOT NULL THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
        'status', CASE WHEN t.data->>'hold' = 'STOP' THEN 'exited' ELSE 'held' END,
        'reason', 'Contact hold: ' || (t.data->>'hold'),
        'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object(
            'id', 'contact_hold',
            'step', 'contact_hold',
            'type', 'hold',
            'label', CASE WHEN t.data->>'hold' = 'STOP' THEN 'Contact opted out (STOP)' ELSE 'Contact hold' END,
            'status', CASE WHEN t.data->>'hold' = 'STOP' THEN 'removed' ELSE 'held' END,
            'result', 'Contact hold: ' || (t.data->>'hold'),
            'details', jsonb_build_object('hold', t.data->>'hold'),
            'at', now()
          )
        )
      ), updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;

    d := r.data;
    snap := COALESCE(d->'snapshot', w.data);
    steps := COALESCE(snap->'published_steps', snap->'steps', '[]'::jsonb);
    cursor := COALESCE((d->>'cursor')::int, 0);
    visits := COALESCE(d->'visits', '{}'::jsonb);
    v_wf_name := COALESCE(NULLIF(trim(w.data->>'name'), ''), NULLIF(trim(snap->>'name'), ''), 'Workflow');

    FOR n IN 1..20 LOOP
      s := steps->cursor;
      IF s IS NULL THEN
        d := d || jsonb_build_object(
          'status', 'completed',
          'reason', 'Completed all workflow steps',
          'next_at', NULL,
          'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object(
              'id', 'workflow_completed',
              'step', 'workflow_completed',
              'type', 'exit',
              'label', 'End Workflow',
              'status', 'finished',
              'result', 'Completed all workflow steps',
              'at', now()
            )
          )
        );
        EXIT;
      END IF;

      v_step_label := COALESCE(
        NULLIF(trim(COALESCE(s->>'label', '')), ''),
        public.crm_workflow_step_default_label(s->>'type')
      );

      IF COALESCE((visits->>(s->>'id'))::int, 0) >= 3 THEN
        d := d || jsonb_build_object(
          'status', 'held',
          'reason', 'Bounded loop reached; requires human review',
          'current_step_id', s->>'id',
          'current_step_label', v_step_label,
          'current_step_type', s->>'type',
          'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object(
              'id', s->>'id',
              'step', s->>'id',
              'type', s->>'type',
              'label', v_step_label,
              'status', 'held',
              'result', 'Bounded loop reached; requires human review',
              'at', now()
            )
          )
        );
        EXIT;
      END IF;
      visits := jsonb_set(visits, ARRAY[s->>'id'], to_jsonb(COALESCE((visits->>(s->>'id'))::int, 0) + 1));

      target := NULL;
      result := NULL;
      v_step_status := 'executed';
      v_step_branch := NULL;
      v_step_details := '{}'::jsonb;

      IF s->>'type' = 'wait' THEN
        v_wait_minutes := COALESCE((s->>'minutes')::int, 0);
        IF d->>'waiting_step' = s->>'id' THEN
          d := d - 'waiting_step';
          v_step_status := 'wait_finished';
          result := 'Wait finished';
          v_step_details := jsonb_build_object(
            'minutes', v_wait_minutes,
            'advance_window', s->'advance_window'
          );
        ELSE
          v_wait_wake := now() + make_interval(mins => v_wait_minutes);
          v_next_window := public.crm_workflow_next_window_start(
            v_wait_wake,
            COALESCE(l.timezone, 'America/Chicago'),
            s->'advance_window'
          );
          IF v_next_window IS NOT NULL THEN
            v_wait_wake := v_next_window;
          END IF;

          IF v_wait_minutes = 0 AND v_next_window IS NULL THEN
            v_step_status := 'wait_finished';
            result := 'Wait finished (inside advance window)';
            v_step_details := jsonb_build_object('minutes', 0, 'advance_window', s->'advance_window');
          ELSE
            d := d || jsonb_build_object(
              'status', 'waiting',
              'waiting_step', s->>'id',
              'cursor', cursor,
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'wait',
              'next_at', v_wait_wake,
              'reason', CASE
                WHEN v_next_window IS NOT NULL THEN
                  'Waiting ' || v_wait_minutes::text || ' minutes (resumes in advance window)'
                ELSE
                  'Waiting ' || v_wait_minutes::text || ' minutes'
              END,
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'wait',
                  'label', v_step_label,
                  'status', 'waiting',
                  'result', CASE
                    WHEN v_next_window IS NOT NULL THEN
                      'Waiting ' || v_wait_minutes::text || ' minutes (resumes in advance window)'
                    ELSE
                      'Waiting ' || v_wait_minutes::text || ' minutes'
                  END,
                  'details', jsonb_build_object(
                    'minutes', v_wait_minutes,
                    'resume_at', v_wait_wake,
                    'deferred_by_window', v_next_window IS NOT NULL,
                    'advance_window', s->'advance_window'
                  ),
                  'at', now()
                )
              )
            );
            EXIT;
          END IF;
        END IF;

      ELSIF s->>'type' = 'tag' THEN
        PERFORM public.crm_workflow_apply_tags(p_location, t.id, s);
        result := 'Applied tag(s)';
        v_step_details := jsonb_build_object(
          'tag_id', s->>'tag_id',
          'tags', COALESCE(s->'tags', '[]'::jsonb)
        );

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
        v_step_details := jsonb_build_object(
          'tag_id', s->>'tag_id',
          'tags', COALESCE(s->'tags', '[]'::jsonb)
        );

      ELSIF s->>'type' = 'upsert_opportunity' THEN
        v_last_op := public.crm_workflow_upsert_opportunity(p_location, t.id, t.family_id, t.data, s);
        d := jsonb_set(d, '{last_opportunity}', v_last_op, true);
        result := CASE
          WHEN v_last_op->>'action' = 'updated' THEN 'Updated opportunity (' || COALESCE(v_last_op->>'status', 'Open') || ')'
          ELSE 'Created opportunity (' || COALESCE(v_last_op->>'status', 'Open') || ')'
        END;
        v_step_details := v_last_op;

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
          AND (NULLIF(trim(COALESCE(s->>'status', '')), '') IS NULL OR o.status = trim(s->>'status'))
          AND (NULLIF(trim(COALESCE(s->>'pipeline_id', '')), '') IS NULL OR o.pipeline_id::text = trim(s->>'pipeline_id'))
          AND (NULLIF(trim(COALESCE(s->>'stage_id', '')), '') IS NULL OR o.stage_id::text = trim(s->>'stage_id'))
          AND (NULLIF(trim(COALESCE(s->>'opportunity_name', '')), '') IS NULL OR lower(o.name) LIKE '%' || lower(trim(s->>'opportunity_name')) || '%')
          AND (NULLIF(trim(COALESCE(s->>'opportunity_source', '')), '') IS NULL OR lower(o.source) = lower(trim(s->>'opportunity_source')))
          AND (NULLIF(trim(COALESCE(s->>'opportunity_value', '')), '') IS NULL OR o.value = trim(s->>'opportunity_value')::numeric)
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
        v_step_details := v_last_op;

      ELSIF s->>'type' = 'task' THEN
        PERFORM public.crm_suite_record(
          p_location,
          'task',
          'run:' || r.id::text || ':' || (s->>'id'),
          jsonb_build_object('thread_id', t.id, 'title', s->>'text', 'status', 'open', 'workflow_id', w.id)
        );
        result := 'Created staff task';
        v_step_details := jsonb_build_object('title', s->>'text');

      ELSIF s->>'type' = 'draft' THEN
        UPDATE public.crm_threads
        SET data = data || jsonb_build_object('sms_draft', public.crm_workflow_resolve_basic_tokens(COALESCE(s->>'text', ''), t.data, COALESCE((SELECT loc.name FROM public.locations loc WHERE loc.id = p_location LIMIT 1), 'Location')), 'revision', (data->>'revision')::int + 1)
        WHERE id = t.id AND location_id = p_location;
        result := 'Saved draft message';
        v_step_details := jsonb_build_object('text', s->>'text');

      ELSIF s->>'type' = 'sms' THEN
        IF COALESCE((w.data->>'pause_outbound')::boolean, false) THEN
          v_step_status := 'skipped';
          result := 'SMS skipped: Workflow outbound paused';
          v_step_details := jsonb_build_object('skip_reason', 'Workflow outbound paused');
        ELSE
          v_next_window := public.crm_workflow_next_window_start(now(), COALESCE(l.timezone, 'America/Chicago'), snap->'time_window');
          IF v_next_window IS NOT NULL THEN
            d := d || jsonb_build_object(
              'status', 'waiting',
              'cursor', cursor,
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'sms',
              'next_at', v_next_window,
              'reason', 'Deferred outside workflow time window',
              'visits', visits,
              'history', CASE
                WHEN d->>'window_wait_step' = s->>'id' THEN COALESCE(d->'history', '[]'::jsonb)
                ELSE COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                  jsonb_build_object(
                    'id', s->>'id',
                    'step', s->>'id',
                    'type', 'sms',
                    'label', v_step_label,
                    'status', 'waiting',
                    'result', 'Deferred outside workflow time window',
                    'details', jsonb_build_object('resume_at', v_next_window, 'time_window', snap->'time_window'),
                    'at', now()
                  )
                )
              END,
              'window_wait_step', s->>'id'
            );
            EXIT;
          END IF;

          d := d - 'window_wait_step';
          v_attempt_key := gen_random_uuid();
          d := d || jsonb_build_object(
            'status', 'pending_sms',
            'cursor', cursor,
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'sms',
            'next_at', now(),
            'reason', 'Queued for workflow SMS dispatch',
            'visits', visits,
            'pending_sms', jsonb_build_object(
              'step_id', s->>'id',
              'step_label', v_step_label,
              'cursor', cursor,
              'text', s->>'text',
              'attachments', COALESCE(s->'attachments', '[]'::jsonb),
              'attempt_key', v_attempt_key,
              'queued_at', now()
            )
          );
          EXIT;
        END IF;

      ELSIF s->>'type' = 'email' THEN
        IF COALESCE((w.data->>'pause_outbound')::boolean, false) THEN
          v_step_status := 'skipped';
          result := 'Email skipped: Workflow outbound paused';
          v_step_details := jsonb_build_object('skip_reason', 'Workflow outbound paused');
        ELSE
          v_next_window := public.crm_workflow_next_window_start(now(), COALESCE(l.timezone, 'America/Chicago'), snap->'time_window');
          IF v_next_window IS NOT NULL THEN
            d := d || jsonb_build_object(
              'status', 'waiting',
              'cursor', cursor,
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'email',
              'next_at', v_next_window,
              'reason', 'Deferred outside workflow time window',
              'visits', visits,
              'history', CASE
                WHEN d->>'window_wait_step' = s->>'id' THEN COALESCE(d->'history', '[]'::jsonb)
                ELSE COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                  jsonb_build_object(
                    'id', s->>'id',
                    'step', s->>'id',
                    'type', 'email',
                    'label', v_step_label,
                    'status', 'waiting',
                    'result', 'Deferred outside workflow time window',
                    'details', jsonb_build_object('resume_at', v_next_window, 'time_window', snap->'time_window'),
                    'at', now()
                  )
                )
              END,
              'window_wait_step', s->>'id'
            );
            EXIT;
          END IF;

          d := d - 'window_wait_step';
          v_attempt_key := gen_random_uuid();
          d := d || jsonb_build_object(
            'status', 'pending_email',
            'cursor', cursor,
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'email',
            'next_at', now(),
            'reason', 'Queued for workflow email dispatch',
            'visits', visits,
            'pending_email', jsonb_build_object(
              'step_id', s->>'id',
              'step_label', v_step_label,
              'cursor', cursor,
              'subject', s->>'subject',
              'text', s->>'text',
              'attempt_key', v_attempt_key,
              'queued_at', now()
            )
          );
          EXIT;
        END IF;

      ELSIF s->>'type' = 'branch' THEN
        IF jsonb_typeof(s->'branches') = 'array' AND jsonb_array_length(s->'branches') > 0 THEN
          v_cond_eval := public.crm_workflow_eval_condition_branches(p_location, t.id, s);
          target := NULLIF(trim(COALESCE(v_cond_eval->>'target', '')), '');
          v_step_branch := COALESCE(NULLIF(trim(v_cond_eval->>'branch_name'), ''), 'None');
          result := 'Condition routed to ' || v_step_branch;
          v_step_details := jsonb_build_object(
            'branch_id', v_cond_eval->>'branch_id',
            'branch_name', v_step_branch,
            'matched', COALESCE((v_cond_eval->>'matched')::boolean, false),
            'target_step_id', target,
            'contact_tags', COALESCE(v_cond_eval->'contact_tags', '[]'::jsonb),
            'evaluation_summary', v_cond_eval->>'evaluation_summary'
          );
          IF target IS NULL THEN
            d := d || jsonb_build_object(
              'status', 'completed',
              'reason', result || ' (End)',
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'branch',
              'next_at', NULL,
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'branch',
                  'label', v_step_label,
                  'branch_name', v_step_branch,
                  'status', 'executed',
                  'result', result || ' (End)',
                  'details', v_step_details,
                  'at', now()
                )
              )
            );
            EXIT;
          END IF;
        ELSE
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
            v_step_branch := CASE WHEN v_matched THEN 'Yes' ELSE 'No' END;
            result := 'Condition routed to ' || v_step_branch || ' (contact_tag ' || v_op || ')';
            v_step_details := jsonb_build_object(
              'field', v_field,
              'operator', v_op,
              'branch_name', v_step_branch,
              'matched', v_matched,
              'target_step_id', target,
              'contact_tags', to_jsonb(COALESCE(v_contact_tags, ARRAY[]::text[])),
              'expected_tags', to_jsonb(COALESCE(v_step_tags, ARRAY[]::text[]))
            );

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
            v_step_branch := CASE WHEN v_matched THEN 'Yes' ELSE 'No' END;
            result := 'Condition routed to ' || v_step_branch || ' (opportunity_found=' || v_bool_val::text || ')';
            v_step_details := jsonb_build_object('field', v_field, 'branch_name', v_step_branch, 'matched', v_matched, 'actual', v_bool_val, 'target_step_id', target);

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
            v_step_branch := CASE WHEN v_matched THEN 'Yes' ELSE 'No' END;
            result := 'Condition routed to ' || v_step_branch || ' (opportunity_status=' || COALESCE(v_str_val, 'none') || ')';
            v_step_details := jsonb_build_object('field', v_field, 'branch_name', v_step_branch, 'matched', v_matched, 'actual', v_str_val, 'expected', s->>'equals', 'target_step_id', target);

          ELSE
            v_str_val := t.data->>(CASE WHEN v_field = 'verified' THEN 'guardian_verified' ELSE v_field END);
            IF v_str_val IS NULL THEN
              target := s->>'unknown';
              v_step_branch := 'Unknown';
              result := 'Condition routed to Unknown';
            ELSIF lower(v_str_val) = lower(COALESCE(s->>'equals', '')) THEN
              target := s->>'yes';
              v_step_branch := 'Yes';
              result := 'Condition routed to Yes';
            ELSE
              target := s->>'no';
              v_step_branch := 'No';
              result := 'Condition routed to No';
            END IF;
            v_step_details := jsonb_build_object('field', v_field, 'branch_name', v_step_branch, 'actual', v_str_val, 'expected', s->>'equals', 'target_step_id', target);
          END IF;
        END IF;

      ELSIF s->>'type' = 'reply_or_timeout' THEN
        v_wait_minutes := COALESCE((s->>'minutes')::int, 0);
        IF d->>'waiting_step' = s->>'id' THEN
          d := d - 'waiting_step';
          target := s->>'no';
          v_step_status := 'wait_finished';
          result := 'Wait expired; timeout path';
          v_step_details := jsonb_build_object('minutes', v_wait_minutes, 'outcome', 'timeout', 'target_step_id', target);
        ELSE
          v_wait_wake := now() + make_interval(mins => v_wait_minutes);
          d := d || jsonb_build_object(
            'status', 'waiting',
            'waiting_step', s->>'id',
            'cursor', cursor,
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'reply_or_timeout',
            'next_at', v_wait_wake,
            'reason', 'Waiting for reply or timeout',
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object(
                'id', s->>'id',
                'step', s->>'id',
                'type', 'reply_or_timeout',
                'label', v_step_label,
                'status', 'waiting',
                'result', 'Waiting for reply or timeout (' || v_wait_minutes::text || ' minutes)',
                'details', jsonb_build_object('minutes', v_wait_minutes, 'resume_at', v_wait_wake),
                'at', now()
              )
            )
          );
          EXIT;
        END IF;

      ELSIF s->>'type' = 'internal_notification' THEN
        PERFORM public.crm_suite_record(
          p_location,
          'internal_notification',
          'run:' || r.id::text || ':' || (s->>'id'),
          jsonb_build_object(
            'workflow_id', w.id,
            'run_id', r.id,
            'thread_id', t.id,
            'channel', COALESCE(s->>'notification_channel', 'sms'),
            'notify_user_type', COALESCE(s->>'notify_user_type', 'all_users'),
            'notify_user_id', NULLIF(trim(COALESCE(s->>'notify_user_id', '')), ''),
            'notify_custom_number', NULLIF(trim(COALESCE(s->>'notify_custom_number', '')), ''),
            'notify_custom_email', NULLIF(trim(COALESCE(s->>'notify_custom_email', '')), ''),
            'notify_contact_followers', COALESCE((s->>'notify_contact_followers')::boolean, false),
            'notify_opportunity_followers', COALESCE((s->>'notify_opportunity_followers')::boolean, false),
            'title', NULLIF(trim(COALESCE(s->>'notification_title', '')), ''),
            'subject', NULLIF(trim(COALESCE(s->>'subject', '')), ''),
            'from_name', NULLIF(trim(COALESCE(s->>'from_name', '')), ''),
            'from_email', NULLIF(trim(COALESCE(s->>'from_email', '')), ''),
            'cc', NULLIF(trim(COALESCE(s->>'cc', '')), ''),
            'bcc', NULLIF(trim(COALESCE(s->>'bcc', '')), ''),
            'message', COALESCE(s->>'text', ''),
            'redirect', COALESCE(s->>'notification_redirect', 'contact'),
            'attachments', COALESCE(s->'attachments', '[]'::jsonb),
            'status', CASE WHEN COALESCE(s->>'notification_channel', 'sms') = 'in_app' THEN 'delivered' ELSE 'queued' END,
            'created_at', now()
          )
        );
        result := 'Internal notification (' || COALESCE(s->>'notification_channel', 'sms') || ')';
        v_step_details := jsonb_build_object(
          'channel', COALESCE(s->>'notification_channel', 'sms'),
          'notify_user_type', COALESCE(s->>'notify_user_type', 'all_users'),
          'title', NULLIF(trim(COALESCE(s->>'notification_title', '')), ''),
          'subject', NULLIF(trim(COALESCE(s->>'subject', '')), '')
        );

      ELSIF s->>'type' = 'add_to_workflow' THEN
        v_target_wf_id := NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '')::uuid;
        v_target_wf_name := NULL;
        IF v_target_wf_id IS NOT NULL THEN
          SELECT COALESCE(NULLIF(trim(data->>'name'), ''), v_target_wf_id::text)
          INTO v_target_wf_name
          FROM public.crm_suite_records
          WHERE id = v_target_wf_id AND location_id = p_location AND kind = 'workflow';
        END IF;
        IF v_target_wf_id IS NOT NULL AND v_target_wf_id <> w.id THEN
          BEGIN
            PERFORM public.crm_suite_enroll_with_meta(
              p_location,
              v_target_wf_id,
              t.id,
              'workflow-action:' || r.id::text || ':' || (s->>'id'),
              jsonb_build_object(
                'source', 'workflow_action',
                'source_workflow_id', w.id,
                'source_workflow_name', v_wf_name,
                'source_run_id', r.id,
                'source_step_id', s->>'id',
                'enrollment_reason', 'Added by workflow: ' || v_wf_name
              )
            );
            result := 'Added contact to workflow "' || COALESCE(v_target_wf_name, v_target_wf_id::text) || '"';
            v_step_details := jsonb_build_object(
              'target_workflow_id', v_target_wf_id,
              'target_workflow_name', COALESCE(v_target_wf_name, v_target_wf_id::text)
            );
          EXCEPTION WHEN raise_exception THEN
            v_step_status := 'skipped';
            result := 'Skipped add to workflow: ' || SQLERRM;
            v_step_details := jsonb_build_object(
              'target_workflow_id', v_target_wf_id,
              'target_workflow_name', COALESCE(v_target_wf_name, v_target_wf_id::text),
              'skip_reason', SQLERRM
            );
          END;
        ELSE
          v_step_status := 'skipped';
          result := 'Skipped add to workflow (invalid target)';
          v_step_details := jsonb_build_object('skip_reason', 'Invalid target workflow');
        END IF;

      ELSIF s->>'type' = 'remove_from_workflow' THEN
        v_remove_scope := COALESCE(s->>'remove_workflow_scope', 'current');
        v_removed_entry := jsonb_build_object(
          'id', 'removed_by_workflow',
          'step', 'removed_by_workflow',
          'type', 'remove_from_workflow',
          'label', 'Removed by workflow',
          'status', 'removed',
          'result', 'Removed by workflow "' || v_wf_name || '"',
          'details', jsonb_build_object(
            'source_workflow_id', w.id,
            'source_workflow_name', v_wf_name,
            'source_run_id', r.id,
            'scope', v_remove_scope
          ),
          'at', now()
        );

        IF v_remove_scope = 'another' THEN
          v_target_wf_id := NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '')::uuid;
          v_target_wf_name := NULL;
          IF v_target_wf_id IS NOT NULL THEN
            SELECT COALESCE(NULLIF(trim(data->>'name'), ''), v_target_wf_id::text)
            INTO v_target_wf_name
            FROM public.crm_suite_records
            WHERE id = v_target_wf_id AND location_id = p_location AND kind = 'workflow';

            UPDATE public.crm_suite_records
            SET data = data || jsonb_build_object(
                  'status', 'exited',
                  'reason', 'Removed by workflow "' || v_wf_name || '"',
                  'exit_reason', 'Removed by workflow "' || v_wf_name || '"',
                  'next_at', NULL,
                  'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(v_removed_entry)
                ),
                updated_at = now()
            WHERE location_id = p_location
              AND kind = 'run'
              AND id <> r.id
              AND data->>'thread_id' = t.id::text
              AND data->>'workflow_id' = v_target_wf_id::text
              AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email', 'held');
          END IF;
          result := 'Removed contact from workflow "' || COALESCE(v_target_wf_name, COALESCE(v_target_wf_id::text, 'unknown')) || '"';
          v_step_details := jsonb_build_object(
            'scope', v_remove_scope,
            'target_workflow_id', v_target_wf_id,
            'target_workflow_name', COALESCE(v_target_wf_name, v_target_wf_id::text)
          );
        ELSIF v_remove_scope = 'all_except_current' THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object(
                'status', 'exited',
                'reason', 'Removed by workflow "' || v_wf_name || '"',
                'exit_reason', 'Removed by workflow "' || v_wf_name || '"',
                'next_at', NULL,
                'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(v_removed_entry)
              ),
              updated_at = now()
          WHERE location_id = p_location
            AND kind = 'run'
            AND id <> r.id
            AND data->>'thread_id' = t.id::text
            AND data->>'workflow_id' <> w.id::text
            AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email', 'held');
          result := 'Removed contact from all workflows except current';
          v_step_details := jsonb_build_object('scope', v_remove_scope);
        ELSIF v_remove_scope = 'all' THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object(
                'status', 'exited',
                'reason', 'Removed by workflow "' || v_wf_name || '"',
                'exit_reason', 'Removed by workflow "' || v_wf_name || '"',
                'next_at', NULL,
                'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(v_removed_entry)
              ),
              updated_at = now()
          WHERE location_id = p_location
            AND kind = 'run'
            AND id <> r.id
            AND data->>'thread_id' = t.id::text
            AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email', 'held');
          d := d || jsonb_build_object(
            'status', 'exited',
            'reason', 'Removed from all workflows',
            'exit_reason', 'Removed from all workflows',
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'remove_from_workflow',
            'next_at', NULL,
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object(
                'id', s->>'id',
                'step', s->>'id',
                'type', 'remove_from_workflow',
                'label', v_step_label,
                'status', 'removed',
                'result', 'Removed from all workflows',
                'details', jsonb_build_object('scope', 'all'),
                'at', now()
              )
            )
          );
          EXIT;
        ELSE
          d := d || jsonb_build_object(
            'status', 'exited',
            'reason', 'Removed from current workflow',
            'exit_reason', 'Removed from current workflow',
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'remove_from_workflow',
            'next_at', NULL,
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object(
                'id', s->>'id',
                'step', s->>'id',
                'type', 'remove_from_workflow',
                'label', v_step_label,
                'status', 'removed',
                'result', 'Removed from current workflow',
                'details', jsonb_build_object('scope', 'current'),
                'at', now()
              )
            )
          );
          EXIT;
        END IF;

      ELSIF s->>'type' = 'exit' THEN
        d := d || jsonb_build_object(
          'status', 'completed',
          'reason', 'Exited workflow',
          'current_step_id', s->>'id',
          'current_step_label', v_step_label,
          'current_step_type', 'exit',
          'next_at', NULL,
          'visits', visits,
          'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object(
              'id', s->>'id',
              'step', s->>'id',
              'type', 'exit',
              'label', v_step_label,
              'status', 'finished',
              'result', 'Exited workflow',
              'at', now()
            )
          )
        );
        EXIT;
      END IF;

      d := jsonb_set(
        d,
        '{history}',
        COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object(
            'id', s->>'id',
            'step', s->>'id',
            'type', s->>'type',
            'label', v_step_label,
            'status', v_step_status,
            'result', COALESCE(result, 'Executed'),
            'at', now()
          )
          || CASE WHEN v_step_branch IS NOT NULL THEN jsonb_build_object('branch_name', v_step_branch) ELSE '{}'::jsonb END
          || CASE WHEN v_step_details <> '{}'::jsonb THEN jsonb_build_object('details', v_step_details) ELSE '{}'::jsonb END
        ),
        true
      );

      target := COALESCE(NULLIF(target, ''), NULLIF(s->>'next', ''));
      IF target IS NULL THEN
        cursor := cursor + 1;
      ELSIF target = '__end__' THEN
        cursor := jsonb_array_length(steps);
      ELSE
        SELECT ordinality::int - 1 INTO cursor
        FROM jsonb_array_elements(steps) WITH ORDINALITY
        WHERE value->>'id' = target;
        IF cursor IS NULL THEN
          d := d || jsonb_build_object(
            'status', 'completed',
            'reason', 'Branch target exited',
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', s->>'type',
            'next_at', NULL,
            'visits', visits
          );
          EXIT;
        END IF;
      END IF;

      next_step := steps->cursor;
      d := d || jsonb_build_object(
        'cursor', cursor,
        'visits', visits,
        'current_step_id', COALESCE(next_step->>'id', s->>'id'),
        'current_step_label', CASE
          WHEN next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(next_step->>'label', '')), ''), public.crm_workflow_step_default_label(next_step->>'type'))
          ELSE v_step_label
        END,
        'current_step_type', COALESCE(next_step->>'type', s->>'type')
      );
    END LOOP;

    UPDATE public.crm_suite_records SET data = d, updated_at = now() WHERE id = r.id;
  END LOOP;
END;
$$;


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
  r public.crm_suite_records%ROWTYPE;
  d jsonb;
  steps jsonb;
  s jsonb;
  next_step jsonb;
  v_cursor int;
  next_cursor int;
  v_step_label text;
BEGIN
  SELECT * INTO r FROM public.crm_suite_records WHERE id = p_run_id AND kind = 'run' FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Workflow run not found'; END IF;
  d := r.data;
  steps := COALESCE(d->'snapshot'->'published_steps', d->'snapshot'->'steps', '[]'::jsonb);
  v_cursor := COALESCE((d->'pending_sms'->>'cursor')::int, (d->>'cursor')::int, 0);
  s := steps->v_cursor;
  v_step_label := COALESCE(
    NULLIF(trim(COALESCE(d->'pending_sms'->>'step_label', '')), ''),
    NULLIF(trim(COALESCE(s->>'label', '')), ''),
    'Send SMS'
  );

  IF s ? 'next' AND COALESCE(s->>'next', '') = '__end__' THEN
    next_cursor := jsonb_array_length(steps);
  ELSIF s ? 'next' AND NULLIF(trim(COALESCE(s->>'next', '')), '') IS NOT NULL THEN
    SELECT ordinality::int - 1 INTO next_cursor FROM jsonb_array_elements(steps) WITH ORDINALITY WHERE value->>'id' = s->>'next';
    next_cursor := COALESCE(next_cursor, v_cursor + 1);
  ELSE
    next_cursor := v_cursor + 1;
  END IF;

  next_step := steps->next_cursor;

  IF p_ok THEN
    d := (d - 'pending_sms' - 'claimed_by' - 'claimed_at') || jsonb_build_object(
      'status', 'active',
      'cursor', next_cursor,
      'current_step_id', COALESCE(next_step->>'id', s->>'id'),
      'current_step_label', CASE
        WHEN next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(next_step->>'label', '')), ''), public.crm_workflow_step_default_label(next_step->>'type'))
        ELSE v_step_label
      END,
      'current_step_type', COALESCE(next_step->>'type', 'sms'),
      'next_at', now(),
      'next_run_at', now(),
      'reason', COALESCE(p_reason, 'SMS sent')
    );
    d := jsonb_set(d, '{history}', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'step', COALESCE(s->>'id', ''),
        'id', COALESCE(s->>'id', ''),
        'type', 'sms',
        'label', v_step_label,
        'status', 'executed',
        'attempt_id', p_attempt_id,
        'rendered_body', p_rendered_body,
        'result', COALESCE(p_reason, 'SMS dispatched'),
        'details', jsonb_build_object(
          'rendered_body', p_rendered_body,
          'attempt_id', p_attempt_id
        ),
        'at', now()
      )
    ));
  ELSE
    d := (d - 'pending_sms' - 'claimed_by' - 'claimed_at') || jsonb_build_object(
      'status', 'active',
      'cursor', next_cursor,
      'current_step_id', COALESCE(next_step->>'id', s->>'id'),
      'current_step_label', CASE
        WHEN next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(next_step->>'label', '')), ''), public.crm_workflow_step_default_label(next_step->>'type'))
        ELSE v_step_label
      END,
      'current_step_type', COALESCE(next_step->>'type', 'sms'),
      'next_at', now(),
      'next_run_at', now(),
      'reason', COALESCE(p_reason, 'SMS skipped')
    );
    d := jsonb_set(d, '{history}', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'step', COALESCE(s->>'id', ''),
        'id', COALESCE(s->>'id', ''),
        'type', 'sms',
        'label', v_step_label,
        'status', 'skipped',
        'result', 'SMS skipped: ' || COALESCE(p_reason, 'Facility SMS unavailable'),
        'details', jsonb_build_object(
          'skip_reason', COALESCE(p_reason, 'Facility SMS unavailable'),
          'rendered_body', p_rendered_body,
          'attempt_id', p_attempt_id
        ),
        'at', now()
      )
    ));
    INSERT INTO public.crm_suite_records(tenant_id, location_id, kind, external_key, data)
    VALUES (
      r.tenant_id,
      r.location_id,
      'audit',
      'sms_skipped:' || r.id || ':' || v_cursor || ':' || extract(epoch from now())::bigint,
      jsonb_build_object(
        'kind', 'workflow_sms_skipped',
        'workflow_id', d->>'workflow_id',
        'run_id', r.id,
        'thread_id', d->>'thread_id',
        'step_id', COALESCE(s->>'id', ''),
        'reason', COALESCE(p_reason, 'Facility SMS unavailable')
      )
    ) ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.crm_suite_records SET data = d, updated_at = now() WHERE id = r.id;
  PERFORM public.crm_suite_advance(r.location_id);
  RETURN jsonb_build_object('run_id', r.id, 'status', d->>'status');
END;
$$;
REVOKE ALL ON FUNCTION public.crm_workflow_finish_sms(uuid, boolean, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_finish_sms(uuid, boolean, text, text, uuid) TO service_role;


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
  v_step_label text;
  v_steps jsonb;
  v_step jsonb;
  v_next_step jsonb;
  v_next_cursor integer;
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
  v_step := v_steps->v_cursor;
  v_step_label := COALESCE(
    NULLIF(trim(COALESCE(r.data->'pending_email'->>'step_label', '')), ''),
    NULLIF(trim(COALESCE(v_step->>'label', '')), ''),
    'Send Email'
  );

  IF v_step ? 'next' AND COALESCE(v_step->>'next', '') = '__end__' THEN
    v_next_cursor := jsonb_array_length(v_steps);
  ELSIF v_step ? 'next' AND NULLIF(trim(COALESCE(v_step->>'next', '')), '') IS NOT NULL THEN
    SELECT ordinality::int - 1 INTO v_next_cursor FROM jsonb_array_elements(v_steps) WITH ORDINALITY WHERE value->>'id' = v_step->>'next';
    v_next_cursor := COALESCE(v_next_cursor, v_cursor + 1);
  ELSE
    v_next_cursor := v_cursor + 1;
  END IF;

  v_next_status := CASE WHEN v_next_cursor >= jsonb_array_length(v_steps) THEN 'completed' ELSE 'active' END;
  v_next_step := v_steps->v_next_cursor;

  v_next_data := (r.data - 'pending_email') || jsonb_build_object(
    'status', v_next_status,
    'cursor', v_next_cursor,
    'current_step_id', COALESCE(v_next_step->>'id', v_step_id),
    'current_step_label', CASE
      WHEN v_next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(v_next_step->>'label', '')), ''), public.crm_workflow_step_default_label(v_next_step->>'type'))
      ELSE v_step_label
    END,
    'current_step_type', COALESCE(v_next_step->>'type', 'email'),
    'next_at', CASE WHEN v_next_status = 'completed' THEN NULL ELSE now() END,
    'next_run_at', CASE WHEN v_next_status = 'completed' THEN NULL ELSE now() END,
    'reason', CASE WHEN p_ok THEN COALESCE(p_reason, 'Workflow email dispatched') ELSE 'Email skipped: ' || COALESCE(left(p_reason, 240), 'Email provider unavailable') END,
    'history', COALESCE(r.data->'history', '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'id', v_step_id,
        'step', v_step_id,
        'type', 'email',
        'label', v_step_label,
        'status', CASE WHEN p_ok THEN 'executed' ELSE 'skipped' END,
        'result', CASE WHEN p_ok THEN COALESCE(p_reason, 'Workflow email dispatched') ELSE 'Email skipped: ' || COALESCE(left(p_reason, 240), 'Email provider unavailable') END,
        'rendered_subject', p_rendered_subject,
        'rendered_body', p_rendered_body,
        'attempt_id', p_attempt_id,
        'details', jsonb_build_object(
          'rendered_subject', p_rendered_subject,
          'rendered_body', p_rendered_body,
          'attempt_id', p_attempt_id,
          'skip_reason', CASE WHEN p_ok THEN NULL ELSE COALESCE(left(p_reason, 240), 'Email provider unavailable') END
        ),
        'at', now()
      )
    )
  );

  UPDATE public.crm_suite_records SET data = v_next_data, updated_at = now() WHERE id = r.id;
  IF v_next_status = 'active' THEN
    PERFORM public.crm_suite_advance(r.location_id);
  END IF;
  RETURN jsonb_build_object('run_id', r.id, 'status', v_next_data->>'status');
END;
$$;
REVOKE ALL ON FUNCTION public.crm_workflow_finish_email(uuid, boolean, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_finish_email(uuid, boolean, text, text, text, uuid) TO service_role;


CREATE OR REPLACE FUNCTION public.crm_suite_command(p_location uuid, p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; r crm_suite_records%ROWTYPE; ref crm_suite_records%ROWTYPE;
 k text:=p_command->>'kind'; cmdkey text:=p_command->>'key'; id uuid; tid uuid; entity uuid; target uuid;
 d jsonb; x jsonb; rows jsonb; summary jsonb; steps jsonb; item jsonb; simulation jsonb:='[]';
 a crm_actions%ROWTYPE; manage boolean; corp boolean; v int; i int:=0; imported int:=0; dup int:=0; quarantined int:=0;
 reason text; stage text; labels jsonb; canonical text[]:=ARRAY['New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'];
 included jsonb:='[]'; excluded jsonb:='[]'; seen text[]:='{}'; identity_key text;
 result jsonb:='{}'; input jsonb; saved boolean:=false;
  cursor_index int; visits jsonb; virtual_time timestamptz; step_data jsonb; step_id text; next_id text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 manage:=crm_suite_manager(p_location); corp:=crm_suite_corporate(p_location);
 IF l.location_id IS NULL OR NOT (crm_can_access(l.tenant_id,p_location) OR corp) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF COALESCE(length(cmdkey),0) NOT BETWEEN 1 AND 180 OR octet_length(p_command::text)>524288 THEN RAISE EXCEPTION 'Bounded payload and stable action key required'; END IF;
 IF corp AND k NOT IN ('template_save','template_propose') THEN RAISE EXCEPTION 'Corporate template access does not grant private CRM actions'; END IF;
 IF k IN ('workflow_save','workflow_publish','workflow_pause','tag_define','tag_archive','template_save',
 'template_adopt','import_preview','import_apply','import_rollback','source_save','stage_config','suite_tick','mail_test','mail_ingest','tag_bulk_preview','tag_bulk_apply')
 AND NOT (manage OR (corp AND k='template_save')) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key='suite:'||cmdkey;
 IF FOUND THEN
  IF a.payload<>p_command THEN RAISE EXCEPTION 'Action key reused with different arguments'; END IF;
  RETURN COALESCE(a.result,'{}');
 END IF;
 IF NULLIF(p_command->>'id','') IS NOT NULL THEN
  SELECT * INTO r FROM crm_suite_records WHERE id=(p_command->>'id')::uuid AND location_id=p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record not available in this location'; END IF;
 END IF;
 IF NULLIF(p_command->>'thread_id','') IS NOT NULL THEN
  SELECT * INTO t FROM crm_threads WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Thread not available in this location'; END IF;
 END IF;
 CASE k
 WHEN 'assistant_suggest' THEN
  IF t.id IS NULL OR COALESCE(length(trim(p_command->>'text')),0) NOT BETWEEN 1 AND 1600 THEN RAISE EXCEPTION 'Thread and bounded suggestion required'; END IF;
  PERFORM crm_suite_record(p_location,'assistant_draft',cmdkey,jsonb_build_object('thread_id',t.id,'text',p_command->>'text',
   'version',l.workflow->'version','knowledge_version',l.workflow->'version','sources',jsonb_build_array('Approved location knowledge'),
   'generated_at',now(),'actor',auth.uid(),'reason','Human draft preserved; deliberate replacement required'));
 WHEN 'intake' THEN
  tid:=crm_suite_intake(p_location,p_command-ARRAY['kind','key']);
  PERFORM crm_suite_emit(p_location,'lead_created',tid,'lead:'||tid);
  result:=jsonb_build_object('thread_id',tid);
 WHEN 'move_stage' THEN
  stage:=p_command->>'stage';
  SELECT data->'labels' INTO labels FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
  SELECT COALESCE((SELECT key FROM jsonb_each_text(COALESCE(labels,'{}')) WHERE value=stage),stage) INTO stage;
  IF t.id IS NULL OR stage NOT IN ('New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost')
   OR COALESCE(length(trim(p_command->>'reason')),0) NOT BETWEEN 1 AND 1000
   OR COALESCE(length(trim(p_command->>'next_action')),0) NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Known stage, reason and next action required'; END IF;
  IF stage='Evaluation booked' AND NOT EXISTS(SELECT 1 FROM bookings WHERE location_id=p_location AND tenant_id=l.tenant_id
   AND (crm_prospect_id=t.id OR kid_id=t.kid_id) AND status='confirmed') THEN RAISE EXCEPTION 'Authoritative confirmed booking required'; END IF;
  IF stage IN ('Evaluated','Decision pending') AND NOT EXISTS(SELECT 1 FROM bookings WHERE location_id=p_location
   AND tenant_id=l.tenant_id AND (crm_prospect_id=t.id OR kid_id=t.kid_id) AND status='completed') THEN
   RAISE EXCEPTION 'Authoritative completed evaluation required; a stage edit cannot mark attendance'; END IF;
  IF stage='Enrolled' AND NOT EXISTS(SELECT 1 FROM memberships WHERE tenant_id=l.tenant_id AND kid_id=t.kid_id AND status='active') THEN
   RAISE EXCEPTION 'Verified native enrollment required; a stage edit cannot create membership'; END IF;
  IF NULLIF(p_command->>'owner','') IS NOT NULL AND NOT crm_pilot_operator_allowed((p_command->>'owner')::uuid,l.tenant_id,p_location)
   THEN RAISE EXCEPTION 'Assigned owner requires an eligible CRM capability and existing location grant'; END IF;
  UPDATE crm_threads SET data=data||jsonb_build_object('stage',stage,'owner',COALESCE(NULLIF(p_command->>'owner',''),data->>'owner',auth.uid()::text),
   'revision',(data->>'revision')::int+1,'events',(data->'events')||crm_event('stage','staff',
   'Stage: '||stage||'. Reason: '||(p_command->>'reason'),'audited display change; no enrollment or attendance mutation',l.connection='simulated'))
   WHERE crm_threads.id=t.id;
  SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
  PERFORM crm_suite_record(p_location,'opportunity',t.id::text,COALESCE(ref.data,'{}')||jsonb_build_object(
   'thread_id',t.id,'next_action',p_command->>'next_action','due_at',NULLIF(p_command->>'due_at','')::timestamptz,'loss_reason',
   CASE WHEN stage='Lost' THEN p_command->>'reason' ELSE ref.data->>'loss_reason' END));
  PERFORM crm_suite_emit(p_location,'stage_changed',t.id,'stage:'||cmdkey);
 WHEN 'workflow_save' THEN
  IF p_command?'filters' AND (jsonb_typeof(p_command->'filters')<>'object' OR
   EXISTS(SELECT 1 FROM jsonb_object_keys(p_command->'filters') key WHERE key NOT IN ('source','program','stage'))) THEN RAISE EXCEPTION 'Unsupported workflow filter';END IF;
  IF r.id IS NOT NULL AND r.kind<>'workflow' THEN RAISE EXCEPTION 'Workflow required'; END IF;
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 OR COALESCE(p_command->>'trigger','') NOT IN
   ('lead_created','stage_changed','tag_changed','booking','attendance','enrollment') OR COALESCE(p_command->>'reentry','never') NOT IN ('never','after_exit') THEN
   RAISE EXCEPTION 'Name, supported trigger and explicit re-entry rule required'; END IF;
  PERFORM crm_suite_validate(p_command->'steps');
  IF COALESCE(p_command->>'authority','draft') NOT IN ('draft','delegated') OR
   (p_command->>'authority'='delegated' AND l.connection<>'simulated') THEN RAISE EXCEPTION 'Delegation is isolated staging only until separately approved'; END IF;
  v:=CASE WHEN r.id IS NULL THEN 1 WHEN r.data->>'status'='published' THEN (r.data->>'version')::int+1 ELSE (r.data->>'version')::int END;
  d:=COALESCE(r.data,'{}')||jsonb_build_object('name',trim(p_command->>'name'),'trigger',p_command->>'trigger',
   'steps',p_command->'steps','filters',COALESCE(p_command->'filters','{}'),'version',v,'status','draft','reentry',COALESCE(p_command->>'reentry','never'),
   'authority',COALESCE(p_command->>'authority','draft'),'approved_sms',COALESCE((p_command->>'approved_sms')::boolean,false),
   'intent',COALESCE(p_command->>'intent','campaign'),'pause_new',true,
   'pause_outbound',COALESCE((r.data->>'pause_outbound')::boolean,false),'published_steps',COALESCE(r.data->'published_steps','[]'));
  IF r.id IS NULL THEN id:=crm_suite_record(p_location,'workflow',gen_random_uuid()::text,d);
  ELSE UPDATE crm_suite_records SET data=d,updated_at=now() WHERE crm_suite_records.id=r.id; id:=r.id; END IF;
  result:=jsonb_build_object('id',id);
 WHEN 'workflow_publish' THEN
  IF r.kind IS DISTINCT FROM 'workflow' THEN RAISE EXCEPTION 'Workflow required'; END IF;
  IF r.data->>'status'='published' THEN RAISE EXCEPTION 'Save an edited draft before publishing another version'; END IF;
  PERFORM crm_suite_validate(r.data->'steps');
  identity_key:=md5(l.dispatch_policy::text);
  IF NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='policy' AND external_key=identity_key) THEN
   PERFORM crm_suite_record(p_location,'policy',identity_key,jsonb_build_object('version',
    (SELECT count(*)+1 FROM crm_suite_records WHERE location_id=p_location AND kind='policy'),'dispatch_policy',l.dispatch_policy,
    'captured_at',now(),'status','captured — not business approval','reason','Current dispatch rules remain authoritative; a snapshot does not approve live contact'));
  END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('published_steps',data->'steps','status','published',
   'pause_new',false,'pause_outbound',COALESCE((r.data->>'pause_outbound')::boolean,false),'published_at',now(),'published_by',auth.uid(),
   'policy_fingerprint',identity_key,'policy_at_publish',l.dispatch_policy,
   'history',COALESCE(data->'history','[]')||jsonb_build_array(jsonb_build_object('version',data->'version','steps',data->'steps',
    'trigger',data->'trigger','authority',data->'authority','actor',auth.uid(),'published_at',now()))),updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'workflow_pause' THEN
  IF r.kind IS DISTINCT FROM 'workflow' OR NOT (p_command ? 'pause_new' AND p_command ? 'pause_outbound') THEN RAISE EXCEPTION 'Workflow and both pause decisions required'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('pause_new',(p_command->>'pause_new')::boolean,
   'pause_outbound',(p_command->>'pause_outbound')::boolean),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF (p_command->>'pause_outbound')::boolean THEN
   UPDATE crm_outbox SET status='suppressed',reason='Journey outbound paused; never auto-release old queue'
   WHERE location_id=p_location AND status IN ('queued','held') AND EXISTS (
    SELECT 1 FROM crm_suite_records runs WHERE runs.location_id=p_location AND crm_outbox.logical_key LIKE 'run:'||runs.id||':%'
    AND runs.kind='run' AND runs.data->>'workflow_id'=r.id::text);
  END IF;
  IF NOT (p_command->>'pause_outbound')::boolean THEN
   UPDATE crm_suite_records
   SET data=data||jsonb_build_object('next_at',now(),'reason',null),updated_at=now()
   WHERE location_id=p_location AND kind='run' AND data->>'workflow_id'=r.id::text
     AND data->>'status'='active' AND data->>'reason'='Workflow outbound paused';
  END IF;
 WHEN 'workflow_enroll' THEN
  result:=jsonb_build_object('run_id',crm_suite_enroll(p_location,r.id,t.id,'manual:'||cmdkey));
 WHEN 'run_resume','run_cancel' THEN
  IF r.kind IS DISTINCT FROM 'run' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Run and explicit reason required'; END IF;
  SELECT * INTO t FROM crm_threads WHERE id=(r.data->>'thread_id')::uuid AND location_id=p_location;
  IF k='run_resume' AND (t.id IS NULL OR t.data->>'hold' IS NOT NULL OR r.data->>'status'<>'held') THEN RAISE EXCEPTION 'Clear an eligible human hold first; STOP cannot be resumed'; END IF;
  UPDATE crm_suite_records
  SET data = data || jsonb_build_object(
        'status', CASE WHEN k='run_resume' THEN 'active' ELSE 'exited' END,
        'reason', p_command->>'reason',
        'exit_reason', CASE WHEN k='run_cancel' THEN p_command->>'reason' ELSE data->>'exit_reason' END,
        'next_at', CASE WHEN k='run_resume' THEN now() ELSE NULL END,
        'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object(
            'id', CASE WHEN k='run_resume' THEN 'manual_resume' ELSE 'manual_remove' END,
            'step', CASE WHEN k='run_resume' THEN 'manual_resume' ELSE 'manual_remove' END,
            'type', CASE WHEN k='run_resume' THEN 'resume' ELSE 'remove_from_workflow' END,
            'label', CASE WHEN k='run_resume' THEN 'Resumed workflow' ELSE 'Removed from workflow' END,
            'status', CASE WHEN k='run_resume' THEN 'executed' ELSE 'removed' END,
            'result', p_command->>'reason',
            'details', jsonb_build_object('actor', auth.uid(), 'action', k),
            'at', now()
          )
        )
      ),
      updated_at = now()
  WHERE crm_suite_records.id = r.id;
  IF k='run_cancel' THEN UPDATE crm_outbox SET status='suppressed',reason='Staff cancelled pending workflow intent'
   WHERE location_id=p_location AND status IN ('queued','held') AND logical_key LIKE 'run:'||r.id||':%'; END IF;
 WHEN 'workflow_simulate' THEN
  IF r.kind IS DISTINCT FROM 'workflow' OR t.id IS NULL THEN RAISE EXCEPTION 'Workflow and sample recipient required'; END IF;
  PERFORM crm_suite_validate(r.data->'steps');cursor_index:=0;visits:='{}';virtual_time:=now();
  FOR i IN 1..120 LOOP
   item:=r.data->'steps'->cursor_index;IF item IS NULL THEN EXIT;END IF;
   step_id:=item->>'id';next_id:=NULL;
   IF COALESCE((visits->>step_id)::int,0)>=3 THEN simulation:=simulation||jsonb_build_array(jsonb_build_object('id',step_id,'type',item->>'type','result','Bounded loop: human review','at',virtual_time));EXIT;END IF;
   visits:=jsonb_set(visits,ARRAY[step_id],to_jsonb(COALESCE((visits->>step_id)::int,0)+1));
   reason:=CASE WHEN t.data->>'hold' IS NOT NULL THEN 'Skipped: '||(t.data->>'hold')
    WHEN item->>'type'='sms' AND NOT COALESCE((t.data->>'consent')::boolean,false) THEN 'Skipped: consent missing'
    WHEN item->>'type' IN ('sms','draft') THEN 'Draft wording: '||(item->>'text')
    WHEN item->>'type'='branch' THEN 'Sample field '||(item->>'field')||' = '||COALESCE(t.data->>(item->>'field'),'unknown')||'; inspect yes/no/unknown targets'
    WHEN item->>'type' IN ('wait','reply_or_timeout') THEN 'Relative wait: '||(item->>'minutes')||' minutes'
    ELSE 'Would execute '||(item->>'type') END;
   IF item->>'type'='wait' THEN virtual_time:=virtual_time+make_interval(mins=>(item->>'minutes')::int);
   ELSIF item->>'type'='reply_or_timeout' THEN
    IF COALESCE((p_command->>'sample_reply')::boolean,false) THEN next_id:=item->>'yes';reason:='Sample reply path';
    ELSE virtual_time:=virtual_time+make_interval(mins=>(item->>'minutes')::int);next_id:=item->>'no';reason:='Simulated timeout path';END IF;
   ELSIF item->>'type'='branch' THEN
    step_data:=t.data->(CASE WHEN item->>'field'='verified' THEN 'guardian_verified' ELSE item->>'field' END);
    next_id:=CASE WHEN step_data IS NULL OR step_data='null' THEN item->>'unknown' WHEN step_data=item->'equals' THEN item->>'yes' ELSE item->>'no' END;
    reason:=CASE WHEN step_data IS NULL OR step_data='null' THEN 'Explicit unknown-value path' ELSE 'Evaluated branch path' END;
   END IF;
   simulation:=simulation||jsonb_build_array(jsonb_build_object('id',step_id,'type',item->>'type','result',reason,'at',virtual_time,
    'facility_time',to_char(virtual_time AT TIME ZONE l.timezone,'YYYY-MM-DD HH24:MI'),
    'recipient_time',CASE WHEN EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=t.data->>'recipient_timezone') THEN to_char(virtual_time AT TIME ZONE (t.data->>'recipient_timezone'),'YYYY-MM-DD HH24:MI') ELSE 'unknown — outbound blocked' END));
   IF item->>'type'='exit' THEN EXIT;END IF;
   next_id:=COALESCE(next_id,item->>'next');
   IF next_id IS NULL THEN cursor_index:=cursor_index+1;
   ELSE SELECT ordinality::int-1 INTO cursor_index FROM jsonb_array_elements(r.data->'steps') WITH ORDINALITY WHERE value->>'id'=next_id;END IF;
  END LOOP;
  result:=jsonb_build_object('simulation',jsonb_build_object('steps',simulation,'recipient',t.data->>'parent',
   'facility_time',to_char(now() AT TIME ZONE l.timezone,'YYYY-MM-DD HH24:MI')||' '||l.timezone,
   'recipient_time',CASE WHEN t.data->>'recipient_timezone' IS NULL THEN 'Unknown — outbound blocked' ELSE
   to_char(now() AT TIME ZONE (t.data->>'recipient_timezone'),'YYYY-MM-DD HH24:MI')||' '||(t.data->>'recipient_timezone') END,'side_effects',false));
 WHEN 'tag_define' THEN
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 80 OR p_command->>'entity' NOT IN ('adult','athlete','family','opportunity') THEN RAISE EXCEPTION 'Tag name and entity scope required'; END IF;
  PERFORM crm_suite_record(p_location,'tag',lower(p_command->>'entity'||':'||trim(p_command->>'name')),
   jsonb_build_object('name',trim(p_command->>'name'),'entity',p_command->>'entity','archived',false,'status','active'));
 WHEN 'tag_apply' THEN
  SELECT * INTO ref FROM crm_suite_records WHERE id=(p_command->>'tag_id')::uuid AND location_id=p_location AND kind='tag';
  IF ref.id IS NULL OR COALESCE((ref.data->>'archived')::boolean,false) OR ref.data->>'entity' IS DISTINCT FROM p_command->>'entity_type'
   OR COALESCE(length(trim(p_command->>'reason')),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Active matching tag and application reason required'; END IF;
  entity:=crm_suite_entity(p_location,p_command->>'entity_type',(p_command->>'entity_id')::uuid);
  PERFORM crm_suite_record(p_location,'tagging',ref.id||':'||entity,jsonb_build_object('tag_id',ref.id,
   'entity_type',p_command->>'entity_type','entity_id',entity,'reason',p_command->>'reason','actor',auth.uid()));
  FOR t IN SELECT * FROM crm_threads WHERE location_id=p_location LOOP
   BEGIN target:=crm_suite_entity(p_location,p_command->>'entity_type',t.id); EXCEPTION WHEN raise_exception THEN target:=NULL; END;
   IF target=entity THEN PERFORM crm_suite_emit(p_location,'tag_changed',t.id,'tag:'||cmdkey); END IF;
  END LOOP;
 WHEN 'tag_remove' THEN
  IF r.kind IS DISTINCT FROM 'tagging' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Tag application and removal reason required'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('removed',true,'removal_reason',p_command->>'reason','removed_by',auth.uid()),updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'tag_bulk_preview','tag_bulk_apply' THEN
  IF jsonb_typeof(p_command->'entity_ids')<>'array' OR jsonb_array_length(p_command->'entity_ids') NOT BETWEEN 1 AND 100
   OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION '1–100 explicit entities and reason required'; END IF;
  SELECT * INTO ref FROM crm_suite_records WHERE id=(p_command->>'tag_id')::uuid AND kind='tag' AND location_id=p_location;
  IF ref.id IS NULL OR ref.data->>'entity'<>p_command->>'entity_type' OR COALESCE((ref.data->>'archived')::boolean,false) THEN RAISE EXCEPTION 'Active matching tag required'; END IF;
  IF k='tag_bulk_apply' THEN
   SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key='suite:'||(p_command->>'preview_key')
    AND actor=auth.uid() AND payload->>'kind'='tag_bulk_preview';
   IF a.key IS NULL OR (a.payload-ARRAY['kind','key']) IS DISTINCT FROM (p_command-ARRAY['kind','key','preview_key']) THEN RAISE EXCEPTION 'Review an identical bulk preview before applying'; END IF;
  END IF;
  rows:='[]';
  FOR item IN SELECT * FROM jsonb_array_elements(p_command->'entity_ids') LOOP
   entity:=crm_suite_entity(p_location,p_command->>'entity_type',(item#>>'{}')::uuid);
   IF entity::text=ANY(seen) THEN CONTINUE; END IF;
   seen:=array_append(seen,entity::text);
   rows:=rows||jsonb_build_array(jsonb_build_object('entity_id',entity,'status','eligible'));
   IF k='tag_bulk_apply' THEN
    PERFORM crm_suite_command(p_location,jsonb_build_object('kind','tag_apply','key',cmdkey||':'||entity,
     'tag_id',ref.id,'entity_type',p_command->>'entity_type','entity_id',item#>>'{}','reason',p_command->>'reason'));
   END IF;
  END LOOP;
  result:=jsonb_build_object('bulk_preview',jsonb_build_object('key',cmdkey,'rows',rows,'applied',k='tag_bulk_apply'));
 WHEN 'tag_archive' THEN
  IF r.kind IS DISTINCT FROM 'tag' THEN RAISE EXCEPTION 'Tag required'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records w, LATERAL jsonb_array_elements(
   COALESCE(w.data->'steps','[]')||COALESCE(w.data->'published_steps','[]')) s
   WHERE w.location_id=p_location AND w.kind='workflow' AND s->>'tag_id'=r.id::text) THEN
   RAISE EXCEPTION 'Tag is referenced by a workflow version; archive blocked'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records w, LATERAL jsonb_array_elements(w.data->'snapshot'->'published_steps') s
   WHERE w.location_id=p_location AND w.kind='run' AND w.data->>'status' IN ('active','waiting','held') AND s->>'tag_id'=r.id::text) THEN
   RAISE EXCEPTION 'Tag is referenced by a pinned running version'; END IF;
  UPDATE crm_suite_records SET data=data||'{"archived":true,"status":"archived"}',updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'audience_preview' THEN
  stage:=p_command->>'stage';
  SELECT data->'labels' INTO labels FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
  SELECT COALESCE((SELECT key FROM jsonb_each_text(COALESCE(labels,'{}')) WHERE value=stage),stage) INTO stage;
  FOR t IN SELECT * FROM crm_threads WHERE location_id=p_location ORDER BY created_at NULLS LAST,id LOOP
   reason:=NULL;
   IF t.data->>'hold' IS NOT NULL THEN reason:='Hold: '||(t.data->>'hold');
   ELSIF NOT COALESCE((t.data->>'verified')::boolean,false) THEN reason:='Guardian unresolved';
   ELSIF NOT COALESCE((t.data->>'consent')::boolean,false) THEN reason:='No SMS permission';
   ELSIF NULLIF(stage,'') IS NOT NULL AND t.data->>'stage'<>stage THEN reason:='Stage excluded'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
   IF reason IS NULL AND NULLIF(p_command->>'source','') IS NOT NULL AND COALESCE(ref.data->>'source','unknown')<>p_command->>'source' THEN reason:='Source excluded'; END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(jsonb_build_array(p_command->>'include_tag',p_command->>'exclude_tag')) WITH ORDINALITY x(value,n) LOOP
    IF item<>'null'::jsonb AND item#>>'{}'<>'' THEN
     SELECT * INTO r FROM crm_suite_records WHERE id=(item#>>'{}')::uuid AND kind='tag' AND location_id=p_location;
     IF r.id IS NULL THEN RAISE EXCEPTION 'Audience tag unavailable'; END IF;
     BEGIN entity:=crm_suite_entity(p_location,r.data->>'entity',t.id); EXCEPTION WHEN raise_exception THEN entity:=NULL; END;
     saved:=EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='tagging' AND data->>'tag_id'=r.id::text AND data->>'entity_id'=entity::text AND NOT COALESCE((data->>'removed')::boolean,false));
     IF item#>>'{}'=p_command->>'include_tag' AND NOT saved THEN reason:=COALESCE(reason,'Include tag missing'); END IF;
     IF item#>>'{}'=p_command->>'exclude_tag' AND saved THEN reason:=COALESCE(reason,'Excluded tag present'); END IF;
    END IF;
   END LOOP;
   identity_key:=COALESCE(t.family_id::text,t.id::text)||CASE WHEN p_command->>'intent'='appointment' THEN ':'||COALESCE(t.data->'booking'->>'id',t.id::text) ELSE '' END;
   IF reason IS NULL AND identity_key=ANY(seen) THEN reason:='Same household/campaign intent already included'; END IF;
   x:=jsonb_build_object('thread_id',t.id,'adult',t.data->>'parent','athlete',t.data->>'athlete','reason',COALESCE(reason,'Qualified; preview only, no outreach'));
   IF reason IS NULL THEN included:=included||jsonb_build_array(x);seen:=array_append(seen,identity_key);
   ELSE excluded:=excluded||jsonb_build_array(x); END IF;
  END LOOP;
  result:=jsonb_build_object('audience',jsonb_build_object('included',included,'excluded',excluded));
 WHEN 'template_save' THEN
  IF r.id IS NOT NULL AND r.kind<>'template' THEN RAISE EXCEPTION 'Template required'; END IF;
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 OR COALESCE(length(trim(p_command->>'wording')),0) NOT BETWEEN 1 AND 1600 THEN RAISE EXCEPTION 'Named draft wording required'; END IF;
  d:=jsonb_build_object('name',p_command->>'name','wording',p_command->>'wording',
   'version',COALESCE((r.data->>'version')::int,0)+1,'status','draft','origin_location',p_location,'actor',auth.uid(),
   'history',COALESCE(r.data->'history','[]')||CASE WHEN r.id IS NOT NULL THEN jsonb_build_array(r.data-ARRAY['history']) ELSE '[]'::jsonb END);
  IF r.id IS NULL THEN PERFORM crm_suite_record(p_location,'template',gen_random_uuid()::text,d);
  ELSE UPDATE crm_suite_records SET data=d,updated_at=now() WHERE crm_suite_records.id=r.id; END IF;
 WHEN 'template_propose' THEN
  IF r.kind IS DISTINCT FROM 'template' OR NOT (corp OR auth.jwt()->>'app_role'='owner') THEN RAISE EXCEPTION 'Corporate distribution permission required'; END IF;
  target:=(p_command->>'target_location')::uuid;
  IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=target AND tenant_id=l.tenant_id) OR NOT
   (crm_suite_corporate(target) OR (auth.jwt()->>'app_role'='owner' AND crm_can_access(l.tenant_id,target))) THEN RAISE EXCEPTION 'Explicit target location distribution grant required'; END IF;
  PERFORM crm_suite_record(target,'proposal',r.id||':'||(r.data->>'version'),r.data||jsonb_build_object(
   'origin_id',r.id,'origin_location',p_location,'status','pending','previous_wording','Local published wording remains unchanged until adopted'));
 WHEN 'template_adopt' THEN
  IF r.kind IS DISTINCT FROM 'proposal' OR p_command->>'decision' NOT IN ('accept','decline') THEN RAISE EXCEPTION 'Proposal and adoption decision required'; END IF;
  IF r.data->>'status'<>'pending' THEN RAISE EXCEPTION 'Proposal already decided'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status',p_command->>'decision','decided_by',auth.uid()),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF p_command->>'decision'='accept' THEN PERFORM crm_suite_record(p_location,'template','adopted:'||r.id,
   r.data||jsonb_build_object('status','adopted draft','local_override',false,'reason','Adoption does not republish workflows or change pinned runs')); END IF;
 WHEN 'stage_config' THEN
  IF jsonb_typeof(p_command->'stages')<>'array' OR jsonb_array_length(p_command->'stages')<>7
   OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Stage list and reason required'; END IF;
  IF (SELECT count(DISTINCT trim(value)) FROM jsonb_array_elements_text(p_command->'stages'))<>7 OR
   EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_command->'stages') WHERE length(trim(value)) NOT BETWEEN 1 AND 80) THEN RAISE EXCEPTION 'Seven distinct nonblank labels required'; END IF;
  SELECT jsonb_object_agg(canonical[n],label) INTO labels FROM jsonb_array_elements_text(p_command->'stages') WITH ORDINALITY x(label,n);
  IF EXISTS(SELECT 1 FROM jsonb_each_text(labels) WHERE value=ANY(canonical) AND value<>key) THEN RAISE EXCEPTION 'A canonical lifecycle name cannot label a different stage'; END IF;
  result:=jsonb_build_object('affected_records',(SELECT count(*) FROM crm_threads WHERE location_id=p_location),'mapping',labels,
   'preview',COALESCE((p_command->>'preview')::boolean,true),'preview_reason',p_command->>'reason','history_preserved',true);
  IF NOT COALESCE((p_command->>'preview')::boolean,true) THEN
   IF NOT EXISTS(SELECT 1 FROM crm_actions WHERE location_id=p_location AND actor=auth.uid() AND created_at>now()-interval '15 minutes'
    AND payload->>'kind'='stage_config' AND payload->>'preview'='true' AND payload->'stages'=p_command->'stages'
    AND payload->>'reason'=p_command->>'reason' AND result->'affected_records'=(SELECT to_jsonb(count(*)) FROM crm_threads WHERE location_id=p_location)) THEN
    RAISE EXCEPTION 'Preview this exact mapping, reason and affected cohort before applying'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
   PERFORM crm_suite_record(p_location,'stage','main',jsonb_build_object('stages',p_command->'stages','labels',labels,'reason',p_command->>'reason',
    'history',COALESCE(ref.data->'history','[]')||jsonb_build_array(jsonb_build_object('labels',labels,'actor',auth.uid(),'at',now(),'reason',p_command->>'reason'))));
  END IF;
 WHEN 'source_save' THEN
  IF r.id IS NOT NULL AND r.kind<>'source' THEN RAISE EXCEPTION 'Source mapping required'; END IF;
  IF p_command->>'kind_of_source' IS NOT NULL THEN RAISE EXCEPTION 'Use source_kind'; END IF;
  IF COALESCE(p_command->>'source_kind',p_command->>'type','manual') NOT IN ('manual','native','meta') OR
   COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Known source kind and name required'; END IF;
  stage:=COALESCE(p_command->>'source_kind',p_command->>'type','manual');
  identity_key:=CASE WHEN stage='meta' THEN 'meta:'||COALESCE(p_command->>'page_id','')||':'||COALESCE(p_command->>'form_id','') ELSE lower(stage||':'||(p_command->>'name')) END;
  IF stage='meta' AND COALESCE((p_command->>'enabled')::boolean,false) AND EXISTS(SELECT 1 FROM crm_suite_records
   WHERE kind='source' AND external_key=identity_key AND location_id<>p_location AND COALESCE((data->>'enabled')::boolean,false)) THEN RAISE EXCEPTION 'Page/form is already mapped; explicit transfer required'; END IF;
  d:=COALESCE(r.data,'{}')||jsonb_build_object('name',p_command->>'name','kind',stage,'page_id',p_command->>'page_id','form_id',p_command->>'form_id',
   'enabled',COALESCE((p_command->>'enabled')::boolean,false),'status',CASE WHEN NOT COALESCE((p_command->>'enabled')::boolean,false) THEN 'disabled' WHEN stage='meta' THEN 'disconnected' ELSE 'ready' END,
   'reason',CASE WHEN stage='meta' THEN 'Mapping stored; approved Meta credential/test lead still required' ELSE 'Native intake available; no consent assumed' END);
  IF r.id IS NULL THEN PERFORM crm_suite_record(p_location,'source',identity_key,d);
  ELSE UPDATE crm_suite_records SET data=d,external_key=identity_key,updated_at=now() WHERE crm_suite_records.id=r.id; END IF;
 WHEN 'import_preview' THEN
  IF COALESCE(length(trim(p_command->>'batch_key')),0) NOT BETWEEN 1 AND 120 OR jsonb_typeof(p_command->'rows')<>'array'
   OR jsonb_array_length(p_command->'rows')>500 THEN RAISE EXCEPTION 'Named batch with at most 500 normalized export rows required'; END IF;
  SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='import' AND external_key=p_command->>'batch_key';
  IF ref.id IS NOT NULL THEN
   IF ref.data->'input'<>p_command->'rows' THEN RAISE EXCEPTION 'Batch identifier already used for different export'; END IF;
   result:=jsonb_build_object('id',ref.id);
  ELSE
   rows:='[]';
   FOR item IN SELECT * FROM jsonb_array_elements(p_command->'rows') LOOP
    reason:=NULL;
     IF COALESCE(item->>'source_id','')='' OR COALESCE(item->>'adult_name','')='' OR COALESCE(item->>'athlete_name','')='' OR
      COALESCE(item->>'phone','')!~'^\+[1-9][0-9]{7,14}$' OR COALESCE(item->>'age','')!~'^[0-9]{1,3}$' THEN reason:='quarantined: missing identity/source fields';
     ELSIF NOT (item->>'age')::int BETWEEN 1 AND 120 THEN reason:='quarantined: invalid age';
    ELSIF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='lead_event' AND external_key='ghl:'||(item->>'source_id')) THEN reason:='duplicate';
    ELSIF EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND phone=item->>'phone') THEN reason:='quarantined: shared endpoint requires review';
    END IF;
    IF reason='duplicate' THEN dup:=dup+1; ELSIF reason IS NOT NULL THEN quarantined:=quarantined+1; END IF;
    rows:=rows||jsonb_build_array(item||jsonb_build_object('mapping',COALESCE(reason,'ready'),'source','ghl'));
   END LOOP;
   id:=crm_suite_record(p_location,'import',p_command->>'batch_key',jsonb_build_object('status','preview','input',p_command->'rows','rows',rows,
    'summary',jsonb_build_object('imported',0,'duplicate',dup,'quarantined',quarantined,'total',jsonb_array_length(rows)),
    'reason','Dry run only. Uncertain consent suppressed. Canonical bookings and memberships always win.',
    'unexportable_history','Only explicitly included exported history is retained; missing provider history is unavailable'));
   result:=jsonb_build_object('id',id);
  END IF;
 WHEN 'import_apply' THEN
  IF l.connection<>'simulated' THEN RAISE EXCEPTION 'Real-family import requires separately approved cutover; staging only'; END IF;
  IF r.kind IS DISTINCT FROM 'import' OR r.data->>'status' NOT IN ('preview','applied') THEN RAISE EXCEPTION 'Previewed staging batch required'; END IF;
  IF r.data->>'status'='preview' THEN
   rows:='[]';
   FOR item IN SELECT * FROM jsonb_array_elements(r.data->'rows') LOOP
    IF item->>'mapping'='ready' THEN
     input:=item-ARRAY['mapping','thread_id'];
     tid:=crm_suite_intake(p_location,input);
     UPDATE crm_threads SET data=data||jsonb_build_object('hold',CASE WHEN COALESCE((item->>'opt_out')::boolean,false) THEN 'STOP' ELSE 'import consent review' END,
      'consent',false,'nurture',(data->'nurture')||'{"status":"stopped","reason":"Import never enrolls a campaign"}',
      'events',(data->'events')||crm_event('import','staff','Authorized export source '||(item->>'source_id')||'; opt-out and unknown consent preserved.','imported; no outreach',true)) WHERE crm_threads.id=tid;
      PERFORM crm_suite_import_details(p_location,r.id,tid,item);
     item:=item||jsonb_build_object('thread_id',tid);imported:=imported+1;
    END IF;
    rows:=rows||jsonb_build_array(item);
   END LOOP;
   UPDATE crm_suite_records SET data=data||jsonb_build_object('status','applied','rows',rows,'summary',(data->'summary')||jsonb_build_object('imported',imported),
    'applied_by',auth.uid(),'applied_at',now()),updated_at=now() WHERE crm_suite_records.id=r.id;
  END IF;
 WHEN 'import_rollback' THEN
  IF l.connection<>'simulated' OR r.kind IS DISTINCT FROM 'import' OR r.data->>'status'<>'applied' THEN RAISE EXCEPTION 'Applied staging batch required'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(r.data->'rows') LOOP
   IF item->>'thread_id' IS NOT NULL THEN
    UPDATE crm_threads SET data=data||jsonb_build_object('hold',CASE WHEN data->>'hold'='STOP' THEN 'STOP' ELSE 'rollback review' END,
     'nurture',(data->'nurture')||'{"status":"stopped","reason":"Rollback paused dispatch; preserve history and canonical bookings"}')
     WHERE crm_threads.id=(item->>'thread_id')::uuid AND location_id=p_location;
    UPDATE crm_outbox SET status='suppressed',reason='Import rollback' WHERE thread_id=(item->>'thread_id')::uuid AND location_id=p_location AND status IN ('queued','held');
   END IF;
  END LOOP;
  UPDATE crm_suite_records SET data=data||'{"status":"rolled back","reason":"History, STOP, source IDs and committed bookings retained; dispatch paused"}',updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'mail_test' THEN
  IF l.connection<>'simulated' THEN RAISE EXCEPTION 'Mailbox provider is unapproved; test adapter only in isolated staging'; END IF;
  PERFORM crm_suite_record(p_location,'mailbox','main',jsonb_build_object('status',CASE WHEN COALESCE((p_command->>'enabled')::boolean,false) THEN 'test-adapter' ELSE 'disconnected' END,
   'enabled',COALESCE((p_command->>'enabled')::boolean,false),'reason','No Gmail/OAuth mailbox connected; bulk email unavailable'));
 WHEN 'mail_ingest','mail_reply' THEN
  IF t.id IS NULL OR l.connection<>'simulated' OR NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='mailbox' AND data->>'status'='test-adapter') THEN RAISE EXCEPTION 'Scoped staging test mailbox required'; END IF;
   identity_key:=CASE WHEN k='mail_reply' THEN 'staff-reply:'||cmdkey ELSE p_command->>'provider_message_id' END;
   IF COALESCE(length(identity_key),0) NOT BETWEEN 1 AND 200 OR COALESCE(length(trim(p_command->>'text')),0) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Bounded message and provider identity required'; END IF;
   IF k='mail_reply' AND NULLIF(p_command->>'reply_to','') IS NULL THEN RAISE EXCEPTION 'An exact private-thread reply reference is required';END IF;
  IF NULLIF(p_command->>'reply_to','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='email'
   AND data->>'provider_message_id'=p_command->>'reply_to' AND data->>'thread_id'=t.id::text) THEN RAISE EXCEPTION 'Reply reference must belong to this exact private thread'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='email' AND external_key=identity_key;
   d:=jsonb_build_object('thread_id',t.id,'provider_message_id',identity_key,'subject',left(p_command->>'subject',200),
    'text',p_command->>'text','reply_to',NULLIF(p_command->>'reply_to',''),'direction',CASE WHEN k='mail_reply' THEN 'outbound' ELSE 'inbound' END,'status','simulated; not delivered');
  IF ref.id IS NOT NULL AND ref.data<>d THEN RAISE EXCEPTION 'Provider message identity collision'; END IF;
  IF ref.id IS NULL THEN
    PERFORM crm_suite_record(p_location,'email',identity_key,d);
   UPDATE crm_threads SET data=data||jsonb_build_object('events',(data->'events')||crm_event('email','staff',p_command->>'text','test-adapter only; no provider delivery',true),'revision',(data->>'revision')::int+1) WHERE crm_threads.id=t.id;
  END IF;
 WHEN 'task_resolve' THEN
  IF r.kind IS DISTINCT FROM 'import_task' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Imported task and completion reason required';END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status','complete','completed_by',auth.uid(),'completed_at',now(),'reason',p_command->>'reason')
   WHERE crm_suite_records.id=r.id;
  UPDATE crm_threads SET data=jsonb_set(data,'{callback,status}','"complete"') WHERE location_id=p_location AND id=(r.data->>'thread_id')::uuid AND data->'callback'->>'id'=r.id::text;
 WHEN 'suite_tick' THEN PERFORM crm_suite_advance(p_location);
 ELSE RAISE EXCEPTION 'Unsupported CRM suite action';
 END CASE;
 INSERT INTO crm_actions(tenant_id,location_id,key,payload,actor,result)
 VALUES(l.tenant_id,p_location,'suite:'||cmdkey,p_command,auth.uid(),result);
 IF k NOT IN ('workflow_simulate','audience_preview') THEN
  PERFORM crm_suite_record(p_location,'audit',cmdkey,jsonb_build_object('kind',k,'actor',auth.uid(),'at',now(),
   'record_id',COALESCE(id,r.id),'thread_id',COALESCE(tid,t.id),'reason',COALESCE(p_command->>'reason','Explicit staff action')));
 END IF;
 RETURN result;
END; $function$;

COMMIT;
