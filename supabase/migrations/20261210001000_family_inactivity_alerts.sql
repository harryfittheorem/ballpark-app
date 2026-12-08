-- Migration: family_inactivity_alerts
-- Purpose: Deduplication log for inactivity push alerts sent to coaches/GMs.
--          Prevents duplicate notifications when the daily cron fires.

BEGIN;

CREATE TABLE IF NOT EXISTS public.family_inactivity_alerts (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES public.tenants(id),
  family_id       UUID NOT NULL REFERENCES public.families(id),
  kid_id          UUID NOT NULL REFERENCES public.kids(id),
  alert_days      INTEGER NOT NULL CHECK (alert_days IN (7, 14, 30)),
  sent_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Expression-based unique constraint must be a separate unique index in PostgreSQL
CREATE UNIQUE INDEX idx_inactivity_alerts_dedup
  ON public.family_inactivity_alerts (kid_id, alert_days, DATE_TRUNC('day', sent_at AT TIME ZONE 'UTC'));

CREATE INDEX idx_inactivity_alerts_kid_days
  ON public.family_inactivity_alerts (kid_id, alert_days, sent_at DESC);

ALTER TABLE public.family_inactivity_alerts ENABLE ROW LEVEL SECURITY;

-- Only service_role (cron) may read/write this table
CREATE POLICY "service_role_only_inactivity_alerts"
  ON public.family_inactivity_alerts
  FOR ALL
  USING (FALSE);

COMMIT;
