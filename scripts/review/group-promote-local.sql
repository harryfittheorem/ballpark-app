-- Disposable local check for the review-only create_staff_booking replacement.
-- Run against a throwaway database. Do not point this at Supabase.

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '11111111-1111-4111-8111-111111111111'::uuid $$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"tenant_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","app_role":"owner"}'::jsonb
$$;

CREATE TABLE session_types (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  type_category text NOT NULL,
  duration_minutes int NOT NULL,
  capacity int NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE families (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  primary_location_id uuid
);
CREATE TABLE kids (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL
);
CREATE TABLE memberships (
  id uuid PRIMARY KEY,
  kid_id uuid NOT NULL,
  sessions_remaining int
);
CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL,
  kid_id uuid NOT NULL,
  coach_id uuid,
  session_type_id uuid NOT NULL,
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  cage_number text,
  notes text,
  status text NOT NULL
);
CREATE TABLE booking_creation_requests (
  tenant_id uuid,
  actor_id uuid,
  request_id uuid,
  payload jsonb,
  booking_id uuid
);
CREATE TABLE booking_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  kid_id uuid NOT NULL,
  session_type_id uuid NOT NULL,
  scheduled_start timestamptz NOT NULL,
  status text NOT NULL,
  claimed_booking_id uuid
);

CREATE OR REPLACE FUNCTION public.can_manage_booking_location(p_tenant uuid, p_location uuid)
RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;

CREATE OR REPLACE FUNCTION public.deduct_session_credit(p_booking_id uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  v_kid uuid;
  v_remaining integer;
BEGIN
  SELECT kid_id INTO v_kid FROM bookings WHERE id = p_booking_id;
  UPDATE memberships
  SET sessions_remaining = sessions_remaining - 1
  WHERE kid_id = v_kid AND sessions_remaining IS NOT NULL AND sessions_remaining > 0
  RETURNING sessions_remaining INTO v_remaining;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_active_membership';
  END IF;
  RETURN v_remaining;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_booking_reservation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_capacity integer;
  v_count integer;
BEGIN
  IF NEW.status IN ('cancelled','no_show') THEN RETURN NEW; END IF;
  SELECT capacity INTO v_capacity FROM session_types WHERE id = NEW.session_type_id;
  SELECT count(*) INTO v_count FROM bookings b
  WHERE b.id <> NEW.id
    AND b.tenant_id = NEW.tenant_id
    AND b.coach_id = NEW.coach_id
    AND b.session_type_id = NEW.session_type_id
    AND b.status NOT IN ('cancelled','no_show')
    AND b.scheduled_start < NEW.scheduled_end
    AND b.scheduled_end > NEW.scheduled_start;
  IF v_count >= v_capacity THEN
    RAISE EXCEPTION 'slot_not_available';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER enforce_booking_reservation
  BEFORE INSERT OR UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_reservation();

CREATE OR REPLACE FUNCTION public.create_staff_booking(
  p_kid_id uuid, p_location_id uuid, p_session_type_id uuid,
  p_scheduled_start timestamptz, p_scheduled_end timestamptz,
  p_coach_id uuid DEFAULT NULL, p_cage_number text DEFAULT NULL,
  p_notes text DEFAULT NULL, p_request_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_booking bookings%ROWTYPE;
  v_request booking_creation_requests%ROWTYPE;
  v_payload jsonb := jsonb_build_array(p_kid_id,p_location_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_coach_id,p_cage_number,p_notes);
  v_type session_types%ROWTYPE;
BEGIN
  IF NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false)
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  SELECT * INTO v_request FROM booking_creation_requests
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  IF FOUND THEN
    IF v_request.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    SELECT * INTO v_booking FROM bookings WHERE id=v_request.booking_id;
    RETURN to_jsonb(v_booking);
  END IF;
  SELECT * INTO v_type FROM session_types WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND OR v_type.type_category NOT IN ('private','cage','group') THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start) OR
    p_scheduled_end IS DISTINCT FROM p_scheduled_start + make_interval(mins=>v_type.duration_minutes) OR
    p_scheduled_end <= now() OR
    (v_type.type_category <> 'group' AND p_scheduled_start < now())
  THEN RAISE EXCEPTION 'invalid_booking_dates_or_duration'; END IF;
  IF NOT EXISTS (SELECT 1 FROM kids k JOIN families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.tenant_id=v_tenant AND f.primary_location_id=p_location_id)
  THEN RAISE EXCEPTION 'athlete_not_at_location'; END IF;
  INSERT INTO bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,notes,status)
  VALUES(v_tenant,p_location_id,p_kid_id,p_coach_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_cage_number,p_notes,'confirmed')
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  UPDATE booking_waitlist
  SET status = 'claimed', claimed_booking_id = v_booking.id
  WHERE tenant_id = v_tenant
    AND kid_id = p_kid_id
    AND session_type_id = p_session_type_id
    AND scheduled_start = p_scheduled_start
    AND status IN ('waiting','notified');
  INSERT INTO booking_creation_requests VALUES(v_tenant,auth.uid(),p_request_id,v_payload,v_booking.id);
  RETURN to_jsonb(v_booking);
END $$;

INSERT INTO session_types VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','group',60,1,true);
INSERT INTO families VALUES
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
INSERT INTO kids VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('12121212-1212-4121-8121-121212121212','cccccccc-cccc-4ccc-8ccc-cccccccccccc');
INSERT INTO memberships VALUES
  ('ffffffff-ffff-4fff-8fff-ffffffffffff','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',2),
  ('13131313-1313-4131-8131-131313131313','12121212-1212-4121-8121-121212121212',0);

INSERT INTO booking_waitlist(tenant_id,kid_id,session_type_id,scheduled_start,status)
VALUES (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  now() - interval '10 minutes',
  'waiting'
);
