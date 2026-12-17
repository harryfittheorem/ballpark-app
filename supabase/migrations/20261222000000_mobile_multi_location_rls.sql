-- =============================================================================
-- Mobile Multi-Location Switching & Management — RLS & Helper RPC Alignment
-- =============================================================================
-- 1. Grants `super_admin` full manage access on `coach_locations` and
--    `staff_locations` so app owners can assign/remove coaches and admins
--    across locations from the mobile app.
-- 2. Keeps `locations` INSERT and UPDATE strictly restricted to `super_admin`
--    (removes the legacy authenticated `locations_owner_update_stripe` policy
--    that allowed owner/admin direct UPDATEs; portal Stripe Connect routes use
--    the service-role client) and grants INSERT on `public.locations` to
--    `authenticated` so `super_admin` RLS policies are reachable.
-- 3. Adds `list_tenant_admin_users(p_tenant_id uuid)` SECURITY DEFINER RPC so
--    owners and super_admins can list admin users in a tenant for
--    `staff_locations` assignment without exposing `auth.users` directly.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. coach_locations: super_admin full manage access
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS coach_locations_super_admin_manage ON public.coach_locations;

CREATE POLICY coach_locations_super_admin_manage ON public.coach_locations
  FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'app_role') = 'super_admin')
  WITH CHECK ((auth.jwt() ->> 'app_role') = 'super_admin');


-- -----------------------------------------------------------------------------
-- 2. staff_locations: upgrade super_admin from SELECT-only to full manage
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS staff_locations_super_admin ON public.staff_locations;
DROP POLICY IF EXISTS staff_locations_super_admin_manage ON public.staff_locations;

CREATE POLICY staff_locations_super_admin_manage ON public.staff_locations
  FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'app_role') = 'super_admin')
  WITH CHECK ((auth.jwt() ->> 'app_role') = 'super_admin');


-- -----------------------------------------------------------------------------
-- 3. locations: restrict INSERT & UPDATE strictly to super_admin
-- -----------------------------------------------------------------------------
-- Remove legacy policy that allowed owner/admin direct UPDATE on locations.
-- Portal routes that update Stripe fields use the service-role client.
DROP POLICY IF EXISTS locations_owner_update_stripe ON public.locations;

-- Ensure super_admin INSERT and UPDATE policies are present.
DROP POLICY IF EXISTS locations_insert_super_admin ON public.locations;
CREATE POLICY locations_insert_super_admin ON public.locations
  FOR INSERT TO authenticated
  WITH CHECK ((auth.jwt() ->> 'app_role') = 'super_admin');

DROP POLICY IF EXISTS locations_update_super_admin ON public.locations;
CREATE POLICY locations_update_super_admin ON public.locations
  FOR UPDATE TO authenticated
  USING ((auth.jwt() ->> 'app_role') = 'super_admin')
  WITH CHECK ((auth.jwt() ->> 'app_role') = 'super_admin');

-- Base table privilege so super_admin RLS INSERT/UPDATE policies are reachable.
GRANT SELECT, INSERT, UPDATE ON public.locations TO authenticated;


-- -----------------------------------------------------------------------------
-- 4. RPC: list_tenant_admin_users
--    Lists admin users eligible for staff_locations assignment.
--    Callable only by `owner` (scoped to their JWT tenant_id) or `super_admin`
--    (scoped to p_tenant_id when provided, or all tenants when NULL).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_tenant_admin_users(
  p_tenant_id uuid DEFAULT NULL
)
RETURNS TABLE (
  user_id   uuid,
  email     text,
  full_name text,
  tenant_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role      text;
  v_tenant_id uuid;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  IF v_role = 'owner' THEN
    v_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
    IF v_tenant_id IS NULL THEN
      RAISE EXCEPTION 'Missing tenant_id claim';
    END IF;
  ELSIF v_role = 'super_admin' THEN
    v_tenant_id := p_tenant_id;
  ELSE
    RAISE EXCEPTION 'Forbidden: only owners and app owners may list admin users';
  END IF;

  RETURN QUERY
  SELECT DISTINCT
    u.id AS user_id,
    COALESCE(u.email, '')::text AS email,
    NULLIF(
      BTRIM(
        COALESCE(
          u.raw_user_meta_data ->> 'full_name',
          CONCAT_WS(
            ' ',
            u.raw_user_meta_data ->> 'first_name',
            u.raw_user_meta_data ->> 'last_name'
          )
        )
      ),
      ''
    )::text AS full_name,
    t.id AS tenant_id
  FROM auth.users u
  JOIN public.tenants t
    ON (
      t.slug = u.raw_user_meta_data ->> 'tenant_slug'
      OR t.id::text = u.raw_user_meta_data ->> 'tenant_id'
      OR EXISTS (
        SELECT 1
          FROM public.staff_locations sl
         WHERE sl.user_id = u.id
           AND sl.tenant_id = t.id
      )
    )
  WHERE (
      u.raw_user_meta_data ->> 'app_role' IN ('admin', 'staff')
      OR EXISTS (
        SELECT 1
          FROM public.staff_locations sl
         WHERE sl.user_id = u.id
           AND sl.tenant_id = t.id
      )
    )
    AND (v_tenant_id IS NULL OR t.id = v_tenant_id)
  ORDER BY full_name NULLS LAST, email;
END;
$$;

ALTER FUNCTION public.list_tenant_admin_users(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_tenant_admin_users(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_tenant_admin_users(uuid) TO authenticated;


-- -----------------------------------------------------------------------------
-- 5. RPC: list_tenant_coaches_for_assignment
--    Lists active coaches eligible for coach_locations assignment.
--    Needed because `coaches_admin_select_staff_locations` restricts `admin`
--    direct SELECT on `public.coaches` to coaches already assigned to one of
--    the admin's locations, which would otherwise prevent Location Admins from
--    seeing unassigned coaches or coaches at other tenant locations to assign.
--    Callable only by `admin`, `owner` (strictly scoped to JWT tenant_id), or
--    `super_admin` (scoped to p_tenant_id when provided, or all tenants when NULL).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_tenant_coaches_for_assignment(
  p_tenant_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id         uuid,
  tenant_id  uuid,
  first_name text,
  last_name  text,
  specialty  text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role      text;
  v_tenant_id uuid;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  IF v_role IN ('admin', 'owner') THEN
    v_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
    IF v_tenant_id IS NULL THEN
      RAISE EXCEPTION 'Missing tenant_id claim';
    END IF;
  ELSIF v_role = 'super_admin' THEN
    v_tenant_id := p_tenant_id;
  ELSE
    RAISE EXCEPTION 'Forbidden: only admins, owners, and app owners may list coaches for assignment';
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    c.tenant_id,
    c.first_name::text,
    c.last_name::text,
    c.specialty::text
  FROM public.coaches c
  WHERE c.is_active = true
    AND (v_tenant_id IS NULL OR c.tenant_id = v_tenant_id)
  ORDER BY c.first_name ASC, c.last_name ASC;
END;
$$;

ALTER FUNCTION public.list_tenant_coaches_for_assignment(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_tenant_coaches_for_assignment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_tenant_coaches_for_assignment(uuid) TO authenticated;
