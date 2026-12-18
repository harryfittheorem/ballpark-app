-- Pre-gate definitions on exjcwvvglthnxerzpukw. Manual emergency use only.
-- Stop booking writers first. Keep the ledger, expiry column and migration history.
BEGIN;
SET LOCAL lock_timeout='3s';
LOCK TABLE public.booking_credit_debits IN ACCESS EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION public.book_session_with_friend_internal(p_tenant_id uuid, p_location_id uuid, p_kid_id uuid, p_coach_id uuid, p_session_type_id uuid, p_scheduled_start timestamp with time zone, p_scheduled_end timestamp with time zone, p_guest_name text, p_guest_phone text DEFAULT NULL::text, p_guest_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role                  text;
  v_caller_tenant         uuid;
  v_membership_id         uuid;
  v_remaining             integer;
  v_new_remaining         integer;
  v_spw                   integer;
  v_weekly_used           integer;
  v_period_start          date;
  v_new_weekly_used       integer;
  v_weekly_remaining      integer;
  v_primary_id            uuid;
  v_guest_id              uuid;
  v_is_eft                boolean := false;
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

  -- ── OTC: deduct 2 credits ─────────────────────────────────────────────────
  SELECT id, sessions_remaining
  INTO   v_membership_id, v_remaining
  FROM   public.memberships
  WHERE  kid_id    = p_kid_id
    AND  tenant_id = p_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_remaining < 2 THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 2,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    v_weekly_remaining := -1;

  ELSE
    -- ── EFT: deduct 2 weekly credits ─────────────────────────────────────
    SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
    INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
    FROM   public.memberships
    WHERE  kid_id            = p_kid_id
      AND  tenant_id         = p_tenant_id
      AND  plan_type         = 'eft'
      AND  status            = 'active'
      AND  sessions_per_week IS NOT NULL
    ORDER BY started_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      IF v_period_start IS NULL
         OR v_period_start < date_trunc('week', current_date)::date
      THEN
        v_weekly_used  := 0;
        v_period_start := date_trunc('week', current_date)::date;
      END IF;

      IF v_weekly_used + 2 > v_spw THEN
        RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
      END IF;

      v_new_weekly_used := v_weekly_used + 2;

      UPDATE public.memberships
      SET    weekly_sessions_used  = v_new_weekly_used,
             weekly_period_start   = v_period_start,
             updated_at            = now()
      WHERE  id = v_membership_id;

      v_new_remaining    := -1;
      v_weekly_remaining := GREATEST(0, v_spw - v_new_weekly_used);
      v_is_eft           := true;

    ELSE
      -- EFT unlimited or no tracked membership
      v_new_remaining    := -1;
      v_weekly_remaining := -1;
    END IF;
  END IF;

  -- ── Insert primary booking ────────────────────────────────────────────────
  INSERT INTO public.bookings (
    tenant_id, location_id, kid_id, coach_id, session_type_id,
    scheduled_start, scheduled_end, status, is_guest
  )
  VALUES (
    p_tenant_id, p_location_id, p_kid_id, p_coach_id, p_session_type_id,
    p_scheduled_start, p_scheduled_end, 'confirmed', false
  )
  RETURNING id INTO v_primary_id;

  -- ── Insert guest booking ──────────────────────────────────────────────────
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

  -- ── Award 100 Bring-a-Friend bonus points ─────────────────────────────────
  -- Increment kids.points_balance (the live balance the app reads) and capture
  -- the new value to write into the ledger row as balance_after (NOT NULL).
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
$function$;

CREATE OR REPLACE FUNCTION public.cancel_booking_policy_internal(p_booking_id uuid, p_reason text DEFAULT NULL::text, p_override boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_booking       record;
  v_config        record;
  v_caller_tenant uuid;
  v_caller_role   text;
  v_mins_until    numeric;
  v_window_mins   numeric;
  v_kid_balance   int;
BEGIN
  -- Resolve caller context from JWT
  v_caller_tenant := (auth.jwt() ->> 'tenant_id')::uuid;
  v_caller_role   := coalesce(auth.jwt() ->> 'app_role', '');

  -- Load booking (tenant-scoped)
  SELECT b.*
    INTO v_booking
    FROM public.bookings b
   WHERE b.id = p_booking_id
     AND b.tenant_id = v_caller_tenant;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('code', 'NOT_FOUND',
      'message', 'Booking not found or access denied');
  END IF;

  -- Verify parent ownership (bypass for staff roles)
  IF v_caller_role NOT IN ('admin', 'owner', 'coach') THEN
    -- parent: must own the kid on the booking
    IF NOT EXISTS (
      SELECT 1 FROM public.kids k
       WHERE k.id = v_booking.kid_id
         AND k.family_id IN (
           SELECT f.id FROM public.families f
            WHERE f.parent_user_id = auth.uid()
         )
    ) THEN
      RETURN jsonb_build_object('code', 'NOT_FOUND',
        'message', 'Booking not found or access denied');
    END IF;
  END IF;

  -- Already cancelled?
  IF v_booking.status IN ('cancelled', 'no_show') THEN
    RETURN jsonb_build_object('code', 'ALREADY_CANCELLED',
      'message', 'Booking is already cancelled');
  END IF;

  -- Load tenant config (cancellation window + fee)
  SELECT tc.*
    INTO v_config
    FROM public.tenant_config tc
   WHERE tc.tenant_id = v_caller_tenant;

  -- Default values if config row missing
  IF NOT FOUND THEN
    v_config.booking_cancel_window_hours := 24;
    v_config.booking_cancel_fee_cents    := 0;
  END IF;

  -- Check cancellation window (only for non-override calls)
  IF NOT p_override THEN
    v_mins_until  := EXTRACT(EPOCH FROM (v_booking.scheduled_start - now())) / 60.0;
    v_window_mins := v_config.booking_cancel_window_hours * 60.0;

    IF v_mins_until > 0 AND v_mins_until < v_window_mins THEN
      -- Inside the cancellation window → return policy info, do NOT cancel
      RETURN jsonb_build_object(
        'code',         'LATE_CANCEL',
        'fee_cents',    v_config.booking_cancel_fee_cents,
        'window_hours', v_config.booking_cancel_window_hours,
        'message',      format(
          'This booking is within the %s-hour cancellation window.',
          v_config.booking_cancel_window_hours
        )
      );
    END IF;
  END IF;

  -- Perform cancellation
  UPDATE public.bookings
     SET status              = 'cancelled',
         cancelled_at        = now(),
         cancellation_reason = p_reason,
         updated_at          = now()
   WHERE id        = p_booking_id
     AND tenant_id = v_caller_tenant;

  -- Audit trail: write a points_ledger row (delta=0) for every cancellation.
  -- If a late-cancel fee is ever applied in points, change delta accordingly.
  IF v_booking.kid_id IS NOT NULL THEN
    SELECT coalesce(k.points_balance, 0)
      INTO v_kid_balance
      FROM public.kids k
     WHERE k.id = v_booking.kid_id;

    INSERT INTO public.points_ledger (
      tenant_id, kid_id, delta, balance_after, reason, reference_id
    ) VALUES (
      v_caller_tenant,
      v_booking.kid_id,
      0,
      coalesce(v_kid_balance, 0),
      'booking_cancelled',
      p_booking_id
    );
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_session_credits(p_kid_id uuid, p_tenant_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role              text;
  v_remaining         integer;
  v_spw               integer;  -- sessions_per_week
  v_weekly_used       integer;
  v_period_start      date;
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
      WHERE  k.id            = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = p_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- ── OTC check ────────────────────────────────────────────────────────────
  SELECT sessions_remaining
  INTO   v_remaining
  FROM   public.memberships
  WHERE  kid_id    = p_kid_id
    AND  tenant_id = p_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN v_remaining;
  END IF;

  -- ── EFT weekly check ─────────────────────────────────────────────────────
  SELECT sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id             = p_kid_id
    AND  tenant_id          = p_tenant_id
    AND  plan_type          = 'eft'
    AND  status             = 'active'
    AND  sessions_per_week  IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1;

  IF FOUND THEN
    -- If period is stale, treat used count as 0 for the check
    IF v_period_start IS NULL
       OR v_period_start < date_trunc('week', current_date)::date
    THEN
      v_weekly_used := 0;
    END IF;
    RETURN GREATEST(0, v_spw - v_weekly_used);
  END IF;

  -- No tracked OTC or limited EFT — unlimited
  RETURN -1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.deduct_session_credit(p_booking_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role              text;
  v_kid_id            uuid;
  v_tenant_id         uuid;
  v_membership_id     uuid;
  v_remaining         integer;
  v_new_remaining     integer;
  v_spw               integer;
  v_weekly_used       integer;
  v_period_start      date;
  v_new_weekly_used   integer;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  SELECT kid_id, tenant_id
  INTO   v_kid_id, v_tenant_id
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

  -- ── OTC path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_remaining
  INTO   v_membership_id, v_remaining
  FROM   public.memberships
  WHERE  kid_id    = v_kid_id
    AND  tenant_id = v_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_remaining <= 0 THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 1,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  -- ── EFT path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id            = v_kid_id
    AND  tenant_id         = v_tenant_id
    AND  plan_type         = 'eft'
    AND  status            = 'active'
    AND  sessions_per_week IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    -- Reset period if stale
    IF v_period_start IS NULL
       OR v_period_start < date_trunc('week', current_date)::date
    THEN
      v_weekly_used  := 0;
      v_period_start := date_trunc('week', current_date)::date;
    END IF;

    IF v_weekly_used >= v_spw THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;

    v_new_weekly_used := v_weekly_used + 1;

    UPDATE public.memberships
    SET    weekly_sessions_used  = v_new_weekly_used,
           weekly_period_start   = v_period_start,
           updated_at            = now()
    WHERE  id = v_membership_id;

    RETURN GREATEST(0, v_spw - v_new_weekly_used);
  END IF;

  -- EFT unlimited or untracked OTC
  RETURN -1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.deduct_session_credits(p_kid_id uuid, p_n integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role              text;
  v_tenant_id         uuid;
  v_membership_id     uuid;
  v_remaining         integer;
  v_new_remaining     integer;
  v_spw               integer;
  v_weekly_used       integer;
  v_period_start      date;
  v_new_weekly_used   integer;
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
      WHERE  k.id            = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- ── OTC path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_remaining
  INTO   v_membership_id, v_remaining
  FROM   public.memberships
  WHERE  kid_id    = p_kid_id
    AND  tenant_id = v_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_remaining < p_n THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - p_n,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  -- ── EFT path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id            = p_kid_id
    AND  tenant_id         = v_tenant_id
    AND  plan_type         = 'eft'
    AND  status            = 'active'
    AND  sessions_per_week IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_period_start IS NULL
       OR v_period_start < date_trunc('week', current_date)::date
    THEN
      v_weekly_used  := 0;
      v_period_start := date_trunc('week', current_date)::date;
    END IF;

    IF v_weekly_used + p_n > v_spw THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;

    v_new_weekly_used := v_weekly_used + p_n;

    UPDATE public.memberships
    SET    weekly_sessions_used  = v_new_weekly_used,
           weekly_period_start   = v_period_start,
           updated_at            = now()
    WHERE  id = v_membership_id;

    RETURN GREATEST(0, v_spw - v_new_weekly_used);
  END IF;

  RETURN -1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.restore_session_credit(p_booking_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- ── OTC restore ──────────────────────────────────────────────────────────
  SELECT id, sessions_total
  INTO   v_membership_id, v_sessions_total
  FROM   public.memberships
  WHERE  kid_id    = v_kid_id
    AND  tenant_id = v_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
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

  -- ── EFT weekly restore ───────────────────────────────────────────────────
  SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id            = v_kid_id
    AND  tenant_id         = v_tenant_id
    AND  plan_type         = 'eft'
    AND  status            = 'active'
    AND  sessions_per_week IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    -- Only restore within the current week; if the booking was in a prior
    -- week's period, the counter was already reset by cron — no-op.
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
    -- Period already rolled — nothing to restore
    RETURN -1;
  END IF;

  -- No tracked membership
  RETURN -1;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.restore_session_credit(uuid) TO PUBLIC, authenticated, service_role;
DROP FUNCTION public.check_booking_eligibility(uuid,timestamptz);
DROP FUNCTION public.evaluate_booking_entitlement_internal(uuid,uuid,timestamptz,integer,boolean);
COMMENT ON COLUMN public.memberships.expires_at IS 'For OTC / session-pack memberships: the date after which unused sessions are forfeited. NULL for EFT (recurring) plans.';
COMMIT;
