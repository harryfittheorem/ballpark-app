-- Who cancelled decides the credit: the gym always returns it, a member follows the cut-off.
-- cancel_booking is unchanged. The two patched functions are the installed definitions with only the gym case added.

CREATE OR REPLACE FUNCTION public.cancel_booking_policy_internal(p_booking_id uuid, p_reason text DEFAULT NULL::text, p_override boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  -- The cut-off is for members. When the gym cancels, the credit always goes back.
  v_is_timely   := COALESCE(current_setting('app.booking_cancelled_by_gym',true),'')='on'
    OR (v_booking.scheduled_start > now() AND v_mins_until >= v_window_mins);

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
$function$;

CREATE OR REPLACE FUNCTION public.restore_session_credit(p_booking_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE b public.bookings%ROWTYPE; debit public.booking_credit_debits%ROWTYPE; balance integer;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id FOR UPDATE;
  IF NOT FOUND OR b.status IS DISTINCT FROM 'cancelled' OR b.attended_at IS NOT NULL
     OR b.cancelled_at IS NULL OR b.session_credit_restored
     OR (NOT COALESCE(current_setting('app.booking_cancelled_by_gym',true),'')='on'
       AND (b.scheduled_start <= b.cancelled_at
         OR b.scheduled_start < b.cancelled_at + make_interval(hours => COALESCE((SELECT booking_cancel_window_hours FROM public.tenant_config WHERE tenant_id=b.tenant_id),24))))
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
$function$;

CREATE FUNCTION public.cancel_booking_by_gym(p_booking_id uuid,p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $function$
DECLARE v_result jsonb;
BEGIN
  IF COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin','coach') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  PERFORM set_config('app.booking_cancelled_by_gym','on',true);
  -- cancel_booking checks the location and coach rules.
  v_result := public.cancel_booking(p_booking_id,COALESCE(p_reason,'Cancelled by the gym'),true);
  PERFORM set_config('app.booking_cancelled_by_gym','off',true);
  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.cancel_booking_by_gym(uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.cancel_booking_by_gym(uuid,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
