-- Workflow trigger, reply, and appointment-wait fixes.
-- Do not apply until Harry approves. Dev and prod share one database.
-- Idempotent function replacements only. No seed data.

BEGIN;

CREATE OR REPLACE FUNCTION public.crm_normalize_appointment_status(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE replace(lower(trim(COALESCE(p_status, ''))), ' ', '_')
    WHEN 'showed' THEN 'completed'
    WHEN 'show' THEN 'completed'
    WHEN 'complete' THEN 'completed'
    WHEN 'noshow' THEN 'no_show'
    WHEN 'no-show' THEN 'no_show'
    WHEN 'no_show' THEN 'no_show'
    WHEN 'canceled' THEN 'cancelled'
    WHEN 'cancelled' THEN 'cancelled'
    WHEN 'confirmed' THEN 'confirmed'
    WHEN 'completed' THEN 'completed'
    ELSE NULLIF(replace(lower(trim(COALESCE(p_status, ''))), ' ', '_'), '')
  END;
$$;

CREATE OR REPLACE FUNCTION public.crm_reply_normalize(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT trim(regexp_replace(lower(COALESCE(p_text, '')), '[^a-z0-9]+', ' ', 'g'));
$$;

CREATE OR REPLACE FUNCTION public.crm_reply_edit_distance(p_left text, p_right text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  a text := COALESCE(p_left, '');
  b text := COALESCE(p_right, '');
  prev integer[];
  curr integer[];
  i integer;
  j integer;
  cost integer;
  row_min integer;
BEGIN
  IF a = b THEN RETURN 0; END IF;
  IF length(a) = 0 OR length(b) = 0 THEN RETURN GREATEST(length(a), length(b)); END IF;
  IF abs(length(a) - length(b)) > 2 THEN RETURN 3; END IF;
  prev := ARRAY(SELECT g FROM generate_series(0, length(b)) g);
  FOR i IN 1..length(a) LOOP
    curr := ARRAY[i];
    row_min := i;
    FOR j IN 1..length(b) LOOP
      cost := CASE WHEN substr(a, i, 1) = substr(b, j, 1) THEN 0 ELSE 1 END;
      curr := curr || LEAST(prev[j + 1] + 1, curr[j] + 1, prev[j] + cost);
      row_min := LEAST(row_min, curr[j + 1]);
    END LOOP;
    IF row_min > 2 THEN RETURN 3; END IF;
    prev := curr;
  END LOOP;
  RETURN prev[length(b) + 1];
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_reply_keyword_hit(p_body text, p_keyword text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_body text := public.crm_reply_normalize(p_body);
  v_key text := public.crm_reply_normalize(p_keyword);
  v_word text;
  v_pair text;
  v_max integer;
BEGIN
  IF v_key = '' OR v_body = '' THEN RETURN false; END IF;
  IF v_body = v_key OR position(v_key IN v_body) > 0 THEN RETURN true; END IF;
  IF replace(v_body, ' ', '') = replace(v_key, ' ', '') OR position(replace(v_key, ' ', '') IN replace(v_body, ' ', '')) > 0 THEN
    RETURN true;
  END IF;
  v_max := CASE WHEN length(v_key) <= 4 THEN 1 ELSE 2 END;
  FOR v_word IN SELECT token FROM regexp_split_to_table(v_body, ' ') AS token WHERE token <> '' LOOP
    IF abs(length(v_word) - length(replace(v_key, ' ', ''))) <= v_max
       AND public.crm_reply_edit_distance(v_word, replace(v_key, ' ', '')) <= v_max THEN
      RETURN true;
    END IF;
  END LOOP;
  FOR v_pair IN
    SELECT words.word || ' ' || lead(words.word) OVER ()
    FROM regexp_split_to_table(v_body, ' ') WITH ORDINALITY AS words(word, ord)
  LOOP
    IF v_pair IS NULL OR v_pair LIKE '% ' AND right(v_pair, 1) = ' ' THEN CONTINUE; END IF;
    IF v_pair = v_key THEN RETURN true; END IF;
  END LOOP;
  RETURN abs(length(replace(v_body, ' ', '')) - length(replace(v_key, ' ', ''))) <= v_max
    AND public.crm_reply_edit_distance(replace(v_body, ' ', ''), replace(v_key, ' ', '')) <= v_max;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_reply_keywords_match(
  p_body text,
  p_phrases jsonb,
  p_positive jsonb,
  p_negative jsonb
) RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_word text;
  v_any boolean := false;
BEGIN
  IF jsonb_typeof(p_phrases) = 'array' THEN
    FOR v_word IN SELECT value FROM jsonb_array_elements_text(p_phrases) LOOP
      IF length(trim(v_word)) > 0 THEN
        v_any := true;
        IF public.crm_reply_keyword_hit(p_body, v_word) THEN RETURN true; END IF;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_typeof(p_positive) = 'array' THEN
    FOR v_word IN SELECT value FROM jsonb_array_elements_text(p_positive) LOOP
      IF length(trim(v_word)) > 0 THEN
        v_any := true;
        IF public.crm_reply_keyword_hit(p_body, v_word) THEN RETURN true; END IF;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_typeof(p_negative) = 'array' THEN
    FOR v_word IN SELECT value FROM jsonb_array_elements_text(p_negative) LOOP
      IF length(trim(v_word)) > 0 THEN
        v_any := true;
        IF public.crm_reply_keyword_hit(p_body, v_word) THEN RETURN true; END IF;
      END IF;
    END LOOP;
  END IF;
  RETURN NOT v_any;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_reply_intent(
  p_body text,
  p_positive jsonb,
  p_negative jsonb
) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_positive text[] := ARRAY['yes','yeah','yep','yup','ok','okay','sure','interested','start','confirm','confirmed','absolutely'];
  v_negative text[] := ARRAY['no','nope','nah','stop','cancel','cancelled','canceled','not interested','unsubscribe'];
  v_word text;
  v_pos text;
  v_neg text;
BEGIN
  IF jsonb_typeof(p_positive) = 'array' AND jsonb_array_length(p_positive) > 0 THEN
    v_positive := ARRAY(SELECT trim(value) FROM jsonb_array_elements_text(p_positive) WHERE length(trim(value)) > 0);
  END IF;
  IF jsonb_typeof(p_negative) = 'array' AND jsonb_array_length(p_negative) > 0 THEN
    v_negative := ARRAY(SELECT trim(value) FROM jsonb_array_elements_text(p_negative) WHERE length(trim(value)) > 0);
  END IF;
  FOREACH v_word IN ARRAY v_positive LOOP
    IF public.crm_reply_keyword_hit(p_body, v_word) THEN v_pos := v_word; EXIT; END IF;
  END LOOP;
  FOREACH v_word IN ARRAY v_negative LOOP
    IF public.crm_reply_keyword_hit(p_body, v_word) THEN v_neg := v_word; EXIT; END IF;
  END LOOP;
  IF v_pos IS NOT NULL AND v_neg IS NOT NULL THEN
    RETURN CASE WHEN length(public.crm_reply_normalize(v_pos)) >= length(public.crm_reply_normalize(v_neg)) THEN 'positive' ELSE 'negative' END;
  END IF;
  IF v_pos IS NOT NULL THEN RETURN 'positive'; END IF;
  IF v_neg IS NOT NULL THEN RETURN 'negative'; END IF;
  RETURN 'neutral';
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_workflow_appointment_wait_plan(
  p_location uuid,
  p_run jsonb,
  p_step jsonb
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking uuid;
  v_status text;
  v_start timestamptz;
  v_amount integer;
  v_unit text;
  v_when text;
  v_passed text;
  v_target timestamptz;
  v_shifted timestamptz;
  v_tz text := 'America/Chicago';
BEGIN
  BEGIN
    v_booking := NULLIF(p_run->>'entry_booking_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_booking := NULL;
  END;
  IF v_booking IS NOT NULL THEN
    SELECT b.status, b.scheduled_start
    INTO v_status, v_start
    FROM public.bookings b
    WHERE b.id = v_booking
      AND b.location_id = p_location;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('action', 'skip', 'reason', 'Triggering appointment was removed');
    END IF;
  ELSE
    BEGIN
      v_start := NULLIF(p_run->>'appointment_starts_at', '')::timestamptz;
    EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow THEN
      v_start := NULL;
    END;
    v_status := 'confirmed';
  END IF;
  v_status := public.crm_normalize_appointment_status(v_status);
  IF v_start IS NULL OR v_status = 'cancelled' THEN
    RETURN jsonb_build_object('action', 'skip', 'reason', 'Appointment was cancelled or has no start time');
  END IF;
  v_amount := GREATEST(0, LEAST(COALESCE((p_step->>'appointment_offset')::int, 0), 43200));
  v_unit := COALESCE(NULLIF(p_step->>'appointment_offset_unit', ''), 'hours');
  v_when := COALESCE(NULLIF(p_step->>'appointment_offset_when', ''), 'before');
  v_passed := COALESCE(NULLIF(p_step->>'appointment_if_passed', ''), 'proceed');
  v_target := v_start + (
    CASE v_unit
      WHEN 'days' THEN make_interval(days => v_amount)
      WHEN 'minutes' THEN make_interval(mins => v_amount)
      ELSE make_interval(hours => v_amount)
    END * CASE WHEN v_when = 'after' THEN 1 ELSE -1 END
  );
  SELECT COALESCE(NULLIF(trim(l.timezone), ''), 'America/Chicago')
  INTO v_tz
  FROM public.crm_locations l
  WHERE l.location_id = p_location;
  v_shifted := public.crm_workflow_next_window_start(v_target, COALESCE(v_tz, 'America/Chicago'), p_step->'advance_window');
  IF v_shifted IS NOT NULL THEN
    v_target := v_shifted;
  END IF;
  IF v_target <= now() THEN
    IF v_passed = 'skip' THEN
      RETURN jsonb_build_object('action', 'skip', 'at', v_target, 'reason', 'Appointment time already passed');
    END IF;
    RETURN jsonb_build_object('action', 'proceed', 'at', now(), 'reason', 'Appointment time already passed; continuing');
  END IF;
  RETURN jsonb_build_object('action', 'wait', 'at', v_target, 'reason', 'Waiting until the appointment offset');
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_workflow_resync_appointment_waits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_suite_records%ROWTYPE;
  v_step jsonb;
  v_plan jsonb;
  v_status text;
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NULL;
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start THEN
    RETURN NULL;
  END IF;
  v_status := public.crm_normalize_appointment_status(NEW.status);
  FOR r IN
    SELECT *
    FROM public.crm_suite_records
    WHERE location_id = NEW.location_id
      AND kind = 'run'
      AND data->>'status' = 'waiting'
      AND data->>'entry_booking_id' = NEW.id::text
    FOR UPDATE
  LOOP
    SELECT s INTO v_step
    FROM jsonb_array_elements(COALESCE(r.data->'snapshot'->'published_steps', r.data->'snapshot'->'steps', '[]'::jsonb)) s
    WHERE s->>'id' = r.data->>'waiting_step'
    LIMIT 1;
    IF COALESCE(v_step->>'wait_mode', '') <> 'appointment' THEN
      CONTINUE;
    END IF;
    IF v_status = 'cancelled' THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
            'status', 'stopped',
            'reason', 'Appointment cancelled',
            'stopped_at', now(),
            'next_at', NULL,
            'next_run_at', NULL
          ),
          updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;
    v_plan := public.crm_workflow_appointment_wait_plan(
      NEW.location_id,
      r.data || jsonb_build_object('appointment_starts_at', NEW.scheduled_start, 'entry_booking_id', NEW.id::text),
      v_step
    );
    IF v_plan->>'action' = 'skip' THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
            'appointment_starts_at', NEW.scheduled_start,
            'status', 'stopped',
            'reason', COALESCE(v_plan->>'reason', 'Appointment wait skipped'),
            'stopped_at', now(),
            'next_at', NULL,
            'next_run_at', NULL
          ),
          updated_at = now()
      WHERE id = r.id;
    ELSIF v_plan->>'action' = 'wait' THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
            'appointment_starts_at', NEW.scheduled_start,
            'status', 'waiting',
            'next_at', v_plan->>'at',
            'next_run_at', v_plan->>'at',
            'reason', COALESCE(v_plan->>'reason', 'Waiting until the appointment offset')
          ),
          updated_at = now()
      WHERE id = r.id;
    ELSE
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
            'appointment_starts_at', NEW.scheduled_start,
            'status', 'waiting',
            'next_at', now(),
            'next_run_at', now(),
            'reason', COALESCE(v_plan->>'reason', 'Appointment time already passed; continuing')
          ),
          updated_at = now()
      WHERE id = r.id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_workflow_resync_appointment_waits_trg ON public.bookings;
CREATE TRIGGER crm_workflow_resync_appointment_waits_trg
AFTER UPDATE OF status, scheduled_start ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.crm_workflow_resync_appointment_waits();

CREATE OR REPLACE FUNCTION public.crm_sales_opportunity_emit_stage_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_thread_id uuid;
  v_sales uuid;
BEGIN
  IF pg_trigger_depth() > 8 THEN
    RETURN NULL;
  END IF;
  IF NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id AND NEW.pipeline_id IS NOT DISTINCT FROM OLD.pipeline_id THEN
    RETURN NULL;
  END IF;

  v_thread_id := NEW.thread_id;
  IF v_thread_id IS NULL AND NEW.contact_id ~* '^thread:[0-9a-f-]{36}$' THEN
    v_thread_id := substr(NEW.contact_id, 8)::uuid;
  END IF;
  IF v_thread_id IS NULL AND NEW.contact_id ~* '^family:[0-9a-f-]{36}$' THEN
    SELECT t.id INTO v_thread_id
    FROM public.crm_threads t
    WHERE t.location_id = NEW.location_id
      AND t.family_id = substr(NEW.contact_id, 8)::uuid
    ORDER BY t.created_at DESC NULLS LAST, t.id DESC
    LIMIT 1;
  END IF;
  IF v_thread_id IS NULL AND NEW.kid_id IS NOT NULL THEN
    SELECT t.id INTO v_thread_id
    FROM public.crm_threads t
    WHERE t.location_id = NEW.location_id
      AND t.kid_id = NEW.kid_id
    ORDER BY t.created_at DESC NULLS LAST, t.id DESC
    LIMIT 1;
  END IF;
  IF v_thread_id IS NULL AND NEW.contact_id ~* '^sales:[0-9a-f-]{36}$' THEN
    v_sales := substr(NEW.contact_id, 7)::uuid;
    SELECT t.id INTO v_thread_id
    FROM public.crm_sales_contacts c
    JOIN public.crm_threads t ON t.location_id = c.location_id
    WHERE c.id = v_sales
      AND c.location_id = NEW.location_id
      AND (
        (c.phone <> '' AND t.phone = c.phone)
        OR (c.email <> '' AND lower(t.data->>'email') = lower(c.email))
      )
    ORDER BY t.created_at DESC NULLS LAST, t.id DESC
    LIMIT 1;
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
      ORDER BY t.created_at DESC NULLS LAST, t.id DESC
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
      'status', public.crm_normalize_appointment_status(NEW.status),
      'previous_status', lower(COALESCE(OLD.status, '')),
      'is_guest', COALESCE(NEW.is_guest, false)
    )
  );

  RETURN NULL;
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
  v_fill_cal text;
  v_fill_type text;
  v_fill_status text;
  v_fill_guest boolean;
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

    v_appt_status := public.crm_normalize_appointment_status(v_appt_status);
    IF v_appt_calendar_id IS NULL OR v_appt_event_type IS NULL OR v_appt_status IS NULL THEN
        SELECT a.calendar_id::text, NULLIF(trim(COALESCE(c.data->>'kind', '')), ''), lower(b.status), COALESCE(b.is_guest, false)
        INTO v_fill_cal, v_fill_type, v_fill_status, v_fill_guest
        FROM public.crm_lead_appointments a
        JOIN public.bookings b ON b.id = a.booking_id
        LEFT JOIN public.crm_lead_calendars c ON c.id = a.calendar_id
        WHERE a.thread_id = p_thread
          AND b.location_id = p_location
          AND (NULLIF(p_payload->>'booking_id', '') IS NULL OR b.id::text = p_payload->>'booking_id')
        ORDER BY CASE WHEN NULLIF(p_payload->>'booking_id', '') IS NOT NULL AND b.id::text = p_payload->>'booking_id' THEN 0 ELSE 1 END,
          b.updated_at DESC NULLS LAST, b.created_at DESC
        LIMIT 1;
        v_appt_calendar_id := COALESCE(v_appt_calendar_id, v_fill_cal);
        v_appt_event_type := COALESCE(v_appt_event_type, v_fill_type);
        v_appt_status := COALESCE(v_appt_status, public.crm_normalize_appointment_status(v_fill_status));
        IF NOT (p_payload ? 'is_guest') THEN
          v_appt_is_guest := COALESCE(v_fill_guest, v_appt_is_guest);
        END IF;
    END IF;
    v_appt_status := public.crm_normalize_appointment_status(v_appt_status);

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
          SELECT COALESCE(array_agg(public.crm_normalize_appointment_status(x)), ARRAY[]::text[])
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

    v_body := COALESCE(p_payload->>'message_body', '');
    IF NOT public.crm_reply_keywords_match(
      v_body,
      v_filters->'contains_phrases',
      v_filters->'positive_keywords',
      v_filters->'negative_keywords'
    ) THEN
      RETURN false;
    END IF;
    IF lower(COALESCE(v_filters->>'reply_intent', 'any')) IN ('positive', 'negative')
       AND public.crm_reply_intent(v_body, v_filters->'positive_keywords', v_filters->'negative_keywords')
           IS DISTINCT FROM lower(v_filters->>'reply_intent') THEN
      RETURN false;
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
  v_starts timestamptz;
  v_patch jsonb;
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
            AND (
              COALESCE(r.data->>'entry_appointment_status', '') = public.crm_normalize_appointment_status(p_payload->>'status')
              OR (
                COALESCE(r.data->>'entry_appointment_status', '') = ''
                AND public.crm_normalize_appointment_status(p_payload->>'status') = 'confirmed'
              )
            )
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
        v_patch := '{}'::jsonb;
        IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND v_run_id IS NOT NULL THEN
          SELECT b.scheduled_start INTO v_starts
          FROM public.bookings b
          WHERE b.id = v_booking_id::uuid;
          v_patch := jsonb_build_object(
            'entry_booking_id', v_booking_id,
            'entry_appointment_status', public.crm_normalize_appointment_status(p_payload->>'status'),
            'appointment_starts_at', v_starts
          );
        ELSIF p_event = 'customer_replied' AND v_run_id IS NOT NULL THEN
          v_patch := jsonb_build_object(
            'reply_intent', public.crm_reply_intent(
              p_payload->>'message_body',
              v_matched_trig->'filters'->'positive_keywords',
              v_matched_trig->'filters'->'negative_keywords'
            )
          );
        END IF;
        IF v_run_id IS NOT NULL AND v_patch <> '{}'::jsonb THEN
          UPDATE public.crm_suite_records
          SET data = data || v_patch,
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

REVOKE ALL ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_suite_enroll_with_meta(
  p_location uuid,
  p_workflow uuid,
  p_thread uuid,
  p_event text,
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  rid uuid;
  identity_key text;
  filters jsonb;
  op jsonb;
  v_meta jsonb := COALESCE(p_meta, '{}'::jsonb);
  v_is_test boolean := COALESCE((COALESCE(p_meta, '{}'::jsonb)->>'is_test_run')::boolean, false);
  v_source text;
  v_trigger_type text;
  v_trigger_id text;
  v_trigger_label text;
  v_source_wf_id text;
  v_source_wf_name text;
  v_enrollment_reason text;
  v_trigger_payload jsonb;
  v_steps jsonb;
  v_run_snapshot jsonb;
  v_first_step jsonb;
  v_first_step_id text;
  v_first_step_type text;
  v_first_step_label text;
  v_contact_name text;
  v_contact_athlete text;
  v_contact_email text;
  v_external_key text;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO w FROM public.crm_suite_records WHERE id = p_workflow AND location_id = p_location AND kind = 'workflow';
  SELECT * INTO t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
  IF w.id IS NULL OR t.id IS NULL THEN
    RAISE EXCEPTION 'Workflow or thread not available in this location';
  END IF;

  IF NOT v_is_test THEN
    filters := COALESCE(w.data->'filters', '{}'::jsonb);
    SELECT data INTO op FROM public.crm_suite_records WHERE location_id = p_location AND kind = 'opportunity' AND external_key = t.id::text;
    IF (NULLIF(filters->>'source', '') IS NOT NULL AND COALESCE(op->>'source', '') <> filters->>'source') OR
       (NULLIF(filters->>'program', '') IS NOT NULL AND COALESCE(op->>'program', '') <> filters->>'program') OR
       (NULLIF(filters->>'stage', '') IS NOT NULL AND t.data->>'stage' <> filters->>'stage') THEN
      RAISE EXCEPTION 'Workflow filter excluded this opportunity';
    END IF;

    IF w.data->>'status' <> 'published' OR COALESCE((w.data->>'pause_new')::boolean, true) THEN
      RAISE EXCEPTION 'Workflow is not accepting new entries';
    END IF;

    IF COALESCE(w.data->>'reentry', 'never') = 'never' AND EXISTS (
      SELECT 1 FROM public.crm_suite_records
      WHERE location_id = p_location AND kind = 'run'
        AND data->>'workflow_id' = w.id::text
        AND data->>'thread_id' = t.id::text
        AND (
          COALESCE(p_meta->>'trigger_type', '') IS DISTINCT FROM 'appointment_status'
          OR (
            COALESCE(data->>'entry_booking_id', '') = COALESCE(p_meta->'trigger_payload'->>'booking_id', '')
            AND (
              COALESCE(data->>'entry_appointment_status', '') = public.crm_normalize_appointment_status(p_meta->'trigger_payload'->>'status')
              OR (
                COALESCE(data->>'entry_appointment_status', '') = ''
                AND public.crm_normalize_appointment_status(p_meta->'trigger_payload'->>'status') = 'confirmed'
              )
            )
          )
        )
    ) THEN
      RAISE EXCEPTION 'Re-entry disabled for this workflow';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.crm_suite_records
    WHERE location_id = p_location AND kind = 'run'
      AND data->>'workflow_id' = w.id::text
      AND data->>'thread_id' = t.id::text
      AND data->>'status' IN ('active', 'waiting', 'held', 'pending_sms', 'pending_email')
      AND (
        COALESCE(p_meta->>'trigger_type', '') IS DISTINCT FROM 'appointment_status'
        OR (
          COALESCE(data->>'entry_booking_id', '') = COALESCE(p_meta->'trigger_payload'->>'booking_id', '')
          AND COALESCE(data->>'entry_appointment_status', 'confirmed') = public.crm_normalize_appointment_status(COALESCE(p_meta->'trigger_payload'->>'status', 'confirmed'))
        )
      )
  ) THEN
    RAISE EXCEPTION 'An active enrollment already exists';
  END IF;

  identity_key := w.id::text || ':' || COALESCE(t.family_id::text, t.phone) || ':' ||
    CASE
      WHEN COALESCE(p_meta->>'trigger_type', '') = 'appointment_status' THEN
        'appt:' || COALESCE(NULLIF(p_meta->'trigger_payload'->>'booking_id', ''), t.data->'booking'->>'id', t.id::text)
        || ':' || public.crm_normalize_appointment_status(COALESCE(p_meta->'trigger_payload'->>'status', ''))
      WHEN w.data->>'intent' = 'appointment' THEN COALESCE(t.data->'booking'->>'id', t.id::text)
      ELSE 'campaign'
    END;

  IF NOT v_is_test THEN
    IF EXISTS (
      SELECT 1 FROM public.crm_suite_records
      WHERE location_id = p_location AND kind = 'run'
        AND (external_key = identity_key OR data->>'intent_scope' = identity_key)
        AND (data->>'status' IN ('active', 'waiting', 'held', 'pending_sms', 'pending_email') OR w.data->>'reentry' = 'never')
    ) THEN
      RAISE EXCEPTION 'Household already entered this campaign intent';
    END IF;
  END IF;

  -- Resolve enrollment origin & trigger metadata
  v_source := NULLIF(trim(COALESCE(v_meta->>'source', '')), '');
  v_trigger_type := NULLIF(trim(COALESCE(v_meta->>'trigger_type', '')), '');
  v_trigger_id := NULLIF(trim(COALESCE(v_meta->>'trigger_id', '')), '');
  v_trigger_label := NULLIF(trim(COALESCE(v_meta->>'trigger_label', v_meta->>'trigger_name', '')), '');
  v_source_wf_id := NULLIF(trim(COALESCE(v_meta->>'source_workflow_id', '')), '');
  v_source_wf_name := NULLIF(trim(COALESCE(v_meta->>'source_workflow_name', '')), '');
  v_trigger_payload := COALESCE(v_meta->'trigger_payload', '{}'::jsonb);

  IF v_is_test THEN
    v_source := 'test';
  ELSIF v_source IS NULL THEN
    IF p_event LIKE 'manual:%' THEN
      v_source := 'manual';
    ELSIF p_event LIKE 'bulk:%' THEN
      v_source := 'bulk';
    ELSIF p_event LIKE 'workflow-action:%' THEN
      v_source := 'workflow_action';
    ELSIF p_event LIKE 'facebook_lead_form:%' THEN
      v_source := 'trigger';
      v_trigger_type := COALESCE(v_trigger_type, 'facebook_lead_form_submitted');
    ELSIF p_event LIKE 'form:%' OR p_event LIKE 'lead_form:%' THEN
      v_source := 'form';
    ELSE
      v_source := 'trigger';
      v_trigger_type := COALESCE(v_trigger_type, NULLIF(trim(COALESCE(w.data->>'trigger', '')), ''));
    END IF;
  END IF;

  IF v_trigger_label IS NULL AND v_trigger_type IS NOT NULL THEN
    v_trigger_label := public.crm_workflow_trigger_default_label(v_trigger_type);
  END IF;

  v_enrollment_reason := NULLIF(trim(COALESCE(v_meta->>'enrollment_reason', '')), '');
  IF v_enrollment_reason IS NULL THEN
    v_enrollment_reason := CASE v_source
      WHEN 'test' THEN
        CASE WHEN w.data->>'status' = 'published' THEN 'Test workflow run' ELSE 'Test workflow run (Draft)' END
      WHEN 'manual' THEN 'Manual enrollment'
      WHEN 'bulk' THEN 'Bulk enrollment'
      WHEN 'workflow_action' THEN
        CASE WHEN v_source_wf_name IS NOT NULL THEN 'Added by workflow: ' || v_source_wf_name ELSE 'Added by another workflow' END
      WHEN 'form' THEN 'Form submitted'
      ELSE COALESCE(v_trigger_label, public.crm_workflow_trigger_default_label(w.data->>'trigger'))
    END;
  END IF;

  IF v_is_test THEN
    v_steps := CASE
      WHEN w.data->>'status' = 'published' AND jsonb_typeof(w.data->'published_steps') = 'array' AND jsonb_array_length(w.data->'published_steps') > 0
        THEN w.data->'published_steps'
      ELSE COALESCE(w.data->'steps', '[]'::jsonb)
    END;
    IF jsonb_typeof(v_steps) <> 'array' OR jsonb_array_length(v_steps) = 0 THEN
      RAISE EXCEPTION 'Add at least one step before testing this workflow';
    END IF;
    PERFORM public.crm_suite_validate(v_steps);
    v_run_snapshot := w.data || jsonb_build_object('published_steps', v_steps, 'is_test_run', true);
    v_external_key := identity_key || ':test:' || p_event;
  ELSE
    v_steps := COALESCE(w.data->'published_steps', w.data->'steps', '[]'::jsonb);
    v_run_snapshot := w.data;
    v_external_key := identity_key || CASE WHEN w.data->>'reentry' = 'after_exit' THEN ':' || p_event ELSE '' END;
  END IF;

  v_first_step := v_steps->0;
  v_first_step_id := NULLIF(trim(COALESCE(v_first_step->>'id', '')), '');
  v_first_step_type := NULLIF(trim(COALESCE(v_first_step->>'type', '')), '');
  v_first_step_label := CASE
    WHEN v_first_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(v_first_step->>'label', '')), ''), public.crm_workflow_step_default_label(v_first_step_type))
    ELSE NULL
  END;

  v_contact_name := COALESCE(
    NULLIF(trim(COALESCE(t.data->>'parent', '')), ''),
    NULLIF(trim(COALESCE(t.data->>'name', '')), ''),
    NULLIF(trim(COALESCE(t.data->>'athlete', '')), ''),
    NULLIF(trim(COALESCE(t.phone, '')), ''),
    'Contact'
  );
  v_contact_athlete := NULLIF(trim(COALESCE(t.data->>'athlete', '')), '');
  v_contact_email := NULLIF(trim(COALESCE(t.data->>'email', '')), '');

  rid := public.crm_suite_record(
    p_location,
    'run',
    v_external_key,
    jsonb_build_object(
      'intent_scope', identity_key,
      'workflow_id', w.id,
      'version', w.data->'version',
      'thread_id', t.id,
      'contact_name', v_contact_name,
      'contact_athlete', v_contact_athlete,
      'contact_phone', t.phone,
      'contact_email', v_contact_email,
      'status', 'active',
      'cursor', 0,
      'current_step_id', v_first_step_id,
      'current_step_label', v_first_step_label,
      'current_step_type', v_first_step_type,
      'next_at', v_now,
      'entered_at', v_now,
      'event', p_event,
      'is_test_run', v_is_test,
      'enrollment_source', v_source,
      'enrollment_reason', v_enrollment_reason,
      'reason', v_enrollment_reason,
      'trigger_type', v_trigger_type,
      'trigger_id', v_trigger_id,
      'trigger_label', v_trigger_label,
      'trigger_payload', v_trigger_payload,
      'source_workflow_id', v_source_wf_id,
      'source_workflow_name', v_source_wf_name,
      'entry_booking_id', t.data->'booking'->>'id',
      'snapshot', v_run_snapshot,
      'history', jsonb_build_array(
        jsonb_build_object(
          'id', 'add_to_workflow',
          'step', 'add_to_workflow',
          'type', 'add_to_workflow_entry',
          'label', 'Add to workflow',
          'status', 'added_to_workflow',
          'result', v_enrollment_reason,
          'details', jsonb_build_object(
            'source', v_source,
            'is_test_run', v_is_test,
            'trigger_type', v_trigger_type,
            'trigger_id', v_trigger_id,
            'trigger_label', v_trigger_label,
            'trigger_payload', v_trigger_payload,
            'source_workflow_id', v_source_wf_id,
            'source_workflow_name', v_source_wf_name,
            'event_key', p_event
          ),
          'at', v_now
        )
      ),
      'visits', '{}'::jsonb
    )
  );
  RETURN rid;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_enroll_with_meta(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_enroll_with_meta(uuid, uuid, uuid, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_messaging_receive(
  p_location uuid,
  p_channel text,
  p_attempt uuid,
  p_provider_id text,
  p_status text,
  p_endpoint text,
  p_body text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  a public.crm_messaging_attempts%ROWTYPE;
  v_last_out public.crm_messaging_attempts%ROWTYPE;
  eid uuid;
  v_run public.crm_suite_records%ROWTYPE;
  v_stopped integer := 0;
  v_is_stop boolean := false;
  v_enrolled_wf_ids jsonb := '[]'::jsonb;
BEGIN
  IF p_status IS NOT NULL AND p_status IS DISTINCT FROM 'received' THEN
    SELECT * INTO a FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel
      AND (id = p_attempt OR provider_id = p_provider_id)
    FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"ignored":true}'::jsonb; END IF;
    INSERT INTO public.crm_messaging_receipts VALUES (p_location, p_channel, p_provider_id || ':' || p_status, p_status, now()) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN '{"duplicate":true}'::jsonb; END IF;
    UPDATE public.crm_messaging_attempts SET status = p_status, provider_id = COALESCE(provider_id, p_provider_id) WHERE id = a.id;
    UPDATE public.crm_threads SET data = data || jsonb_build_object(
      'events', COALESCE(data->'events', '[]') || crm_event(p_channel || ' delivery', 'provider', 'Delivery status', p_status, false)
    ) WHERE id = a.thread_id AND location_id = p_location;
    RETURN '{"recorded":true}'::jsonb;
  END IF;

  IF p_body IS NOT NULL THEN
    SELECT * INTO a FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND endpoint = p_endpoint
    ORDER BY created_at DESC LIMIT 1;
    IF NOT FOUND AND length(regexp_replace(COALESCE(p_endpoint, ''), '[^0-9]', '', 'g')) >= 10 THEN
      SELECT * INTO a FROM public.crm_messaging_attempts
      WHERE location_id = p_location AND channel = p_channel
        AND regexp_replace(endpoint, '[^0-9]', '', 'g') = regexp_replace(p_endpoint, '[^0-9]', '', 'g')
      ORDER BY created_at DESC LIMIT 1;
    END IF;
    IF NOT FOUND THEN RETURN '{"unmatched":true}'::jsonb; END IF;

    INSERT INTO public.crm_messaging_receipts VALUES (p_location, p_channel, p_provider_id, 'received', now()) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN '{"duplicate":true}'::jsonb; END IF;

    v_is_stop := (p_channel = 'sms' AND upper(trim(p_body)) IN ('STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT'));
    IF v_is_stop THEN
      UPDATE public.crm_threads SET data = data || '{"hold":"STOP","consent":false,"email_consent":false}'::jsonb
      WHERE location_id = p_location AND phone = p_endpoint;
    END IF;

    eid := gen_random_uuid();
    INSERT INTO public.crm_messaging_attempts(
      id, tenant_id, location_id, channel, generation, lifecycle_revision, thread_id, actor_id, mode, endpoint,
      fingerprint, body, sender, provider_id, status
    ) VALUES (
      eid, a.tenant_id, p_location, p_channel, a.generation, a.lifecycle_revision, a.thread_id, a.actor_id, a.mode, p_endpoint,
      md5(p_provider_id), p_body, a.sender, p_provider_id, 'received'
    );

    UPDATE public.crm_threads SET data = data || jsonb_build_object(
      'revision', (data->>'revision')::int + 1,
      'events', COALESCE(data->'events', '[]') || (
        crm_event(p_channel || ' inbound', 'contact', p_body, 'received', false)
        || jsonb_build_object('attempt_id', eid)
      )
    ) WHERE id = a.thread_id AND location_id = p_location;

    IF p_channel = 'sms' AND to_regclass('public.crm_suite_records') IS NOT NULL THEN
      -- Snapshot all workflows this contact is currently enrolled in BEFORE stop_on_response marks them stopped.
      SELECT COALESCE(jsonb_agg(DISTINCT r.data->>'workflow_id'), '[]'::jsonb)
      INTO v_enrolled_wf_ids
      FROM public.crm_suite_records r
      WHERE r.location_id = p_location
        AND r.kind = 'run'
        AND r.data->>'thread_id' = a.thread_id::text
        AND r.data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email')
        AND NULLIF(r.data->>'workflow_id', '') IS NOT NULL;

      -- Stop active/waiting workflow runs with stop_on_response = true on inbound SMS.
      FOR v_run IN
        SELECT * FROM public.crm_suite_records
        WHERE location_id = p_location
          AND kind = 'run'
          AND data->>'thread_id' = a.thread_id::text
          AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email')
          AND COALESCE((data->'snapshot'->>'stop_on_response')::boolean, false) = true
        FOR UPDATE
      LOOP
        UPDATE public.crm_suite_records
        SET data = (data - 'pending_sms' - 'pending_email' - 'waiting_step') || jsonb_build_object(
              'status', 'stopped_on_response',
              'reason', 'Stopped on inbound SMS reply',
              'stopped_at', now(),
              'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'type', 'stop_on_response',
                  'status', 'stopped_on_response',
                  'result', 'Stopped on inbound SMS reply',
                  'inbound_attempt_id', eid,
                  'at', now()
                )
              )
            ),
            updated_at = now()
        WHERE id = v_run.id;

        UPDATE public.crm_outbox
        SET status = 'suppressed',
            reason = 'Stopped on inbound SMS reply'
        WHERE location_id = p_location
          AND logical_key LIKE 'run:' || v_run.id || ':%'
          AND status IN ('queued', 'held');

        INSERT INTO public.crm_suite_records(tenant_id, location_id, kind, external_key, data)
        VALUES (
          v_run.tenant_id,
          p_location,
          'audit',
          'stop_on_response:' || v_run.id || ':' || eid,
          jsonb_build_object(
            'kind', 'stopped_on_response',
            'workflow_id', v_run.data->>'workflow_id',
            'run_id', v_run.id,
            'thread_id', a.thread_id,
            'inbound_attempt_id', eid,
            'reason', 'Stopped on inbound SMS reply'
          )
        ) ON CONFLICT DO NOTHING;

        v_stopped := v_stopped + 1;
      END LOOP;

      -- Phase 2: On non-STOP inbound SMS, emit customer_replied with last outbound workflow_id & bulk_batch_id.
      IF NOT v_is_stop THEN
        SELECT * INTO v_last_out
        FROM public.crm_messaging_attempts
        WHERE location_id = p_location
          AND thread_id = a.thread_id
          AND status <> 'received'
        ORDER BY created_at DESC
        LIMIT 1;

        PERFORM public.crm_suite_emit(
          p_location,
          'customer_replied',
          a.thread_id,
          'reply:' || eid::text,
          jsonb_build_object(
            'message_body', p_body,
            'replied_to_workflow_id', v_last_out.workflow_id,
            'enrolled_workflow_ids', v_enrolled_wf_ids,
            'bulk_batch_id', v_last_out.bulk_batch_id
          )
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('recorded', true, 'stopped_runs', v_stopped);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_messaging_receive(uuid, text, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_messaging_receive(uuid, text, uuid, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_suite_advance(p_location uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  v_wait_plan jsonb;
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

    -- pause_outbound is enforced per outbound contact step (sms/email) below so non-outbound steps still execute.

    IF t.data->>'hold' = 'STOP' THEN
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
          IF COALESCE(s->>'wait_mode', 'duration') = 'appointment' THEN
            v_wait_plan := public.crm_workflow_appointment_wait_plan(p_location, d, s);
            IF COALESCE(v_wait_plan->>'action', '') = 'skip' THEN
              d := d || jsonb_build_object(
                'status', 'stopped',
                'reason', COALESCE(v_wait_plan->>'reason', 'Appointment wait skipped'),
                'stopped_at', now(),
                'next_at', NULL,
                'next_run_at', NULL,
                'visits', visits
              );
              EXIT;
            ELSIF COALESCE(v_wait_plan->>'action', '') = 'wait' THEN
              v_wait_wake := COALESCE((v_wait_plan->>'at')::timestamptz, now());
              d := d || jsonb_build_object(
                'status', 'waiting',
                'waiting_step', s->>'id',
                'cursor', cursor,
                'next_at', v_wait_wake,
                'next_run_at', v_wait_wake,
                'reason', COALESCE(v_wait_plan->>'reason', 'Waiting for the appointment'),
                'visits', visits
              );
              EXIT;
            ELSE
              result := COALESCE(v_wait_plan->>'reason', 'Appointment time already reached');
            END IF;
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
              'next_run_at', v_wait_wake,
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
        SET data = data || jsonb_build_object('sms_draft', public.crm_workflow_resolve_basic_tokens(COALESCE(s->>'text', ''), t.data, COALESCE((SELECT loc.name FROM public.locations loc WHERE loc.id = p_location LIMIT 1), 'Location')), 'revision', (data->>'revision')::int + 1)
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
$function$
;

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
  v_reply_intent text;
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
        ELSIF v_field = 'reply_intent' THEN
          SELECT COALESCE(r.data->>'reply_intent', 'neutral')
          INTO v_reply_intent
          FROM public.crm_suite_records r
          WHERE r.location_id = p_location
            AND r.kind = 'run'
            AND r.data->>'thread_id' = p_thread::text
          ORDER BY r.updated_at DESC
          LIMIT 1;
          v_rule_ok := lower(COALESCE(v_reply_intent, 'neutral')) = lower(COALESCE(v_rule->>'equals', 'positive'));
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

    IF s->>'type' = 'wait' AND COALESCE(s->>'wait_mode', 'duration') = 'appointment' THEN
      IF COALESCE(s->>'appointment_offset', '') !~ '^\d+$' OR (s->>'appointment_offset')::int NOT BETWEEN 0 AND 43200 THEN
        RAISE EXCEPTION 'Appointment wait offset must be 0–43200';
      END IF;
      IF COALESCE(s->>'appointment_offset_unit', '') NOT IN ('minutes', 'hours', 'days') THEN
        RAISE EXCEPTION 'Appointment wait unit must be minutes, hours, or days';
      END IF;
      IF COALESCE(s->>'appointment_offset_when', '') NOT IN ('before', 'after') THEN
        RAISE EXCEPTION 'Appointment wait must be before or after the start time';
      END IF;
      IF COALESCE(s->>'appointment_if_passed', 'proceed') NOT IN ('proceed', 'skip') THEN
        RAISE EXCEPTION 'Appointment wait passed-time action must be proceed or skip';
      END IF;
      IF s ? 'advance_window' AND s->'advance_window' IS NOT NULL AND s->'advance_window' <> 'null'::jsonb THEN
        PERFORM public.crm_workflow_validate_time_window(s->'advance_window');
      END IF;
    ELSIF s->>'type' = 'wait' THEN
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
              IF v_rule_field NOT IN ('tags', 'time_of_day', 'current_hour', 'reply_intent') THEN
                RAISE EXCEPTION 'Unsupported condition field: %', COALESCE(v_rule->>'field', '');
              END IF;
              IF v_rule_field = 'reply_intent' THEN
                IF lower(COALESCE(v_rule->>'equals', '')) NOT IN ('positive', 'negative') THEN
                  RAISE EXCEPTION 'Reply intent condition must be positive or negative';
                END IF;
              ELSIF v_rule_field IN ('time_of_day', 'current_hour') THEN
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

REVOKE ALL ON FUNCTION public.crm_normalize_appointment_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_normalize_appointment_status(text) TO service_role;
REVOKE ALL ON FUNCTION public.crm_reply_normalize(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_reply_normalize(text) TO service_role;
REVOKE ALL ON FUNCTION public.crm_reply_edit_distance(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_reply_edit_distance(text, text) TO service_role;
REVOKE ALL ON FUNCTION public.crm_reply_keyword_hit(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_reply_keyword_hit(text, text) TO service_role;
REVOKE ALL ON FUNCTION public.crm_reply_keywords_match(text, jsonb, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_reply_keywords_match(text, jsonb, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.crm_reply_intent(text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_reply_intent(text, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.crm_workflow_appointment_wait_plan(uuid, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_workflow_appointment_wait_plan(uuid, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.crm_workflow_resync_appointment_waits() FROM PUBLIC;

COMMIT;
