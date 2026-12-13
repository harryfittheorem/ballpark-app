-- =============================================================================
-- Booking Waitlist — 2-Spot Cap & Hitting Lesson / Cage Rental Support
-- =============================================================================
-- 1. Update get_day_slot_availability to return waitlist_capacity (2) and
--    enforce caller tenant isolation when invoked with an authenticated JWT.
-- 2. Update join_waitlist to:
--    - Allow waitlisting on full Hitting Lesson (private / group) and Cage
--      Rental (cage) slots.
--    - Atomically enforce a maximum of 2 active (waiting | notified) entries
--      per time slot via a transaction-scoped advisory lock.
--    - Return a clear `waitlist_full` error (ERRCODE P0005) when both spots
--      are taken.
-- =============================================================================

BEGIN;

-- ── 1. get_day_slot_availability ──────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.get_day_slot_availability(uuid, uuid, timestamptz, timestamptz);

CREATE FUNCTION public.get_day_slot_availability(
  p_tenant_id       uuid,
  p_session_type_id uuid,
  p_start           timestamptz,
  p_end             timestamptz
)
RETURNS TABLE(
  session_slot_key  text,
  confirmed_count   bigint,
  waitlist_count    bigint,
  capacity          int,
  waitlist_capacity int
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_capacity   int;
  v_jwt_tenant text := auth.jwt() ->> 'tenant_id';
BEGIN
  IF v_jwt_tenant IS NOT NULL AND v_jwt_tenant::uuid <> p_tenant_id THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT st.capacity INTO v_capacity
  FROM public.session_types st
  WHERE st.id = p_session_type_id
    AND st.tenant_id = p_tenant_id
    AND st.is_active = true;

  IF v_capacity IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH confirmed AS (
    SELECT
      b.coach_id::text || '_' || to_char(b.scheduled_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS slot_key,
      COUNT(*) AS cnt
    FROM public.bookings b
    WHERE
      b.tenant_id = p_tenant_id
      AND b.session_type_id = p_session_type_id
      AND b.coach_id IS NOT NULL
      AND b.scheduled_start >= p_start
      AND b.scheduled_start < p_end
      AND b.status NOT IN ('cancelled', 'no_show')
    GROUP BY b.coach_id, b.scheduled_start
  ),
  waitlisted AS (
    SELECT
      w.session_slot_key AS slot_key,
      COUNT(*) AS cnt
    FROM public.booking_waitlist w
    WHERE
      w.tenant_id = p_tenant_id
      AND w.session_type_id = p_session_type_id
      AND w.scheduled_start >= p_start
      AND w.scheduled_start < p_end
      AND w.status IN ('waiting', 'notified')
    GROUP BY w.session_slot_key
  )
  SELECT
    COALESCE(c.slot_key, wl.slot_key) AS session_slot_key,
    COALESCE(c.cnt, 0)                AS confirmed_count,
    COALESCE(wl.cnt, 0)               AS waitlist_count,
    v_capacity                        AS capacity,
    2                                 AS waitlist_capacity
  FROM confirmed c
  FULL OUTER JOIN waitlisted wl ON wl.slot_key = c.slot_key;
END;
$$;

REVOKE ALL ON FUNCTION public.get_day_slot_availability(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_day_slot_availability(uuid, uuid, timestamptz, timestamptz) TO authenticated;


-- ── 2. join_waitlist ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.join_waitlist(
  p_session_slot_key  text,
  p_coach_id          uuid,
  p_session_type_id   uuid,
  p_location_id       uuid,
  p_scheduled_start   timestamptz,
  p_scheduled_end     timestamptz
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

  -- Resolve first kid
  SELECT k.* INTO v_kid
  FROM public.kids k
  WHERE k.family_id = v_family.id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_kid' USING ERRCODE = 'P0001';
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

REVOKE ALL ON FUNCTION public.join_waitlist(text, uuid, uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_waitlist(text, uuid, uuid, uuid, timestamptz, timestamptz) TO authenticated;

-- ── 3. leave_waitlist (keep position re-numbering scoped to session_type_id) ─

CREATE OR REPLACE FUNCTION public.leave_waitlist(p_waitlist_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entry     public.booking_waitlist;
  v_family_id uuid;
BEGIN
  SELECT f.id INTO v_family_id
  FROM public.families f
  WHERE f.parent_user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_family' USING ERRCODE = 'P0001';
  END IF;

  SELECT bw.* INTO v_entry
  FROM public.booking_waitlist bw
  WHERE bw.id = p_waitlist_id
    AND bw.family_id = v_family_id
    AND bw.status IN ('waiting', 'notified')
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found_or_not_yours' USING ERRCODE = 'P0004';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'waitlist:' || v_entry.tenant_id::text || ':' || v_entry.session_type_id::text || ':' || v_entry.session_slot_key,
      0
    )
  );

  UPDATE public.booking_waitlist
  SET status = 'cancelled', updated_at = now()
  WHERE id = p_waitlist_id;

  WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (ORDER BY created_at ASC) AS new_pos
    FROM public.booking_waitlist
    WHERE session_slot_key = v_entry.session_slot_key
      AND session_type_id = v_entry.session_type_id
      AND tenant_id = v_entry.tenant_id
      AND status IN ('waiting', 'notified')
  )
  UPDATE public.booking_waitlist bw
  SET position = r.new_pos, updated_at = now()
  FROM ranked r
  WHERE bw.id = r.id;
END;
$$;

REVOKE ALL ON FUNCTION public.leave_waitlist(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_waitlist(uuid) TO authenticated;

COMMIT;
