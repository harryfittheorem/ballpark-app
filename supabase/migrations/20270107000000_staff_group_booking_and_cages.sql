-- Staff Book a session on the owner phone can create a group-class booking
-- for a member. Camp events stay on the camp fulfillment workflow.
-- Cage rentals still require a cage_number; the phone now sends one.

CREATE OR REPLACE FUNCTION public.guard_camp_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_category text;
  v_role text := COALESCE(auth.jwt()->>'app_role', '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT type_category INTO v_category FROM public.session_types WHERE id = NEW.session_type_id;
    IF v_category = 'group'
      AND (auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
        OR COALESCE(current_setting('app.camp_fulfillment', true), '') <> 'on')
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_waitlist_promote_permit p
        WHERE p.txid = txid_current()
          AND p.tenant_id = NEW.tenant_id
          AND p.kid_id = NEW.kid_id
          AND p.session_type_id = NEW.session_type_id
          AND p.scheduled_start = NEW.scheduled_start
      )
      AND NOT (
        v_role IN ('owner', 'admin', 'super_admin')
        AND NOT EXISTS (
          SELECT 1 FROM public.camp_events c
          WHERE c.session_type_id = NEW.session_type_id
            AND c.tenant_id = NEW.tenant_id
        )
      ) THEN
      RAISE EXCEPTION 'camp_or_clinic_event_workflow_required';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id = OLD.id) THEN
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
      RAISE EXCEPTION 'camp_cancellation_policy_required';
    END IF;
    IF ROW(NEW.tenant_id, NEW.location_id, NEW.kid_id, NEW.session_type_id, NEW.coach_id, NEW.scheduled_start, NEW.scheduled_end, NEW.cage_number)
      IS DISTINCT FROM ROW(OLD.tenant_id, OLD.location_id, OLD.kid_id, OLD.session_type_id, OLD.coach_id, OLD.scheduled_start, OLD.scheduled_end, OLD.cage_number)
    THEN
      RAISE EXCEPTION 'camp_schedule_locked';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_staff_booking(
  p_kid_id uuid, p_location_id uuid, p_session_type_id uuid,
  p_scheduled_start timestamptz, p_scheduled_end timestamptz,
  p_coach_id uuid DEFAULT NULL, p_cage_number text DEFAULT NULL,
  p_notes text DEFAULT NULL, p_request_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_booking public.bookings%ROWTYPE;
  v_request public.booking_creation_requests%ROWTYPE;
  v_payload jsonb := jsonb_build_array(p_kid_id,p_location_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_coach_id,p_cage_number,p_notes);
  v_type public.session_types%ROWTYPE;
BEGIN
  IF NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false)
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_request FROM public.booking_creation_requests
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  IF FOUND THEN
    IF v_request.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    SELECT * INTO v_booking FROM public.bookings WHERE id=v_request.booking_id;
    RETURN to_jsonb(v_booking);
  END IF;
  SELECT * INTO v_type FROM public.session_types WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND OR v_type.type_category NOT IN ('private','cage','group') THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start) OR p_scheduled_start<now() OR
    p_scheduled_end IS DISTINCT FROM p_scheduled_start + make_interval(mins=>v_type.duration_minutes)
  THEN RAISE EXCEPTION 'invalid_booking_dates_or_duration'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.tenant_id=v_tenant AND f.primary_location_id=p_location_id)
  THEN RAISE EXCEPTION 'athlete_not_at_location'; END IF;
  INSERT INTO public.bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,notes,status)
  VALUES(v_tenant,p_location_id,p_kid_id,p_coach_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_cage_number,p_notes,'confirmed')
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  INSERT INTO public.booking_creation_requests VALUES(v_tenant,auth.uid(),p_request_id,v_payload,v_booking.id);
  RETURN to_jsonb(v_booking);
END;
$$;
