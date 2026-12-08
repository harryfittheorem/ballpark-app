-- Migration: crm_lead_notes + crm_action_items
-- Purpose: Store call notes and action items logged against CRM leads/contacts.

BEGIN;

CREATE TABLE public.crm_lead_notes (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id),
  contact_id  TEXT NOT NULL,
  note_type   TEXT NOT NULL DEFAULT 'call' CHECK (note_type IN ('call', 'email', 'sms', 'meeting')),
  body        TEXT NOT NULL,
  outcome     TEXT CHECK (outcome IN ('interested', 'not_interested', 'follow_up', 'no_answer', NULL)),
  created_by  UUID REFERENCES auth.users(id),
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_crm_lead_notes_contact ON public.crm_lead_notes (tenant_id, contact_id, created_at DESC);

ALTER TABLE public.crm_lead_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_crm_notes"
  ON public.crm_lead_notes FOR ALL TO authenticated
  USING (tenant_id IN (
    SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid()
  ))
  WITH CHECK (tenant_id IN (
    SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid()
  ));

-- -------------------------------------------------------------------------

CREATE TABLE public.crm_action_items (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES public.tenants(id),
  contact_id   TEXT NOT NULL,
  title        TEXT NOT NULL,
  due_date     DATE,
  assigned_to  UUID REFERENCES auth.users(id),
  completed    BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  created_by   UUID REFERENCES auth.users(id),
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_crm_action_items_contact ON public.crm_action_items (tenant_id, contact_id, completed, due_date);

ALTER TABLE public.crm_action_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_crm_actions"
  ON public.crm_action_items FOR ALL TO authenticated
  USING (tenant_id IN (
    SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid()
  ))
  WITH CHECK (tenant_id IN (
    SELECT tenant_id FROM public.staff_locations WHERE user_id = auth.uid()
  ));

COMMIT;
