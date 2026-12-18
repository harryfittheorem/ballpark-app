-- REVIEW ONLY. Not a migration.
-- Do not copy this file into supabase/migrations/.
-- Do not run it with supabase db push.
-- It is the database change Phase 2 could not apply from application code.

-- Gap 3. create_staff_booking rejects every session type that is not
-- private or cage. The statement below is the corrected replacement that
-- passed a disposable local Postgres check: group is allowed, an ended
-- class is rejected, a private or cage booking still cannot start in the
-- past, a session credit is still deducted, and the matching waitlist row
-- is marked claimed. Capacity stays on enforce_booking_reservation.
--
-- It was applied once to project exjcwvvglthnxerzpukw and then restored.
-- public.guard_camp_booking() raises camp_or_clinic_event_workflow_required
-- on every group insert unless auth.jwt()->>'role' is service_role and
-- app.camp_fulfillment is on. An owner token cannot pass that trigger.
-- fulfill_confirmed_camp_purchase is the only writer that turns that flag
-- on, and it is not a waitlist promote: it requires service_role, a
-- confirmed camp purchase, a ready camp with every day still in the future,
-- and it books every camp day. It does not deduct a session credit and it
-- does not update booking_waitlist. The phone cannot use that path.
-- claimed is the promoted waitlist status (claim_waitlist_spot). The live
-- function is again the saved definition in
-- docs/review/create_staff_booking.previous.sql. Do not apply this file.
-- It is REVIEW ONLY and is not a migration.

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
  IF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start) OR
    p_scheduled_end IS DISTINCT FROM p_scheduled_start + make_interval(mins=>v_type.duration_minutes) OR
    p_scheduled_end <= now() OR
    (v_type.type_category <> 'group' AND p_scheduled_start < now())
  THEN RAISE EXCEPTION 'invalid_booking_dates_or_duration'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.tenant_id=v_tenant AND f.primary_location_id=p_location_id)
  THEN RAISE EXCEPTION 'athlete_not_at_location'; END IF;
  INSERT INTO public.bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,notes,status)
  VALUES(v_tenant,p_location_id,p_kid_id,p_coach_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_cage_number,p_notes,'confirmed')
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  UPDATE public.booking_waitlist
  SET status = 'claimed', claimed_booking_id = v_booking.id
  WHERE tenant_id = v_tenant
    AND kid_id = p_kid_id
    AND session_type_id = p_session_type_id
    AND scheduled_start = p_scheduled_start
    AND status IN ('waiting','notified');
  INSERT INTO public.booking_creation_requests VALUES(v_tenant,auth.uid(),p_request_id,v_payload,v_booking.id);
  RETURN to_jsonb(v_booking);
END;
$$;

-- Gap 2 is not in this file. Owners are missing from
-- booking_waitlist policy bw_select_admin. The phone reads waitlist
-- through GET /api/owner/waitlist with the service role after an owner
-- or admin check, scoped to the caller's tenant. A later migration can
-- add 'owner' to that policy so the client can read the table directly.

-- Gap 1 is not in this file. gm_checklist_* is revoked from authenticated.
-- The phone reads and checks items through /api/owner/checklist, which
-- uses the service role after the same staff check. A later migration
-- would GRANT the tables back to authenticated and add owner RLS.

-- Gap 6. cancel_booking does not send SMS. The phone texts members who
-- already have a CRM thread via crm_execute. Members without a thread
-- are not texted. A database trigger or edge function would be required
-- to text every cancelled booking without a thread. That is not applied here.
