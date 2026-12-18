-- A staff waitlist promotion may insert one group booking for the waitlisted
-- athlete. The permit row exists only inside that transaction. An ordinary
-- group insert, including one that sets app.camp_fulfillment, stays blocked
-- unless the caller is the service role with camp fulfillment on.
-- Camp roster cancellation and schedule locks are unchanged.

CREATE TABLE IF NOT EXISTS public.staff_waitlist_promote_permit (
  txid bigint NOT NULL,
  tenant_id uuid NOT NULL,
  waitlist_id uuid NOT NULL,
  kid_id uuid NOT NULL,
  session_type_id uuid NOT NULL,
  scheduled_start timestamptz NOT NULL,
  PRIMARY KEY (txid, waitlist_id)
);
ALTER TABLE public.staff_waitlist_promote_permit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_waitlist_promote_permit FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.promote_group_waitlist(p_waitlist_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_role text := COALESCE(auth.jwt()->>'app_role', '');
  v_wait public.booking_waitlist%ROWTYPE;
  v_type public.session_types%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
BEGIN
  IF v_role NOT IN ('owner', 'admin', 'super_admin', 'manager') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  SELECT * INTO v_wait FROM public.booking_waitlist WHERE id = p_waitlist_id FOR UPDATE;
  IF NOT FOUND OR v_wait.tenant_id IS DISTINCT FROM v_tenant OR v_wait.status NOT IN ('waiting', 'notified') THEN
    RAISE EXCEPTION 'waitlist_not_promotable';
  END IF;
  IF NOT COALESCE(public.can_manage_booking_location(v_tenant, v_wait.location_id), false) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  SELECT * INTO v_type
    FROM public.session_types
   WHERE id = v_wait.session_type_id AND tenant_id = v_tenant AND is_active;
  IF NOT FOUND OR v_type.type_category <> 'group' THEN
    RAISE EXCEPTION 'event_or_appointment_workflow_required';
  END IF;
  IF v_wait.scheduled_end <= now() THEN
    RAISE EXCEPTION 'invalid_booking_dates_or_duration';
  END IF;
  INSERT INTO public.staff_waitlist_promote_permit(txid, tenant_id, waitlist_id, kid_id, session_type_id, scheduled_start)
  VALUES (txid_current(), v_tenant, v_wait.id, v_wait.kid_id, v_wait.session_type_id, v_wait.scheduled_start);
  INSERT INTO public.bookings(tenant_id, location_id, kid_id, coach_id, session_type_id, scheduled_start, scheduled_end, notes, status)
  VALUES (
    v_tenant, v_wait.location_id, v_wait.kid_id, v_wait.coach_id, v_wait.session_type_id,
    v_wait.scheduled_start, v_wait.scheduled_end, 'waitlist promote', 'confirmed'
  )
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  UPDATE public.booking_waitlist
     SET status = 'claimed', claimed_booking_id = v_booking.id
   WHERE id = v_wait.id;
  DELETE FROM public.staff_waitlist_promote_permit WHERE txid = txid_current() AND waitlist_id = v_wait.id;
  RETURN jsonb_build_object('id', v_booking.id);
END;
$$;

REVOKE ALL ON FUNCTION public.promote_group_waitlist(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.promote_group_waitlist(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_camp_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_category text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT type_category INTO v_category FROM public.session_types WHERE id = NEW.session_type_id;
    IF v_category = 'group'
      AND (auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
        OR COALESCE(current_setting('app.camp_fulfillment', true), '') <> 'on')
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_waitlist_promote_permit p
        WHERE p.txid = txid_current()
          AND p.tenant_id = NEW.tenant_id
          AND p.kid_id = NEW.kid_id
          AND p.session_type_id = NEW.session_type_id
          AND p.scheduled_start = NEW.scheduled_start
      ) THEN
      RAISE EXCEPTION 'camp_or_clinic_event_workflow_required';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id = OLD.id) THEN
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
      RAISE EXCEPTION 'camp_cancellation_policy_required';
    END IF;
    IF ROW(NEW.tenant_id, NEW.location_id, NEW.kid_id, NEW.session_type_id, NEW.coach_id, NEW.scheduled_start, NEW.scheduled_end, NEW.cage_number)
      IS DISTINCT FROM ROW(OLD.tenant_id, OLD.location_id, OLD.kid_id, OLD.session_type_id, OLD.coach_id, OLD.scheduled_start, OLD.scheduled_end, OLD.cage_number)
    THEN
      RAISE EXCEPTION 'camp_schedule_locked';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
