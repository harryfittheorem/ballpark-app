-- Pipeline stage changed (`stage_changed`) trigger filters (ID-based, ALL-match AND semantics)
-- + automatic stage_changed event emission when an opportunity moves to a new stage.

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
  -- stage_changed filter variables
  v_stage_filters jsonb;
  v_sf jsonb;
  v_sf_kind text;
  v_sf_op text;
  v_sf_val text;
  v_opp_pipeline_id text;
  v_opp_stage_id text;
  v_opp_status text;
  v_stage_arr text[];
  v_req_tag_arr text[];
BEGIN
  IF v_type <> p_event THEN
    RETURN false;
  END IF;

  -- Pipeline stage changed (`stage_changed`): evaluate ALL configured stage_filters using IDs
  IF p_event = 'stage_changed' THEN
    v_stage_filters := v_filters->'stage_filters';
    IF jsonb_typeof(v_stage_filters) = 'array' AND jsonb_array_length(v_stage_filters) > 0 THEN
      v_opp_pipeline_id := NULLIF(trim(COALESCE(p_payload->>'pipeline_id', '')), '');
      v_opp_stage_id := NULLIF(trim(COALESCE(p_payload->>'stage_id', '')), '');
      v_opp_status := NULLIF(trim(COALESCE(p_payload->>'status', '')), '');

      -- Fallback: if caller emitted stage_changed without payload IDs, load latest opportunity for thread
      IF v_opp_pipeline_id IS NULL OR v_opp_stage_id IS NULL OR v_opp_status IS NULL THEN
        SELECT o.pipeline_id::text, o.stage_id::text, o.status
        INTO v_opp_pipeline_id, v_opp_stage_id, v_opp_status
        FROM public.crm_sales_opportunities o
        LEFT JOIN public.crm_threads th ON th.id = p_thread AND th.location_id = p_location
        WHERE o.location_id = p_location
          AND (
            o.thread_id = p_thread
            OR o.contact_id = 'thread:' || p_thread::text
            OR (th.family_id IS NOT NULL AND o.contact_id = 'family:' || th.family_id::text)
          )
        ORDER BY o.updated_at DESC
        LIMIT 1;
      END IF;

      FOR v_sf IN SELECT * FROM jsonb_array_elements(v_stage_filters) LOOP
        v_sf_kind := COALESCE(v_sf->>'kind', '');

        IF v_sf_kind = 'pipeline' THEN
          v_sf_val := NULLIF(trim(COALESCE(v_sf->>'pipeline_id', '')), '');
          IF v_sf_val IS NULL OR COALESCE(v_opp_pipeline_id, '') <> v_sf_val THEN
            RETURN false;
          END IF;

        ELSIF v_sf_kind = 'stage' THEN
          SELECT COALESCE(array_agg(trim(x)), ARRAY[]::text[])
          INTO v_stage_arr
          FROM jsonb_array_elements_text(COALESCE(v_sf->'stage_ids', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          IF COALESCE(array_length(v_stage_arr, 1), 0) = 0
             OR NOT (COALESCE(v_opp_stage_id, '') = ANY(v_stage_arr)) THEN
            RETURN false;
          END IF;

        ELSIF v_sf_kind = 'status' THEN
          v_sf_op := lower(COALESCE(v_sf->>'operator', 'is'));
          v_sf_val := lower(trim(COALESCE(v_sf->>'value', '')));
          IF v_sf_val = '' OR v_opp_status IS NULL THEN
            RETURN false;
          END IF;
          IF v_sf_op = 'is_not' THEN
            IF lower(v_opp_status) = v_sf_val THEN RETURN false; END IF;
          ELSE
            IF lower(v_opp_status) <> v_sf_val THEN RETURN false; END IF;
          END IF;

        ELSIF v_sf_kind = 'tag' THEN
          v_sf_op := lower(COALESCE(v_sf->>'operator', 'equals'));
          SELECT COALESCE(array_agg(lower(trim(x))), ARRAY[]::text[])
          INTO v_req_tag_arr
          FROM jsonb_array_elements_text(COALESCE(v_sf->'tags', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          IF COALESCE(array_length(v_req_tag_arr, 1), 0) = 0 THEN
            RETURN false;
          END IF;
          v_contact_tags := public.crm_suite_contact_tag_names(p_location, p_thread);

          IF v_sf_op IN ('equals', 'contains_all') THEN
            IF NOT (v_contact_tags @> v_req_tag_arr) THEN RETURN false; END IF;
          ELSIF v_sf_op = 'not_equals' THEN
            IF (v_contact_tags && v_req_tag_arr) THEN RETURN false; END IF;
          ELSIF v_sf_op = 'contains_any' THEN
            IF NOT (v_contact_tags && v_req_tag_arr) THEN RETURN false; END IF;
          ELSE
            RETURN false;
          END IF;
        END IF;
      END LOOP;

      RETURN true;
    END IF;
    -- No stage_filters configured: fires on any pipeline stage change
    RETURN true;
  END IF;

  -- Check standard source/program/stage filters if present on non-stage_changed triggers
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

-- Ensure single-trigger workflows also evaluate crm_suite_trigger_matches for stage_changed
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
        IF p_event IN ('customer_replied', 'tag_changed', 'stage_changed') THEN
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

-- Automatic stage_changed emission with opportunity pipeline_id, stage_id, and status payload
-- whenever an opportunity moves to a new stage in crm_sales_opportunities.
CREATE OR REPLACE FUNCTION public.crm_sales_opportunity_emit_stage_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_thread_id uuid;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  IF NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id AND NEW.pipeline_id IS NOT DISTINCT FROM OLD.pipeline_id THEN
    RETURN NULL;
  END IF;

  v_thread_id := NEW.thread_id;
  IF v_thread_id IS NULL THEN
    IF NEW.contact_id ~* '^thread:[0-9a-f-]{36}$' THEN
      v_thread_id := substr(NEW.contact_id, 8)::uuid;
    ELSIF NEW.contact_id ~* '^family:[0-9a-f-]{36}$' THEN
      SELECT t.id INTO v_thread_id
      FROM public.crm_threads t
      WHERE t.location_id = NEW.location_id
        AND t.family_id = substr(NEW.contact_id, 8)::uuid
      ORDER BY t.updated_at DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_thread_id IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM public.crm_suite_emit(
    NEW.location_id,
    'stage_changed',
    v_thread_id,
    'opp-stage:' || NEW.id::text || ':' || NEW.stage_id::text || ':' || gen_random_uuid()::text,
    jsonb_build_object(
      'opportunity_id', NEW.id,
      'pipeline_id', NEW.pipeline_id,
      'stage_id', NEW.stage_id,
      'previous_stage_id', OLD.stage_id,
      'status', NEW.status
    )
  );

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_sales_opportunity_emit_stage_changed_trg ON public.crm_sales_opportunities;
CREATE TRIGGER crm_sales_opportunity_emit_stage_changed_trg
AFTER UPDATE OF stage_id, pipeline_id ON public.crm_sales_opportunities
FOR EACH ROW
EXECUTE FUNCTION public.crm_sales_opportunity_emit_stage_changed();

-- Ensure crm_suite_validate_location and crm_workflow_save_settings exist so workflow triggers
-- (including stage_filters, tag_action, time_window, and stop_on_response) persist across saves & reloads.
CREATE OR REPLACE FUNCTION public.crm_suite_validate_location(p_steps jsonb, p_location uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE s jsonb;
BEGIN
  PERFORM public.crm_suite_validate(p_steps);
  FOR s IN SELECT * FROM jsonb_array_elements(p_steps) LOOP
    IF s->>'type' IN ('task', 'draft', 'sms') THEN
      PERFORM public.crm_suite_validate_tokens(s->>'text', p_location);
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_validate_location(jsonb, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_workflow_save_settings(
  p_location uuid,
  p_workflow_id uuid,
  p_time_window jsonb DEFAULT NULL,
  p_stop_on_response boolean DEFAULT false,
  p_triggers jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l public.crm_locations%ROWTYPE;
  r public.crm_suite_records%ROWTYPE;
  v_window jsonb;
  v_next jsonb;
BEGIN
  SELECT * INTO l FROM public.crm_locations WHERE location_id = p_location;
  IF NOT FOUND OR (auth.jwt()->>'role' IS DISTINCT FROM 'service_role' AND NOT COALESCE(public.crm_can_access(l.tenant_id, p_location), false)) THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;

  SELECT * INTO r FROM public.crm_suite_records
  WHERE id = p_workflow_id AND location_id = p_location AND kind = 'workflow'
  FOR UPDATE;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'Workflow not found';
  END IF;

  PERFORM public.crm_suite_validate_location(r.data->'steps', p_location);
  v_window := public.crm_workflow_validate_time_window(p_time_window);

  v_next := r.data || jsonb_build_object('stop_on_response', COALESCE(p_stop_on_response, false));
  IF v_window IS NULL THEN
    v_next := v_next - 'time_window';
  ELSE
    v_next := jsonb_set(v_next, '{time_window}', v_window, true);
  END IF;

  IF p_triggers IS NOT NULL AND jsonb_typeof(p_triggers) = 'array' THEN
    v_next := jsonb_set(v_next, '{triggers}', p_triggers, true);
  END IF;

  UPDATE public.crm_suite_records
  SET data = v_next, updated_at = now()
  WHERE id = r.id;

  RETURN jsonb_build_object(
    'id', r.id,
    'time_window', v_window,
    'stop_on_response', COALESCE(p_stop_on_response, false),
    'triggers', v_next->'triggers'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_workflow_save_settings(uuid, uuid, jsonb, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_workflow_save_settings(uuid, uuid, jsonb, boolean, jsonb) TO authenticated, service_role;
