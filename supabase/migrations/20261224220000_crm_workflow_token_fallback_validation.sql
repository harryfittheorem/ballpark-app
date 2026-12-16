-- Allow optional inline fallback syntax {{token|default value}} in workflow merge token validation
-- so staff can configure per-token defaults (e.g., {{custom.schedule|reply here to reschedule}})
-- when saving or publishing workflows.

CREATE OR REPLACE FUNCTION public.crm_suite_validate_tokens(p_text text, p_location uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stripped text;
  v_match text[];
  v_ref text;
  v_custom_ref text;
BEGIN
  IF p_text IS NULL THEN RETURN; END IF;
  IF p_text ~ '\[[^]]*\]' THEN
    RAISE EXCEPTION 'Bracket placeholders are not allowed; use safe merge tokens';
  END IF;

  -- Strip every well-formed {{...}} token (containing no nested braces) and verify no stray braces remain.
  v_stripped := regexp_replace(p_text, '\{\{[^{}]+\}\}', '', 'g');
  IF v_stripped ~ '\{\{|\}\}' THEN
    RAISE EXCEPTION 'Malformed, unclosed, or nested merge token';
  END IF;

  FOR v_match IN SELECT regexp_matches(p_text, '\{\{([^{}]+)\}\}', 'g') LOOP
    v_ref := trim(split_part(v_match[1], '|', 1));
    IF v_ref IN ('contact.name', 'contact.first_name', 'location.name') THEN
      CONTINUE;
    ELSIF v_ref LIKE 'custom.%' THEN
      v_custom_ref := substr(v_ref, 8);
      IF v_custom_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        IF p_location IS NOT NULL AND to_regclass('public.crm_custom_catalog') IS NOT NULL THEN
          IF NOT EXISTS (
            SELECT 1 FROM public.crm_custom_catalog
            WHERE location_id = p_location
              AND kind = 'definition'
              AND id = v_custom_ref::uuid
              AND NOT COALESCE((data->>'archived')::boolean, false)
          ) THEN
            RAISE EXCEPTION 'Unknown or archived custom field reference: %', v_ref;
          END IF;
        END IF;
      ELSIF v_custom_ref ~ '^[a-z][a-z0-9_]{0,63}$' THEN
        IF p_location IS NOT NULL AND to_regclass('public.crm_custom_catalog') IS NOT NULL THEN
          IF NOT EXISTS (
            SELECT 1 FROM public.crm_custom_catalog
            WHERE location_id = p_location
              AND kind = 'definition'
              AND data->>'key' = v_custom_ref
              AND NOT COALESCE((data->>'archived')::boolean, false)
          ) THEN
            RAISE EXCEPTION 'Unknown or archived custom field key: %', v_ref;
          END IF;
        END IF;
      ELSE
        RAISE EXCEPTION 'Invalid custom merge token: %', v_ref;
      END IF;
    ELSE
      RAISE EXCEPTION 'Unknown merge token: %', v_ref;
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_suite_validate_tokens(text,uuid) FROM PUBLIC,anon,authenticated;
