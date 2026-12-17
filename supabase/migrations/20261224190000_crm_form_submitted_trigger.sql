-- Website Lead Capture Form Submitted (`form_submitted`) workflow trigger.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_workflow_trigger_default_label(p_trigger text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(COALESCE(p_trigger, ''))
    WHEN 'lead_created' THEN 'Contact Created'
    WHEN 'stage_changed' THEN 'Pipeline Stage Changed'
    WHEN 'tag_changed' THEN 'Contact Tag'
    WHEN 'booking' THEN 'Booking Updated'
    WHEN 'appointment_status' THEN 'Appointment Status'
    WHEN 'facebook_lead_form_submitted' THEN 'Facebook Lead Form Submitted'
    WHEN 'form_submitted' THEN 'Form Submitted'
    WHEN 'customer_replied' THEN 'Customer Replied'
    WHEN 'attendance' THEN 'Attendance Updated'
    WHEN 'enrollment' THEN 'Enrollment Updated'
    ELSE COALESCE(NULLIF(initcap(replace(COALESCE(p_trigger, ''), '_', ' ')), ''), 'Workflow Trigger')
  END;
$$;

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
  -- contact_created (`lead_created`) optional filter variables
  v_contact_filters jsonb;
  v_cf jsonb;
  v_cf_op text;
  -- form_submitted (Website Lead Capture form) filter variables
  v_form_filters jsonb;
  v_ff jsonb;
  v_ff_kind text;
  v_ff_op text;
  v_ff_form_arr text[];
  v_ff_tag_arr text[];
  v_ff_src text;
  v_sub_form_id text;
  v_sub_form_slug text;
  v_sub_source text;
  v_form_contact_tags text[];
  -- facebook_lead_form_submitted filter variables
  v_fb_filters jsonb;
  v_fbf jsonb;
  v_fbf_kind text;
  v_fb_page_id text;
  v_fb_meta_form_id text;
  v_fb_form_id text;
  v_fb_req_page_id text;
  v_fb_form_arr text[];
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

  -- Website Lead Capture form submitted (`form_submitted`):
  -- Form is (Any or 1+ specific form_ids/slugs) + optional Contact tag + optional Source is
  IF p_event = 'form_submitted' THEN
    v_sub_form_id := NULLIF(trim(COALESCE(p_payload->>'form_id', '')), '');
    v_sub_form_slug := NULLIF(trim(COALESCE(p_payload->>'form_slug', '')), '');
    v_sub_source := lower(trim(COALESCE(p_payload->>'source', '')));

    v_form_filters := v_filters->'form_filters';
    IF jsonb_typeof(v_form_filters) = 'array' AND jsonb_array_length(v_form_filters) > 0 THEN
      FOR v_ff IN SELECT * FROM jsonb_array_elements(v_form_filters) LOOP
        v_ff_kind := COALESCE(v_ff->>'kind', '');

        IF v_ff_kind = 'form' THEN
          SELECT COALESCE(array_agg(trim(x)), ARRAY[]::text[])
          INTO v_ff_form_arr
          FROM jsonb_array_elements_text(COALESCE(v_ff->'form_ids', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          IF COALESCE(array_length(v_ff_form_arr, 1), 0) > 0 THEN
            IF NOT (
              (v_sub_form_id IS NOT NULL AND v_sub_form_id = ANY(v_ff_form_arr))
              OR (v_sub_form_slug IS NOT NULL AND v_sub_form_slug = ANY(v_ff_form_arr))
            ) THEN
              RETURN false;
            END IF;
          END IF;

        ELSIF v_ff_kind = 'tag' THEN
          v_ff_op := lower(COALESCE(v_ff->>'operator', 'contains_any'));
          SELECT COALESCE(array_agg(lower(trim(x))), ARRAY[]::text[])
          INTO v_ff_tag_arr
          FROM jsonb_array_elements_text(COALESCE(v_ff->'tags', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          IF COALESCE(array_length(v_ff_tag_arr, 1), 0) > 0 THEN
            v_form_contact_tags := public.crm_suite_contact_tag_names(p_location, p_thread);
            IF v_ff_op = 'not_equals' THEN
              IF v_form_contact_tags && v_ff_tag_arr THEN
                RETURN false;
              END IF;
            ELSIF v_ff_op = 'equals' THEN
              IF NOT (v_form_contact_tags @> v_ff_tag_arr) THEN
                RETURN false;
              END IF;
            ELSE
              IF NOT (v_form_contact_tags && v_ff_tag_arr) THEN
                RETURN false;
              END IF;
            END IF;
          END IF;

        ELSIF v_ff_kind = 'source' THEN
          v_ff_src := lower(trim(COALESCE(v_ff->>'value', '')));
          IF v_ff_src <> '' AND v_sub_source <> v_ff_src THEN
            RETURN false;
          END IF;
        END IF;
      END LOOP;
    END IF;

    RETURN true;
  END IF;

  -- Facebook lead form submitted (`facebook_lead_form_submitted`):
  -- Page is (Any or specific page_id) + Form is (Any or 1+ specific form_ids)
  IF p_event = 'facebook_lead_form_submitted' THEN
    v_fb_page_id := NULLIF(trim(COALESCE(p_payload->>'page_id', '')), '');
    v_fb_meta_form_id := NULLIF(trim(COALESCE(p_payload->>'meta_form_id', '')), '');
    v_fb_form_id := NULLIF(trim(COALESCE(p_payload->>'form_id', '')), '');

    v_fb_filters := v_filters->'facebook_filters';
    IF jsonb_typeof(v_fb_filters) = 'array' AND jsonb_array_length(v_fb_filters) > 0 THEN
      FOR v_fbf IN SELECT * FROM jsonb_array_elements(v_fb_filters) LOOP
        v_fbf_kind := COALESCE(v_fbf->>'kind', '');

        IF v_fbf_kind = 'page' THEN
          v_fb_req_page_id := NULLIF(trim(COALESCE(v_fbf->>'page_id', '')), '');
          -- Empty page_id means "Any" page
          IF v_fb_req_page_id IS NOT NULL AND COALESCE(v_fb_page_id, '') <> v_fb_req_page_id THEN
            RETURN false;
          END IF;

        ELSIF v_fbf_kind = 'form' THEN
          SELECT COALESCE(array_agg(trim(x)), ARRAY[]::text[])
          INTO v_fb_form_arr
          FROM jsonb_array_elements_text(COALESCE(v_fbf->'form_ids', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          -- Empty form_ids means "Any" form
          IF COALESCE(array_length(v_fb_form_arr, 1), 0) > 0 THEN
            IF NOT (
              (v_fb_meta_form_id IS NOT NULL AND v_fb_meta_form_id = ANY(v_fb_form_arr))
              OR (v_fb_form_id IS NOT NULL AND v_fb_form_id = ANY(v_fb_form_arr))
            ) THEN
              RETURN false;
            END IF;
          END IF;
        END IF;
      END LOOP;
    END IF;

    RETURN true;
  END IF;

  -- Appointment status (`appointment_status`): evaluate who_to_enroll + ALL configured appointment_filters
  IF p_event = 'appointment_status' THEN
    v_who_to_enroll := lower(COALESCE(v_filters->>'who_to_enroll', 'contact_only'));
    v_appt_calendar_id := NULLIF(trim(COALESCE(p_payload->>'calendar_id', '')), '');
    v_appt_event_type := NULLIF(trim(COALESCE(p_payload->>'event_type', '')), '');
    v_appt_status := NULLIF(lower(trim(COALESCE(p_payload->>'status', ''))), '');
    v_appt_is_guest := COALESCE((p_payload->>'is_guest')::boolean, false);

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

  -- Contact created (`lead_created`): optional tag filters (contact_filters or legacy single tag)
  IF p_event = 'lead_created' THEN
    v_contact_filters := v_filters->'contact_filters';
    IF jsonb_typeof(v_contact_filters) = 'array' AND jsonb_array_length(v_contact_filters) > 0 THEN
      v_contact_tags := public.crm_suite_contact_tag_names(p_location, p_thread);
      FOR v_cf IN SELECT * FROM jsonb_array_elements(v_contact_filters) LOOP
        IF COALESCE(v_cf->>'kind', 'tag') = 'tag' THEN
          v_cf_op := lower(COALESCE(v_cf->>'operator', 'equals'));
          SELECT COALESCE(array_agg(lower(trim(x))), ARRAY[]::text[])
          INTO v_req_tag_arr
          FROM jsonb_array_elements_text(COALESCE(v_cf->'tags', '[]'::jsonb)) x
          WHERE length(trim(x)) > 0;
          IF COALESCE(array_length(v_req_tag_arr, 1), 0) > 0 THEN
            IF v_cf_op IN ('equals', 'contains_all') THEN
              IF NOT (v_contact_tags @> v_req_tag_arr) THEN RETURN false; END IF;
            ELSIF v_cf_op = 'not_equals' THEN
              IF (v_contact_tags && v_req_tag_arr) THEN RETURN false; END IF;
            ELSIF v_cf_op = 'contains_any' THEN
              IF NOT (v_contact_tags && v_req_tag_arr) THEN RETURN false; END IF;
            END IF;
          END IF;
        END IF;
      END LOOP;
    ELSIF NULLIF(trim(COALESCE(v_filters->>'tag', '')), '') IS NOT NULL THEN
      v_contact_tags := public.crm_suite_contact_tag_names(p_location, p_thread);
      IF NOT (lower(trim(v_filters->>'tag')) = ANY(v_contact_tags)) THEN
        RETURN false;
      END IF;
    END IF;
    RETURN true;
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
  t public.crm_threads%ROWTYPE;
  op jsonb;
  v_triggers jsonb;
  v_trig jsonb;
  v_matched_trig jsonb;
  v_matched boolean;
  v_booking_id text := NULLIF(trim(COALESCE(p_payload->>'booking_id', '')), '');
  v_run_id uuid;
  v_trigger_label text;
  v_meta jsonb;
BEGIN
  SELECT * INTO t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT data INTO op FROM public.crm_suite_records
  WHERE location_id = p_location AND kind = 'opportunity' AND external_key = p_thread::text;

  FOR w IN
    SELECT * FROM public.crm_suite_records
    WHERE location_id = p_location
      AND kind = 'workflow'
      AND data->>'status' = 'published'
      AND NOT COALESCE((data->>'pause_new')::boolean, true)
  LOOP
    v_matched := false;
    v_matched_trig := NULL;
    v_triggers := w.data->'triggers';

    IF jsonb_typeof(v_triggers) = 'array' AND jsonb_array_length(v_triggers) > 0 THEN
      FOR v_trig IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
        IF public.crm_suite_trigger_matches(p_location, p_thread, v_trig, p_event, COALESCE(p_payload, '{}'::jsonb)) THEN
          v_matched := true;
          v_matched_trig := v_trig;
          EXIT;
        END IF;
      END LOOP;
    ELSE
      IF w.data->>'trigger' = p_event THEN
        IF p_event IN ('customer_replied', 'tag_changed', 'stage_changed', 'appointment_status', 'facebook_lead_form_submitted', 'form_submitted', 'lead_created') THEN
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
        IF v_matched THEN
          v_matched_trig := jsonb_build_object('id', 'primary-trigger', 'type', p_event, 'filters', COALESCE(w.data->'filters', '{}'::jsonb));
        END IF;
      END IF;
    END IF;

    IF v_matched THEN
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
            'workflow_log',
            'dedupe:' || w.id::text || ':' || p_thread::text || ':' || v_booking_id,
            jsonb_build_object(
              'workflow_id', w.id,
              'thread_id', p_thread,
              'booking_id', v_booking_id,
              'event', p_event,
              'result', 'skipped_same_appointment_reentry_disabled'
            )
          );
          CONTINUE;
        END IF;
      END IF;

      v_trigger_label := COALESCE(
        NULLIF(trim(COALESCE(v_matched_trig->>'name', '')), ''),
        public.crm_workflow_trigger_default_label(p_event)
      );
      v_meta := jsonb_build_object(
        'source', 'trigger',
        'trigger_type', p_event,
        'trigger_id', COALESCE(v_matched_trig->>'id', ''),
        'trigger_label', v_trigger_label,
        'enrollment_reason', v_trigger_label,
        'trigger_payload', COALESCE(p_payload, '{}'::jsonb)
      );

      BEGIN
        v_run_id := public.crm_suite_enroll_with_meta(p_location, w.id, p_thread, p_key, v_meta);
        IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND v_run_id IS NOT NULL THEN
          UPDATE public.crm_suite_records
          SET data = jsonb_set(data, '{entry_booking_id}', to_jsonb(v_booking_id), true),
              updated_at = now()
          WHERE id = v_run_id;
        END IF;
      EXCEPTION WHEN raise_exception THEN
        PERFORM public.crm_suite_record(
          p_location,
          'audit',
          'entry:' || w.id::text || ':' || p_key,
          jsonb_build_object('kind', 'entry excluded', 'workflow_id', w.id, 'thread_id', p_thread, 'event', p_event, 'reason', SQLERRM)
        );
      END;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_lead_form_submission_emit_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_form public.crm_lead_forms%ROWTYPE;
  v_source text;
BEGIN
  IF NEW.source_kind <> 'website_form' OR NEW.thread_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.form_id IS NOT NULL THEN
    SELECT * INTO v_form FROM public.crm_lead_forms WHERE id = NEW.form_id;
  END IF;

  v_source := COALESCE(
    NULLIF(trim(COALESCE(v_form.routing->>'source_label', '')), ''),
    NULLIF(trim(COALESCE(NEW.attribution->>'utm_source', '')), ''),
    'website_form'
  );

  IF to_regprocedure('public.crm_suite_emit(uuid,text,uuid,text,jsonb)') IS NOT NULL THEN
    PERFORM public.crm_suite_emit(
      NEW.location_id,
      'form_submitted',
      NEW.thread_id,
      'form_submitted:' || NEW.id::text,
      jsonb_build_object(
        'form_id', COALESCE(NEW.form_id::text, ''),
        'form_name', COALESCE(v_form.name, ''),
        'form_slug', COALESCE(v_form.slug, ''),
        'source', v_source,
        'submission_id', NEW.id::text
      )
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_lead_form_submissions_emit_trigger ON public.crm_lead_form_submissions;
CREATE TRIGGER crm_lead_form_submissions_emit_trigger
  AFTER INSERT ON public.crm_lead_form_submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.crm_lead_form_submission_emit_workflow();

COMMIT;
