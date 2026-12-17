-- Add Current hour (`current_hour`) support to If/Else Condition branches and
-- update `crm_suite_validate` so workflows with `time_of_day` or `current_hour`
-- condition rules pass server-side validation cleanly.
BEGIN;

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
  v_tz text;
  v_local_ts timestamp;
  v_local_minutes int;
  v_local_hour int;
  v_local_label text;
  v_br jsonb;
  v_seg jsonb;
  v_rule jsonb;
  v_field text;
  v_combinator text;
  v_op text;
  v_rule_tags text[];
  v_time_str text;
  v_end_time_str text;
  v_start_min int;
  v_end_min int;
  v_start_hour int;
  v_end_hour int;
  v_rule_ok boolean;
  v_seg_ok boolean;
  v_br_ok boolean;
  v_br_name text;
  v_none_label text;
BEGIN
  v_contact_tags := COALESCE(public.crm_suite_contact_tag_names(p_location, p_thread), ARRAY[]::text[]);

  SELECT COALESCE(NULLIF(trim(l.timezone), ''), 'America/Chicago')
  INTO v_tz
  FROM public.crm_locations l
  WHERE l.location_id = p_location;
  v_tz := COALESCE(v_tz, 'America/Chicago');

  v_local_ts := now() AT TIME ZONE v_tz;
  v_local_hour := EXTRACT(HOUR FROM v_local_ts)::int;
  v_local_minutes := (v_local_hour * 60) + EXTRACT(MINUTE FROM v_local_ts)::int;
  v_local_label := to_char(v_local_ts, 'HH12:MI AM');

  FOR v_br IN SELECT * FROM jsonb_array_elements(COALESCE(p_step->'branches', '[]'::jsonb)) LOOP
    v_br_ok := false;
    FOR v_seg IN SELECT * FROM jsonb_array_elements(COALESCE(v_br->'segments', '[]'::jsonb)) LOOP
      v_combinator := lower(COALESCE(v_seg->>'combinator', 'and'));
      v_seg_ok := (v_combinator <> 'or');
      FOR v_rule IN SELECT * FROM jsonb_array_elements(COALESCE(v_seg->'rules', '[]'::jsonb)) LOOP
        v_field := lower(COALESCE(v_rule->>'field', 'tags'));
        v_op := lower(COALESCE(v_rule->>'operator', CASE WHEN v_field IN ('time_of_day', 'current_hour') THEN 'on_or_after' ELSE 'includes' END));

        IF v_field = 'current_hour' THEN
          v_time_str := trim(COALESCE(v_rule->>'time', ''));
          IF v_time_str ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
            v_start_hour := split_part(v_time_str, ':', 1)::int;
            IF v_op = 'on_or_before' THEN
              v_rule_ok := (v_local_hour <= v_start_hour);
            ELSIF v_op = 'between' THEN
              v_end_time_str := trim(COALESCE(v_rule->>'end_time', ''));
              IF v_end_time_str ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
                v_end_hour := split_part(v_end_time_str, ':', 1)::int;
                IF v_start_hour <= v_end_hour THEN
                  v_rule_ok := (v_local_hour >= v_start_hour AND v_local_hour <= v_end_hour);
                ELSE
                  v_rule_ok := (v_local_hour >= v_start_hour OR v_local_hour <= v_end_hour);
                END IF;
              ELSE
                v_rule_ok := false;
              END IF;
            ELSE
              v_rule_ok := (v_local_hour >= v_start_hour);
            END IF;
          ELSE
            v_rule_ok := false;
          END IF;
        ELSIF v_field = 'time_of_day' THEN
          v_time_str := trim(COALESCE(v_rule->>'time', ''));
          IF v_time_str ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
            v_start_min := split_part(v_time_str, ':', 1)::int * 60 + split_part(v_time_str, ':', 2)::int;
            IF v_op = 'on_or_before' THEN
              v_rule_ok := (v_local_minutes <= v_start_min);
            ELSIF v_op = 'between' THEN
              v_end_time_str := trim(COALESCE(v_rule->>'end_time', ''));
              IF v_end_time_str ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
                v_end_min := split_part(v_end_time_str, ':', 1)::int * 60 + split_part(v_end_time_str, ':', 2)::int;
                IF v_start_min <= v_end_min THEN
                  v_rule_ok := (v_local_minutes >= v_start_min AND v_local_minutes <= v_end_min);
                ELSE
                  v_rule_ok := (v_local_minutes >= v_start_min OR v_local_minutes <= v_end_min);
                END IF;
              ELSE
                v_rule_ok := false;
              END IF;
            ELSE
              v_rule_ok := (v_local_minutes >= v_start_min);
            END IF;
          ELSE
            v_rule_ok := false;
          END IF;
        ELSE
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
        'local_time', v_local_label,
        'timezone', v_tz,
        'evaluation_summary', 'Matched branch "' || v_br_name || '" (local time ' || v_local_label || ' ' || v_tz || ', tags: ' ||
          COALESCE(NULLIF(array_to_string(v_contact_tags, ', '), ''), 'none') || ')'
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
    'local_time', v_local_label,
    'timezone', v_tz,
    'evaluation_summary', 'No branch conditions matched; routed to "' || v_none_label || '" (local time ' || v_local_label || ' ' || v_tz || ', tags: ' ||
      COALESCE(NULLIF(array_to_string(v_contact_tags, ', '), ''), 'none') || ')'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_workflow_eval_condition_branches(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_eval_condition_branches(uuid, uuid, jsonb) TO service_role;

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
  v_rule_field text;
  v_rule_op text;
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
              v_rule_field := lower(COALESCE(v_rule->>'field', 'tags'));
              IF v_rule_field NOT IN ('tags', 'time_of_day', 'current_hour') THEN
                RAISE EXCEPTION 'Unsupported condition field: %', COALESCE(v_rule->>'field', '');
              END IF;
              IF v_rule_field IN ('time_of_day', 'current_hour') THEN
                v_rule_op := lower(COALESCE(v_rule->>'operator', ''));
                IF v_rule_op NOT IN ('on_or_after', 'on_or_before', 'between') THEN
                  RAISE EXCEPTION 'Time condition operator must be on_or_after, on_or_before, or between';
                END IF;
                IF trim(COALESCE(v_rule->>'time', '')) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
                  RAISE EXCEPTION 'Time condition requires a valid HH:MM time';
                END IF;
                IF v_rule_op = 'between'
                   AND trim(COALESCE(v_rule->>'end_time', '')) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
                  RAISE EXCEPTION 'Between time condition requires a valid HH:MM end_time';
                END IF;
              ELSE
                IF COALESCE(v_rule->>'operator', '') NOT IN ('includes', 'does_not_include') THEN
                  RAISE EXCEPTION 'Tag condition operator must be includes or does_not_include';
                END IF;
                IF jsonb_typeof(v_rule->'tags') <> 'array'
                   OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_rule->'tags') x WHERE length(trim(x)) > 0) THEN
                  RAISE EXCEPTION 'Select at least one tag';
                END IF;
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

COMMIT;
