-- Fix: every booking status change (cancel, check-in, no-show) for an athlete
-- without a lead appointment failed with "column t.updated_at does not exist".
-- crm_threads has no updated_at column; pick the newest thread by created_at,
-- the same correction made for crm_lead_execute_reservation.
-- Found by the Ask or jump / MCP acceptance run (cancel_booking, attendance).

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
      'status', lower(NEW.status),
      'previous_status', lower(COALESCE(OLD.status, '')),
      'is_guest', COALESCE(NEW.is_guest, false)
    )
  );

  RETURN NULL;
END;
$$;
