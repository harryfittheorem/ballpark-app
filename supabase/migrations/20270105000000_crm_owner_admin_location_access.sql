-- Owners, admins and super_admins no longer need a staff_locations row to use a
-- location's CRM in their own tenant. Found in the Front Desk test run:
--   * SMS/email controls said "Your account is not assigned to this location"
--   * call notes and tasks failed with 403 (no GRANT, staff_locations-only policy)
-- Staff and coaches keep their existing grant rules. Tenant isolation is unchanged.
-- Not applied by the agent: review, then apply with `supabase db push`.
BEGIN;

-- 1. crm_can_access: owner, admin and super_admin of the tenant pass for any location in it.
CREATE OR REPLACE FUNCTION public.crm_can_access(p_tenant uuid, p_location uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(
    auth.uid() IS NOT NULL
    AND p_tenant = (auth.jwt()->>'tenant_id')::uuid
    AND EXISTS (SELECT 1 FROM locations WHERE id = p_location AND tenant_id = p_tenant)
    AND (
      auth.jwt()->>'app_role' IN ('owner', 'admin', 'super_admin')
      OR (
        EXISTS (SELECT 1 FROM staff_locations WHERE user_id = auth.uid() AND location_id = p_location)
        AND NOT EXISTS (
          SELECT 1 FROM crm_operators
          WHERE user_id = auth.uid() AND location_id = p_location AND access_role = 'corporate'
        )
        AND (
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
    ),
    false
  );
$$;

-- 2. crm_messaging_control checks staff_locations directly (not crm_can_access).
-- Patch the live definition in place so nothing else in the function changes.
-- p_role is already limited to owner/admin/super_admin and the location must belong
-- to p_tenant, so dropping the assignment test keeps the tenant boundary.
DO $patch$
DECLARE
  fn regprocedure := 'public.crm_messaging_control(uuid,uuid,text,uuid,text,text,jsonb)'::regprocedure;
  def text;
  needle constant text := E'\n     OR NOT EXISTS(SELECT 1 FROM public.staff_locations WHERE user_id=p_actor AND location_id=p_location)';
BEGIN
  def := pg_get_functiondef(fn);
  IF position(needle IN def) = 0 THEN
    IF def LIKE '%staff_locations WHERE user_id=p_actor AND location_id=p_location%' THEN
      RAISE EXCEPTION 'crm_messaging_control staff_locations check found but not in the expected form; patch by hand';
    END IF;
    RETURN; -- already patched
  END IF;
  EXECUTE replace(def, needle, '');
END
$patch$;

-- 3. Call notes and tasks: table privileges were never granted, and the policy only
-- admitted staff_locations rows. Owners/admins/super_admins of the tenant and
-- assigned staff may read and write their tenant's rows.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_lead_notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_action_items TO authenticated;

DROP POLICY IF EXISTS "tenant_crm_notes" ON public.crm_lead_notes;
CREATE POLICY "tenant_crm_notes"
  ON public.crm_lead_notes FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(auth.jwt()->>'tenant_id', '')::uuid
    AND (
      auth.jwt()->>'app_role' IN ('owner', 'admin', 'super_admin')
      OR tenant_id IN (SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid())
    )
  )
  WITH CHECK (
    tenant_id = NULLIF(auth.jwt()->>'tenant_id', '')::uuid
    AND (
      auth.jwt()->>'app_role' IN ('owner', 'admin', 'super_admin')
      OR tenant_id IN (SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "tenant_crm_actions" ON public.crm_action_items;
CREATE POLICY "tenant_crm_actions"
  ON public.crm_action_items FOR ALL TO authenticated
  USING (
    tenant_id = NULLIF(auth.jwt()->>'tenant_id', '')::uuid
    AND (
      auth.jwt()->>'app_role' IN ('owner', 'admin', 'super_admin')
      OR tenant_id IN (SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid())
    )
  )
  WITH CHECK (
    tenant_id = NULLIF(auth.jwt()->>'tenant_id', '')::uuid
    AND (
      auth.jwt()->>'app_role' IN ('owner', 'admin', 'super_admin')
      OR tenant_id IN (SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid())
    )
  );

COMMIT;
