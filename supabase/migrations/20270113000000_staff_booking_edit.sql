-- Staff edit of an existing booking, plus the free-cage list the GM app shows.
--
-- Direct UPDATE on bookings is revoked from signed-in users
-- (20261120000026), so edits go through this checked function. Every existing
-- booking trigger still runs (capacity, cage, coach, lead buffers).
--
-- Credits: one booking costs one credit whatever its type, and weekly usage is
-- counted in the week the booking was made. An edit therefore moves no credit;
-- it only re-checks that the paying membership still covers the new date.
BEGIN;

CREATE OR REPLACE FUNCTION public.update_staff_booking(
  p_booking_id uuid, p_location_id uuid, p_session_type_id uuid,
  p_scheduled_start timestamptz, p_scheduled_end timestamptz,
  p_coach_id uuid DEFAULT NULL, p_cage_number text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  b public.bookings%ROWTYPE;
  t public.session_types%ROWTYPE;
  m public.memberships%ROWTYPE;
  v_debit uuid;
  v_day date;
BEGIN
  IF auth.uid() IS NULL
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false)
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO b FROM public.bookings
    WHERE id=p_booking_id AND tenant_id=v_tenant AND location_id=p_location_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'booking_not_found'; END IF;

  -- Only plain staff/member bookings. Camp, lead-calendar and bring-a-friend
  -- bookings have their own records that must move with them.
  IF b.status IS DISTINCT FROM 'confirmed' OR b.attended_at IS NOT NULL OR b.kid_id IS NULL
    OR b.is_guest OR b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id=b.id)
    OR EXISTS (SELECT 1 FROM public.bookings g WHERE g.tenant_id=v_tenant AND g.kid_id=b.kid_id
      AND g.is_guest AND g.scheduled_start=b.scheduled_start AND g.session_type_id=b.session_type_id
      AND g.status NOT IN ('cancelled','no_show'))
  THEN RAISE EXCEPTION 'booking_not_editable'; END IF;

  -- A retry of an already saved edit is a no-op.
  IF ROW(b.session_type_id,b.scheduled_start,b.scheduled_end,b.coach_id,b.cage_number)
    IS NOT DISTINCT FROM ROW(p_session_type_id,p_scheduled_start,p_scheduled_end,p_coach_id,p_cage_number)
  THEN RETURN to_jsonb(b); END IF;

  IF b.scheduled_start<=now() THEN RAISE EXCEPTION 'booking_already_started'; END IF;

  SELECT * INTO t FROM public.session_types
    WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND OR t.type_category NOT IN ('private','cage','group')
  THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start) OR p_scheduled_start<now()
    OR p_scheduled_end IS DISTINCT FROM p_scheduled_start + make_interval(mins=>t.duration_minutes)
  THEN RAISE EXCEPTION 'invalid_booking_dates_or_duration'; END IF;

  -- guard_camp_booking only checks inserts, so repeat its rule for edits.
  IF t.type_category='group' AND (t.name ~* '\m(camp|clinic)\M' OR EXISTS (
      SELECT 1 FROM public.camp_events c JOIN public.camp_event_days d ON d.event_id=c.id
      WHERE c.session_type_id=t.id AND c.tenant_id=v_tenant AND c.location_id=p_location_id
        AND c.status<>'archived' AND d.starts_at<p_scheduled_end AND d.ends_at>p_scheduled_start))
  THEN RAISE EXCEPTION 'camp_or_clinic_event_workflow_required'; END IF;

  -- The membership that paid (or, with no recorded debit, any of the athlete's)
  -- must be usable on the new date. Credits are not re-counted.
  SELECT membership_id INTO v_debit FROM public.booking_credit_debits
    WHERE booking_id=b.id AND restored_at IS NULL;
  v_day := (p_scheduled_start AT TIME ZONE 'America/Chicago')::date;
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships x
    WHERE x.kid_id=b.kid_id AND x.tenant_id=v_tenant AND (v_debit IS NULL OR x.id=v_debit)
      AND x.status='active'
      AND NOT (x.pause_start IS NOT NULL AND v_day>=x.pause_start AND (x.pause_end IS NULL OR v_day<=x.pause_end))
      AND (x.cancel_effective_at IS NULL OR p_scheduled_start<x.cancel_effective_at)
      AND (x.expires_at IS NULL OR (x.expires_at>now() AND p_scheduled_start<=x.expires_at))
  ) THEN
    SELECT * INTO m FROM public.memberships x
      WHERE x.kid_id=b.kid_id AND x.tenant_id=v_tenant AND (v_debit IS NULL OR x.id=v_debit)
      ORDER BY (x.status='active') DESC, x.started_at DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'no_active_membership'; END IF;
    IF m.status='payment_overdue' THEN RAISE EXCEPTION 'membership_payment_overdue'; END IF;
    IF m.status='paused' OR (m.pause_start IS NOT NULL AND v_day>=m.pause_start
      AND (m.pause_end IS NULL OR v_day<=m.pause_end)) THEN RAISE EXCEPTION 'membership_paused'; END IF;
    IF m.status='cancelled' OR (m.cancel_effective_at IS NOT NULL AND p_scheduled_start>=m.cancel_effective_at)
    THEN RAISE EXCEPTION 'membership_cancelled'; END IF;
    IF m.expires_at IS NOT NULL AND m.expires_at<=now() THEN RAISE EXCEPTION 'pack_expired'; END IF;
    IF m.expires_at IS NOT NULL AND p_scheduled_start>m.expires_at
    THEN RAISE EXCEPTION 'booking_past_pack_expiration'; END IF;
    RAISE EXCEPTION 'no_active_membership';
  END IF;

  UPDATE public.bookings SET session_type_id=p_session_type_id,
      scheduled_start=p_scheduled_start, scheduled_end=p_scheduled_end,
      coach_id=p_coach_id, cage_number=p_cage_number
    WHERE id=b.id RETURNING * INTO b;
  RETURN to_jsonb(b);
END;
$$;
REVOKE ALL ON FUNCTION public.update_staff_booking(uuid,uuid,uuid,timestamptz,timestamptz,uuid,text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_staff_booking(uuid,uuid,uuid,timestamptz,timestamptz,uuid,text)
  TO authenticated;

-- Cages staff can actually assign for this session and time. Uses the same
-- availability helper as booking writes (bookings, camp holds, lead buffers).
CREATE OR REPLACE FUNCTION public.staff_free_cages(
  p_location_id uuid, p_session_type_id uuid,
  p_scheduled_start timestamptz, p_scheduled_end timestamptz,
  p_exclude_booking uuid DEFAULT NULL
) RETURNS SETOF text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid; v_category text;
BEGIN
  IF auth.uid() IS NULL
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false)
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  SELECT type_category INTO v_category FROM public.session_types
    WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT r.cage_number FROM public.scheduling_resources r
    WHERE r.tenant_id=v_tenant AND r.location_id=p_location_id AND r.is_active
      AND (r.purpose='both' OR r.purpose=CASE WHEN v_category='cage' THEN 'rental' ELSE 'instruction' END)
      AND public.is_scheduling_resource_free(v_tenant,p_location_id,r.cage_number,
        p_scheduled_start,p_scheduled_end,p_exclude_booking,NULL)
    ORDER BY r.cage_number;
END;
$$;
REVOKE ALL ON FUNCTION public.staff_free_cages(uuid,uuid,timestamptz,timestamptz,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_free_cages(uuid,uuid,timestamptz,timestamptz,uuid) TO authenticated;

COMMIT;
