-- Track when a family last opened the mobile app.
-- Used by portal at-risk scoring: > 14 days inactive → medium risk.
ALTER TABLE public.families
  ADD COLUMN IF NOT EXISTS last_active_at timestamptz;
