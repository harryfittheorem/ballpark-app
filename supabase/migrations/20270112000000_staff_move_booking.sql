-- Move one athlete into another of today's sessions from the GM app's Who's
-- Here screen. Direct UPDATE on bookings is revoked from signed-in users
-- (20261120000026). The destination's time, type and coach are read from a
-- booking already in it, never from the client. Existing booking triggers
-- (coach, capacity, cage, camp, lead buffers) still run.
--
-- Unlike update_staff_booking this is allowed once a session has started. No
-- credit moves: one booking costs one credit whatever its type.
BEGIN;
CREATE OR REPLACE FUNCTION public.move_staff_booking(p_booking_id uuid, p_target_booking_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  b public.bookings%ROWTYPE;
  g public.bookings%ROWTYPE;
  t public.session_types%ROWTYPE;
  v_zone text;
  v_cage text;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id AND tenant_id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'booking_not_found'; END IF;
  IF NOT COALESCE(public.can_manage_booking_location(v_tenant,b.location_id),false)
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  SELECT * INTO g FROM public.bookings
    WHERE id=p_target_booking_id AND tenant_id=v_tenant AND location_id=b.location_id
      AND status IN ('confirmed','completed');
  IF NOT FOUND THEN RAISE EXCEPTION 'booking_not_found'; END IF;

  -- A retry of an already saved move is a no-op.
  IF ROW(b.session_type_id,b.scheduled_start,b.scheduled_end,b.coach_id)
    IS NOT DISTINCT FROM ROW(g.session_type_id,g.scheduled_start,g.scheduled_end,g.coach_id)
  THEN RETURN to_jsonb(b); END IF;

  IF b.attended_at IS NOT NULL THEN RAISE EXCEPTION 'undo_check_in_first'; END IF;
  -- Camp, lead-calendar and bring-a-friend bookings have their own records.
  IF b.status IS DISTINCT FROM 'confirmed' OR b.kid_id IS NULL OR b.is_guest
    OR b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id IN (b.id,g.id))
    OR EXISTS (SELECT 1 FROM public.bookings x WHERE x.tenant_id=v_tenant AND x.kid_id=b.kid_id
      AND x.is_guest AND x.scheduled_start=b.scheduled_start AND x.session_type_id=b.session_type_id
      AND x.status NOT IN ('cancelled','no_show'))
  THEN RAISE EXCEPTION 'booking_not_editable'; END IF;

  SELECT timezone INTO v_zone FROM public.locations WHERE id=b.location_id;
  v_zone := COALESCE(v_zone,'America/Chicago');
  IF (b.scheduled_start AT TIME ZONE v_zone)::date <> (g.scheduled_start AT TIME ZONE v_zone)::date
  THEN RAISE EXCEPTION 'move_same_day_only'; END IF;
  IF g.scheduled_end<=now() THEN RAISE EXCEPTION 'session_ended'; END IF;

  SELECT * INTO t FROM public.session_types WHERE id=g.session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND OR t.type_category NOT IN ('private','cage','group')
  THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  -- guard_camp_booking only checks inserts, so repeat its rule for moves.
  IF t.type_category='group' AND (t.name ~* '\m(camp|clinic)\M'
    OR EXISTS (SELECT 1 FROM public.camp_events c WHERE c.session_type_id=t.id AND c.tenant_id=v_tenant
      AND c.location_id=b.location_id AND c.status<>'archived'))
  THEN RAISE EXCEPTION 'camp_schedule_locked'; END IF;

  IF EXISTS (SELECT 1 FROM public.bookings x WHERE x.tenant_id=v_tenant AND x.kid_id=b.kid_id AND x.id<>b.id
    AND x.status NOT IN ('cancelled','no_show')
    AND x.scheduled_start<g.scheduled_end AND x.scheduled_end>g.scheduled_start)
  THEN RAISE EXCEPTION 'athlete_already_booked'; END IF;
  IF (SELECT count(*) FROM public.bookings x WHERE x.tenant_id=v_tenant AND x.location_id=b.location_id
    AND x.id<>b.id AND x.session_type_id=g.session_type_id AND x.scheduled_start=g.scheduled_start
    AND x.coach_id IS NOT DISTINCT FROM g.coach_id AND x.status NOT IN ('cancelled','no_show')) >= t.capacity
  THEN RAISE EXCEPTION 'session_full'; END IF;

  -- The paying membership must still be valid at the new time.
  IF EXISTS (SELECT 1 FROM public.booking_credit_debits d JOIN public.memberships m ON m.id=d.membership_id
    WHERE d.booking_id=b.id AND d.restored_at IS NULL
      AND (g.scheduled_start>m.expires_at OR g.scheduled_start>=m.cancel_effective_at))
  THEN RAISE EXCEPTION 'membership_ends_before_session'; END IF;

  -- Keep the athlete's cage when it suits and is free. A rental must have one.
  SELECT r.cage_number INTO v_cage FROM public.scheduling_resources r
    WHERE r.tenant_id=v_tenant AND r.location_id=b.location_id AND r.is_active
      AND (r.purpose='both' OR r.purpose=CASE WHEN t.type_category='cage' THEN 'rental' ELSE 'instruction' END)
      AND (r.cage_number=b.cage_number OR t.type_category='cage')
      AND public.is_scheduling_resource_free(v_tenant,b.location_id,r.cage_number,
        g.scheduled_start,g.scheduled_end,b.id,NULL)
    ORDER BY (r.cage_number=b.cage_number) DESC NULLS LAST, r.cage_number LIMIT 1;
  IF v_cage IS NULL AND t.type_category='cage' THEN RAISE EXCEPTION 'resource_not_available'; END IF;

  UPDATE public.bookings SET session_type_id=g.session_type_id, scheduled_start=g.scheduled_start,
      scheduled_end=g.scheduled_end, coach_id=g.coach_id, cage_number=v_cage
    WHERE id=b.id RETURNING * INTO b;
  RETURN to_jsonb(b);
END;
$$;
REVOKE ALL ON FUNCTION public.move_staff_booking(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_staff_booking(uuid,uuid) TO authenticated;
COMMIT;
