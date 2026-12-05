-- Owners and super_admins may manage calendars at every location in their
-- tenant. Staff still need an explicit staff_locations grant, and coaches
-- still need a CRM operator role. No new execute privileges. Not applied
-- by the agent.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_can_access(p_tenant uuid, p_location uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(
    auth.uid() IS NOT NULL
    AND p_tenant = (auth.jwt()->>'tenant_id')::uuid
    AND EXISTS (SELECT 1 FROM locations WHERE id = p_location AND tenant_id = p_tenant)
    AND (
      auth.jwt()->>'app_role' IN ('owner', 'super_admin')
      OR (
        EXISTS (SELECT 1 FROM staff_locations WHERE user_id = auth.uid() AND location_id = p_location)
        AND NOT EXISTS (
          SELECT 1 FROM crm_operators
          WHERE user_id = auth.uid() AND location_id = p_location AND access_role = 'corporate'
        )
        AND (
          auth.jwt()->>'app_role' = 'admin'
          OR (
            auth.jwt()->>'app_role' = 'coach'
            AND EXISTS (
              SELECT 1 FROM crm_operators
              WHERE user_id = auth.uid()
                AND tenant_id = p_tenant
                AND location_id = p_location
                AND access_role IN ('front_desk', 'manager')
            )
          )
        )
      )
    ),
    false
  );
$$;

-- Calendar save requires a manager. Owners already qualify. Super_admins of
-- the same tenant qualify the same way. Admins and coaches still need a
-- manager operator row, and crm_can_access still applies the staff grant.
CREATE OR REPLACE FUNCTION public.crm_suite_manager(p_location uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT crm_can_access((auth.jwt()->>'tenant_id')::uuid, p_location) AND (
    auth.jwt()->>'app_role' IN ('owner', 'super_admin')
    OR EXISTS (
      SELECT 1 FROM crm_operators
      WHERE user_id = auth.uid() AND location_id = p_location AND access_role = 'manager'
    )
  );
$$;

-- calendar_events checks staff_locations itself. Same tenant-owner rule.
-- Existing authenticated execute from 20261208000002 is left in place.
CREATE OR REPLACE FUNCTION public.calendar_events(p_location uuid[], p_start timestamptz, p_end timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'sign-in required'; END IF;
  IF COALESCE(auth.jwt()->>'app_role', '') NOT IN ('owner', 'admin', 'coach', 'super_admin')
     OR COALESCE(auth.jwt()->>'tenant_id', '') !~ '^[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;
  IF p_location IS NULL OR cardinality(p_location) = 0 THEN RETURN '[]'::jsonb; END IF;
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
     OR p_end <= p_start OR p_end > p_start + interval '43 days' THEN
    RAISE EXCEPTION 'Date window required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(p_location) AS loc(id)
    WHERE loc.id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM locations l
         WHERE l.id = loc.id AND l.tenant_id = (auth.jwt()->>'tenant_id')::uuid
       )
       OR NOT (
         COALESCE(auth.jwt()->>'app_role', '') IN ('owner', 'super_admin')
         OR EXISTS (
           SELECT 1 FROM staff_locations s
           WHERE s.user_id = auth.uid() AND s.location_id = loc.id
         )
       )
  ) THEN RAISE EXCEPTION 'Location not authorized'; END IF;

  SELECT COALESCE(jsonb_agg(rows.event ORDER BY rows.event->>'starts_at'), '[]'::jsonb)
  INTO result
  FROM (
    SELECT jsonb_build_object(
      'id', b.id,
      'kind', CASE WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN 'lead' ELSE 'member' END,
      'location_id', b.location_id,
      'starts_at', b.scheduled_start,
      'ends_at', b.scheduled_end,
      'status', b.status,
      'staff_id', b.coach_id,
      'staff_name', COALESCE(NULLIF(btrim(co.first_name || ' ' || co.last_name), ''), 'Staff'),
      'room', b.cage_number,
      'calendar_name', CASE
        WHEN b.lead_appointment_id IS NOT NULL THEN COALESCE(
          NULLIF(btrim(a.calendar_snapshot->>'name'), ''),
          NULLIF(btrim(cal.data->>'name'), ''),
          'Lead visit')
        ELSE COALESCE(NULLIF(btrim(st.name), ''), 'Session')
      END,
      'thread_id', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL
        THEN COALESCE(a.thread_id, b.crm_prospect_id) ELSE NULL END,
      'family_id', CASE
        WHEN b.lead_appointment_id IS NULL AND b.crm_prospect_id IS NULL THEN f.id ELSE NULL END,
      'contact_name', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN COALESCE(
          NULLIF(btrim(t.data->>'parent'), ''),
          NULLIF(btrim(t.phone), ''),
          NULLIF(btrim(t.data->>'email'), ''),
          'Lead')
        ELSE COALESCE(
          NULLIF(btrim(f.parent_first_name || ' ' || f.parent_last_name), ''),
          NULLIF(btrim(f.parent_phone), ''),
          NULLIF(btrim(f.parent_email), ''),
          'Member')
      END,
      'contact_phone', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN NULLIF(btrim(t.phone), '')
        ELSE NULLIF(btrim(f.parent_phone), '')
      END,
      'contact_email', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN NULLIF(btrim(t.data->>'email'), '')
        ELSE NULLIF(btrim(f.parent_email), '')
      END,
      'attending', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN
          CASE WHEN NULLIF(btrim(t.data->>'athlete'), '') IS NOT NULL
            AND lower(btrim(t.data->>'athlete')) IS DISTINCT FROM lower(COALESCE(NULLIF(btrim(t.data->>'parent'), ''), ''))
          THEN btrim(t.data->>'athlete') || CASE
            WHEN NULLIF(btrim(t.data->>'age'), '') IS NOT NULL THEN ', ' || btrim(t.data->>'age') ELSE '' END
          ELSE NULL END
        ELSE
          CASE WHEN k.id IS NOT NULL
            AND lower(btrim(k.first_name || ' ' || k.last_name)) IS DISTINCT FROM lower(btrim(COALESCE(f.parent_first_name, '') || ' ' || COALESCE(f.parent_last_name, '')))
          THEN btrim(k.first_name || ' ' || k.last_name) || CASE
            WHEN k.date_of_birth IS NOT NULL AND k.date_of_birth <= CURRENT_DATE
            THEN ', ' || EXTRACT(YEAR FROM age(CURRENT_DATE, k.date_of_birth))::int::text ELSE '' END
          ELSE NULL END
      END
    ) AS event
    FROM bookings b
    LEFT JOIN coaches co ON co.id = b.coach_id AND co.tenant_id = b.tenant_id
    LEFT JOIN kids k ON k.id = b.kid_id
    LEFT JOIN families f ON f.id = k.family_id AND f.tenant_id = b.tenant_id
    LEFT JOIN session_types st ON st.id = b.session_type_id AND st.tenant_id = b.tenant_id
    LEFT JOIN crm_lead_appointments a ON a.id = b.lead_appointment_id
    LEFT JOIN crm_lead_calendars cal ON cal.id = a.calendar_id AND cal.tenant_id = b.tenant_id
    LEFT JOIN crm_threads t ON t.id = COALESCE(a.thread_id, b.crm_prospect_id) AND t.tenant_id = b.tenant_id
    WHERE b.tenant_id = (auth.jwt()->>'tenant_id')::uuid
      AND b.location_id = ANY (p_location)
      AND b.scheduled_start < p_end
      AND b.scheduled_end > p_start
    ORDER BY b.scheduled_start
    LIMIT 2000
  ) rows;
  RETURN result;
END; $$;

-- Drop the default PUBLIC privilege if this statement creates the function.
-- authenticated keeps the privilege from 20261208000002.
REVOKE ALL ON FUNCTION public.calendar_events(uuid[], timestamptz, timestamptz) FROM PUBLIC, anon;

COMMENT ON FUNCTION public.calendar_events(uuid[], timestamptz, timestamptz) IS
  'Read-only window of member and lead bookings. An owner or super_admin may read every location in their tenant. Other staff need a location grant. Does not record attendance.';

-- Lead calendar RPCs read crm_locations. Some facilities were created without
-- that row, so snapshot and save fail before a calendar can be added.
-- Insert only the missing rows. Existing connection, sender, and workflow
-- values are left alone. New locations get the same row from the trigger.
CREATE OR REPLACE FUNCTION public.crm_ensure_location_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public.crm_locations (location_id, tenant_id, timezone)
  VALUES (
    NEW.id,
    NEW.tenant_id,
    COALESCE(NULLIF(btrim(NEW.timezone), ''), 'America/Chicago')
  )
  ON CONFLICT (location_id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_ensure_location_row() FROM PUBLIC, anon, authenticated;

LOCK TABLE public.locations IN SHARE ROW EXCLUSIVE MODE;
DROP TRIGGER IF EXISTS crm_locations_after_location_insert ON public.locations;
CREATE TRIGGER crm_locations_after_location_insert
  AFTER INSERT ON public.locations
  FOR EACH ROW
  EXECUTE FUNCTION public.crm_ensure_location_row();

INSERT INTO public.crm_locations (location_id, tenant_id, timezone)
SELECT l.id,
       l.tenant_id,
       COALESCE(NULLIF(btrim(l.timezone), ''), 'America/Chicago')
FROM public.locations l
WHERE NOT EXISTS (
  SELECT 1 FROM public.crm_locations c WHERE c.location_id = l.id
)
ON CONFLICT (location_id) DO NOTHING;

COMMIT;
