-- Assign one coach to every booking in a session from the GM app's Manage
-- Session screen. Direct UPDATE on bookings is revoked from signed-in users
-- (20261120000026). One statement, so either every booking moves or none does,
-- and the existing coach, capacity, camp and lead guards still run.
BEGIN;
CREATE OR REPLACE FUNCTION public.assign_session_coach(p_booking_ids uuid[], p_coach_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_wanted integer := (SELECT count(DISTINCT x) FROM unnest(p_booking_ids) x);
  v_found integer;
  v_location uuid;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_coach_id IS NULL OR COALESCE(v_wanted,0)=0 THEN RAISE EXCEPTION 'booking_not_found'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  PERFORM 1 FROM public.bookings WHERE id=ANY(p_booking_ids) AND tenant_id=v_tenant FOR UPDATE;
  SELECT count(*), min(location_id::text)::uuid INTO v_found, v_location
    FROM public.bookings WHERE id=ANY(p_booking_ids) AND tenant_id=v_tenant AND status<>'cancelled';
  IF v_found<>v_wanted THEN RAISE EXCEPTION 'booking_not_found'; END IF;
  -- One session is one location and one time.
  IF (SELECT count(DISTINCT (location_id,scheduled_start)) FROM public.bookings WHERE id=ANY(p_booking_ids))<>1
    OR NOT COALESCE(public.can_manage_booking_location(v_tenant,v_location),false)
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;

  UPDATE public.bookings SET coach_id=p_coach_id WHERE id=ANY(p_booking_ids);
  RETURN v_found;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_session_coach(uuid[],uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_session_coach(uuid[],uuid) TO authenticated;
COMMIT;
