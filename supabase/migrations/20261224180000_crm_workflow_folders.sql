-- Workflow folders for organizing CRM workflows into tidy groups per location.
BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_workflow_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_workflow_folders_location_idx
  ON public.crm_workflow_folders (location_id, lower(name));

ALTER TABLE public.crm_workflow_folders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_workflow_folders_service_all ON public.crm_workflow_folders;
CREATE POLICY crm_workflow_folders_service_all
  ON public.crm_workflow_folders
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_workflow_folders TO service_role;

COMMIT;
