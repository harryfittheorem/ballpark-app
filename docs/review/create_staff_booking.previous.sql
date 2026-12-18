-- Saved from project exjcwvvglthnxerzpukw (ballpark-app) before the
-- group-class promote replacement. Restore with this statement only if
-- that replacement has to be undone. This is not a migration.

CREATE OR REPLACE FUNCTION public.create_staff_booking(p_kid_id uuid, p_location_id uuid, p_session_type_id uuid, p_scheduled_start timestamp with time zone, p_scheduled_end timestamp with time zone, p_coach_id uuid DEFAULT NULL::uuid, p_cage_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  IF NOT FOUND OR v_type.type_category NOT IN ('private','cage') THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start) OR p_scheduled_start<now() OR
    p_scheduled_end IS DISTINCT FROM p_scheduled_start + make_interval(mins=>v_type.duration_minutes)
  THEN RAISE EXCEPTION 'invalid_booking_dates_or_duration'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.tenant_id=v_tenant AND f.primary_location_id=p_location_id)
  THEN RAISE EXCEPTION 'athlete_not_at_location'; END IF;
  -- Reuse the established entitlement check/deduction in the SAME transaction.
  -- Any capacity/resource failure rolls back the deduction.
  INSERT INTO public.bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,notes,status)
  VALUES(v_tenant,p_location_id,p_kid_id,p_coach_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_cage_number,p_notes,'confirmed')
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  INSERT INTO public.booking_creation_requests VALUES(v_tenant,auth.uid(),p_request_id,v_payload,v_booking.id);
  RETURN to_jsonb(v_booking);
END;
$function$
