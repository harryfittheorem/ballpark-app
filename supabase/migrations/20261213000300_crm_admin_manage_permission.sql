-- Allow admin role to have manager-level CRM access.
-- Previously only 'owner' and 'super_admin' got manage=true;
-- admins (GMs) need the same capability to create/edit workflows and forms.
CREATE OR REPLACE FUNCTION public.crm_suite_manager(p_location uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT crm_can_access((auth.jwt()->>'tenant_id')::uuid, p_location) AND (
    auth.jwt()->>'app_role' IN ('owner', 'admin', 'super_admin')
    OR EXISTS (
      SELECT 1 FROM crm_operators
      WHERE user_id = auth.uid() AND location_id = p_location AND access_role = 'manager'
    )
  );
$$;
