-- Add per-appointment note field to crm_lead_appointments.
-- Staff can record appointment-specific notes (e.g. parent instructions, scout comments)
-- that are distinct from the contact's private CRM note.

ALTER TABLE public.crm_lead_appointments ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
