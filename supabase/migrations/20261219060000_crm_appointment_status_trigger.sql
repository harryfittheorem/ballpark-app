-- Appointment status (`appointment_status`) workflow trigger filters (ID-based, ALL-match AND semantics)
-- + automatic appointment_status event emission on appointment creation and status change.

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
  -- appointment_status filter variables
  v_appt_filters jsonb;
  v_af jsonb;
  v_af_kind text;
  v_af_op text;
  v_af_val text;
  v_who_to_enroll text;
  v_appt_calendar_id text;
  v_appt_event_type text;
  v_appt_status text;
  v_appt_is_guest boolean := false;
  v_status_arr text[];
  v_cal_arr text[];
BEGIN
  IF v_type <> p_event THEN
    RETURN false;
  END IF;

  -- Appointment status (`appointment_status`): evaluate who_to_enroll + ALL configured appointment_filters
  IF p_event = 'appointment_status' THEN
    v_who_to_enroll := lower(COALESCE(v_filters->>'who_to_enroll', 'contact_only'));
    v_appt_calendar_id := NULLIF(trim(COALESCE(p_payload->>'calendar_id', '')), '');
    v_appt_event_type := NULLIF(trim(COALESCE(p_payload->>'event_type', '')), '');
    v_appt_status := NULLIF(lower(trim(COALESCE(p_payload->>'status', ''))), '');
    v_appt_is_guest := COALESCE((p_payload->>'is_guest')::boolean, false);

    -- Fallback: if caller emitted without payload details, look up latest appointment for thread
    IF v_appt_calendar_id IS NULL OR v_appt_status IS NULL THEN
      SELECT a.calendar_id::text, c.data->>'kind', lower(b.status), COALESCE(b.is_guest, false)
      INTO v_appt_calendar_id, v_appt_event_type, v_appt_status, v_appt_is_guest
      FROM public.crm_lead_appointments a
      JOIN public.bookings b ON b.id = a.booking_id
      LEFT JOIN public.crm_lead_calendars c ON c.id = a.calendar_id
      WHERE a.thread_id = p_thread
        AND b.location_id = p_location
      ORDER BY b.updated_at DESC NULLS LAST, b.created_at DESC
      LIMIT 1;
    END IF;

    IF v_who_to_enroll = 'guests_only' AND NOT v_appt_is_guest THEN
      RETURN false;
    END IF;

    v_appt_filters := v_filters->'appointment_filters';
    IF jsonb_typeof(v_appt_filters) = 'array' AND jsonb_array_length(v_appt_filters) > 0 THEN
      FOR v_af IN SELECT * FROM jsonb_array_elements(v_appt_filters) LOOP
        v_af_kind := COALESCE(v_af->>'kind', '');

        IF v_af_kind = 'event_type' THEN
          v_af_val := lower(trim(COALESCE(v_af->>'event_type', '')));
          IF v_af_val = '' THEN
            RETURN false;
          END IF;
          -- "Normal" matches all standard calendar appointments; specific kinds match stored calendar kind
          IF v_af_val <> 'normal' AND lower(COALESCE(v_appt_event_type, '')) <> v_af_val THEN
            RETURN false;
          END IF;

        ELSIF v_af_kind = 'status' THEN
          v_af_op := lower(COALESCE(v_af->>'operator', 'is'));
          SELECT COALESCE(array_agg(lower(trim(x))), ARRAY[]::text[])
          INTO v_status_arr
          FROM jsonb_array_elements_text(COALESCE(v_af->'statuses', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          IF COALESCE(array_length(v_status_arr, 1), 0) = 0 OR v_appt_status IS NULL THEN
            RETURN false;
          END IF;
          IF v_af_op = 'is_not' THEN
            IF v_appt_status = ANY(v_status_arr) THEN RETURN false; END IF;
          ELSE
            IF NOT (v_appt_status = ANY(v_status_arr)) THEN RETURN false; END IF;
          END IF;

        ELSIF v_af_kind = 'calendar' THEN
          SELECT COALESCE(array_agg(trim(x)), ARRAY[]::text[])
          INTO v_cal_arr
          FROM jsonb_array_elements_text(COALESCE(v_af->'calendar_ids', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          -- With none selected, the trigger applies to all calendars
          IF COALESCE(array_length(v_cal_arr, 1), 0) > 0 THEN
            IF COALESCE(v_appt_calendar_id, '') = '' OR NOT (v_appt_calendar_id = ANY(v_cal_arr)) THEN
              RETURN false;
            END IF;
          END IF;
        END IF;
      END LOOP;
    END IF;

    RETURN true;
  END IF;

  -- Pipeline stage changed (`stage_changed`): evaluate ALL configured stage_filters using IDs
  IF p_event = 'stage_changed' THEN
    v_stage_filters := v_filters->'stage_filters';
    IF jsonb_typeof(v_stage_filters) = 'array' AND jsonb_array_length(v_stage_filters) > 0 THEN
      v_opp_pipeline_id := NULLIF(trim(COALESCE(p_payload->>'pipeline_id', '')), '');
      v_opp_stage_id := NULLIF(trim(COALESCE(p_payload->>'stage_id', '')), '');
      v_opp_status := NULLIF(trim(COALESCE(p_payload->>'status', '')), '');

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

-- Drop legacy 4-arg overload so 4-arg callers unambiguously resolve to the 5-arg version with DEFAULT '{}'
DROP FUNCTION IF EXISTS public.crm_suite_emit(uuid, text, uuid, text);

-- Update crm_suite_emit to evaluate appointment_status triggers and enforce same-appointment dedupe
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
  v_booking_id text := NULLIF(trim(COALESCE(p_payload->>'booking_id', '')), '');
  v_run_id uuid;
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
        IF p_event IN ('customer_replied', 'tag_changed', 'stage_changed', 'appointment_status') THEN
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
      -- Same appointment cannot enroll the same contact twice unless Allow re-entry is enabled
      IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND COALESCE(w.data->>'reentry', 'never') = 'never' THEN
        IF EXISTS (
          SELECT 1
          FROM public.crm_suite_records r
          WHERE r.location_id = p_location
            AND r.kind = 'run'
            AND r.data->>'workflow_id' = w.id::text
            AND r.data->>'thread_id' = p_thread::text
            AND r.data->>'entry_booking_id' = v_booking_id
        ) THEN
          PERFORM public.crm_suite_record(
            p_location,
            'audit',
            'entry:' || w.id || ':' || p_key,
            jsonb_build_object('kind', 'entry excluded', 'workflow_id', w.id, 'thread_id', p_thread, 'reason', 'Appointment already enrolled this contact')
          );
          CONTINUE;
        END IF;
      END IF;

      BEGIN
        v_run_id := public.crm_suite_enroll(p_location, w.id, p_thread, p_key);
        IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND v_run_id IS NOT NULL THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object('entry_booking_id', v_booking_id)
          WHERE id = v_run_id;
        END IF;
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

-- Emit appointment_status when a lead appointment is created
CREATE OR REPLACE FUNCTION public.crm_lead_appointment_emit_status_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_cal public.crm_lead_calendars%ROWTYPE;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_booking FROM public.bookings WHERE id = NEW.booking_id;
  IF NOT FOUND OR v_booking.location_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_cal FROM public.crm_lead_calendars WHERE id = NEW.calendar_id;

  IF NEW.thread_id IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM public.crm_suite_emit(
    v_booking.location_id,
    'appointment_status',
    NEW.thread_id,
    'appt-status:' || NEW.booking_id::text || ':' || lower(COALESCE(v_booking.status, 'confirmed')),
    jsonb_build_object(
      'appointment_id', NEW.id,
      'booking_id', NEW.booking_id,
      'calendar_id', NEW.calendar_id,
      'calendar_name', COALESCE(v_cal.data->>'name', ''),
      'event_type', COALESCE(v_cal.data->>'kind', 'Normal'),
      'status', lower(COALESCE(v_booking.status, 'confirmed')),
      'is_guest', COALESCE(v_booking.is_guest, false)
    )
  );

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_lead_appointment_emit_status_trg ON public.crm_lead_appointments;
CREATE TRIGGER crm_lead_appointment_emit_status_trg
AFTER INSERT ON public.crm_lead_appointments
FOR EACH ROW
EXECUTE FUNCTION public.crm_lead_appointment_emit_status_on_insert();

-- Emit appointment_status when a booking's status actually changes (no-op if unchanged)
CREATE OR REPLACE FUNCTION public.crm_booking_emit_appointment_status_on_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_appt public.crm_lead_appointments%ROWTYPE;
  v_cal public.crm_lead_calendars%ROWTYPE;
  v_thread_id uuid;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;

  IF NEW.location_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_appt
  FROM public.crm_lead_appointments
  WHERE booking_id = NEW.id
  LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_cal FROM public.crm_lead_calendars WHERE id = v_appt.calendar_id;
    v_thread_id := v_appt.thread_id;
  ELSE
    v_thread_id := NEW.crm_prospect_id;
    IF v_thread_id IS NULL AND NEW.kid_id IS NOT NULL THEN
      SELECT t.id INTO v_thread_id
      FROM public.crm_threads t
      WHERE t.location_id = NEW.location_id AND t.kid_id = NEW.kid_id
      ORDER BY t.updated_at DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_thread_id IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM public.crm_suite_emit(
    NEW.location_id,
    'appointment_status',
    v_thread_id,
    'appt-status:' || NEW.id::text || ':' || lower(NEW.status) || ':' || gen_random_uuid()::text,
    jsonb_build_object(
      'appointment_id', v_appt.id,
      'booking_id', NEW.id,
      'calendar_id', v_appt.calendar_id,
      'calendar_name', COALESCE(v_cal.data->>'name', ''),
      'event_type', COALESCE(v_cal.data->>'kind', 'Normal'),
      'status', lower(NEW.status),
      'previous_status', lower(COALESCE(OLD.status, '')),
      'is_guest', COALESCE(NEW.is_guest, false)
    )
  );

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_booking_emit_appointment_status_trg ON public.bookings;
CREATE TRIGGER crm_booking_emit_appointment_status_trg
AFTER UPDATE OF status ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.crm_booking_emit_appointment_status_on_update();
