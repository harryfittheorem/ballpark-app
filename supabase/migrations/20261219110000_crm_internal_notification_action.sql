-- Workflow actions: Internal Notification (SMS/Email/In-app), Add to Workflow, Remove from Workflow
ALTER TABLE public.crm_suite_records
  DROP CONSTRAINT IF EXISTS crm_suite_records_kind_check;
ALTER TABLE public.crm_suite_records
  ADD CONSTRAINT crm_suite_records_kind_check CHECK (
    kind = ANY (ARRAY[
      'opportunity'::text, 'workflow'::text, 'run'::text, 'tag'::text, 'tagging'::text,
      'template'::text, 'proposal'::text, 'import'::text, 'import_task'::text, 'policy'::text,
      'source'::text, 'mailbox'::text, 'email'::text, 'match'::text, 'audit'::text,
      'stage'::text, 'lead_event'::text, 'assistant_draft'::text,
      'task'::text, 'workflow_log'::text, 'internal_notification'::text
    ])
  );


CREATE OR REPLACE FUNCTION public.crm_suite_validate(p_steps jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  s jsonb;
  target text;
  v_field text;
  v_val_text text;
  v_br jsonb;
  v_seg jsonb;
  v_rule jsonb;
  v_br_target text;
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
         'draft', 'sms', 'email', 'internal_notification', 'add_to_workflow', 'remove_from_workflow', 'find_opportunity', 'upsert_opportunity', 'exit'
       ) THEN
      RAISE EXCEPTION 'Unsupported step or channel';
    END IF;

    IF s->>'type' = 'reply_or_timeout'
       AND ((s->>'minutes') IS NULL OR (s->>'minutes') !~ '^\d+$' OR (s->>'minutes')::int NOT BETWEEN 1 AND 43200) THEN
      RAISE EXCEPTION 'Wait must be 1–43200 minutes';
    END IF;

    IF s->>'type' = 'wait' THEN
      IF s ? 'advance_window' AND s->'advance_window' IS NOT NULL AND s->'advance_window' <> 'null'::jsonb THEN
        PERFORM public.crm_workflow_validate_time_window(s->'advance_window');
      END IF;
      IF COALESCE((s->'advance_window'->>'enabled')::boolean, false) THEN
        IF (s->>'minutes') IS NULL OR (s->>'minutes') !~ '^\d+$' OR (s->>'minutes')::int NOT BETWEEN 0 AND 43200 THEN
          RAISE EXCEPTION 'Wait with advance window must be 0–43200 minutes';
        END IF;
      ELSE
        IF (s->>'minutes') IS NULL OR (s->>'minutes') !~ '^\d+$' OR (s->>'minutes')::int NOT BETWEEN 1 AND 43200 THEN
          RAISE EXCEPTION 'Wait must be 1–43200 minutes';
        END IF;
      END IF;
    END IF;

    IF s->>'type' IN ('task', 'draft', 'sms') THEN
      IF COALESCE(length(trim(s->>'text')), 0) NOT BETWEEN 1 AND 1600 THEN
        RAISE EXCEPTION 'Nonblank step wording required';
      END IF;
      PERFORM public.crm_suite_validate_tokens(s->>'text', NULL);
    END IF;

    IF s->>'type' = 'sms' AND s ? 'attachments' AND s->'attachments' IS NOT NULL AND s->'attachments' <> 'null'::jsonb THEN
      PERFORM public.crm_workflow_validate_sms_attachments(s->'attachments');
    END IF;

    IF s->>'type' = 'email' THEN
      IF COALESCE(length(trim(s->>'subject')), 0) NOT BETWEEN 1 AND 240
         OR (s->>'subject') ~ E'[\\r\\n]' THEN
        RAISE EXCEPTION 'Email step requires a single-line subject (1–240 chars)';
      END IF;
      IF COALESCE(length(trim(s->>'text')), 0) NOT BETWEEN 1 AND 8000 THEN
        RAISE EXCEPTION 'Email step requires body wording (1–8000 chars)';
      END IF;
      PERFORM public.crm_suite_validate_tokens(s->>'subject', NULL);
      PERFORM public.crm_suite_validate_tokens(s->>'text', NULL);
    END IF;


    IF s->>'type' = 'internal_notification' THEN
      IF COALESCE(s->>'notification_channel', 'sms') NOT IN ('sms', 'email', 'in_app') THEN
        RAISE EXCEPTION 'Internal notification channel must be sms, email, or in_app';
      END IF;
      IF COALESCE(length(trim(s->>'text')), 0) NOT BETWEEN 1 AND 8000 THEN
        RAISE EXCEPTION 'Internal notification requires message wording';
      END IF;
      PERFORM public.crm_suite_validate_tokens(s->>'text', NULL);
      IF COALESCE(s->>'notification_channel', 'sms') = 'email' THEN
        IF COALESCE(length(trim(s->>'subject')), 0) NOT BETWEEN 1 AND 240 OR (s->>'subject') ~ E'[\\r\\n]' THEN
          RAISE EXCEPTION 'Internal email notification requires a single-line subject (1-240 chars)';
        END IF;
        PERFORM public.crm_suite_validate_tokens(s->>'subject', NULL);
      ELSIF COALESCE(s->>'notification_channel', 'sms') = 'in_app' THEN
        IF COALESCE(length(trim(s->>'notification_title')), 0) NOT BETWEEN 1 AND 240 THEN
          RAISE EXCEPTION 'Internal in-app notification requires a title';
        END IF;
        PERFORM public.crm_suite_validate_tokens(s->>'notification_title', NULL);
      END IF;
      IF s ? 'attachments' AND s->'attachments' IS NOT NULL AND s->'attachments' <> 'null'::jsonb THEN
        PERFORM public.crm_workflow_validate_sms_attachments(s->'attachments');
      END IF;
    END IF;

    IF s->>'type' = 'add_to_workflow' THEN
      IF NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '') IS NULL
         OR trim(s->>'target_workflow_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Add to Workflow requires a valid target workflow';
      END IF;
    END IF;

    IF s->>'type' = 'remove_from_workflow' THEN
      IF COALESCE(s->>'remove_workflow_scope', 'current') NOT IN ('current', 'another', 'all_except_current', 'all') THEN
        RAISE EXCEPTION 'Remove from Workflow requires a valid scope';
      END IF;
      IF COALESCE(s->>'remove_workflow_scope', 'current') = 'another'
         AND (NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '') IS NULL
              OR trim(s->>'target_workflow_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
        RAISE EXCEPTION 'Remove from another workflow requires a valid target workflow';
      END IF;
    END IF;

    IF s->>'type' IN ('tag', 'remove_tag') THEN
      IF NULLIF(trim(COALESCE(s->>'tag_id', '')), '') IS NULL
         AND (
           jsonb_typeof(s->'tags') <> 'array'
           OR NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements_text(s->'tags') x WHERE length(trim(x)) > 0
           )
         ) THEN
        RAISE EXCEPTION 'Select at least one tag';
      END IF;
    END IF;

    IF s->>'type' = 'upsert_opportunity' THEN
      IF NULLIF(trim(COALESCE(s->>'pipeline_id', '')), '') IS NULL THEN
        RAISE EXCEPTION 'Opportunity step requires a pipeline';
      END IF;
      IF NULLIF(trim(COALESCE(s->>'stage_id', '')), '') IS NULL THEN
        RAISE EXCEPTION 'Opportunity step requires a pipeline stage';
      END IF;
      IF COALESCE(trim(s->>'status'), '') NOT IN ('Open', 'Won', 'Lost', 'Abandoned') THEN
        RAISE EXCEPTION 'Opportunity status must be Open, Won, Lost, or Abandoned';
      END IF;
      IF length(COALESCE(s->>'opportunity_name', '')) > 160 THEN
        RAISE EXCEPTION 'Opportunity name must be 160 characters or fewer';
      END IF;
      IF length(COALESCE(s->>'opportunity_source', '')) > 120 THEN
        RAISE EXCEPTION 'Opportunity source must be 120 characters or fewer';
      END IF;
      v_val_text := NULLIF(trim(COALESCE(s->>'opportunity_value', '')), '');
      IF v_val_text IS NOT NULL AND (v_val_text !~ '^\d+(\.\d{1,2})?$' OR v_val_text::numeric < 0) THEN
        RAISE EXCEPTION 'Opportunity value must be a non-negative number';
      END IF;
    END IF;

    IF s->>'type' = 'find_opportunity' THEN
      IF NULLIF(trim(COALESCE(s->>'status', '')), '') IS NOT NULL
         AND trim(s->>'status') NOT IN ('Open', 'Won', 'Lost', 'Abandoned') THEN
        RAISE EXCEPTION 'Opportunity status filter must be Open, Won, Lost, or Abandoned';
      END IF;
      v_val_text := NULLIF(trim(COALESCE(s->>'opportunity_value', '')), '');
      IF v_val_text IS NOT NULL AND (v_val_text !~ '^\d+(\.\d{1,2})?$' OR v_val_text::numeric < 0) THEN
        RAISE EXCEPTION 'Opportunity value filter must be a non-negative number';
      END IF;
    END IF;

    IF s->>'type' = 'branch' THEN
      IF jsonb_typeof(s->'branches') = 'array' AND jsonb_array_length(s->'branches') > 0 THEN
        FOR v_br IN SELECT * FROM jsonb_array_elements(s->'branches') LOOP
          IF NULLIF(trim(COALESCE(v_br->>'name', '')), '') IS NULL THEN
            RAISE EXCEPTION 'Every condition branch requires a name';
          END IF;
          IF jsonb_typeof(v_br->'segments') <> 'array' OR jsonb_array_length(v_br->'segments') = 0 THEN
            RAISE EXCEPTION 'Condition branch requires at least one segment';
          END IF;
          FOR v_seg IN SELECT * FROM jsonb_array_elements(v_br->'segments') LOOP
            IF jsonb_typeof(v_seg->'rules') <> 'array' OR jsonb_array_length(v_seg->'rules') = 0 THEN
              RAISE EXCEPTION 'Condition segment requires at least one rule';
            END IF;
            FOR v_rule IN SELECT * FROM jsonb_array_elements(v_seg->'rules') LOOP
              IF COALESCE(v_rule->>'field', 'tags') NOT IN ('tags') THEN
                RAISE EXCEPTION 'Unsupported condition field: %', COALESCE(v_rule->>'field', '');
              END IF;
              IF COALESCE(v_rule->>'operator', '') NOT IN ('includes', 'does_not_include') THEN
                RAISE EXCEPTION 'Tag condition operator must be includes or does_not_include';
              END IF;
              IF jsonb_typeof(v_rule->'tags') <> 'array'
                 OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_rule->'tags') x WHERE length(trim(x)) > 0) THEN
                RAISE EXCEPTION 'Select at least one tag';
              END IF;
            END LOOP;
          END LOOP;
          v_br_target := NULLIF(trim(COALESCE(v_br->>'target', '')), '');
          IF v_br_target IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = v_br_target) THEN
            RAISE EXCEPTION 'Condition branch target must name a step';
          END IF;
        END LOOP;
        v_br_target := NULLIF(trim(COALESCE(s->>'none_target', '')), '');
        IF v_br_target IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = v_br_target) THEN
          RAISE EXCEPTION 'None branch target must name a step';
        END IF;
      ELSE
        v_field := COALESCE(s->>'field', '');
        IF v_field NOT IN (
          'stage', 'consent', 'verified', 'hold',
          'contact_tag', 'opportunity_found', 'opportunity_status'
        ) THEN
          RAISE EXCEPTION 'Unsupported branch field: %', v_field;
        END IF;
        IF v_field = 'contact_tag' THEN
          IF COALESCE(s->>'operator', 'includes_any') NOT IN ('includes_any', 'excludes_all', 'includes', 'does_not_include') THEN
            RAISE EXCEPTION 'contact_tag operator must be includes_any or excludes_all';
          END IF;
          IF jsonb_typeof(s->'tags') <> 'array'
             OR NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements_text(s->'tags') x WHERE length(trim(x)) > 0
             ) THEN
            RAISE EXCEPTION 'Select at least one tag';
          END IF;
        END IF;
        FOREACH target IN ARRAY ARRAY['yes', 'no', 'unknown'] LOOP
          IF (target <> 'unknown' AND COALESCE(s->>target, '') = '')
             OR (COALESCE(s->>target, '') <> ''
                 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = s->>target)) THEN
            RAISE EXCEPTION 'Branch target % must name a step', target;
          END IF;
        END LOOP;
      END IF;
    END IF;

    IF s->>'type' = 'reply_or_timeout' THEN
      FOREACH target IN ARRAY ARRAY['yes', 'no', 'unknown'] LOOP
        IF (target <> 'unknown' AND COALESCE(s->>target, '') = '')
           OR (COALESCE(s->>target, '') <> ''
               AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = s->>target)) THEN
          RAISE EXCEPTION 'Branch target % must name a step', target;
        END IF;
      END LOOP;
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
$$;

REVOKE ALL ON FUNCTION public.crm_suite_advance(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_advance(uuid) TO service_role;
