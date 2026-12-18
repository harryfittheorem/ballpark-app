-- Disposable check for a staff waitlist promotion that does not open ordinary group inserts.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '11111111-1111-4111-8111-111111111111'::uuid $$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$
  SELECT COALESCE(nullif(current_setting('request.jwt.claims', true), ''), '{"tenant_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","app_role":"owner","role":"authenticated"}')::jsonb
$$;

CREATE TABLE session_types (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, type_category text NOT NULL,
  duration_minutes int NOT NULL, capacity int NOT NULL, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE families (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, primary_location_id uuid);
CREATE TABLE kids (id uuid PRIMARY KEY, family_id uuid NOT NULL);
CREATE TABLE memberships (id uuid PRIMARY KEY, kid_id uuid NOT NULL, sessions_remaining int);
CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, location_id uuid NOT NULL,
  kid_id uuid NOT NULL, coach_id uuid, session_type_id uuid NOT NULL,
  scheduled_start timestamptz NOT NULL, scheduled_end timestamptz NOT NULL, status text NOT NULL
);
CREATE TABLE booking_waitlist (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, kid_id uuid NOT NULL, session_type_id uuid NOT NULL,
  location_id uuid NOT NULL, coach_id uuid, scheduled_start timestamptz NOT NULL, scheduled_end timestamptz NOT NULL,
  status text NOT NULL, claimed_booking_id uuid
);
CREATE TABLE staff_waitlist_promote_permit (
  txid bigint NOT NULL, tenant_id uuid NOT NULL, waitlist_id uuid NOT NULL,
  kid_id uuid NOT NULL, session_type_id uuid NOT NULL, scheduled_start timestamptz NOT NULL,
  PRIMARY KEY (txid, waitlist_id)
);
REVOKE ALL ON staff_waitlist_promote_permit FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.deduct_session_credit(p_booking_id uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_kid uuid; v_remaining integer;
BEGIN
  SELECT kid_id INTO v_kid FROM bookings WHERE id = p_booking_id;
  UPDATE memberships SET sessions_remaining = sessions_remaining - 1
  WHERE kid_id = v_kid AND sessions_remaining > 0 RETURNING sessions_remaining INTO v_remaining;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_active_membership'; END IF;
  RETURN v_remaining;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_booking_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_capacity integer; v_count integer;
BEGIN
  SELECT capacity INTO v_capacity FROM session_types WHERE id = NEW.session_type_id;
  SELECT count(*) INTO v_count FROM bookings b
  WHERE b.id <> NEW.id AND b.coach_id = NEW.coach_id AND b.session_type_id = NEW.session_type_id
    AND b.status NOT IN ('cancelled','no_show')
    AND b.scheduled_start < NEW.scheduled_end AND b.scheduled_end > NEW.scheduled_start;
  IF v_count >= v_capacity THEN RAISE EXCEPTION 'slot_not_available'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER enforce_booking_reservation BEFORE INSERT ON bookings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_reservation();

CREATE OR REPLACE FUNCTION public.guard_camp_booking() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_category text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT type_category INTO v_category FROM session_types WHERE id = NEW.session_type_id;
    IF v_category = 'group' AND NOT (
      auth.jwt()->>'role' = 'service_role' AND COALESCE(current_setting('app.camp_fulfillment', true), '') = 'on'
    ) AND NOT EXISTS (
      SELECT 1 FROM staff_waitlist_promote_permit p
      WHERE p.txid = txid_current() AND p.tenant_id = NEW.tenant_id AND p.kid_id = NEW.kid_id
        AND p.session_type_id = NEW.session_type_id AND p.scheduled_start = NEW.scheduled_start
    ) THEN
      RAISE EXCEPTION 'camp_or_clinic_event_workflow_required';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_camp_booking BEFORE INSERT ON bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_camp_booking();

CREATE OR REPLACE FUNCTION public.promote_group_waitlist(p_waitlist_id uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_role text := COALESCE(auth.jwt()->>'app_role', '');
  v_wait booking_waitlist%ROWTYPE;
  v_type session_types%ROWTYPE;
  v_booking bookings%ROWTYPE;
BEGIN
  IF v_role NOT IN ('owner','admin','super_admin','manager') THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF v_tenant IS NULL OR v_tenant IS DISTINCT FROM (auth.jwt()->>'tenant_id')::uuid THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  SELECT * INTO v_wait FROM booking_waitlist WHERE id = p_waitlist_id FOR UPDATE;
  IF NOT FOUND OR v_wait.tenant_id IS DISTINCT FROM v_tenant OR v_wait.status NOT IN ('waiting','notified') THEN
    RAISE EXCEPTION 'waitlist_not_promotable';
  END IF;
  SELECT * INTO v_type FROM session_types WHERE id = v_wait.session_type_id AND tenant_id = v_tenant AND is_active;
  IF NOT FOUND OR v_type.type_category <> 'group' THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF v_wait.scheduled_end <= now() THEN
    RAISE EXCEPTION 'invalid_booking_dates_or_duration';
  END IF;
  INSERT INTO staff_waitlist_promote_permit(txid, tenant_id, waitlist_id, kid_id, session_type_id, scheduled_start)
  VALUES (txid_current(), v_tenant, v_wait.id, v_wait.kid_id, v_wait.session_type_id, v_wait.scheduled_start);
  INSERT INTO bookings(tenant_id, location_id, kid_id, coach_id, session_type_id, scheduled_start, scheduled_end, status)
  VALUES (v_tenant, v_wait.location_id, v_wait.kid_id, v_wait.coach_id, v_wait.session_type_id, v_wait.scheduled_start,
    v_wait.scheduled_end, 'confirmed')
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  UPDATE booking_waitlist SET status = 'claimed', claimed_booking_id = v_booking.id WHERE id = v_wait.id;
  DELETE FROM staff_waitlist_promote_permit WHERE txid = txid_current() AND waitlist_id = v_wait.id;
  RETURN jsonb_build_object('id', v_booking.id);
END $$;
