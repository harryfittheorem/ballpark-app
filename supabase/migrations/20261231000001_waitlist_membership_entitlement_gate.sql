-- =============================================================================
-- Task #883: Enforce Membership Entitlement on Waitlist Join & Claim
-- =============================================================================
-- 1. Updates join_waitlist to accept an optional p_kid_id (default NULL for
--    backwards compatibility) and run evaluate_booking_entitlement_internal
--    for the selected athlete and target slot time before queueing.
-- 2. Updates claim_waitlist_spot to run evaluate_booking_entitlement_internal
--    with row lock (p_lock => true), reject any non-active / paused / cancelled
--    / overdue / pending / expired / zero-credit membership, and atomically
--    deduct 1 session credit (recording booking_credit_debits) when creating
--    the confirmed booking.
-- =============================================================================

BEGIN;

-- ── 1. join_waitlist ──────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.join_waitlist(text, uuid, uuid, uuid, timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.join_waitlist(
  p_session_slot_key  text,
  p_coach_id          uuid,
  p_session_type_id   uuid,
  p_location_id       uuid,
  p_scheduled_start   timestamptz,
  p_scheduled_end     timestamptz,
  p_kid_id            uuid DEFAULT NULL
)
RETURNS public.booking_waitlist
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_family       public.families;
  v_kid          public.kids;
  v_tenant_id    uuid;
  v_st           public.session_types;
  v_eval         jsonb;
  v_active_count int;
  v_next_pos     int;
  v_existing     public.booking_waitlist;
  v_new          public.booking_waitlist;
BEGIN
  -- Resolve caller's family
  SELECT f.* INTO v_family
  FROM public.families f
  WHERE f.parent_user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_family' USING ERRCODE = 'P0001';
  END IF;

  -- Resolve target athlete (explicit p_kid_id if provided, else first kid)
  IF p_kid_id IS NOT NULL THEN
    SELECT k.* INTO v_kid
    FROM public.kids k
    WHERE k.id = p_kid_id
      AND k.family_id = v_family.id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT k.* INTO v_kid
    FROM public.kids k
    WHERE k.family_id = v_family.id
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'no_kid' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_tenant_id := v_family.tenant_id;

  -- Validate session type belongs to tenant, is active, and is a lesson or cage rental
  SELECT st.* INTO v_st
  FROM public.session_types st
  WHERE st.id = p_session_type_id
    AND st.tenant_id = v_tenant_id
    AND st.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'session_type_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_st.type_category NOT IN ('private', 'group', 'cage') THEN
    RAISE EXCEPTION 'waitlist_not_available_for_session_type' USING ERRCODE = 'P0003';
  END IF;

  -- Verify coach and location belong to this tenant
  IF NOT EXISTS (
    SELECT 1 FROM public.coaches WHERE id = p_coach_id AND tenant_id = v_tenant_id
  ) THEN
    RAISE EXCEPTION 'invalid_coach' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.locations WHERE id = p_location_id AND tenant_id = v_tenant_id
  ) THEN
    RAISE EXCEPTION 'invalid_location' USING ERRCODE = 'P0002';
  END IF;

  -- Enforce active membership entitlement for this athlete and target slot time
  v_eval := public.evaluate_booking_entitlement_internal(
    v_kid.id, v_tenant_id, p_scheduled_start, 1, false
  );

  IF NOT COALESCE((v_eval ->> 'eligible')::boolean, false) THEN
    RAISE EXCEPTION '%', COALESCE(v_eval ->> 'reason', 'no_active_membership')
      USING ERRCODE = 'P0001';
  END IF;

  -- Serialize concurrent waitlist joins for this tenant + session type + slot
  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'waitlist:' || v_tenant_id::text || ':' || p_session_type_id::text || ':' || p_session_slot_key,
      0
    )
  );

  -- Idempotency: return existing active entry for this family + session type + slot
  SELECT bw.* INTO v_existing
  FROM public.booking_waitlist bw
  WHERE bw.tenant_id = v_tenant_id
    AND bw.session_type_id = p_session_type_id
    AND bw.session_slot_key = p_session_slot_key
    AND bw.family_id = v_family.id
    AND bw.status IN ('waiting', 'notified');

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  -- Enforce atomic maximum of 2 active waitlist entries per session type + time slot
  SELECT COUNT(*) INTO v_active_count
  FROM public.booking_waitlist bw
  WHERE bw.tenant_id = v_tenant_id
    AND bw.session_type_id = p_session_type_id
    AND bw.session_slot_key = p_session_slot_key
    AND bw.status IN ('waiting', 'notified');

  IF v_active_count >= 2 THEN
    RAISE EXCEPTION 'waitlist_full'
      USING ERRCODE = 'P0005',
            DETAIL = 'This time slot waitlist is full (maximum 2 spots).';
  END IF;

  -- Normalize existing active entry position if an earlier entry expired without renumbering
  IF v_active_count = 1 THEN
    UPDATE public.booking_waitlist
    SET position = 1, updated_at = now()
    WHERE tenant_id = v_tenant_id
      AND session_type_id = p_session_type_id
      AND session_slot_key = p_session_slot_key
      AND status IN ('waiting', 'notified')
      AND position <> 1;
  END IF;

  v_next_pos := v_active_count + 1;

  INSERT INTO public.booking_waitlist (
    tenant_id, session_slot_key, kid_id, family_id, coach_id,
    session_type_id, location_id, scheduled_start, scheduled_end,
    position, status
  ) VALUES (
    v_tenant_id, p_session_slot_key, v_kid.id, v_family.id, p_coach_id,
    p_session_type_id, p_location_id, p_scheduled_start, p_scheduled_end,
    v_next_pos, 'waiting'
  )
  RETURNING * INTO v_new;

  RETURN v_new;
END;
$$;

REVOKE ALL ON FUNCTION public.join_waitlist(text, uuid, uuid, uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_waitlist(text, uuid, uuid, uuid, timestamptz, timestamptz, uuid) TO authenticated;


-- ── 2. claim_waitlist_spot ────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.claim_waitlist_spot(p_waitlist_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entry           public.booking_waitlist;
  v_family          public.families;
  v_booking         public.bookings;
  v_eval            jsonb;
  v_membership_id   uuid;
  v_m               public.memberships%ROWTYPE;
  v_week_monday     date := date_trunc('week', current_date)::date;
  v_weekly_used     integer;
  v_new_weekly_used integer;
BEGIN
  -- Resolve caller's family
  SELECT f.* INTO v_family
  FROM public.families f
  WHERE f.parent_user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_family' USING ERRCODE = 'P0001';
  END IF;

  -- Lock the waitlist entry
  SELECT bw.* INTO v_entry
  FROM public.booking_waitlist bw
  WHERE bw.id = p_waitlist_id
    AND bw.family_id = v_family.id
    AND bw.status = 'notified'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('code', 'NOT_FOUND');
  END IF;

  -- Check deadline
  IF v_entry.claim_deadline IS NOT NULL AND now() > v_entry.claim_deadline THEN
    UPDATE public.booking_waitlist
    SET status = 'expired', updated_at = now()
    WHERE id = p_waitlist_id;
    RETURN json_build_object('code', 'CLAIM_EXPIRED');
  END IF;

  -- Enforce active membership entitlement and lock membership row atomically
  v_eval := public.evaluate_booking_entitlement_internal(
    v_entry.kid_id, v_entry.tenant_id, v_entry.scheduled_start, 1, true
  );

  IF NOT COALESCE((v_eval ->> 'eligible')::boolean, false) THEN
    RAISE EXCEPTION '%', COALESCE(v_eval ->> 'reason', 'no_active_membership')
      USING ERRCODE = 'P0001';
  END IF;

  v_membership_id := (v_eval ->> 'membership_id')::uuid;
  SELECT * INTO v_m FROM public.memberships WHERE id = v_membership_id;

  -- Create the booking atomically
  INSERT INTO public.bookings (
    tenant_id, location_id, kid_id, coach_id, session_type_id,
    scheduled_start, scheduled_end, status
  ) VALUES (
    v_entry.tenant_id, v_entry.location_id, v_entry.kid_id,
    v_entry.coach_id, v_entry.session_type_id,
    v_entry.scheduled_start, v_entry.scheduled_end, 'confirmed'
  )
  RETURNING * INTO v_booking;

  -- Atomically deduct 1 session credit (OTC pack or EFT limited weekly allowance)
  IF v_m.plan_type = 'otc' AND v_m.sessions_remaining IS NOT NULL THEN
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 1,
           updated_at         = now()
    WHERE  id = v_membership_id;

    IF to_regclass('public.booking_credit_debits') IS NOT NULL THEN
      INSERT INTO public.booking_credit_debits(booking_id, membership_id)
      VALUES (v_booking.id, v_membership_id);
    END IF;
  ELSIF v_m.plan_type = 'eft' AND v_m.sessions_per_week IS NOT NULL THEN
    v_weekly_used := CASE
      WHEN v_m.weekly_period_start IS NULL OR v_m.weekly_period_start < v_week_monday THEN 0
      ELSE v_m.weekly_sessions_used
    END;
    v_new_weekly_used := v_weekly_used + 1;

    UPDATE public.memberships
    SET    weekly_sessions_used = v_new_weekly_used,
           weekly_period_start  = v_week_monday,
           updated_at           = now()
    WHERE  id = v_membership_id;

    IF to_regclass('public.booking_credit_debits') IS NOT NULL THEN
      INSERT INTO public.booking_credit_debits(booking_id, membership_id, weekly_period)
      VALUES (v_booking.id, v_membership_id, v_week_monday);
    END IF;
  END IF;

  -- Mark entry claimed
  UPDATE public.booking_waitlist
  SET status = 'claimed', updated_at = now()
  WHERE id = p_waitlist_id;

  RETURN json_build_object(
    'code', 'OK',
    'booking_id', v_booking.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_waitlist_spot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_waitlist_spot(uuid) TO authenticated;

COMMIT;
