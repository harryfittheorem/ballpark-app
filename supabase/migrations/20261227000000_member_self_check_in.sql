-- =============================================================================
-- Ballpark — Member self check-in RPC (Task #828)
-- =============================================================================
-- Allows an authenticated parent to check their own athlete into an upcoming
-- booking within the arrival window: 30 minutes before scheduled_start through
-- 15 minutes after scheduled_start.
--
-- Security & invariants:
--   • Verifies auth.uid() is present and owns the booking's kid via families
--     (families.parent_user_id = auth.uid() AND families.tenant_id = b.tenant_id).
--   • Enforces tenant isolation when JWT carries tenant_id.
--   • Idempotent: if booking is already 'completed', returns the current row.
--   • Rejects cancelled, no_show, or other non-pending/confirmed statuses.
--   • Enforces arrival time window: [scheduled_start - 30 min, scheduled_start + 15 min].
--   • Sets app.booking_attendance = 'on' so guard_booking_mutations permits the
--     attendance transition, creates the sessions row if absent, and fires the
--     existing completion points trigger.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.member_self_check_in(p_booking_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id   uuid;
  v_tenant_id uuid;
  v_booking   public.bookings%ROWTYPE;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'P0001';
  END IF;

  -- Lock the booking row for update
  SELECT * INTO v_booking
    FROM public.bookings
   WHERE id = p_booking_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Tenant isolation (when tenant_id claim is present)
  v_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  IF v_tenant_id IS NOT NULL AND v_booking.tenant_id IS DISTINCT FROM v_tenant_id THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'P0001';
  END IF;

  -- Verify parent ownership of the athlete on this booking
  IF NOT EXISTS (
    SELECT 1
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
     WHERE k.id = v_booking.kid_id
       AND f.parent_user_id = v_user_id
       AND f.tenant_id = v_booking.tenant_id
  ) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'P0001';
  END IF;

  -- Idempotent: already checked in -> return current row without side effects
  IF v_booking.status = 'completed' THEN
    RETURN row_to_json(v_booking);
  END IF;

  -- Reject cancelled, no_show, or any status other than pending/confirmed
  IF v_booking.status NOT IN ('pending', 'confirmed') THEN
    RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = 'P0003';
  END IF;

  -- Enforce arrival time window: 30 minutes before start through 15 minutes after start
  IF now() < v_booking.scheduled_start - interval '30 minutes' THEN
    RAISE EXCEPTION 'CHECK_IN_TOO_EARLY' USING ERRCODE = 'P0006';
  END IF;

  IF now() > v_booking.scheduled_start + interval '15 minutes' THEN
    RAISE EXCEPTION 'CHECK_IN_WINDOW_CLOSED' USING ERRCODE = 'P0007';
  END IF;

  -- Record attendance via guard_booking_mutations flag
  PERFORM set_config('app.booking_attendance', 'on', true);

  UPDATE public.bookings
     SET status      = 'completed',
         attended_at = now()
   WHERE id = p_booking_id
  RETURNING * INTO v_booking;

  IF NOT EXISTS (
    SELECT 1 FROM public.sessions WHERE booking_id = p_booking_id
  ) THEN
    INSERT INTO public.sessions (
      tenant_id, kid_id, coach_id, booking_id,
      capture_source, started_at, ended_at
    ) VALUES (
      v_booking.tenant_id,
      v_booking.kid_id,
      COALESCE(v_booking.actual_coach_id, v_booking.coach_id),
      p_booking_id,
      'none',
      v_booking.scheduled_start,
      v_booking.scheduled_end
    );
  END IF;

  PERFORM set_config('app.booking_attendance', 'off', true);
  RETURN row_to_json(v_booking);
END;
$$;

ALTER FUNCTION public.member_self_check_in(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.member_self_check_in(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.member_self_check_in(uuid) TO authenticated;

COMMIT;
