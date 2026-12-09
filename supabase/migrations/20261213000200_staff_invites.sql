-- Staff invites table: persists invite status so the owner can track who was invited,
-- their role, assigned location, and whether they accepted.
CREATE TABLE IF NOT EXISTS public.staff_invites (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  email       text        NOT NULL,
  name        text,
  role        text        NOT NULL CHECK (role IN ('gm', 'staff', 'instructor')),
  location_id uuid        REFERENCES public.locations(id) ON DELETE SET NULL,
  status      text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'active')),
  invited_at  timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_invites_tenant_id   ON public.staff_invites(tenant_id);
CREATE INDEX IF NOT EXISTS idx_staff_invites_email       ON public.staff_invites(email);
CREATE INDEX IF NOT EXISTS idx_staff_invites_location_id ON public.staff_invites(location_id);

ALTER TABLE public.staff_invites ENABLE ROW LEVEL SECURITY;

-- Owners can read all invites for their tenant
CREATE POLICY staff_invites_owner_select ON public.staff_invites
  FOR SELECT TO authenticated
  USING (
    (auth.jwt() ->> 'app_role') = 'owner'
    AND tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
  );

-- Owners can insert invites for their tenant
CREATE POLICY staff_invites_owner_insert ON public.staff_invites
  FOR INSERT TO authenticated
  WITH CHECK (
    (auth.jwt() ->> 'app_role') = 'owner'
    AND tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
  );

-- Owners can update invite status for their tenant
CREATE POLICY staff_invites_owner_update ON public.staff_invites
  FOR UPDATE TO authenticated
  USING (
    (auth.jwt() ->> 'app_role') = 'owner'
    AND tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
  )
  WITH CHECK (
    (auth.jwt() ->> 'app_role') = 'owner'
    AND tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
  );

-- Super admin cross-tenant visibility
CREATE POLICY staff_invites_super_admin ON public.staff_invites
  FOR SELECT TO authenticated
  USING ((auth.jwt() ->> 'app_role') = 'super_admin');

GRANT SELECT, INSERT, UPDATE ON public.staff_invites TO authenticated;
