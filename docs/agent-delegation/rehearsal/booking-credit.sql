-- Approval required. Apply only after the membership entitlement gate.
-- Existing unlinked bookings cannot prove a debit; never infer it from recency.
BEGIN;
CREATE TABLE public.booking_credit_debits (
  booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES public.memberships(id),
  weekly_period date,
  restored_at timestamptz
);
ALTER TABLE public.booking_credit_debits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_credit_debits FROM PUBLIC, anon, authenticated, service_role;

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
  WHERE  id = p_booking_id AND status = 'confirmed' FOR UPDATE;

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
    INSERT INTO public.booking_credit_debits(booking_id, membership_id) VALUES(p_booking_id, v_membership_id);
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

    INSERT INTO public.booking_credit_debits(booking_id, membership_id, weekly_period) VALUES(p_booking_id, v_membership_id, v_week_monday);
    RETURN GREATEST(0, v_m.sessions_per_week - v_new_weekly_used);
  END IF;

  -- Eligible active unlimited EFT or untracked active OTC
  RETURN -1;
END;
$$;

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

  IF v_new_remaining >= 0 OR v_weekly_remaining >= 0 THEN
    INSERT INTO public.booking_credit_debits(booking_id, membership_id, weekly_period)
    SELECT id, v_membership_id, CASE WHEN v_m.plan_type='eft' THEN v_week_monday END
    FROM unnest(ARRAY[v_primary_id, v_guest_id]) AS booking(id);
  END IF;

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

-- Called from the existing locked and authorized cancellation policy only.
-- An attendance undo returns to confirmed and does not release this debit.
CREATE OR REPLACE FUNCTION public.restore_session_credit(p_booking_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE b public.bookings%ROWTYPE; debit public.booking_credit_debits%ROWTYPE; balance integer;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id FOR UPDATE;
  IF NOT FOUND OR b.status IS DISTINCT FROM 'cancelled' OR b.attended_at IS NOT NULL
     OR b.cancelled_at IS NULL OR b.scheduled_start <= b.cancelled_at OR b.session_credit_restored
     OR b.scheduled_start < b.cancelled_at + make_interval(hours => COALESCE((SELECT booking_cancel_window_hours FROM public.tenant_config WHERE tenant_id=b.tenant_id),24))
  THEN RETURN -1; END IF;
  SELECT * INTO debit FROM public.booking_credit_debits WHERE booking_id=b.id AND restored_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN -1; END IF;
  UPDATE public.memberships SET
    sessions_remaining=CASE WHEN plan_type='otc' THEN sessions_remaining+1 ELSE sessions_remaining END,
    weekly_sessions_used=CASE WHEN plan_type='eft' THEN weekly_sessions_used-1 ELSE weekly_sessions_used END,
    updated_at=now()
  WHERE id=debit.membership_id AND kid_id=b.kid_id AND tenant_id=b.tenant_id AND status='active'
    AND (expires_at IS NULL OR expires_at>now()) AND (cancel_effective_at IS NULL OR cancel_effective_at>now())
    AND (pause_start IS NULL OR pause_start>(now() AT TIME ZONE 'America/Chicago')::date OR pause_end<(now() AT TIME ZONE 'America/Chicago')::date)
    AND ((plan_type='otc' AND debit.weekly_period IS NULL AND sessions_remaining IS NOT NULL
           AND (sessions_total IS NULL OR sessions_remaining<sessions_total))
      OR (plan_type='eft' AND weekly_period_start=debit.weekly_period AND weekly_period_start=date_trunc('week',current_date)::date
           AND weekly_sessions_used>0 AND sessions_per_week IS NOT NULL))
  RETURNING CASE WHEN plan_type='otc' THEN sessions_remaining ELSE greatest(0,sessions_per_week-weekly_sessions_used) END INTO balance;
  IF NOT FOUND THEN RETURN -1; END IF;
  UPDATE public.booking_credit_debits SET restored_at=now() WHERE booking_id=b.id;
  UPDATE public.bookings SET session_credit_restored=true WHERE id=b.id;
  RETURN balance;
END;
$$;
REVOKE ALL ON FUNCTION public.restore_session_credit(uuid) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
