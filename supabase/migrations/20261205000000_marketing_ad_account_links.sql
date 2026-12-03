-- Location → Meta ad account assignment for Clubhouse marketing reports.
-- Not applied by this change. Dev and prod share one Supabase project.
-- Apply only after review. Do not run this against the shared database from CI.
-- Idempotent: safe to run again if the table, indexes, and policies already exist.

CREATE TABLE IF NOT EXISTS public.marketing_ad_account_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  ad_account_id text NOT NULL,
  ad_account_name text,
  allow_shared boolean NOT NULL DEFAULT false,
  linked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketing_ad_account_links_location_id_key UNIQUE (location_id),
  CONSTRAINT marketing_ad_account_links_ad_account_id_format CHECK (ad_account_id ~ '^act_[0-9]+$')
);

-- One exclusive account maps to one location. Shared rows (allow_shared)
-- are outside this index so the same account can be assigned again.
CREATE UNIQUE INDEX IF NOT EXISTS marketing_ad_account_links_exclusive_ad_account
  ON public.marketing_ad_account_links (ad_account_id)
  WHERE allow_shared = false;

CREATE INDEX IF NOT EXISTS marketing_ad_account_links_ad_account_id_idx
  ON public.marketing_ad_account_links (ad_account_id);

DROP TRIGGER IF EXISTS marketing_ad_account_links_set_updated_at ON public.marketing_ad_account_links;
CREATE TRIGGER marketing_ad_account_links_set_updated_at
  BEFORE UPDATE ON public.marketing_ad_account_links
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- HQ (super_admin): full access, including allow_shared.
-- Tenant admins: full access for every location in their tenant, including allow_shared.
-- Owners: select, insert, update, and delete only for locations they belong to.
-- An owner with no staff_locations rows is tenant-wide, matching locations_owner_select.
-- An owner with staff_locations rows is limited to those locations.
-- Owners cannot set or change allow_shared.
CREATE OR REPLACE FUNCTION public.marketing_ad_account_can_manage(p_location uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.locations l
       WHERE l.id = p_location
         AND (
           COALESCE(auth.jwt() ->> 'app_role', '') = 'super_admin'
           OR (
             COALESCE(auth.jwt() ->> 'app_role', '') = 'admin'
             AND l.tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid
           )
           OR (
             COALESCE(auth.jwt() ->> 'app_role', '') = 'owner'
             AND l.tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid
             AND (
               NOT EXISTS (
                 SELECT 1 FROM public.staff_locations sl WHERE sl.user_id = auth.uid()
               )
               OR EXISTS (
                 SELECT 1
                   FROM public.staff_locations sl
                  WHERE sl.user_id = auth.uid()
                    AND sl.location_id = l.id
               )
             )
           )
         )
    );
$$;

REVOKE ALL ON FUNCTION public.marketing_ad_account_can_manage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.marketing_ad_account_can_manage(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.marketing_ad_account_links_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  jwt_role text := COALESCE(auth.jwt() ->> 'app_role', '');
  request_role text := COALESCE(auth.jwt() ->> 'role', '');
BEGIN
  IF request_role = 'service_role' OR jwt_role IN ('super_admin', 'admin') THEN
    RETURN NEW;
  END IF;
  IF NEW.allow_shared IS TRUE
     OR (TG_OP = 'UPDATE' AND NEW.allow_shared IS DISTINCT FROM OLD.allow_shared) THEN
    RAISE EXCEPTION 'allow_shared can only be set by an admin'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS marketing_ad_account_links_guard ON public.marketing_ad_account_links;
CREATE TRIGGER marketing_ad_account_links_guard
  BEFORE INSERT OR UPDATE ON public.marketing_ad_account_links
  FOR EACH ROW EXECUTE FUNCTION public.marketing_ad_account_links_guard();

ALTER TABLE public.marketing_ad_account_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketing_ad_account_links_select ON public.marketing_ad_account_links;
CREATE POLICY marketing_ad_account_links_select
  ON public.marketing_ad_account_links
  FOR SELECT TO authenticated
  USING (public.marketing_ad_account_can_manage(location_id));

DROP POLICY IF EXISTS marketing_ad_account_links_insert ON public.marketing_ad_account_links;
CREATE POLICY marketing_ad_account_links_insert
  ON public.marketing_ad_account_links
  FOR INSERT TO authenticated
  WITH CHECK (
    public.marketing_ad_account_can_manage(location_id)
    AND (
      COALESCE(auth.jwt() ->> 'app_role', '') IN ('super_admin', 'admin')
      OR allow_shared = false
    )
  );

DROP POLICY IF EXISTS marketing_ad_account_links_update ON public.marketing_ad_account_links;
CREATE POLICY marketing_ad_account_links_update
  ON public.marketing_ad_account_links
  FOR UPDATE TO authenticated
  USING (public.marketing_ad_account_can_manage(location_id))
  WITH CHECK (
    public.marketing_ad_account_can_manage(location_id)
    AND (
      COALESCE(auth.jwt() ->> 'app_role', '') IN ('super_admin', 'admin')
      OR allow_shared = false
    )
  );

DROP POLICY IF EXISTS marketing_ad_account_links_delete ON public.marketing_ad_account_links;
CREATE POLICY marketing_ad_account_links_delete
  ON public.marketing_ad_account_links
  FOR DELETE TO authenticated
  USING (public.marketing_ad_account_can_manage(location_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketing_ad_account_links TO authenticated;
