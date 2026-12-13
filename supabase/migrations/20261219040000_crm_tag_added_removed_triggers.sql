-- Mandatory Tag added / Tag removed filter on Contact tag (`tag_changed`) triggers
-- + automatic event emission on both manual and workflow tag additions & removals.

CREATE OR REPLACE FUNCTION public.crm_suite_trigger_matches(
  p_location uuid,
  p_thread uuid,
  p_trigger jsonb,
  p_event text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_type text := COALESCE(p_trigger->>'type', '');
  v_filters jsonb := COALESCE(p_trigger->'filters', '{}'::jsonb);
  v_req_wf text;
  v_body text;
  v_phrases jsonb;
  v_phrase text;
  v_phrase_matched boolean;
  v_req_tags jsonb;
  v_contact_tags text[];
  v_tag text;
  v_tag_action text;
  v_event_action text;
  v_req_tag text;
  v_payload_tag text;
  v_payload_tag_id text;
  v_resolved_tag_name text;
  v_t public.crm_threads%ROWTYPE;
  v_op jsonb;
BEGIN
  IF v_type <> p_event THEN
    RETURN false;
  END IF;

  -- Check standard source/program/stage filters if present on the trigger
  IF NULLIF(v_filters->>'source', '') IS NOT NULL
     OR NULLIF(v_filters->>'program', '') IS NOT NULL
     OR NULLIF(v_filters->>'stage', '') IS NOT NULL THEN
    SELECT * INTO v_t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
    SELECT data INTO v_op FROM public.crm_suite_records
    WHERE location_id = p_location AND kind = 'opportunity' AND external_key = p_thread::text;
    IF NULLIF(v_filters->>'source', '') IS NOT NULL AND COALESCE(v_op->>'source', '') <> v_filters->>'source' THEN
      RETURN false;
    END IF;
    IF NULLIF(v_filters->>'program', '') IS NOT NULL AND COALESCE(v_op->>'program', '') <> v_filters->>'program' THEN
      RETURN false;
    END IF;
    IF NULLIF(v_filters->>'stage', '') IS NOT NULL AND COALESCE(v_t.data->>'stage', '') <> v_filters->>'stage' THEN
      RETURN false;
    END IF;
  END IF;

  -- Contact tag (`tag_changed`): mandatory tag_action ('added' | 'removed') + tag match
  IF p_event = 'tag_changed' THEN
    v_tag_action := lower(trim(COALESCE(v_filters->>'tag_action', '')));
    IF v_tag_action NOT IN ('added', 'removed') THEN
      RETURN false;
    END IF;
    v_event_action := lower(trim(COALESCE(p_payload->>'tag_action', '')));
    IF v_event_action <> v_tag_action THEN
      RETURN false;
    END IF;

    v_req_tag := lower(trim(COALESCE(v_filters->>'tag', '')));
    IF v_req_tag = '' THEN
      RETURN false;
    END IF;

    v_payload_tag := lower(trim(COALESCE(p_payload->>'tag', '')));
    v_payload_tag_id := lower(trim(COALESCE(p_payload->>'tag_id', '')));
    IF v_payload_tag = v_req_tag OR v_payload_tag_id = v_req_tag THEN
      RETURN true;
    END IF;

    IF v_payload_tag_id <> '' THEN
      SELECT lower(trim(COALESCE(tr.data->>'name', '')))
      INTO v_resolved_tag_name
      FROM public.crm_suite_records tr
      WHERE tr.location_id = p_location
        AND tr.kind = 'tag'
        AND lower(tr.id::text) = v_payload_tag_id
      LIMIT 1;
      IF v_resolved_tag_name = v_req_tag THEN
        RETURN true;
      END IF;
    END IF;

    RETURN false;
  END IF;

  IF p_event = 'customer_replied' THEN
    v_req_wf := NULLIF(trim(COALESCE(v_filters->>'replied_to_workflow_id', '')), '');
    IF v_req_wf IS NOT NULL THEN
      IF COALESCE(p_payload->>'replied_to_workflow_id', '') <> v_req_wf
         AND NOT (
           jsonb_typeof(p_payload->'enrolled_workflow_ids') = 'array'
           AND (p_payload->'enrolled_workflow_ids') ? v_req_wf
         )
         AND NOT EXISTS (
           SELECT 1
           FROM public.crm_suite_records r
           WHERE r.location_id = p_location
             AND r.kind = 'run'
             AND r.data->>'thread_id' = p_thread::text
             AND r.data->>'workflow_id' = v_req_wf
             AND r.data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email')
         ) THEN
        RETURN false;
      END IF;
    END IF;

    v_phrases := v_filters->'contains_phrases';
    IF jsonb_typeof(v_phrases) = 'array' AND jsonb_array_length(v_phrases) > 0 THEN
      v_body := lower(COALESCE(p_payload->>'message_body', ''));
      v_phrase_matched := false;
      FOR v_phrase IN SELECT value FROM jsonb_array_elements_text(v_phrases) LOOP
        IF length(trim(v_phrase)) > 0 AND position(lower(trim(v_phrase)) IN v_body) > 0 THEN
          v_phrase_matched := true;
          EXIT;
        END IF;
      END LOOP;
      IF NOT v_phrase_matched THEN
        RETURN false;
      END IF;
    END IF;

    v_req_tags := v_filters->'contact_has_tags';
    IF jsonb_typeof(v_req_tags) = 'array' AND jsonb_array_length(v_req_tags) > 0 THEN
      v_contact_tags := public.crm_suite_contact_tag_names(p_location, p_thread);
      FOR v_tag IN SELECT value FROM jsonb_array_elements_text(v_req_tags) LOOP
        IF length(trim(v_tag)) > 0 AND NOT (lower(trim(v_tag)) = ANY(v_contact_tags)) THEN
          RETURN false;
        END IF;
      END LOOP;
    END IF;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_trigger_matches(uuid, uuid, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_trigger_matches(uuid, uuid, jsonb, text, jsonb) TO service_role;

-- Ensure single-trigger workflows also evaluate crm_suite_trigger_matches for tag_changed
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
  v_triggers jsonb;
  v_trig jsonb;
  v_matched boolean;
BEGIN
  FOR w IN
    SELECT * FROM public.crm_suite_records
    WHERE location_id = p_location
      AND kind = 'workflow'
      AND data->>'status' = 'published'
      AND NOT COALESCE((data->>'pause_new')::boolean, true)
  LOOP
    v_matched := false;
    v_triggers := w.data->'triggers';

    IF jsonb_typeof(v_triggers) = 'array' AND jsonb_array_length(v_triggers) > 0 THEN
      FOR v_trig IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
        IF public.crm_suite_trigger_matches(p_location, p_thread, v_trig, p_event, COALESCE(p_payload, '{}'::jsonb)) THEN
          v_matched := true;
          EXIT;
        END IF;
      END LOOP;
    ELSE
      IF w.data->>'trigger' = p_event THEN
        IF p_event IN ('customer_replied', 'tag_changed') THEN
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
      END IF;
    END IF;

    IF v_matched THEN
      BEGIN
        PERFORM public.crm_suite_enroll(p_location, w.id, p_thread, p_key);
      EXCEPTION WHEN raise_exception THEN
        PERFORM public.crm_suite_record(
          p_location,
          'audit',
          'entry:' || w.id || ':' || p_key,
          jsonb_build_object('kind', 'entry excluded', 'workflow_id', w.id, 'thread_id', p_thread, 'reason', SQLERRM)
        );
      END;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) TO service_role;

-- Automatic tag_changed emission whenever a tagging row is inserted (added) or deleted (removed),
-- covering BOTH manual tag edits (Contacts / Tags UI) AND other workflows' Add tag / Remove tag steps.
CREATE OR REPLACE FUNCTION public.crm_tagging_emit_tag_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.crm_suite_records%ROWTYPE;
  v_action text;
  v_entity_type text;
  v_entity_id text;
  v_tag_id text;
  v_tag_name text;
  v_thread_id uuid;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_row := NEW;
    v_action := 'added';
  ELSIF TG_OP = 'DELETE' THEN
    v_row := OLD;
    v_action := 'removed';
  ELSE
    RETURN NULL;
  END IF;

  IF v_row.kind <> 'tagging' THEN
    RETURN NULL;
  END IF;

  v_entity_type := lower(trim(COALESCE(v_row.data->>'entity_type', '')));
  v_entity_id := trim(COALESCE(v_row.data->>'entity_id', ''));
  v_tag_id := trim(COALESCE(v_row.data->>'tag_id', ''));
  IF v_entity_id = '' OR v_tag_id = '' THEN
    RETURN NULL;
  END IF;

  -- Resolve canonical tag name if v_tag_id is a tag record UUID
  SELECT NULLIF(trim(COALESCE(tr.data->>'name', '')), '')
  INTO v_tag_name
  FROM public.crm_suite_records tr
  WHERE tr.location_id = v_row.location_id
    AND tr.kind = 'tag'
    AND tr.id::text = v_tag_id
  LIMIT 1;
  v_tag_name := COALESCE(v_tag_name, v_tag_id);

  -- Resolve thread_id(s) for this tagged entity
  IF v_entity_id ~* '^thread:[0-9a-f-]{36}$' THEN
    v_thread_id := substr(v_entity_id, 8)::uuid;
    PERFORM public.crm_suite_emit(
      v_row.location_id,
      'tag_changed',
      v_thread_id,
      'tag-' || v_action || ':' || v_row.id::text || ':' || gen_random_uuid()::text,
      jsonb_build_object('tag_action', v_action, 'tag_id', v_tag_id, 'tag', v_tag_name)
    );
  ELSIF v_entity_type = 'thread' AND v_entity_id ~* '^[0-9a-f-]{36}$' THEN
    v_thread_id := v_entity_id::uuid;
    PERFORM public.crm_suite_emit(
      v_row.location_id,
      'tag_changed',
      v_thread_id,
      'tag-' || v_action || ':' || v_row.id::text || ':' || gen_random_uuid()::text,
      jsonb_build_object('tag_action', v_action, 'tag_id', v_tag_id, 'tag', v_tag_name)
    );
  ELSIF v_entity_id ~* '^family:[0-9a-f-]{36}$' OR (v_entity_type = 'family' AND v_entity_id ~* '^[0-9a-f-]{36}$') THEN
    FOR v_thread_id IN
      SELECT t.id FROM public.crm_threads t
      WHERE t.location_id = v_row.location_id
        AND t.family_id = (CASE WHEN v_entity_id LIKE 'family:%' THEN substr(v_entity_id, 8)::uuid ELSE v_entity_id::uuid END)
    LOOP
      PERFORM public.crm_suite_emit(
        v_row.location_id,
        'tag_changed',
        v_thread_id,
        'tag-' || v_action || ':' || v_row.id::text || ':' || v_thread_id::text || ':' || gen_random_uuid()::text,
        jsonb_build_object('tag_action', v_action, 'tag_id', v_tag_id, 'tag', v_tag_name)
      );
    END LOOP;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_tagging_emit_tag_changed_trg ON public.crm_suite_records;
CREATE TRIGGER crm_tagging_emit_tag_changed_trg
AFTER INSERT OR DELETE ON public.crm_suite_records
FOR EACH ROW
EXECUTE FUNCTION public.crm_tagging_emit_tag_changed();
