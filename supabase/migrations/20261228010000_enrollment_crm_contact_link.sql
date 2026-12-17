-- Strictly additive migration: store optional CRM contact identifier on
-- memberships so enrollments started from Contacts (either a family:<uuid>
-- household or a thread:<uuid> unconverted lead) can be linked to the contact
-- record only after enrollment/payment succeeds.

ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS crm_contact_id text;

CREATE INDEX IF NOT EXISTS memberships_tenant_crm_contact_idx
  ON public.memberships (tenant_id, crm_contact_id)
  WHERE crm_contact_id IS NOT NULL;
