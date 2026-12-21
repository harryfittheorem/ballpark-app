-- Additive support for managing location custom values:
-- 1. crm_custom_location_usage(p_location, p_id): lists workflows in the location
--    that reference a custom value by UUID or key before deletion.
-- 2. crm_custom_execute(..., '{"kind":"location_value_delete", ...}'): safely clears
--    a location custom value's stored value and archives the definition with audit history.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_custom_location_usage(p_location uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  def public.crm_custom_catalog%ROWTYPE;
  v_key text;
  v_workflows jsonb;
  v_templates int;
  v_smart_lists int;
  v_has_value boolean;
BEGIN
  PERFORM public.crm_custom_access(p_location);
  SELECT * INTO def
    FROM public.crm_custom_catalog
   WHERE location_id = p_location AND id = p_id AND kind = 'definition';
  IF def.id IS NULL THEN
    RAISE EXCEPTION 'Custom field definition not available in this location';
  END IF;

  v_key := COALESCE(def.data->>'key', '');

  SELECT EXISTS(
    SELECT 1
      FROM public.crm_custom_values
     WHERE location_id = p_location
       AND definition_id = p_id
       AND subject_id = p_location::text
  ) INTO v_has_value;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'name', COALESCE(NULLIF(trim(r.data->>'name'), ''), 'Untitled workflow'),
      'status', COALESCE(NULLIF(trim(r.data->>'status'), ''), 'draft')
    )
    ORDER BY COALESCE(r.data->>'name', '')
  ), '[]'::jsonb)
    INTO v_workflows
    FROM public.crm_suite_records r
   WHERE r.location_id = p_location
     AND r.kind = 'workflow'
     AND (
       r.data::text LIKE '%' || p_id::text || '%'
       OR (v_key <> '' AND r.data::text LIKE '%custom.' || v_key || '%')
     );

  SELECT count(*)::int INTO v_templates
    FROM public.crm_suite_records r
   WHERE r.location_id = p_location
     AND r.kind = 'template'
     AND (
       r.data::text LIKE '%' || p_id::text || '%'
       OR (v_key <> '' AND r.data::text LIKE '%custom.' || v_key || '%')
     );

  SELECT count(*)::int INTO v_smart_lists
    FROM public.crm_contact_lists l
   WHERE l.location_id = p_location
     AND l.filters::text LIKE '%' || p_id::text || '%';

  RETURN jsonb_build_object(
    'definition_id', def.id,
    'key', v_key,
    'label', COALESCE(def.data->>'label', v_key),
    'scope', COALESCE(def.data->>'scope', ''),
    'has_stored_value', v_has_value,
    'workflows', v_workflows,
    'templates', v_templates,
    'smart_lists', v_smart_lists
  );
END $$;

CREATE OR REPLACE FUNCTION public.crm_custom_execute(p_location uuid, p_command jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  k text := p_command->>'kind';
  d jsonb := p_command->'data';
  old public.crm_custom_catalog%ROWTYPE;
  prior public.crm_custom_values%ROWTYPE;
  def public.crm_custom_catalog%ROWTYPE;
  item jsonb;
  deps jsonb;
  rid uuid;
  subject text := p_command->>'subject_id';
  sc text;
  next_version bigint;
  v_archived_data jsonb;
BEGIN
  PERFORM public.crm_custom_access(p_location);
  -- One location lock serializes catalog, archival, options, and value edits.
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-custom:' || p_location, 0));

  IF k IN ('definition_save', 'folder_save') THEN
    IF NOT COALESCE(public.crm_suite_manager(p_location), false) THEN
      RAISE EXCEPTION 'Manager permission required';
    END IF;
    rid := (p_command->>'id')::uuid;
    SELECT * INTO old FROM public.crm_custom_catalog WHERE location_id = p_location AND id = rid;
    IF COALESCE(old.version, 0) IS DISTINCT FROM (p_command->>'version')::int THEN
      RAISE EXCEPTION 'Definition changed; refresh before saving';
    END IF;
    IF rid IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object'
       OR COALESCE(length(trim(d->>'label')), 0) NOT BETWEEN 1 AND 120
       OR jsonb_typeof(d->'order') IS DISTINCT FROM 'number'
       OR (d->>'order')::numeric <> trunc((d->>'order')::numeric)
       OR abs((d->>'order')::numeric) > 100000
       OR jsonb_typeof(d->'archived') IS DISTINCT FROM 'boolean'
    THEN
      RAISE EXCEPTION 'Invalid definition or folder';
    END IF;
    IF old.id IS NOT NULL AND old.kind <> (CASE WHEN k = 'definition_save' THEN 'definition' ELSE 'folder' END) THEN
      RAISE EXCEPTION 'Identity already used';
    END IF;
    IF k = 'definition_save' THEN
      IF COALESCE(d->>'key', '') !~ '^[a-z][a-z0-9_]{0,63}$'
         OR COALESCE(d->>'scope', '') NOT IN ('contact', 'opportunity', 'location')
         OR COALESCE(d->>'type', '') NOT IN ('short_text', 'long_text', 'number', 'date', 'boolean', 'single_select', 'multi_select', 'email', 'phone', 'url')
         OR jsonb_typeof(d->'options') IS DISTINCT FROM 'array'
         OR jsonb_array_length(d->'options') > 100
         OR EXISTS(SELECT 1 FROM jsonb_object_keys(d) x WHERE x NOT IN ('key', 'label', 'scope', 'type', 'folder_id', 'order', 'options', 'archived'))
      THEN
        RAISE EXCEPTION 'Unsupported field definition';
      END IF;
      IF d->>'scope' = 'location' AND ((d->>'key') || ' ' || (d->>'label')) ~* 'password|secret|token|api_?key|credential|sender|from_email' THEN
        RAISE EXCEPTION 'Custom values are content, not credentials or sender configuration';
      END IF;
      IF old.id IS NOT NULL AND (old.data->>'key' IS DISTINCT FROM d->>'key' OR old.data->>'scope' IS DISTINCT FROM d->>'scope' OR old.data->>'type' IS DISTINCT FROM d->>'type') THEN
        RAISE EXCEPTION 'Key, scope and type are immutable';
      END IF;
      IF d->>'folder_id' IS NOT NULL AND NOT EXISTS(
        SELECT 1 FROM public.crm_custom_catalog
        WHERE location_id = p_location AND id::text = d->>'folder_id' AND kind = 'folder' AND data->'archived' = 'false'
      ) THEN
        RAISE EXCEPTION 'Active location folder required';
      END IF;
      IF d->>'type' NOT IN ('single_select', 'multi_select') AND jsonb_array_length(d->'options') > 0 THEN
        RAISE EXCEPTION 'Options not supported for this type';
      END IF;
      IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(d->'options') x) <> jsonb_array_length(d->'options') THEN
        RAISE EXCEPTION 'Unique option IDs required';
      END IF;
      FOR item IN SELECT * FROM jsonb_array_elements(d->'options') LOOP
        IF COALESCE(item->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR COALESCE(length(trim(item->>'label')), 0) NOT BETWEEN 1 AND 120
           OR jsonb_typeof(item->'archived') IS DISTINCT FROM 'boolean'
        THEN
          RAISE EXCEPTION 'Invalid option';
        END IF;
      END LOOP;
      IF EXISTS(
        SELECT 1 FROM jsonb_array_elements(COALESCE(old.data->'options', '[]')) o
        WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'options') n WHERE n->>'id' = o->>'id')
      ) THEN
        RAISE EXCEPTION 'Archive options rather than deleting them';
      END IF;
      IF d->'archived' = 'true' AND old.data->'archived' = 'false' THEN
        deps := public.crm_custom_dependencies(p_location, rid);
        IF EXISTS(SELECT 1 FROM jsonb_each(deps) x WHERE (x.value#>>'{}')::int > 0) THEN
          RAISE EXCEPTION 'Archive blocked by dependencies: %', deps;
        END IF;
      END IF;
    ELSE
      IF EXISTS(SELECT 1 FROM jsonb_object_keys(d) x WHERE x NOT IN ('label', 'order', 'archived')) THEN
        RAISE EXCEPTION 'Invalid folder';
      END IF;
      IF d->'archived' = 'true' AND EXISTS(
        SELECT 1 FROM public.crm_custom_catalog
        WHERE location_id = p_location AND kind = 'definition' AND data->>'folder_id' = rid::text AND data->'archived' = 'false'
      ) THEN
        RAISE EXCEPTION 'Move active fields before archiving this folder';
      END IF;
    END IF;
    INSERT INTO public.crm_custom_catalog(location_id, id, kind, data)
      VALUES(p_location, rid, CASE WHEN k = 'definition_save' THEN 'definition' ELSE 'folder' END, d)
      ON CONFLICT(location_id, id) DO UPDATE SET data = EXCLUDED.data, version = public.crm_custom_catalog.version + 1;
    INSERT INTO public.crm_custom_history(location_id, actor, kind, identity, before_data, after_data)
      VALUES(p_location, auth.uid(), k, rid::text, old.data, d);
    RETURN public.crm_custom_snapshot(p_location);

  ELSIF k = 'value_save' THEN
    rid := (p_command->>'definition_id')::uuid;
    SELECT * INTO def FROM public.crm_custom_catalog WHERE location_id = p_location AND id = rid AND kind = 'definition';
    IF def.id IS NULL THEN RAISE EXCEPTION 'Definition not available in this location'; END IF;
    sc := def.data->>'scope';
    PERFORM public.crm_custom_subject(p_location, sc, subject);
    IF sc = 'location' AND NOT COALESCE(public.crm_suite_manager(p_location), false) THEN
      RAISE EXCEPTION 'Manager permission required';
    END IF;
    IF def.data->'archived' = 'true' THEN RAISE EXCEPTION 'Definition archived'; END IF;
    SELECT * INTO prior FROM public.crm_custom_values WHERE location_id = p_location AND definition_id = rid AND subject_id = subject;
    IF COALESCE(prior.version, 0) IS DISTINCT FROM (p_command->>'version')::bigint THEN
      RAISE EXCEPTION 'Value changed; refresh before saving';
    END IF;
    IF p_command->'unset' = 'true' THEN
      DELETE FROM public.crm_custom_values WHERE location_id = p_location AND definition_id = rid AND subject_id = subject;
    ELSE
      PERFORM public.crm_custom_validate(def.data, p_command->'value');
      next_version := nextval('public.crm_custom_revision');
      INSERT INTO public.crm_custom_values VALUES(p_location, rid, subject, p_command->'value', next_version)
        ON CONFLICT(location_id, definition_id, subject_id) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version;
    END IF;
    INSERT INTO public.crm_custom_history(location_id, actor, kind, identity, before_data, after_data)
      VALUES(p_location, auth.uid(), k, rid || ':' || subject, to_jsonb(prior), CASE WHEN p_command->'unset' = 'true' THEN NULL ELSE p_command->'value' END);
    RETURN public.crm_custom_snapshot(p_location, sc, subject);

  ELSIF k = 'location_value_delete' THEN
    IF NOT COALESCE(public.crm_suite_manager(p_location), false) THEN
      RAISE EXCEPTION 'Manager permission required to delete custom values';
    END IF;
    IF p_command->'confirm' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'Explicit confirmation is required before deleting a custom value';
    END IF;
    rid := (p_command->>'definition_id')::uuid;
    SELECT * INTO old FROM public.crm_custom_catalog WHERE location_id = p_location AND id = rid AND kind = 'definition';
    IF old.id IS NULL THEN
      RAISE EXCEPTION 'Custom value not found in this location';
    END IF;
    IF old.data->>'scope' <> 'location' THEN
      RAISE EXCEPTION 'Only location custom values can be deleted with this action';
    END IF;
    IF old.data->'archived' = 'true' THEN
      RAISE EXCEPTION 'Custom value is already deleted';
    END IF;
    IF old.version IS DISTINCT FROM (p_command->>'version')::int THEN
      RAISE EXCEPTION 'Definition changed; refresh before deleting';
    END IF;

    -- Clear any stored value for this location first and record audit history.
    SELECT * INTO prior FROM public.crm_custom_values
      WHERE location_id = p_location AND definition_id = rid AND subject_id = p_location::text;
    IF prior.definition_id IS NOT NULL THEN
      DELETE FROM public.crm_custom_values
        WHERE location_id = p_location AND definition_id = rid AND subject_id = p_location::text;
      INSERT INTO public.crm_custom_history(location_id, actor, kind, identity, before_data, after_data)
        VALUES(p_location, auth.uid(), 'value_clear_for_delete', rid || ':' || p_location::text, to_jsonb(prior), NULL);
    END IF;

    -- Archive the location definition so UUID and audit history remain intact.
    v_archived_data := old.data || jsonb_build_object('archived', true);
    UPDATE public.crm_custom_catalog
       SET data = v_archived_data, version = version + 1
     WHERE location_id = p_location AND id = rid;

    INSERT INTO public.crm_custom_history(location_id, actor, kind, identity, before_data, after_data)
      VALUES(p_location, auth.uid(), 'location_value_delete', rid::text, old.data, v_archived_data);

    RETURN public.crm_custom_snapshot(p_location);
  END IF;

  RAISE EXCEPTION 'Unsupported custom data action';
END $$;

REVOKE ALL ON FUNCTION public.crm_custom_location_usage(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_custom_location_usage(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_custom_execute(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_custom_execute(uuid, jsonb) TO authenticated;

COMMIT;
