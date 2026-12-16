-- =============================================================================
-- Task #827: Member Booking Entitlement Gate & Automatic Pack Credit Restore
-- =============================================================================
-- 1. Ensures memberships.expires_at exists for OTC session pack expiration.
-- 2. Adds internal entitlement evaluator + public check_booking_eligibility RPC.
-- 3. Tightens check_session_credits, deduct_session_credit,
--    deduct_session_credits, and book_session_with_friend_internal so paused
--    (including scheduled pause windows), cancelled, expired, payment_overdue,
--    pending_enrollment, zero-credit, or missing memberships raise specific
--    error codes instead of falling through as unlimited (-1).
-- 4. Wires cancel_booking_policy_internal to automatically restore 1 credit
--    when a future booking is cancelled outside the late-cancel window.
-- =============================================================================

BEGIN;

-- ── 1. Session pack expiration column (idempotent) ────────────────────────────
ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

COMMENT ON COLUMN public.memberships.expires_at IS
  'For OTC / session-pack memberships: timestamp after which unused sessions expire and bookings are blocked. NULL for non-expiring / EFT plans.';

-- ── 2. Internal entitlement evaluator ─────────────────────────────────────────
-- Single source of truth for booking eligibility across read-only UI checks
-- and atomic credit deduction RPCs.
CREATE OR REPLACE FUNCTION public.evaluate_booking_entitlement_internal(
  p_kid_id          uuid,
  p_tenant_id       uuid,
  p_scheduled_start timestamptz DEFAULT NULL,
  p_credits_needed  integer     DEFAULT 1,
  p_lock            boolean     DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now             timestamptz := now();
  v_target_time     timestamptz := COALESCE(p_scheduled_start, v_now);
  v_target_date     date        := (v_target_time AT TIME ZONE 'America/Chicago')::date;
  v_week_monday     date        := date_trunc('week', current_date)::date;
  v_m               public.memberships%ROWTYPE;
  v_weekly_used     integer;
  v_weekly_rem      integer;
  v_reason          text;
  v_display_status  text;
BEGIN
  IF p_credits_needed IS NULL OR p_credits_needed < 1 THEN
    p_credits_needed := 1;
  END IF;

  -- ── A. Try eligible active OTC pack first (most recent started_at) ─────────
  IF p_lock THEN
    SELECT *
    INTO   v_m
    FROM   public.memberships
    WHERE  kid_id    = p_kid_id
      AND  tenant_id = p_tenant_id
      AND  plan_type = 'otc'
      AND  status    = 'active'
      AND  NOT (
        pause_start IS NOT NULL
        AND v_target_date >= pause_start
        AND (pause_end IS NULL OR v_target_date <= pause_end)
      )
      AND  (cancel_effective_at IS NULL OR v_target_time < cancel_effective_at)
      AND  (expires_at IS NULL OR (expires_at > v_now AND v_target_time <= expires_at))
      AND  (sessions_remaining IS NULL OR sessions_remaining >= p_credits_needed)
    ORDER BY started_at DESC, created_at DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT *
    INTO   v_m
    FROM   public.memberships
    WHERE  kid_id    = p_kid_id
      AND  tenant_id = p_tenant_id
      AND  plan_type = 'otc'
      AND  status    = 'active'
      AND  NOT (
        pause_start IS NOT NULL
        AND v_target_date >= pause_start
        AND (pause_end IS NULL OR v_target_date <= pause_end)
      )
      AND  (cancel_effective_at IS NULL OR v_target_time < cancel_effective_at)
      AND  (expires_at IS NULL OR (expires_at > v_now AND v_target_time <= expires_at))
      AND  (sessions_remaining IS NULL OR sessions_remaining >= p_credits_needed)
    ORDER BY started_at DESC, created_at DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'eligible',            true,
      'reason',              NULL,
      'membership_id',       v_m.id,
      'plan_name',           v_m.plan_name,
      'plan_type',           v_m.plan_type,
      'status',              'active',
      'sessions_remaining',  v_m.sessions_remaining,
      'sessions_total',      v_m.sessions_total,
      'weekly_remaining',    NULL,
      'weekly_total',        NULL,
      'expires_at',          v_m.expires_at,
      'pause_start',         v_m.pause_start,
      'pause_end',           v_m.pause_end,
      'cancel_effective_at', v_m.cancel_effective_at
    );
  END IF;

  -- ── B. Try eligible active EFT membership (most recent started_at) ─────────
  IF p_lock THEN
    SELECT *
    INTO   v_m
    FROM   public.memberships
    WHERE  kid_id    = p_kid_id
      AND  tenant_id = p_tenant_id
      AND  plan_type = 'eft'
      AND  status    = 'active'
      AND  NOT (
        pause_start IS NOT NULL
        AND v_target_date >= pause_start
        AND (pause_end IS NULL OR v_target_date <= pause_end)
      )
      AND  (cancel_effective_at IS NULL OR v_target_time < cancel_effective_at)
      AND  (expires_at IS NULL OR (expires_at > v_now AND v_target_time <= expires_at))
      AND  (
        sessions_per_week IS NULL
        OR (
          CASE
            WHEN weekly_period_start IS NULL OR weekly_period_start < v_week_monday THEN 0
            ELSE weekly_sessions_used
          END
        ) + p_credits_needed <= sessions_per_week
      )
    ORDER BY started_at DESC, created_at DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT *
    INTO   v_m
    FROM   public.memberships
    WHERE  kid_id    = p_kid_id
      AND  tenant_id = p_tenant_id
      AND  plan_type = 'eft'
      AND  status    = 'active'
      AND  NOT (
        pause_start IS NOT NULL
        AND v_target_date >= pause_start
        AND (pause_end IS NULL OR v_target_date <= pause_end)
      )
      AND  (cancel_effective_at IS NULL OR v_target_time < cancel_effective_at)
      AND  (expires_at IS NULL OR (expires_at > v_now AND v_target_time <= expires_at))
      AND  (
        sessions_per_week IS NULL
        OR (
          CASE
            WHEN weekly_period_start IS NULL OR weekly_period_start < v_week_monday THEN 0
            ELSE weekly_sessions_used
          END
        ) + p_credits_needed <= sessions_per_week
      )
    ORDER BY started_at DESC, created_at DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    IF v_m.sessions_per_week IS NOT NULL THEN
      v_weekly_used := CASE
        WHEN v_m.weekly_period_start IS NULL OR v_m.weekly_period_start < v_week_monday THEN 0
        ELSE v_m.weekly_sessions_used
      END;
      v_weekly_rem := GREATEST(0, v_m.sessions_per_week - v_weekly_used);
    ELSE
      v_weekly_rem := NULL;
    END IF;

    RETURN jsonb_build_object(
      'eligible',            true,
      'reason',              NULL,
      'membership_id',       v_m.id,
      'plan_name',           v_m.plan_name,
      'plan_type',           v_m.plan_type,
      'status',              'active',
      'sessions_remaining',  NULL,
      'sessions_total',      NULL,
      'weekly_remaining',    v_weekly_rem,
      'weekly_total',        v_m.sessions_per_week,
      'expires_at',          v_m.expires_at,
      'pause_start',         v_m.pause_start,
      'pause_end',           v_m.pause_end,
      'cancel_effective_at', v_m.cancel_effective_at
    );
  END IF;

  -- ── C. No eligible active membership — inspect most relevant row for reason ─
  SELECT *
  INTO   v_m
  FROM   public.memberships
  WHERE  kid_id    = p_kid_id
    AND  tenant_id = p_tenant_id
  ORDER BY (status = 'active') DESC, started_at DESC, created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'eligible',            false,
      'reason',              'no_active_membership',
      'membership_id',       NULL,
      'plan_name',           NULL,
      'plan_type',           NULL,
      'status',              'none',
      'sessions_remaining',  NULL,
      'sessions_total',      NULL,
      'weekly_remaining',    NULL,
      'weekly_total',        NULL,
      'expires_at',          NULL,
      'pause_start',         NULL,
      'pause_end',           NULL,
      'cancel_effective_at', NULL
    );
  END IF;

  IF v_m.sessions_per_week IS NOT NULL AND v_m.plan_type = 'eft' THEN
    v_weekly_used := CASE
      WHEN v_m.weekly_period_start IS NULL OR v_m.weekly_period_start < v_week_monday THEN 0
      ELSE v_m.weekly_sessions_used
    END;
    v_weekly_rem := GREATEST(0, v_m.sessions_per_week - v_weekly_used);
  ELSE
    v_weekly_rem := NULL;
  END IF;

  IF v_m.status = 'active' THEN
    IF v_m.pause_start IS NOT NULL
       AND v_target_date >= v_m.pause_start
       AND (v_m.pause_end IS NULL OR v_target_date <= v_m.pause_end)
    THEN
      v_reason         := 'membership_paused';
      v_display_status := 'paused';
    ELSIF v_m.cancel_effective_at IS NOT NULL AND v_target_time >= v_m.cancel_effective_at THEN
      v_reason         := 'membership_cancelled';
      v_display_status := 'cancelled';
    ELSIF v_m.expires_at IS NOT NULL AND v_m.expires_at <= v_now THEN
      v_reason         := 'pack_expired';
      v_display_status := 'expired';
    ELSIF v_m.expires_at IS NOT NULL AND v_target_time > v_m.expires_at THEN
      v_reason         := 'booking_past_pack_expiration';
      v_display_status := 'active';
    ELSE
      v_reason         := 'no_session_credits';
      v_display_status := 'active';
    END IF;
  ELSIF v_m.status = 'paused' THEN
    v_reason         := 'membership_paused';
    v_display_status := 'paused';
  ELSIF v_m.status = 'cancelled' THEN
    v_reason         := 'membership_cancelled';
    v_display_status := 'cancelled';
  ELSIF v_m.status = 'payment_overdue' THEN
    v_reason         := 'membership_payment_overdue';
    v_display_status := 'payment_overdue';
  ELSIF v_m.status = 'pending_enrollment' THEN
    v_reason         := 'membership_pending';
    v_display_status := 'pending_enrollment';
  ELSE
    v_reason         := 'no_active_membership';
    v_display_status := COALESCE(v_m.status, 'none');
  END IF;

  RETURN jsonb_build_object(
    'eligible',            false,
    'reason',              v_reason,
    'membership_id',       v_m.id,
    'plan_name',           v_m.plan_name,
    'plan_type',           v_m.plan_type,
    'status',              v_display_status,
    'sessions_remaining',  v_m.sessions_remaining,
    'sessions_total',      v_m.sessions_total,
    'weekly_remaining',    v_weekly_rem,
    'weekly_total',        v_m.sessions_per_week,
    'expires_at',          v_m.expires_at,
    'pause_start',         v_m.pause_start,
    'pause_end',           v_m.pause_end,
    'cancel_effective_at', v_m.cancel_effective_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.evaluate_booking_entitlement_internal(uuid, uuid, timestamptz, integer, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 3. Public read-only RPC: check_booking_eligibility ───────────────────────
CREATE OR REPLACE FUNCTION public.check_booking_eligibility(
  p_kid_id          uuid,
  p_scheduled_start timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role      text;
  v_tenant_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  v_role := COALESCE(auth.jwt() ->> 'app_role', '');

  SELECT f.tenant_id
  INTO   v_tenant_id
  FROM   public.kids k
  JOIN   public.families f ON f.id = k.family_id
  WHERE  k.id = p_kid_id
  LIMIT  1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'kid_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN public.evaluate_booking_entitlement_internal(
    p_kid_id, v_tenant_id, p_scheduled_start, 1, false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_booking_eligibility(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_booking_eligibility(uuid, timestamptz) TO authenticated;

-- ── 4. Tighten check_session_credits (no silent -1 for non-members/blocked) ──
CREATE OR REPLACE FUNCTION public.check_session_credits(
  p_kid_id    uuid,
  p_tenant_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role  text;
  v_eval  jsonb;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM p_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = p_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_eval := public.evaluate_booking_entitlement_internal(p_kid_id, p_tenant_id, NULL, 1, false);

  IF NOT COALESCE((v_eval ->> 'eligible')::boolean, false) THEN
    RETURN 0;
  END IF;

  IF (v_eval ->> 'plan_type') = 'otc' AND (v_eval -> 'sessions_remaining') IS DISTINCT FROM 'null'::jsonb THEN
    RETURN (v_eval ->> 'sessions_remaining')::integer;
  END IF;

  IF (v_eval ->> 'plan_type') = 'eft' AND (v_eval -> 'weekly_remaining') IS DISTINCT FROM 'null'::jsonb THEN
    RETURN (v_eval ->> 'weekly_remaining')::integer;
  END IF;

  -- Truly eligible active unlimited membership
  RETURN -1;
END;
$$;

-- ── 5. Tighten deduct_session_credit (strict entitlement gate + pack expiry) ─
CREATE OR REPLACE FUNCTION public.deduct_session_credit(
  p_booking_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role              text;
  v_kid_id            uuid;
  v_tenant_id         uuid;
  v_scheduled_start   timestamptz;
  v_eval              jsonb;
  v_membership_id     uuid;
  v_m                 public.memberships%ROWTYPE;
  v_new_remaining     integer;
  v_week_monday       date := date_trunc('week', current_date)::date;
  v_weekly_used       integer;
  v_new_weekly_used   integer;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  SELECT kid_id, tenant_id, scheduled_start
  INTO   v_kid_id, v_tenant_id, v_scheduled_start
  FROM   public.bookings
  WHERE  id = p_booking_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = v_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Evaluate and lock eligible membership row atomically
  v_eval := public.evaluate_booking_entitlement_internal(
    v_kid_id, v_tenant_id, v_scheduled_start, 1, true
  );

  IF NOT COALESCE((v_eval ->> 'eligible')::boolean, false) THEN
    RAISE EXCEPTION '%', COALESCE(v_eval ->> 'reason', 'no_active_membership')
      USING ERRCODE = 'P0001';
  END IF;

  v_membership_id := (v_eval ->> 'membership_id')::uuid;
  SELECT * INTO v_m FROM public.memberships WHERE id = v_membership_id;

  IF v_m.plan_type = 'otc' AND v_m.sessions_remaining IS NOT NULL THEN
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 1,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  IF v_m.plan_type = 'eft' AND v_m.sessions_per_week IS NOT NULL THEN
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

    RETURN GREATEST(0, v_m.sessions_per_week - v_new_weekly_used);
  END IF;

  -- Eligible active unlimited EFT or untracked active OTC
  RETURN -1;
END;
$$;

-- ── 6. Tighten deduct_session_credits (strict gate for N credits) ────────────
CREATE OR REPLACE FUNCTION public.deduct_session_credits(
  p_kid_id uuid,
  p_n      int
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role            text;
  v_tenant_id       uuid;
  v_eval            jsonb;
  v_membership_id   uuid;
  v_m               public.memberships%ROWTYPE;
  v_new_remaining   integer;
  v_week_monday     date := date_trunc('week', current_date)::date;
  v_weekly_used     integer;
  v_new_weekly_used integer;
BEGIN
  IF p_n < 1 THEN
    RAISE EXCEPTION 'invalid_n' USING ERRCODE = 'P0001';
  END IF;

  v_role := auth.jwt() ->> 'app_role';

  SELECT f.tenant_id
  INTO   v_tenant_id
  FROM   public.kids k
  JOIN   public.families f ON f.id = k.family_id
  WHERE  k.id = p_kid_id
  LIMIT  1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'kid_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_eval := public.evaluate_booking_entitlement_internal(
    p_kid_id, v_tenant_id, NULL, p_n, true
  );

  IF NOT COALESCE((v_eval ->> 'eligible')::boolean, false) THEN
    RAISE EXCEPTION '%', COALESCE(v_eval ->> 'reason', 'no_active_membership')
      USING ERRCODE = 'P0001';
  END IF;

  v_membership_id := (v_eval ->> 'membership_id')::uuid;
  SELECT * INTO v_m FROM public.memberships WHERE id = v_membership_id;

  IF v_m.plan_type = 'otc' AND v_m.sessions_remaining IS NOT NULL THEN
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - p_n,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  IF v_m.plan_type = 'eft' AND v_m.sessions_per_week IS NOT NULL THEN
    v_weekly_used := CASE
      WHEN v_m.weekly_period_start IS NULL OR v_m.weekly_period_start < v_week_monday THEN 0
      ELSE v_m.weekly_sessions_used
    END;
    v_new_weekly_used := v_weekly_used + p_n;

    UPDATE public.memberships
    SET    weekly_sessions_used = v_new_weekly_used,
           weekly_period_start  = v_week_monday,
           updated_at           = now()
    WHERE  id = v_membership_id;

    RETURN GREATEST(0, v_m.sessions_per_week - v_new_weekly_used);
  END IF;

  RETURN -1;
END;
$$;

-- ── 7. Tighten book_session_with_friend_internal (strict gate for 2 credits) ─
CREATE OR REPLACE FUNCTION public.book_session_with_friend_internal(
  p_tenant_id       uuid,
  p_location_id     uuid,
  p_kid_id          uuid,
  p_coach_id        uuid,
  p_session_type_id uuid,
  p_scheduled_start timestamptz,
  p_scheduled_end   timestamptz,
  p_guest_name      text,
  p_guest_phone     text DEFAULT NULL,
  p_guest_email     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role                  text;
  v_caller_tenant         uuid;
  v_eval                  jsonb;
  v_membership_id         uuid;
  v_m                     public.memberships%ROWTYPE;
  v_new_remaining         integer := -1;
  v_weekly_remaining      integer := -1;
  v_week_monday           date := date_trunc('week', current_date)::date;
  v_weekly_used           integer;
  v_new_weekly_used       integer;
  v_primary_id            uuid;
  v_guest_id              uuid;
  v_balance_after         integer;
BEGIN
  v_role          := auth.jwt() ->> 'app_role';
  v_caller_tenant := (auth.jwt() ->> 'tenant_id')::uuid;

  IF v_role <> 'super_admin' AND v_caller_tenant IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = p_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.locations
    WHERE  id = p_location_id AND tenant_id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF p_coach_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.coaches
    WHERE  id = p_coach_id AND tenant_id = p_tenant_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.session_types
    WHERE  id = p_session_type_id AND tenant_id = p_tenant_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  -- Strict entitlement gate for 2 credits at p_scheduled_start
  v_eval := public.evaluate_booking_entitlement_internal(
    p_kid_id, p_tenant_id, p_scheduled_start, 2, true
  );

  IF NOT COALESCE((v_eval ->> 'eligible')::boolean, false) THEN
    RAISE EXCEPTION '%', COALESCE(v_eval ->> 'reason', 'no_active_membership')
      USING ERRCODE = 'P0001';
  END IF;

  v_membership_id := (v_eval ->> 'membership_id')::uuid;
  SELECT * INTO v_m FROM public.memberships WHERE id = v_membership_id;

  IF v_m.plan_type = 'otc' AND v_m.sessions_remaining IS NOT NULL THEN
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 2,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
  ELSIF v_m.plan_type = 'eft' AND v_m.sessions_per_week IS NOT NULL THEN
    v_weekly_used := CASE
      WHEN v_m.weekly_period_start IS NULL OR v_m.weekly_period_start < v_week_monday THEN 0
      ELSE v_m.weekly_sessions_used
    END;
    v_new_weekly_used := v_weekly_used + 2;

    UPDATE public.memberships
    SET    weekly_sessions_used = v_new_weekly_used,
           weekly_period_start  = v_week_monday,
           updated_at           = now()
    WHERE  id = v_membership_id;

    v_weekly_remaining := GREATEST(0, v_m.sessions_per_week - v_new_weekly_used);
  END IF;

  -- Insert primary booking
  INSERT INTO public.bookings (
    tenant_id, location_id, kid_id, coach_id, session_type_id,
    scheduled_start, scheduled_end, status, is_guest
  )
  VALUES (
    p_tenant_id, p_location_id, p_kid_id, p_coach_id, p_session_type_id,
    p_scheduled_start, p_scheduled_end, 'confirmed', false
  )
  RETURNING id INTO v_primary_id;

  -- Insert guest booking
  INSERT INTO public.bookings (
    tenant_id, location_id, kid_id, coach_id, session_type_id,
    scheduled_start, scheduled_end, status,
    is_guest, guest_name, guest_phone, guest_email
  )
  VALUES (
    p_tenant_id, p_location_id, p_kid_id, p_coach_id, p_session_type_id,
    p_scheduled_start, p_scheduled_end, 'confirmed',
    true, p_guest_name, p_guest_phone, p_guest_email
  )
  RETURNING id INTO v_guest_id;

  -- Award 100 Bring-a-Friend bonus points
  UPDATE public.kids
  SET    points_balance = points_balance + 100
  WHERE  id = p_kid_id
  RETURNING points_balance INTO v_balance_after;

  INSERT INTO public.points_ledger (
    tenant_id, kid_id, delta, reason,
    reference_type, reference_id, balance_after
  )
  VALUES (
    p_tenant_id, p_kid_id, 100, 'bring_a_friend',
    'booking', v_primary_id, v_balance_after
  );

  RETURN jsonb_build_object(
    'primary_booking_id',        v_primary_id,
    'guest_booking_id',          v_guest_id,
    'sessions_remaining',        v_new_remaining,
    'weekly_sessions_remaining', v_weekly_remaining
  );
END;
$$;

REVOKE ALL ON FUNCTION public.book_session_with_friend_internal(
  uuid, uuid, uuid, uuid, uuid, timestamptz, timestamptz, text, text, text
) FROM PUBLIC, anon, authenticated, service_role;

-- ── 8. Update restore_session_credit to skip expired packs ───────────────────
CREATE OR REPLACE FUNCTION public.restore_session_credit(
  p_booking_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role            text;
  v_kid_id          uuid;
  v_tenant_id       uuid;
  v_booking_status  text;
  v_scheduled_start timestamptz;
  v_already_done    boolean;
  v_membership_id   uuid;
  v_sessions_total  integer;
  v_new_remaining   integer;
  v_spw             integer;
  v_weekly_used     integer;
  v_period_start    date;
  v_new_weekly_used integer;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  SELECT kid_id, tenant_id, status, scheduled_start, session_credit_restored
  INTO   v_kid_id, v_tenant_id, v_booking_status, v_scheduled_start, v_already_done
  FROM   public.bookings
  WHERE  id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = v_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_booking_status <> 'cancelled' THEN
    RAISE EXCEPTION 'booking_not_cancelled' USING ERRCODE = 'P0001';
  END IF;

  IF v_scheduled_start <= (now() - interval '10 minutes') THEN
    RAISE EXCEPTION 'session_already_started' USING ERRCODE = 'P0001';
  END IF;

  IF v_already_done THEN
    RETURN -2;
  END IF;

  UPDATE public.bookings
  SET    session_credit_restored = true
  WHERE  id = p_booking_id;

  -- OTC restore (only into an active, non-expired pack)
  SELECT id, sessions_total
  INTO   v_membership_id, v_sessions_total
  FROM   public.memberships
  WHERE  kid_id    = v_kid_id
    AND  tenant_id = v_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
    AND  (expires_at IS NULL OR expires_at > now())
  ORDER BY started_at DESC, created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.memberships
    SET    sessions_remaining = LEAST(
             sessions_remaining + 1,
             COALESCE(v_sessions_total, sessions_remaining + 1)
           ),
           updated_at = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  -- EFT weekly restore
  SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id            = v_kid_id
    AND  tenant_id         = v_tenant_id
    AND  plan_type         = 'eft'
    AND  status            = 'active'
    AND  sessions_per_week IS NOT NULL
  ORDER BY started_at DESC, created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_period_start IS NOT NULL
       AND v_period_start >= date_trunc('week', current_date)::date
    THEN
      v_new_weekly_used := GREATEST(0, v_weekly_used - 1);
      UPDATE public.memberships
      SET    weekly_sessions_used = v_new_weekly_used,
             updated_at           = now()
      WHERE  id = v_membership_id;
      RETURN GREATEST(0, v_spw - v_new_weekly_used);
    END IF;
    RETURN -1;
  END IF;

  RETURN -1;
END;
$$;

-- ── 9. Automatic credit restore on timely cancellation ───────────────────────
-- Called by cancel_booking -> cancel_booking_authorized_internal -> here.
-- Restores 1 session credit automatically when a future booking is cancelled
-- BEFORE the tenant's late-cancel cutoff window. Late cancellations, attended
-- sessions, and no-shows keep their credit consumed.
CREATE OR REPLACE FUNCTION public.cancel_booking_policy_internal(
  p_booking_id uuid,
  p_reason     text    DEFAULT NULL,
  p_override   boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking          public.bookings%ROWTYPE;
  v_window_hours     int := 24;
  v_fee_cents        int := 0;
  v_caller_tenant    uuid;
  v_caller_role      text;
  v_mins_until       numeric;
  v_window_mins      numeric;
  v_is_timely        boolean := false;
  v_kid_balance      int;
  v_restored_balance int := NULL;
  v_credit_restored  boolean := false;
BEGIN
  v_caller_tenant := (auth.jwt() ->> 'tenant_id')::uuid;
  v_caller_role   := COALESCE(auth.jwt() ->> 'app_role', '');

  SELECT b.*
  INTO   v_booking
  FROM   public.bookings b
  WHERE  b.id = p_booking_id
    AND  b.tenant_id = v_caller_tenant;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'code',    'NOT_FOUND',
      'message', 'Booking not found or access denied'
    );
  END IF;

  IF v_caller_role NOT IN ('admin', 'owner', 'super_admin', 'coach') THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.kids k
      WHERE  k.id = v_booking.kid_id
        AND  k.family_id IN (
          SELECT f.id FROM public.families f
          WHERE  f.parent_user_id = auth.uid()
        )
    ) THEN
      RETURN jsonb_build_object(
        'code',    'NOT_FOUND',
        'message', 'Booking not found or access denied'
      );
    END IF;
  END IF;

  IF v_booking.status IN ('cancelled', 'no_show') THEN
    RETURN jsonb_build_object(
      'code',    'ALREADY_CANCELLED',
      'message', 'Booking is already cancelled'
    );
  END IF;

  IF v_booking.status = 'completed' THEN
    RETURN jsonb_build_object(
      'code',    'ALREADY_COMPLETED',
      'message', 'Completed bookings cannot be cancelled'
    );
  END IF;

  SELECT tc.booking_cancel_window_hours, tc.booking_cancel_fee_cents
  INTO   v_window_hours, v_fee_cents
  FROM   public.tenant_config tc
  WHERE  tc.tenant_id = v_caller_tenant;

  IF NOT FOUND THEN
    v_window_hours := 24;
    v_fee_cents    := 0;
  END IF;

  v_mins_until  := EXTRACT(EPOCH FROM (v_booking.scheduled_start - now())) / 60.0;
  v_window_mins := v_window_hours * 60.0;
  v_is_timely   := (v_booking.scheduled_start > now() AND v_mins_until >= v_window_mins);

  IF NOT p_override THEN
    IF v_mins_until > 0 AND v_mins_until < v_window_mins THEN
      RETURN jsonb_build_object(
        'code',         'LATE_CANCEL',
        'fee_cents',    v_fee_cents,
        'window_hours', v_window_hours,
        'message',      format(
          'This booking is within the %s-hour cancellation window.',
          v_window_hours
        )
      );
    END IF;
  END IF;

  UPDATE public.bookings
  SET    status              = 'cancelled',
         cancelled_at        = now(),
         cancellation_reason = p_reason,
         updated_at          = now()
  WHERE  id        = p_booking_id
    AND  tenant_id = v_caller_tenant;

  IF v_booking.kid_id IS NOT NULL THEN
    SELECT COALESCE(k.points_balance, 0)
    INTO   v_kid_balance
    FROM   public.kids k
    WHERE  k.id = v_booking.kid_id;

    INSERT INTO public.points_ledger (
      tenant_id, kid_id, delta, balance_after, reason, reference_id
    ) VALUES (
      v_caller_tenant,
      v_booking.kid_id,
      0,
      COALESCE(v_kid_balance, 0),
      'booking_cancelled',
      p_booking_id
    );

    -- Automatically restore 1 credit when cancelled before the late-cancel cutoff
    IF v_is_timely AND NOT COALESCE(v_booking.session_credit_restored, false) THEN
      v_restored_balance := public.restore_session_credit(p_booking_id);
      v_credit_restored  := (v_restored_balance >= 0);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok',                 true,
    'credit_restored',    v_credit_restored,
    'sessions_remaining', v_restored_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_booking_policy_internal(uuid, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- Re-confirm grants on public RPCs
GRANT EXECUTE ON FUNCTION public.check_session_credits(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_session_credit(uuid)       TO authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_session_credits(uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.restore_session_credit(uuid)      TO authenticated;

COMMIT;
