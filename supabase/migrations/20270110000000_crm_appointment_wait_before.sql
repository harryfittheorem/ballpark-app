-- Restore appointment-relative waits and emit appointment_status when a booking is created.
-- Later reply-or-timeout migrations replaced crm_suite_advance / crm_suite_validate and
-- dropped wait_mode=appointment handling. Lead appointments insert the appointment row
-- before the booking, so the insert trigger returned early and confirmed bookings never
-- enrolled reminder workflows.
-- Timestamp is after Replit-side 20270108000000 / 20270109000000.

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

CREATE OR REPLACE FUNCTION public.crm_appointment_timezone(p_booking uuid, p_location uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tz text;
BEGIN
  SELECT NULLIF(trim(c.data->>'timezone'), '')
  INTO v_tz
  FROM public.crm_lead_appointments a
  JOIN public.crm_lead_calendars c ON c.id = a.calendar_id
  WHERE a.booking_id = p_booking
  LIMIT 1;

  IF v_tz IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
    SELECT COALESCE(NULLIF(trim(l.timezone), ''), 'America/Chicago')
    INTO v_tz
    FROM public.crm_locations l
    WHERE l.location_id = p_location;
  END IF;

  IF v_tz IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
    v_tz := 'America/Chicago';
  END IF;
  RETURN v_tz;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_workflow_appointment_wait_plan(
  p_location uuid,
  p_run jsonb,
  p_step jsonb
)
RETURNS jsonb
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
  v_local timestamp;
  v_sign integer;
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
  IF v_status = 'cancelled' THEN
    RETURN jsonb_build_object('action', 'skip', 'reason', 'Appointment cancelled');
  END IF;
  IF v_start IS NULL THEN
    RETURN jsonb_build_object('action', 'skip', 'reason', 'Appointment has no start time');
  END IF;

  v_amount := GREATEST(0, LEAST(COALESCE((p_step->>'appointment_offset')::int, 0), 43200));
  v_unit := COALESCE(NULLIF(p_step->>'appointment_offset_unit', ''), 'hours');
  v_when := COALESCE(NULLIF(p_step->>'appointment_offset_when', ''), 'before');
  v_passed := COALESCE(NULLIF(p_step->>'appointment_if_passed', ''), 'proceed');
  v_sign := CASE WHEN v_when = 'after' THEN 1 ELSE -1 END;
  v_tz := public.crm_appointment_timezone(v_booking, p_location);

  IF v_unit = 'days' THEN
    -- Keep the appointment's local clock time across DST instead of adding 24-hour blocks.
    v_local := (v_start AT TIME ZONE v_tz) + (v_sign * make_interval(days => v_amount));
    v_target := v_local AT TIME ZONE v_tz;
  ELSE
    v_target := v_start + (
      CASE v_unit
        WHEN 'minutes' THEN make_interval(mins => v_amount)
        ELSE make_interval(hours => v_amount)
      END * v_sign
    );
  END IF;

  v_shifted := public.crm_workflow_next_window_start(v_target, v_tz, p_step->'advance_window');
  IF v_shifted IS NOT NULL THEN
    v_target := v_shifted;
  END IF;
  IF v_target <= now() THEN
    IF v_passed = 'skip' THEN
      RETURN jsonb_build_object(
        'action', 'skip',
        'at', v_target,
        'starts_at', v_start,
        'timezone', v_tz,
        'reason', 'Appointment time already passed'
      );
    END IF;
    RETURN jsonb_build_object(
      'action', 'proceed',
      'at', now(),
      'starts_at', v_start,
      'timezone', v_tz,
      'reason', 'Appointment time already passed; continuing'
    );
  END IF;
  RETURN jsonb_build_object(
    'action', 'wait',
    'at', v_target,
    'starts_at', v_start,
    'timezone', v_tz,
    'reason', 'Waiting until before the appointment'
  );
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
            'waiting_step', NULL,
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
            'appointment_timezone', v_plan->>'timezone',
            'status', 'stopped',
            'reason', COALESCE(v_plan->>'reason', 'Appointment wait skipped'),
            'stopped_at', now(),
            'waiting_step', NULL,
            'next_at', NULL,
            'next_run_at', NULL
          ),
          updated_at = now()
      WHERE id = r.id;
    ELSIF v_plan->>'action' = 'wait' THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
            'appointment_starts_at', NEW.scheduled_start,
            'appointment_timezone', v_plan->>'timezone',
            'status', 'waiting',
            'next_at', v_plan->>'at',
            'next_run_at', v_plan->>'at',
            'reason', 'Appointment rescheduled; waiting until before the updated start'
          ),
          updated_at = now()
      WHERE id = r.id;
    ELSE
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
            'appointment_starts_at', NEW.scheduled_start,
            'appointment_timezone', v_plan->>'timezone',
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

CREATE OR REPLACE FUNCTION public.crm_emit_appointment_status_for_booking(
  p_booking public.bookings,
  p_previous_status text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_appt public.crm_lead_appointments%ROWTYPE;
  v_cal public.crm_lead_calendars%ROWTYPE;
  v_thread_id uuid;
  v_status text;
BEGIN
  IF p_booking.location_id IS NULL THEN
    RETURN;
  END IF;
  v_status := COALESCE(public.crm_normalize_appointment_status(p_booking.status), lower(COALESCE(p_booking.status, 'confirmed')));

  SELECT * INTO v_appt
  FROM public.crm_lead_appointments
  WHERE booking_id = p_booking.id
     OR id = p_booking.lead_appointment_id
  LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_cal FROM public.crm_lead_calendars WHERE id = v_appt.calendar_id;
    v_thread_id := v_appt.thread_id;
  ELSE
    v_thread_id := p_booking.crm_prospect_id;
    IF v_thread_id IS NULL AND p_booking.kid_id IS NOT NULL THEN
      SELECT t.id INTO v_thread_id
      FROM public.crm_threads t
      WHERE t.location_id = p_booking.location_id AND t.kid_id = p_booking.kid_id
      ORDER BY t.created_at DESC NULLS LAST, t.id DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_thread_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.crm_suite_emit(
    p_booking.location_id,
    'appointment_status',
    v_thread_id,
    CASE
      WHEN p_previous_status IS NULL THEN
        'appt-status:' || p_booking.id::text || ':' || v_status
      ELSE
        'appt-status:' || p_booking.id::text || ':' || v_status || ':' || gen_random_uuid()::text
    END,
    jsonb_build_object(
      'appointment_id', v_appt.id,
      'booking_id', p_booking.id,
      'calendar_id', v_appt.calendar_id,
      'calendar_name', COALESCE(v_cal.data->>'name', ''),
      'event_type', CASE WHEN lower(COALESCE(v_cal.data->>'kind', '')) = 'recurring' THEN 'Recurring' ELSE COALESCE(v_cal.data->>'kind', 'Normal') END,
      'status', v_status,
      'previous_status', lower(COALESCE(p_previous_status, '')),
      'is_guest', COALESCE(p_booking.is_guest, false),
      'starts_at', p_booking.scheduled_start,
      'timezone', public.crm_appointment_timezone(p_booking.id, p_booking.location_id)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_booking_emit_appointment_status_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;
  PERFORM public.crm_emit_appointment_status_for_booking(NEW, NULL);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_booking_emit_appointment_status_on_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  PERFORM public.crm_emit_appointment_status_for_booking(NEW, OLD.status);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_booking_emit_appointment_status_insert_trg ON public.bookings;
CREATE TRIGGER crm_booking_emit_appointment_status_insert_trg
AFTER INSERT ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.crm_booking_emit_appointment_status_on_insert();

DROP TRIGGER IF EXISTS crm_booking_emit_appointment_status_trg ON public.bookings;
CREATE TRIGGER crm_booking_emit_appointment_status_trg
AFTER UPDATE OF status ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.crm_booking_emit_appointment_status_on_update();

CREATE OR REPLACE FUNCTION public.crm_lead_appointment_emit_status_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;
  -- Lead booking writes the appointment row before the booking. The booking
  -- insert trigger emits appointment_status once the booking exists.
  SELECT * INTO v_booking FROM public.bookings WHERE id = NEW.booking_id;
  IF NOT FOUND OR v_booking.location_id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM public.crm_emit_appointment_status_for_booking(v_booking, NULL);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_run_attach_appointment_context()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking uuid;
  v_start timestamptz;
  v_tz text;
BEGIN
  IF NEW.kind <> 'run' THEN
    RETURN NEW;
  END IF;
  BEGIN
    v_booking := NULLIF(NEW.data->>'entry_booking_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN NEW;
  END;
  IF v_booking IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT b.scheduled_start INTO v_start
  FROM public.bookings b
  WHERE b.id = v_booking;
  IF v_start IS NULL THEN
    RETURN NEW;
  END IF;
  v_tz := public.crm_appointment_timezone(v_booking, NEW.location_id);
  NEW.data := NEW.data || jsonb_build_object(
    'appointment_starts_at', v_start,
    'appointment_timezone', v_tz
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_run_attach_appointment_context_trg ON public.crm_suite_records;
CREATE TRIGGER crm_run_attach_appointment_context_trg
BEFORE INSERT OR UPDATE OF data ON public.crm_suite_records
FOR EACH ROW
EXECUTE FUNCTION public.crm_run_attach_appointment_context();


CREATE OR REPLACE FUNCTION public.crm_workflow_resolve_next_cursor(
  p_steps jsonb,
  p_current_cursor int,
  p_explicit_target text DEFAULT NULL,
  p_is_fork boolean DEFAULT false
)
RETURNS int
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_len int := COALESCE(jsonb_array_length(p_steps), 0);
  v_step jsonb;
  v_target text;
  v_next_cursor int;
  v_candidate jsonb;
  v_candidate_id text;
  v_is_branch_entry boolean := false;
BEGIN
  IF v_len = 0 THEN
    RETURN 0;
  END IF;

  v_step := p_steps->p_current_cursor;

  IF p_is_fork THEN
    v_target := NULLIF(trim(COALESCE(p_explicit_target, '')), '');
    IF v_target IS NULL OR v_target = '__end__' THEN
      RETURN v_len;
    END IF;
    SELECT ordinality::int - 1 INTO v_next_cursor
    FROM jsonb_array_elements(p_steps) WITH ORDINALITY
    WHERE value->>'id' = v_target
    LIMIT 1;
    RETURN COALESCE(v_next_cursor, v_len);
  END IF;

  v_target := COALESCE(
    NULLIF(trim(COALESCE(p_explicit_target, '')), ''),
    NULLIF(trim(COALESCE(v_step->>'next', '')), '')
  );

  IF v_target = '__end__' THEN
    RETURN v_len;
  END IF;

  IF v_target IS NOT NULL THEN
    SELECT ordinality::int - 1 INTO v_next_cursor
    FROM jsonb_array_elements(p_steps) WITH ORDINALITY
    WHERE value->>'id' = v_target
    LIMIT 1;
    RETURN COALESCE(v_next_cursor, v_len);
  END IF;

  IF p_current_cursor + 1 >= v_len THEN
    RETURN v_len;
  END IF;

  v_candidate := p_steps->(p_current_cursor + 1);
  v_candidate_id := NULLIF(trim(COALESCE(v_candidate->>'id', '')), '');
  IF v_candidate_id IS NULL THEN
    RETURN v_len;
  END IF;

  -- Never fall through via flat array index into a step that is an entry point of any branch.
  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_steps) st
    WHERE (
      st->>'type' = 'reply_or_timeout'
      AND (
        trim(COALESCE(st->>'yes', '')) = v_candidate_id
        OR trim(COALESCE(st->>'no', '')) = v_candidate_id
        OR trim(COALESCE(st->>'unknown', '')) = v_candidate_id
      )
    )
    OR (
      st->>'type' = 'branch'
      AND (
        trim(COALESCE(st->>'yes', '')) = v_candidate_id
        OR trim(COALESCE(st->>'no', '')) = v_candidate_id
        OR trim(COALESCE(st->>'unknown', '')) = v_candidate_id
        OR trim(COALESCE(st->>'none_target', '')) = v_candidate_id
        OR (
          jsonb_typeof(st->'branches') = 'array'
          AND EXISTS (
            SELECT 1
            FROM jsonb_array_elements(st->'branches') br
            WHERE trim(COALESCE(br->>'target', '')) = v_candidate_id
          )
        )
      )
    )
  ) INTO v_is_branch_entry;

  IF v_is_branch_entry THEN
    RETURN v_len;
  END IF;

  RETURN p_current_cursor + 1;
END;
$$;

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
             AND v_br_target <> '__end__'
             AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = v_br_target) THEN
            RAISE EXCEPTION 'Condition branch target must name a step';
          END IF;
        END LOOP;
        v_br_target := NULLIF(trim(COALESCE(s->>'none_target', '')), '');
        IF v_br_target IS NOT NULL
           AND v_br_target <> '__end__'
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
                 AND COALESCE(s->>target, '') <> '__end__'
                 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = s->>target)) THEN
            RAISE EXCEPTION 'Branch target % must name a step', target;
          END IF;
        END LOOP;
      END IF;
    END IF;

    IF s->>'type' = 'reply_or_timeout' THEN
      FOREACH target IN ARRAY ARRAY['yes', 'no', 'unknown'] LOOP
        v_br_target := NULLIF(trim(COALESCE(s->>target, '')), '');
        IF v_br_target IS NOT NULL
           AND v_br_target <> '__end__'
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = v_br_target) THEN
          RAISE EXCEPTION 'Branch target % must name a step', target;
        END IF;
      END LOOP;
    END IF;

    v_br_target := NULLIF(trim(COALESCE(s->>'next', '')), '');
    IF v_br_target IS NOT NULL
       AND v_br_target <> '__end__'
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id' = v_br_target) THEN
      RAISE EXCEPTION 'Step next target must name a step';
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_suite_advance(p_location uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_suite_records%ROWTYPE;
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  l public.crm_locations%ROWTYPE;
  d jsonb;
  snap jsonb;
  steps jsonb;
  s jsonb;
  next_step jsonb;
  visits jsonb;
  cursor int;
  n int;
  target text;
  result text;
  v_is_fork boolean;
  v_step_label text;
  v_step_status text;
  v_step_branch text;
  v_step_details jsonb;
  v_wait_minutes int;
  v_wait_wake timestamptz;
  v_next_window timestamptz;
  v_wait_plan jsonb;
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
  v_target_wf_name text;
  v_remove_scope text;
  v_wf_name text;
  v_removed_entry jsonb;
  v_replied boolean;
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
      SET data = data || jsonb_build_object(
        'status', 'exited',
        'reason', 'Workflow or thread missing',
        'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object(
            'id', 'workflow_missing',
            'step', 'workflow_missing',
            'type', 'exit',
            'label', 'Workflow exited',
            'status', 'removed',
            'result', 'Workflow or thread missing',
            'at', now()
          )
        )
      ), updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;

    IF t.data->>'hold' = 'STOP' THEN
      UPDATE public.crm_suite_records
      SET data = data || jsonb_build_object(
        'status', 'exited',
        'reason', 'Contact opted out (STOP)',
        'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object(
            'id', 'contact_hold',
            'step', 'contact_hold',
            'type', 'hold',
            'label', 'Contact opted out (STOP)',
            'status', 'removed',
            'result', 'Contact opted out (STOP)',
            'details', jsonb_build_object('hold', 'STOP'),
            'at', now()
          )
        )
      ), updated_at = now()
      WHERE id = r.id;
      CONTINUE;
    END IF;

    d := r.data;
    snap := COALESCE(d->'snapshot', w.data);
    steps := COALESCE(snap->'published_steps', snap->'steps', '[]'::jsonb);
    cursor := COALESCE((d->>'cursor')::int, 0);
    visits := COALESCE(d->'visits', '{}'::jsonb);
    v_wf_name := COALESCE(NULLIF(trim(w.data->>'name'), ''), NULLIF(trim(snap->>'name'), ''), 'Workflow');

    FOR n IN 1..20 LOOP
      s := steps->cursor;
      IF s IS NULL THEN
        d := d || jsonb_build_object(
          'status', 'completed',
          'reason', 'Completed all workflow steps',
          'next_at', NULL,
          'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object(
              'id', 'workflow_completed',
              'step', 'workflow_completed',
              'type', 'exit',
              'label', 'End Workflow',
              'status', 'finished',
              'result', 'Completed all workflow steps',
              'at', now()
            )
          )
        );
        EXIT;
      END IF;

      v_step_label := COALESCE(
        NULLIF(trim(COALESCE(s->>'label', '')), ''),
        public.crm_workflow_step_default_label(s->>'type')
      );

      IF COALESCE((visits->>(s->>'id'))::int, 0) >= 3 THEN
        d := d || jsonb_build_object(
          'status', 'held',
          'reason', 'Bounded loop reached; requires human review',
          'current_step_id', s->>'id',
          'current_step_label', v_step_label,
          'current_step_type', s->>'type',
          'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object(
              'id', s->>'id',
              'step', s->>'id',
              'type', s->>'type',
              'label', v_step_label,
              'status', 'held',
              'result', 'Bounded loop reached; requires human review',
              'at', now()
            )
          )
        );
        EXIT;
      END IF;
      visits := jsonb_set(visits, ARRAY[s->>'id'], to_jsonb(COALESCE((visits->>(s->>'id'))::int, 0) + 1));

      target := NULL;
      result := NULL;
      v_is_fork := false;
      v_step_status := 'executed';
      v_step_branch := NULL;
      v_step_details := '{}'::jsonb;

      IF s->>'type' = 'wait' THEN
        IF COALESCE(s->>'wait_mode', 'duration') = 'appointment' THEN
          v_wait_plan := public.crm_workflow_appointment_wait_plan(p_location, d, s);
          IF COALESCE(v_wait_plan->>'action', '') = 'skip' THEN
            d := d || jsonb_build_object(
              'status', 'stopped',
              'reason', COALESCE(v_wait_plan->>'reason', 'Appointment wait skipped'),
              'stopped_at', now(),
              'next_at', NULL,
              'next_run_at', NULL,
              'waiting_step', NULL,
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'wait',
                  'label', v_step_label,
                  'status', 'stopped',
                  'result', COALESCE(v_wait_plan->>'reason', 'Appointment wait skipped'),
                  'at', now()
                )
              )
            );
            EXIT;
          ELSIF COALESCE(v_wait_plan->>'action', '') = 'wait' THEN
            v_wait_wake := COALESCE((v_wait_plan->>'at')::timestamptz, now());
            d := d || jsonb_build_object(
              'status', 'waiting',
              'waiting_step', s->>'id',
              'cursor', cursor,
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'wait',
              'next_at', v_wait_wake,
              'next_run_at', v_wait_wake,
              'appointment_starts_at', COALESCE(v_wait_plan->>'starts_at', d->>'appointment_starts_at'),
              'appointment_timezone', COALESCE(v_wait_plan->>'timezone', d->>'appointment_timezone'),
              'reason', COALESCE(v_wait_plan->>'reason', 'Waiting until before the appointment'),
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'wait',
                  'label', v_step_label,
                  'status', 'waiting',
                  'result', COALESCE(v_wait_plan->>'reason', 'Waiting until before the appointment'),
                  'details', jsonb_build_object(
                    'resume_at', v_wait_wake,
                    'timezone', v_wait_plan->>'timezone',
                    'starts_at', v_wait_plan->>'starts_at'
                  ),
                  'at', now()
                )
              )
            );
            EXIT;
          ELSE
            d := d - 'waiting_step';
            v_step_status := 'wait_finished';
            result := COALESCE(v_wait_plan->>'reason', 'Appointment wait time reached');
            v_step_details := jsonb_build_object(
              'wait_mode', 'appointment',
              'timezone', v_wait_plan->>'timezone',
              'starts_at', v_wait_plan->>'starts_at',
              'target_at', v_wait_plan->>'at'
            );
          END IF;
        ELSE
        v_wait_minutes := COALESCE((s->>'minutes')::int, 0);
        IF d->>'waiting_step' = s->>'id' THEN
          d := d - 'waiting_step';
          v_step_status := 'wait_finished';
          result := 'Wait finished';
          v_step_details := jsonb_build_object(
            'minutes', v_wait_minutes,
            'advance_window', s->'advance_window'
          );
        ELSE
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
            v_step_status := 'wait_finished';
            result := 'Wait finished (inside advance window)';
            v_step_details := jsonb_build_object('minutes', 0, 'advance_window', s->'advance_window');
          ELSE
            d := d || jsonb_build_object(
              'status', 'waiting',
              'waiting_step', s->>'id',
              'cursor', cursor,
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'wait',
              'next_at', v_wait_wake,
              'reason', CASE
                WHEN v_next_window IS NOT NULL THEN
                  'Waiting ' || v_wait_minutes::text || ' minutes (resumes in advance window)'
                ELSE
                  'Waiting ' || v_wait_minutes::text || ' minutes'
              END,
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'wait',
                  'label', v_step_label,
                  'status', 'waiting',
                  'result', CASE
                    WHEN v_next_window IS NOT NULL THEN
                      'Waiting ' || v_wait_minutes::text || ' minutes (resumes in advance window)'
                    ELSE
                      'Waiting ' || v_wait_minutes::text || ' minutes'
                  END,
                  'details', jsonb_build_object(
                    'minutes', v_wait_minutes,
                    'resume_at', v_wait_wake,
                    'deferred_by_window', v_next_window IS NOT NULL,
                    'advance_window', s->'advance_window'
                  ),
                  'at', now()
                )
              )
            );
            EXIT;
          END IF;
        END IF;
        END IF;

      ELSIF s->>'type' = 'tag' THEN
        PERFORM public.crm_workflow_apply_tags(p_location, t.id, s);
        result := 'Applied tag(s)';
        v_step_details := jsonb_build_object(
          'tag_id', s->>'tag_id',
          'tags', COALESCE(s->'tags', '[]'::jsonb)
        );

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
        v_step_details := jsonb_build_object(
          'tag_id', s->>'tag_id',
          'tags', COALESCE(s->'tags', '[]'::jsonb)
        );

      ELSIF s->>'type' = 'upsert_opportunity' THEN
        v_last_op := public.crm_workflow_upsert_opportunity(p_location, t.id, t.family_id, t.data, s);
        d := jsonb_set(d, '{last_opportunity}', v_last_op, true);
        result := CASE
          WHEN v_last_op->>'action' = 'updated' THEN 'Updated opportunity (' || COALESCE(v_last_op->>'status', 'Open') || ')'
          ELSE 'Created opportunity (' || COALESCE(v_last_op->>'status', 'Open') || ')'
        END;
        v_step_details := v_last_op;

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
        v_step_details := v_last_op;

      ELSIF s->>'type' = 'task' THEN
        PERFORM public.crm_suite_record(
          p_location,
          'task',
          'run:' || r.id::text || ':' || (s->>'id'),
          jsonb_build_object('thread_id', t.id, 'title', s->>'text', 'status', 'open', 'workflow_id', w.id)
        );
        result := 'Created staff task';
        v_step_details := jsonb_build_object('title', s->>'text');

      ELSIF s->>'type' = 'draft' THEN
        UPDATE public.crm_threads
        SET data = data || jsonb_build_object('sms_draft', public.crm_workflow_resolve_basic_tokens(COALESCE(s->>'text', ''), t.data, COALESCE((SELECT loc.name FROM public.locations loc WHERE loc.id = p_location LIMIT 1), 'Location')), 'revision', (data->>'revision')::int + 1)
        WHERE id = t.id AND location_id = p_location;
        result := 'Saved draft message';
        v_step_details := jsonb_build_object('text', s->>'text');

      ELSIF s->>'type' = 'sms' THEN
        v_next_window := public.crm_workflow_next_window_start(now(), COALESCE(l.timezone, 'America/Chicago'), snap->'time_window');
        IF v_next_window IS NOT NULL THEN
          d := d || jsonb_build_object(
            'status', 'waiting',
            'cursor', cursor,
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'sms',
            'next_at', v_next_window,
            'reason', 'Deferred outside workflow time window',
            'visits', visits,
            'history', CASE
              WHEN d->>'window_wait_step' = s->>'id' THEN COALESCE(d->'history', '[]'::jsonb)
              ELSE COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'sms',
                  'label', v_step_label,
                  'status', 'waiting',
                  'result', 'Deferred outside workflow time window',
                  'details', jsonb_build_object('resume_at', v_next_window, 'time_window', snap->'time_window'),
                  'at', now()
                )
              )
            END,
            'window_wait_step', s->>'id'
          );
          EXIT;
        END IF;

        d := d - 'window_wait_step';
        v_attempt_key := gen_random_uuid();
        d := d || jsonb_build_object(
          'status', 'pending_sms',
          'cursor', cursor,
          'current_step_id', s->>'id',
          'current_step_label', v_step_label,
          'current_step_type', 'sms',
          'next_at', now(),
          'reason', 'Queued for workflow SMS dispatch',
          'visits', visits,
          'pending_sms', jsonb_build_object(
            'step_id', s->>'id',
            'step_label', v_step_label,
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
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'email',
            'next_at', v_next_window,
            'reason', 'Deferred outside workflow time window',
            'visits', visits,
            'history', CASE
              WHEN d->>'window_wait_step' = s->>'id' THEN COALESCE(d->'history', '[]'::jsonb)
              ELSE COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'email',
                  'label', v_step_label,
                  'status', 'waiting',
                  'result', 'Deferred outside workflow time window',
                  'details', jsonb_build_object('resume_at', v_next_window, 'time_window', snap->'time_window'),
                  'at', now()
                )
              )
            END,
            'window_wait_step', s->>'id'
          );
          EXIT;
        END IF;

        d := d - 'window_wait_step';
        v_attempt_key := gen_random_uuid();
        d := d || jsonb_build_object(
          'status', 'pending_email',
          'cursor', cursor,
          'current_step_id', s->>'id',
          'current_step_label', v_step_label,
          'current_step_type', 'email',
          'next_at', now(),
          'reason', 'Queued for workflow email dispatch',
          'visits', visits,
          'pending_email', jsonb_build_object(
            'step_id', s->>'id',
            'step_label', v_step_label,
            'cursor', cursor,
            'subject', s->>'subject',
            'text', s->>'text',
            'attempt_key', v_attempt_key,
            'queued_at', now()
          )
        );
        EXIT;

      ELSIF s->>'type' = 'branch' THEN
        v_is_fork := true;
        IF jsonb_typeof(s->'branches') = 'array' AND jsonb_array_length(s->'branches') > 0 THEN
          v_cond_eval := public.crm_workflow_eval_condition_branches(p_location, t.id, s);
          target := NULLIF(trim(COALESCE(v_cond_eval->>'target', '')), '');
          v_step_branch := COALESCE(NULLIF(trim(v_cond_eval->>'branch_name'), ''), 'None');
          result := 'Condition routed to ' || v_step_branch;
          v_step_details := jsonb_build_object(
            'branch_id', v_cond_eval->>'branch_id',
            'branch_name', v_step_branch,
            'matched', COALESCE((v_cond_eval->>'matched')::boolean, false),
            'target_step_id', NULLIF(target, '__end__'),
            'contact_tags', COALESCE(v_cond_eval->'contact_tags', '[]'::jsonb),
            'evaluation_summary', v_cond_eval->>'evaluation_summary'
          );
          IF target IS NULL OR target = '__end__' THEN
            d := d || jsonb_build_object(
              'status', 'completed',
              'reason', result || ' (End)',
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'branch',
              'next_at', NULL,
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'branch',
                  'label', v_step_label,
                  'branch_name', v_step_branch,
                  'status', 'executed',
                  'result', result || ' (End)',
                  'details', v_step_details,
                  'at', now()
                )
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
            v_step_branch := CASE WHEN v_matched THEN 'Yes' ELSE 'No' END;
            result := 'Condition routed to ' || v_step_branch || ' (contact_tag ' || v_op || ')';
            v_step_details := jsonb_build_object(
              'field', v_field,
              'operator', v_op,
              'branch_name', v_step_branch,
              'matched', v_matched,
              'target_step_id', NULLIF(trim(COALESCE(target, '')), '__end__'),
              'contact_tags', to_jsonb(COALESCE(v_contact_tags, ARRAY[]::text[])),
              'expected_tags', to_jsonb(COALESCE(v_step_tags, ARRAY[]::text[]))
            );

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
            v_step_branch := CASE WHEN v_matched THEN 'Yes' ELSE 'No' END;
            result := 'Condition routed to ' || v_step_branch || ' (opportunity_found=' || v_bool_val::text || ')';
            v_step_details := jsonb_build_object('field', v_field, 'branch_name', v_step_branch, 'matched', v_matched, 'actual', v_bool_val, 'target_step_id', NULLIF(trim(COALESCE(target, '')), '__end__'));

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
            v_step_branch := CASE WHEN v_matched THEN 'Yes' ELSE 'No' END;
            result := 'Condition routed to ' || v_step_branch || ' (opportunity_status=' || COALESCE(v_str_val, 'none') || ')';
            v_step_details := jsonb_build_object('field', v_field, 'branch_name', v_step_branch, 'matched', v_matched, 'actual', v_str_val, 'expected', s->>'equals', 'target_step_id', NULLIF(trim(COALESCE(target, '')), '__end__'));

          ELSE
            v_str_val := t.data->>(CASE WHEN v_field = 'verified' THEN 'guardian_verified' ELSE v_field END);
            IF v_str_val IS NULL THEN
              target := s->>'unknown';
              v_step_branch := 'Unknown';
              result := 'Condition routed to Unknown';
            ELSIF lower(v_str_val) = lower(COALESCE(s->>'equals', '')) THEN
              target := s->>'yes';
              v_step_branch := 'Yes';
              result := 'Condition routed to Yes';
            ELSE
              target := s->>'no';
              v_step_branch := 'No';
              result := 'Condition routed to No';
            END IF;
            v_step_details := jsonb_build_object('field', v_field, 'branch_name', v_step_branch, 'actual', v_str_val, 'expected', s->>'equals', 'target_step_id', NULLIF(trim(COALESCE(target, '')), '__end__'));
          END IF;
        END IF;

      ELSIF s->>'type' = 'reply_or_timeout' THEN
        v_is_fork := true;
        v_wait_minutes := COALESCE((s->>'minutes')::int, 1);
        IF d->>'waiting_step' = s->>'id' THEN
          v_replied := (d->>'reply_received_step' = s->>'id');
          d := d - 'waiting_step' - 'reply_received_step' - 'reply_received_at' - 'reply_attempt_id';
          v_step_status := 'wait_finished';
          IF v_replied THEN
            target := NULLIF(trim(COALESCE(s->>'yes', '')), '');
            v_step_branch := 'Replied';
            result := 'Contact replied; routed to Replied branch' || CASE WHEN target IS NULL OR target = '__end__' THEN ' (End)' ELSE '' END;
            v_step_details := jsonb_build_object(
              'minutes', v_wait_minutes,
              'outcome', 'replied',
              'branch_name', 'Replied',
              'step_id', s->>'id',
              'target_step_id', NULLIF(target, '__end__')
            );
          ELSE
            target := NULLIF(trim(COALESCE(s->>'no', '')), '');
            v_step_branch := 'Timed out';
            result := 'Wait expired; routed to Timed out branch' || CASE WHEN target IS NULL OR target = '__end__' THEN ' (End)' ELSE '' END;
            v_step_details := jsonb_build_object(
              'minutes', v_wait_minutes,
              'outcome', 'timeout',
              'branch_name', 'Timed out',
              'step_id', s->>'id',
              'target_step_id', NULLIF(target, '__end__')
            );
          END IF;

          IF target IS NULL OR target = '__end__' THEN
            d := d || jsonb_build_object(
              'status', 'completed',
              'reason', result,
              'current_step_id', s->>'id',
              'current_step_label', v_step_label,
              'current_step_type', 'reply_or_timeout',
              'next_at', NULL,
              'visits', visits,
              'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'id', s->>'id',
                  'step', s->>'id',
                  'type', 'reply_or_timeout',
                  'label', v_step_label,
                  'branch_name', v_step_branch,
                  'status', v_step_status,
                  'result', result,
                  'details', v_step_details,
                  'at', now()
                )
              )
            );
            EXIT;
          END IF;
        ELSE
          v_wait_wake := now() + make_interval(mins => v_wait_minutes);
          d := (d - 'reply_received_step' - 'reply_received_at' - 'reply_attempt_id') || jsonb_build_object(
            'status', 'waiting',
            'waiting_step', s->>'id',
            'cursor', cursor,
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'reply_or_timeout',
            'next_at', v_wait_wake,
            'reason', 'Waiting for reply or timeout',
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object(
                'id', s->>'id',
                'step', s->>'id',
                'type', 'reply_or_timeout',
                'label', v_step_label,
                'status', 'waiting',
                'result', 'Waiting for reply or timeout (' || v_wait_minutes::text || ' minutes)',
                'details', jsonb_build_object(
                  'minutes', v_wait_minutes,
                  'resume_at', v_wait_wake,
                  'step_id', s->>'id'
                ),
                'at', now()
              )
            )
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
        v_step_details := jsonb_build_object(
          'channel', COALESCE(s->>'notification_channel', 'sms'),
          'notify_user_type', COALESCE(s->>'notify_user_type', 'all_users'),
          'title', NULLIF(trim(COALESCE(s->>'notification_title', '')), ''),
          'subject', NULLIF(trim(COALESCE(s->>'subject', '')), '')
        );

      ELSIF s->>'type' = 'add_to_workflow' THEN
        v_target_wf_id := NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '')::uuid;
        v_target_wf_name := NULL;
        IF v_target_wf_id IS NOT NULL THEN
          SELECT COALESCE(NULLIF(trim(data->>'name'), ''), v_target_wf_id::text)
          INTO v_target_wf_name
          FROM public.crm_suite_records
          WHERE id = v_target_wf_id AND location_id = p_location AND kind = 'workflow';
        END IF;
        IF v_target_wf_id IS NOT NULL AND v_target_wf_id <> w.id THEN
          BEGIN
            PERFORM public.crm_suite_enroll_with_meta(
              p_location,
              v_target_wf_id,
              t.id,
              'workflow-action:' || r.id::text || ':' || (s->>'id'),
              jsonb_build_object(
                'source', 'workflow_action',
                'source_workflow_id', w.id,
                'source_workflow_name', v_wf_name,
                'source_run_id', r.id,
                'source_step_id', s->>'id',
                'enrollment_reason', 'Added by workflow: ' || v_wf_name
              )
            );
            result := 'Added contact to workflow "' || COALESCE(v_target_wf_name, v_target_wf_id::text) || '"';
            v_step_details := jsonb_build_object(
              'target_workflow_id', v_target_wf_id,
              'target_workflow_name', COALESCE(v_target_wf_name, v_target_wf_id::text)
            );
          EXCEPTION WHEN raise_exception THEN
            v_step_status := 'skipped';
            result := 'Skipped add to workflow: ' || SQLERRM;
            v_step_details := jsonb_build_object(
              'target_workflow_id', v_target_wf_id,
              'target_workflow_name', COALESCE(v_target_wf_name, v_target_wf_id::text),
              'skip_reason', SQLERRM
            );
          END;
        ELSE
          v_step_status := 'skipped';
          result := 'Skipped add to workflow (invalid target)';
          v_step_details := jsonb_build_object('skip_reason', 'Invalid target workflow');
        END IF;

      ELSIF s->>'type' = 'remove_from_workflow' THEN
        v_remove_scope := COALESCE(s->>'remove_workflow_scope', 'current');
        v_removed_entry := jsonb_build_object(
          'id', 'removed_by_workflow',
          'step', 'removed_by_workflow',
          'type', 'remove_from_workflow',
          'label', 'Removed by workflow',
          'status', 'removed',
          'result', 'Removed by workflow "' || v_wf_name || '"',
          'details', jsonb_build_object(
            'source_workflow_id', w.id,
            'source_workflow_name', v_wf_name,
            'source_run_id', r.id,
            'scope', v_remove_scope
          ),
          'at', now()
        );

        IF v_remove_scope = 'another' THEN
          v_target_wf_id := NULLIF(trim(COALESCE(s->>'target_workflow_id', '')), '')::uuid;
          v_target_wf_name := NULL;
          IF v_target_wf_id IS NOT NULL THEN
            SELECT COALESCE(NULLIF(trim(data->>'name'), ''), v_target_wf_id::text)
            INTO v_target_wf_name
            FROM public.crm_suite_records
            WHERE id = v_target_wf_id AND location_id = p_location AND kind = 'workflow';

            UPDATE public.crm_suite_records
            SET data = data || jsonb_build_object(
                  'status', 'exited',
                  'reason', 'Removed by workflow "' || v_wf_name || '"',
                  'exit_reason', 'Removed by workflow "' || v_wf_name || '"',
                  'next_at', NULL,
                  'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(v_removed_entry)
                ),
                updated_at = now()
            WHERE location_id = p_location
              AND kind = 'run'
              AND id <> r.id
              AND data->>'thread_id' = t.id::text
              AND data->>'workflow_id' = v_target_wf_id::text
              AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email', 'held');
          END IF;
          result := 'Removed contact from workflow "' || COALESCE(v_target_wf_name, COALESCE(v_target_wf_id::text, 'unknown')) || '"';
          v_step_details := jsonb_build_object(
            'scope', v_remove_scope,
            'target_workflow_id', v_target_wf_id,
            'target_workflow_name', COALESCE(v_target_wf_name, v_target_wf_id::text)
          );
        ELSIF v_remove_scope = 'all_except_current' THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object(
                'status', 'exited',
                'reason', 'Removed by workflow "' || v_wf_name || '"',
                'exit_reason', 'Removed by workflow "' || v_wf_name || '"',
                'next_at', NULL,
                'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(v_removed_entry)
              ),
              updated_at = now()
          WHERE location_id = p_location
            AND kind = 'run'
            AND id <> r.id
            AND data->>'thread_id' = t.id::text
            AND data->>'workflow_id' <> w.id::text
            AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email', 'held');
          result := 'Removed contact from all workflows except current';
          v_step_details := jsonb_build_object('scope', v_remove_scope);
        ELSIF v_remove_scope = 'all' THEN
          UPDATE public.crm_suite_records
          SET data = data || jsonb_build_object(
                'status', 'exited',
                'reason', 'Removed by workflow "' || v_wf_name || '"',
                'exit_reason', 'Removed by workflow "' || v_wf_name || '"',
                'next_at', NULL,
                'history', COALESCE(data->'history', '[]'::jsonb) || jsonb_build_array(v_removed_entry)
              ),
              updated_at = now()
          WHERE location_id = p_location
            AND kind = 'run'
            AND id <> r.id
            AND data->>'thread_id' = t.id::text
            AND data->>'status' IN ('active', 'waiting', 'pending_sms', 'pending_email', 'held');
          d := d || jsonb_build_object(
            'status', 'exited',
            'reason', 'Removed from all workflows',
            'exit_reason', 'Removed from all workflows',
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'remove_from_workflow',
            'next_at', NULL,
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object(
                'id', s->>'id',
                'step', s->>'id',
                'type', 'remove_from_workflow',
                'label', v_step_label,
                'status', 'removed',
                'result', 'Removed from all workflows',
                'details', jsonb_build_object('scope', 'all'),
                'at', now()
              )
            )
          );
          EXIT;
        ELSE
          d := d || jsonb_build_object(
            'status', 'exited',
            'reason', 'Removed from current workflow',
            'exit_reason', 'Removed from current workflow',
            'current_step_id', s->>'id',
            'current_step_label', v_step_label,
            'current_step_type', 'remove_from_workflow',
            'next_at', NULL,
            'visits', visits,
            'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
              jsonb_build_object(
                'id', s->>'id',
                'step', s->>'id',
                'type', 'remove_from_workflow',
                'label', v_step_label,
                'status', 'removed',
                'result', 'Removed from current workflow',
                'details', jsonb_build_object('scope', 'current'),
                'at', now()
              )
            )
          );
          EXIT;
        END IF;

      ELSIF s->>'type' = 'exit' THEN
        d := d || jsonb_build_object(
          'status', 'completed',
          'reason', 'Exited workflow',
          'current_step_id', s->>'id',
          'current_step_label', v_step_label,
          'current_step_type', 'exit',
          'next_at', NULL,
          'visits', visits,
          'history', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object(
              'id', s->>'id',
              'step', s->>'id',
              'type', 'exit',
              'label', v_step_label,
              'status', 'finished',
              'result', 'Exited workflow',
              'at', now()
            )
          )
        );
        EXIT;
      END IF;

      d := jsonb_set(
        d,
        '{history}',
        COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object(
            'id', s->>'id',
            'step', s->>'id',
            'type', s->>'type',
            'label', v_step_label,
            'status', v_step_status,
            'result', COALESCE(result, 'Executed'),
            'at', now()
          )
          || CASE WHEN v_step_branch IS NOT NULL THEN jsonb_build_object('branch_name', v_step_branch) ELSE '{}'::jsonb END
          || CASE WHEN v_step_details <> '{}'::jsonb THEN jsonb_build_object('details', v_step_details) ELSE '{}'::jsonb END
        ),
        true
      );

      cursor := public.crm_workflow_resolve_next_cursor(steps, cursor, target, v_is_fork);
      next_step := steps->cursor;
      d := d || jsonb_build_object(
        'cursor', cursor,
        'visits', visits,
        'current_step_id', COALESCE(next_step->>'id', s->>'id'),
        'current_step_label', CASE
          WHEN next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(next_step->>'label', '')), ''), public.crm_workflow_step_default_label(next_step->>'type'))
          ELSE v_step_label
        END,
        'current_step_type', COALESCE(next_step->>'type', s->>'type')
      );
    END LOOP;

    UPDATE public.crm_suite_records SET data = d, updated_at = now() WHERE id = r.id;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_workflow_finish_sms(
  p_run_id uuid,
  p_ok boolean,
  p_reason text DEFAULT NULL,
  p_rendered_body text DEFAULT NULL,
  p_attempt_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_suite_records%ROWTYPE;
  d jsonb;
  steps jsonb;
  s jsonb;
  next_step jsonb;
  v_step_id text;
  v_cursor int;
  next_cursor int;
  v_step_label text;
BEGIN
  SELECT * INTO r FROM public.crm_suite_records WHERE id = p_run_id AND kind = 'run' FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Workflow run not found'; END IF;
  d := r.data;
  steps := COALESCE(d->'snapshot'->'published_steps', d->'snapshot'->'steps', '[]'::jsonb);
  v_step_id := NULLIF(trim(COALESCE(d->'pending_sms'->>'step_id', '')), '');
  IF v_step_id IS NOT NULL THEN
    SELECT ordinality::int - 1, value INTO v_cursor, s
    FROM jsonb_array_elements(steps) WITH ORDINALITY
    WHERE value->>'id' = v_step_id
    LIMIT 1;
  END IF;
  IF s IS NULL THEN
    v_cursor := COALESCE((d->'pending_sms'->>'cursor')::int, (d->>'cursor')::int, 0);
    s := steps->v_cursor;
  END IF;

  v_step_label := COALESCE(
    NULLIF(trim(COALESCE(d->'pending_sms'->>'step_label', '')), ''),
    NULLIF(trim(COALESCE(s->>'label', '')), ''),
    'Send SMS'
  );

  next_cursor := public.crm_workflow_resolve_next_cursor(steps, v_cursor, NULL, false);
  next_step := steps->next_cursor;

  IF p_ok THEN
    d := (d - 'pending_sms' - 'claimed_by' - 'claimed_at') || jsonb_build_object(
      'status', 'active',
      'cursor', next_cursor,
      'current_step_id', COALESCE(next_step->>'id', s->>'id'),
      'current_step_label', CASE
        WHEN next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(next_step->>'label', '')), ''), public.crm_workflow_step_default_label(next_step->>'type'))
        ELSE v_step_label
      END,
      'current_step_type', COALESCE(next_step->>'type', 'sms'),
      'next_at', now(),
      'next_run_at', now(),
      'reason', COALESCE(p_reason, 'SMS sent')
    );
    d := jsonb_set(d, '{history}', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'step', COALESCE(s->>'id', ''),
        'id', COALESCE(s->>'id', ''),
        'type', 'sms',
        'label', v_step_label,
        'status', 'executed',
        'attempt_id', p_attempt_id,
        'rendered_body', p_rendered_body,
        'result', COALESCE(p_reason, 'SMS dispatched'),
        'details', jsonb_build_object(
          'rendered_body', p_rendered_body,
          'attempt_id', p_attempt_id
        ),
        'at', now()
      )
    ));
  ELSE
    d := (d - 'pending_sms' - 'claimed_by' - 'claimed_at') || jsonb_build_object(
      'status', 'active',
      'cursor', next_cursor,
      'current_step_id', COALESCE(next_step->>'id', s->>'id'),
      'current_step_label', CASE
        WHEN next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(next_step->>'label', '')), ''), public.crm_workflow_step_default_label(next_step->>'type'))
        ELSE v_step_label
      END,
      'current_step_type', COALESCE(next_step->>'type', 'sms'),
      'next_at', now(),
      'next_run_at', now(),
      'reason', COALESCE(p_reason, 'SMS skipped')
    );
    d := jsonb_set(d, '{history}', COALESCE(d->'history', '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'step', COALESCE(s->>'id', ''),
        'id', COALESCE(s->>'id', ''),
        'type', 'sms',
        'label', v_step_label,
        'status', 'skipped',
        'result', 'SMS skipped: ' || COALESCE(p_reason, 'Facility SMS unavailable'),
        'details', jsonb_build_object(
          'skip_reason', COALESCE(p_reason, 'Facility SMS unavailable'),
          'rendered_body', p_rendered_body,
          'attempt_id', p_attempt_id
        ),
        'at', now()
      )
    ));
    INSERT INTO public.crm_suite_records(tenant_id, location_id, kind, external_key, data)
    VALUES (
      r.tenant_id,
      r.location_id,
      'audit',
      'sms_skipped:' || r.id || ':' || v_cursor || ':' || extract(epoch from now())::bigint,
      jsonb_build_object(
        'kind', 'workflow_sms_skipped',
        'workflow_id', d->>'workflow_id',
        'run_id', r.id,
        'thread_id', d->>'thread_id',
        'step_id', COALESCE(s->>'id', ''),
        'reason', COALESCE(p_reason, 'Facility SMS unavailable')
      )
    ) ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.crm_suite_records SET data = d, updated_at = now() WHERE id = r.id;
  PERFORM public.crm_suite_advance(r.location_id);
  RETURN jsonb_build_object('run_id', r.id, 'status', d->>'status');
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_workflow_finish_email(
  p_run_id uuid,
  p_ok boolean,
  p_reason text DEFAULT NULL,
  p_rendered_subject text DEFAULT NULL,
  p_rendered_body text DEFAULT NULL,
  p_attempt_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_suite_records%ROWTYPE;
  v_cursor integer;
  v_step_id text;
  v_step_label text;
  v_steps jsonb;
  v_step jsonb;
  v_next_step jsonb;
  v_next_cursor integer;
  v_next_status text;
  v_next_data jsonb;
BEGIN
  SELECT * INTO r FROM public.crm_suite_records WHERE id = p_run_id AND kind = 'run' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"missing":true}'::jsonb; END IF;
  IF r.data->>'status' IS DISTINCT FROM 'pending_email' THEN
    RETURN jsonb_build_object('preserved', true, 'status', r.data->>'status');
  END IF;

  v_steps := COALESCE(r.data->'snapshot'->'published_steps', r.data->'snapshot'->'steps', '[]'::jsonb);
  v_step_id := NULLIF(trim(COALESCE(r.data->'pending_email'->>'step_id', '')), '');
  IF v_step_id IS NOT NULL THEN
    SELECT ordinality::int - 1, value INTO v_cursor, v_step
    FROM jsonb_array_elements(v_steps) WITH ORDINALITY
    WHERE value->>'id' = v_step_id
    LIMIT 1;
  END IF;
  IF v_step IS NULL THEN
    v_cursor := COALESCE((r.data->'pending_email'->>'cursor')::int, (r.data->>'cursor')::int, 0);
    v_step := v_steps->v_cursor;
    v_step_id := COALESCE(v_step_id, v_step->>'id');
  END IF;

  v_step_label := COALESCE(
    NULLIF(trim(COALESCE(r.data->'pending_email'->>'step_label', '')), ''),
    NULLIF(trim(COALESCE(v_step->>'label', '')), ''),
    'Send Email'
  );

  v_next_cursor := public.crm_workflow_resolve_next_cursor(v_steps, v_cursor, NULL, false);
  v_next_status := CASE WHEN v_next_cursor >= jsonb_array_length(v_steps) THEN 'completed' ELSE 'active' END;
  v_next_step := v_steps->v_next_cursor;

  v_next_data := (r.data - 'pending_email') || jsonb_build_object(
    'status', v_next_status,
    'cursor', v_next_cursor,
    'current_step_id', COALESCE(v_next_step->>'id', v_step_id),
    'current_step_label', CASE
      WHEN v_next_step IS NOT NULL THEN COALESCE(NULLIF(trim(COALESCE(v_next_step->>'label', '')), ''), public.crm_workflow_step_default_label(v_next_step->>'type'))
      ELSE v_step_label
    END,
    'current_step_type', COALESCE(v_next_step->>'type', 'email'),
    'next_at', CASE WHEN v_next_status = 'completed' THEN NULL ELSE now() END,
    'next_run_at', CASE WHEN v_next_status = 'completed' THEN NULL ELSE now() END,
    'reason', CASE WHEN p_ok THEN COALESCE(p_reason, 'Workflow email dispatched') ELSE 'Email skipped: ' || COALESCE(left(p_reason, 240), 'Email provider unavailable') END,
    'history', COALESCE(r.data->'history', '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'id', v_step_id,
        'step', v_step_id,
        'type', 'email',
        'label', v_step_label,
        'status', CASE WHEN p_ok THEN 'executed' ELSE 'skipped' END,
        'result', CASE WHEN p_ok THEN COALESCE(p_reason, 'Workflow email dispatched') ELSE 'Email skipped: ' || COALESCE(left(p_reason, 240), 'Email provider unavailable') END,
        'rendered_subject', p_rendered_subject,
        'rendered_body', p_rendered_body,
        'attempt_id', p_attempt_id,
        'details', jsonb_build_object(
          'rendered_subject', p_rendered_subject,
          'rendered_body', p_rendered_body,
          'attempt_id', p_attempt_id,
          'skip_reason', CASE WHEN p_ok THEN NULL ELSE COALESCE(left(p_reason, 240), 'Email provider unavailable') END
        ),
        'at', now()
      )
    )
  );

  UPDATE public.crm_suite_records SET data = v_next_data, updated_at = now() WHERE id = r.id;
  IF v_next_status = 'active' THEN
    PERFORM public.crm_suite_advance(r.location_id);
  END IF;
  RETURN jsonb_build_object('run_id', r.id, 'status', v_next_data->>'status');
END;
$$;

REVOKE ALL ON FUNCTION public.crm_appointment_timezone(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_appointment_timezone(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.crm_workflow_appointment_wait_plan(uuid, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_workflow_appointment_wait_plan(uuid, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.crm_workflow_resync_appointment_waits() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_emit_appointment_status_for_booking(public.bookings, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_booking_emit_appointment_status_on_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_run_attach_appointment_context() FROM PUBLIC;

COMMIT;
