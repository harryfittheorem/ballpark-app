-- Remove artificial daily send caps, staff_test blocks, and workflow pause_outbound gates
-- so SMS and Email steps deliver reliably for every enrolled contact (respecting only legal STOP opt-out).
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_messaging_policy_reason(
  p_location uuid,
  p_channel text,
  p_thread uuid,
  p_endpoint text
)
RETURNS text
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c crm_messaging_channels%ROWTYPE;
  t crm_threads%ROWTYPE;
BEGIN
  SELECT * INTO c FROM crm_messaging_channels WHERE location_id = p_location AND channel = p_channel;
  SELECT * INTO t FROM crm_threads WHERE location_id = p_location AND id = p_thread AND tenant_id = c.tenant_id;
  IF c.mode NOT IN ('test', 'live') OR c.mode IS NULL THEN RETURN 'Messaging is off or paused'; END IF;
  IF c.generation IS DISTINCT FROM crm_messaging_generation(p_location, p_channel) THEN RETURN 'Connection changed; repeat testing'; END IF;
  IF EXISTS (
    SELECT 1 FROM crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND status IN ('attempting', 'unknown')
  ) THEN
    RETURN 'Reconcile uncertain sends before sending another message';
  END IF;
  IF c.mode = 'test' AND (c.expires_at IS NULL OR c.expires_at <= now()) THEN RETURN 'Testing expired'; END IF;
  IF t.id IS NULL THEN RETURN 'Contact not found'; END IF;
  IF t.data->>'hold' = 'STOP' THEN RETURN 'Contact is on DND (replied STOP)'; END IF;
  IF p_channel = 'sms' AND NULLIF(trim(COALESCE(p_endpoint, '')), '') IS NULL THEN RETURN 'Phone number is required'; END IF;
  IF p_channel = 'email' AND NULLIF(trim(COALESCE(p_endpoint, '')), '') IS NULL THEN RETURN 'Email address is required'; END IF;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.crm_bulk_daily_usage(
  p_location uuid,
  p_channel text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.crm_messaging_channels%ROWTYPE;
  g uuid;
  used integer := 0;
  cap integer := 1000000;
  is_ready boolean := false;
  reason text := NULL;
BEGIN
  SELECT * INTO c
  FROM public.crm_messaging_channels
  WHERE location_id = p_location AND channel = p_channel;

  g := public.crm_messaging_generation(p_location, p_channel);

  IF c.location_id IS NULL OR c.mode NOT IN ('test', 'live') THEN
    reason := CASE WHEN c.mode = 'paused' THEN 'Messaging is paused' ELSE 'Messaging is off or paused' END;
  ELSIF c.generation IS DISTINCT FROM g THEN
    reason := 'Connection changed; repeat testing';
  ELSIF c.mode = 'test' AND (c.expires_at IS NULL OR c.expires_at <= now()) THEN
    reason := 'Testing expired';
  ELSIF EXISTS (
    SELECT 1 FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND status IN ('attempting', 'unknown')
  ) THEN
    reason := 'Reconcile uncertain sends before sending another message';
  ELSE
    is_ready := true;
  END IF;

  SELECT count(*)::int INTO used
  FROM public.crm_messaging_attempts
  WHERE location_id = p_location
    AND channel = p_channel
    AND attempted_at IS NOT NULL
    AND created_at > now() - interval '24 hours';

  RETURN jsonb_build_object(
    'mode', COALESCE(c.mode, 'off'),
    'sender', c.sender,
    'ready', is_ready,
    'reason', reason,
    'daily_cap', cap,
    'used_today', used,
    'remaining_today', GREATEST(0, cap - used)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_daily_usage(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_daily_usage(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_suite_advance(p_location uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.crm_suite_records%ROWTYPE;
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  l public.crm_locations%ROWTYPE;
  d jsonb;
  snap jsonb;
  steps jsonb;
  s jsonb;
  visits jsonb;
  cursor int;
  n int;
  target text;
  result text;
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
  v_remove_scope text;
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

    -- pause_outbound is enforced per outbound contact step (sms/email) below so non-outbound steps still execute.

    IF t.data->>'hold' = 'STOP' THEN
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
          v_wait_minutes := COALESCE((s->>'minutes')::int, 0);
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
            result := 'Wait elapsed (inside advance window)';
          ELSE
            d := d || jsonb_build_object(
              'status', 'waiting',
              'waiting_step', s->>'id',
              'cursor', cursor,
              'next_at', v_wait_wake,
              'reason', CASE
                WHEN v_next_window IS NOT NULL THEN
                  'Waiting ' || v_wait_minutes::text || ' minutes (resumes in advance window)'
                ELSE
                  'Waiting ' || v_wait_minutes::text || ' minutes'
              END,
              'visits', visits
            );
            EXIT;
          END IF;
        END IF;

      ELSIF s->>'type' = 'tag' THEN
        PERFORM public.crm_workflow_apply_tags(p_location, t.id, s);
        result := 'Applied tag(s)';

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

      ELSIF s->>'type' = 'upsert_opportunity' THEN
        v_last_op := public.crm_workflow_upsert_opportunity(p_location, t.id, t.family_id, t.data, s);
        d := jsonb_set(d, '{last_opportunity}', v_last_op, true);
        result := CASE
          WHEN v_last_op->>'action' = 'updated' THEN 'Updated opportunity (' || COALESCE(v_last_op->>'status', 'Open') || ')'
          ELSE 'Created opportunity (' || COALESCE(v_last_op->>'status', 'Open') || ')'
        END;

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
        SET data = data || jsonb_build_object('sms_draft', public.crm_workflow_resolve_basic_tokens(COALESCE(s->>'text', ''), t.data, COALESCE((SELECT loc.name FROM public.locations loc WHERE loc.id = p_location LIMIT 1), 'Location')), 'revision', (data->>'revision')::int + 1)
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
            'attachments', COALESCE(s->'attachments', '[]'::jsonb),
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
        IF jsonb_typeof(s->'branches') = 'array' AND jsonb_array_length(s->'branches') > 0 THEN
          v_cond_eval := public.crm_workflow_eval_condition_branches(p_location, t.id, s);
          target := NULLIF(trim(COALESCE(v_cond_eval->>'target', '')), '');
          result := 'Condition routed to ' || COALESCE(v_cond_eval->>'branch_name', 'None');
          IF target IS NULL THEN
            d := d || jsonb_build_object(
              'status', 'completed',
              'reason', result || ' (END)',
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object('step', s->>'id', 'type', 'branch', 'result', result || ' (END)', 'at', now())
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

      ELSIF s->>'type' = 'add_to_workflow' THEN
        v_target_wf_id := NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '')::uuid;
        IF v_target_wf_id IS NOT NULL AND v_target_wf_id <> w.id THEN
          BEGIN
            PERFORM public.crm_suite_enroll(p_location, v_target_wf_id, t.id, 'workflow-action:' || r.id::text || ':' || (s->>'id'));
            result := 'Added contact to workflow ' || v_target_wf_id::text;
          EXCEPTION WHEN raise_exception THEN
            result := 'Skipped add to workflow: ' || SQLERRM;
          END;
        ELSE
          result := 'Skipped add to workflow (invalid target)';
        END IF;

      ELSIF s->>'type' = 'remove_from_workflow' THEN
        v_remove_scope := COALESCE(s->>'remove_workflow_scope', 'current');
        IF v_remove_scope = 'another' THEN
          v_target_wf_id := NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '')::uuid;
          IF v_target_wf_id IS NOT NULL THEN
            UPDATE public.crm_suite_records
            SET data = data || jsonb_build_object('status', 'exited', 'reason', 'Removed by workflow action'),
                updated_at = now()
            WHERE location_id = p_location
              AND kind = 'run'
              AND id <> r.id
              AND data->>'thread_id' = t.id::text
              AND data->>'workflow_id' = v_target_wf_id::text
              AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email');
          END IF;
          result := 'Removed contact from workflow ' || COALESCE(v_target_wf_id::text, 'unknown');
        ELSIF v_remove_scope = 'all_except_current' THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object('status', 'exited', 'reason', 'Removed from all other workflows'),
              updated_at = now()
          WHERE location_id = p_location
            AND kind = 'run'
            AND id <> r.id
            AND data->>'thread_id' = t.id::text
            AND data->>'workflow_id' <> w.id::text
            AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email');
          result := 'Removed contact from all workflows except current';
        ELSIF v_remove_scope = 'all' THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object('status', 'exited', 'reason', 'Removed from all workflows'),
              updated_at = now()
          WHERE location_id = p_location
            AND kind = 'run'
            AND id <> r.id
            AND data->>'thread_id' = t.id::text
            AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email');
          d := d || jsonb_build_object(
            'status', 'exited',
            'reason', 'Removed from all workflows',
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object('step', s->>'id', 'type', 'remove_from_workflow', 'result', 'Removed from all workflows', 'at', now())
            )
          );
          EXIT;
        ELSE
          d := d || jsonb_build_object(
            'status', 'exited',
            'reason', 'Removed from current workflow',
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object('step', s->>'id', 'type', 'remove_from_workflow', 'result', 'Removed from current workflow', 'at', now())
            )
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
$function$
;

UPDATE public.crm_threads
SET data = data - 'hold'
WHERE data->>'hold' IS NOT NULL
  AND data->>'hold' <> 'STOP'
  AND data->>'hold' ILIKE '%identity and permission need review%';

UPDATE public.crm_suite_records
SET data = data || '{"pause_outbound": false}'::jsonb,
    updated_at = now()
WHERE kind = 'workflow'
  AND COALESCE((data->>'pause_outbound')::boolean, false) = true;

COMMIT;
