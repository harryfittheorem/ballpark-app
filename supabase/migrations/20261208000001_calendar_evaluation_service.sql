-- Additive. Inserts into crm_evaluation_services only when a manager calls it.
-- Does not delete existing mappings. Idempotent for the same location and session type.
-- Not applied by the agent.
BEGIN;
CREATE FUNCTION public.crm_calendar_set_evaluation_service(p_location uuid, p_session_type uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  l crm_locations%ROWTYPE;
  s session_types%ROWTYPE;
BEGIN
  SELECT * INTO l FROM crm_locations WHERE location_id = p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location not authorized'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM locations WHERE id = p_location AND tenant_id = l.tenant_id
  ) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
  IF NOT COALESCE(crm_can_access(l.tenant_id, p_location), false)
     OR NOT crm_suite_manager(p_location) THEN
    RAISE EXCEPTION 'Manager permission required';
  END IF;
  SELECT * INTO s FROM session_types
    WHERE id = p_session_type AND tenant_id = l.tenant_id AND is_active
      AND type_category <> 'cage';
  IF NOT FOUND THEN RAISE EXCEPTION 'Active session type required'; END IF;
  INSERT INTO crm_evaluation_services(location_id, tenant_id, session_type_id)
  VALUES (p_location, l.tenant_id, p_session_type)
  ON CONFLICT (location_id, session_type_id) DO NOTHING;
  RETURN jsonb_build_object(
    'location_id', p_location,
    'session_type_id', s.id,
    'name', s.name,
    'duration', s.duration_minutes,
    'mapped', true
  );
END; $$;

REVOKE ALL ON FUNCTION public.crm_calendar_set_evaluation_service(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_calendar_set_evaluation_service(uuid, uuid) TO authenticated;
COMMENT ON FUNCTION public.crm_calendar_set_evaluation_service(uuid, uuid) IS
  'Manager-only idempotent map of one active session type onto a location for lead calendars. Does not grant anon or service_role.';
COMMIT;
