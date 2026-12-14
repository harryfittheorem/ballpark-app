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

-- Support real test-lead runs through both Draft and Published workflows.
-- Preserves all existing live/manual/bulk/trigger enrollment rules when is_test_run is false.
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
    ) THEN
      RAISE EXCEPTION 'Re-entry disabled for this workflow';
    END IF;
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

  IF NOT v_is_test THEN
    IF EXISTS (
      SELECT 1 FROM public.crm_suite_records
      WHERE location_id = p_location AND kind = 'run'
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

REVOKE ALL ON FUNCTION public.crm_suite_enroll_with_meta(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_enroll_with_meta(uuid, uuid, uuid, text, jsonb) TO service_role;

-- Authenticated staff RPC to send a test lead through a Draft or Published workflow.
CREATE OR REPLACE FUNCTION public.crm_suite_test_enroll(
  p_location uuid,
  p_workflow uuid,
  p_thread uuid,
  p_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l public.crm_locations%ROWTYPE;
  a public.crm_actions%ROWTYPE;
  corp boolean;
  rid uuid;
  v_payload jsonb;
BEGIN
  SELECT * INTO l FROM public.crm_locations WHERE location_id = p_location;
  corp := public.crm_suite_corporate(p_location);
  IF l.location_id IS NULL OR NOT public.crm_can_access(l.tenant_id, p_location) THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;
  IF corp THEN
    RAISE EXCEPTION 'Corporate template access does not grant private CRM actions';
  END IF;
  IF COALESCE(length(trim(p_key)), 0) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'A stable action key is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm:' || p_location::text, 0));

  v_payload := jsonb_build_object(
    'kind', 'workflow_test_enroll',
    'key', p_key,
    'id', p_workflow,
    'thread_id', p_thread
  );

  SELECT * INTO a FROM public.crm_actions WHERE location_id = p_location AND key = 'suite:' || p_key;
  IF FOUND THEN
    IF a.payload <> v_payload THEN
      RAISE EXCEPTION 'Action key reused with different arguments';
    END IF;
    RETURN public.crm_suite_snapshot(p_location) || COALESCE(a.result, '{}'::jsonb);
  END IF;

  rid := public.crm_suite_enroll_with_meta(
    p_location,
    p_workflow,
    p_thread,
    'test:' || p_key,
    jsonb_build_object('is_test_run', true, 'source', 'test')
  );

  INSERT INTO public.crm_actions (tenant_id, location_id, key, payload, actor, result)
  VALUES (l.tenant_id, p_location, 'suite:' || p_key, v_payload, auth.uid(), jsonb_build_object('run_id', rid));

  PERFORM public.crm_suite_record(
    p_location,
    'audit',
    p_key,
    jsonb_build_object(
      'kind', 'workflow_test_enroll',
      'actor', auth.uid(),
      'at', now(),
      'record_id', p_workflow,
      'thread_id', p_thread,
      'run_id', rid,
      'reason', 'Test workflow run'
    )
  );

  RETURN public.crm_suite_snapshot(p_location) || jsonb_build_object('run_id', rid);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_test_enroll(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_suite_test_enroll(uuid, uuid, uuid, text) TO authenticated, service_role;

COMMIT;
