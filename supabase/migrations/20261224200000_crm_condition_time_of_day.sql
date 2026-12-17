-- Add Time of the day (`time_of_day`) support to If/Else Condition branches:
-- Supports `on_or_after`, `on_or_before`, and `between` evaluated in the location's timezone.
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
  v_local_minutes := (EXTRACT(HOUR FROM v_local_ts)::int * 60) + EXTRACT(MINUTE FROM v_local_ts)::int;
  v_local_label := to_char(v_local_ts, 'HH12:MI AM');

  FOR v_br IN SELECT * FROM jsonb_array_elements(COALESCE(p_step->'branches', '[]'::jsonb)) LOOP
    v_br_ok := false;
    FOR v_seg IN SELECT * FROM jsonb_array_elements(COALESCE(v_br->'segments', '[]'::jsonb)) LOOP
      v_combinator := lower(COALESCE(v_seg->>'combinator', 'and'));
      v_seg_ok := (v_combinator <> 'or');
      FOR v_rule IN SELECT * FROM jsonb_array_elements(COALESCE(v_seg->'rules', '[]'::jsonb)) LOOP
        v_field := lower(COALESCE(v_rule->>'field', 'tags'));
        v_op := lower(COALESCE(v_rule->>'operator', CASE WHEN v_field = 'time_of_day' THEN 'on_or_after' ELSE 'includes' END));

        IF v_field = 'time_of_day' THEN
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

COMMIT;
