-- Multi-tag Add tag execution + silent-skip Remove tag + tag step validation
-- Builds on 20261219010000_crm_sms_step_attachments.sql.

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

    IF s->>'type' = 'branch' THEN
      v_field := COALESCE(s->>'field', '');
      IF v_field NOT IN (
        'stage', 'consent', 'verified', 'hold',
        'contact_tag', 'opportunity_found', 'opportunity_status'
      ) THEN
        RAISE EXCEPTION 'Unsupported branch field: %', v_field;
      END IF;
      IF v_field = 'contact_tag' THEN
        IF COALESCE(s->>'operator', 'includes_any') NOT IN ('includes_any', 'excludes_all') THEN
          RAISE EXCEPTION 'contact_tag operator must be includes_any or excludes_all';
        END IF;
        IF jsonb_typeof(s->'tags') <> 'array'
           OR NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements_text(s->'tags') x WHERE length(trim(x)) > 0
           ) THEN
          RAISE EXCEPTION 'Select at least one tag';
        END IF;
      END IF;
    END IF;

    IF s->>'type' IN ('branch', 'reply_or_timeout') THEN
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

-- Helper used by Add tag steps to apply one or more tags (case-insensitive, trimmed)
-- while silently skipping blank/missing names.
CREATE OR REPLACE FUNCTION public.crm_workflow_apply_tags(
  p_location uuid,
  p_thread_id uuid,
  p_step jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tag_id text;
  v_tag_name text;
  v_resolved_id text;
BEGIN
  v_tag_id := NULLIF(trim(COALESCE(p_step->>'tag_id', '')), '');
  IF v_tag_id IS NOT NULL THEN
    PERFORM public.crm_suite_record(
      p_location,
      'tagging',
      'thread:' || p_thread_id::text || ':' || v_tag_id,
      jsonb_build_object('entity_type', 'thread', 'entity_id', p_thread_id::text, 'tag_id', v_tag_id)
    );
  END IF;

  IF jsonb_typeof(p_step->'tags') = 'array' THEN
    FOR v_tag_name IN
      SELECT DISTINCT trim(x)
      FROM jsonb_array_elements_text(p_step->'tags') x
      WHERE length(trim(x)) > 0
    LOOP
      SELECT tr.id::text INTO v_resolved_id
      FROM public.crm_suite_records tr
      WHERE tr.location_id = p_location
        AND tr.kind = 'tag'
        AND COALESCE((tr.data->>'archived')::boolean, false) = false
        AND lower(trim(COALESCE(tr.data->>'name', ''))) = lower(v_tag_name)
      LIMIT 1;

      IF v_resolved_id IS NOT NULL THEN
        PERFORM public.crm_suite_record(
          p_location,
          'tagging',
          'thread:' || p_thread_id::text || ':' || v_resolved_id,
          jsonb_build_object('entity_type', 'thread', 'entity_id', p_thread_id::text, 'tag_id', v_resolved_id)
        );
      END IF;
    END LOOP;
  END IF;
END;
$$;
