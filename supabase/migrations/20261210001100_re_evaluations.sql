-- Migration: re_evaluations
-- Purpose: Tracks periodic re-evaluation sessions for each athlete.
--          Coaches record exit velocity and notes; athletes/parents view their history.

BEGIN;

CREATE TABLE IF NOT EXISTS public.re_evaluations (
  id                    UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES public.tenants(id),
  kid_id                UUID NOT NULL REFERENCES public.kids(id),
  location_id           UUID NOT NULL REFERENCES public.locations(id),
  evaluated_by          UUID NOT NULL REFERENCES auth.users(id),
  evaluated_on          DATE NOT NULL DEFAULT CURRENT_DATE,
  avg_exit_velocity     NUMERIC(5,1),
  peak_exit_velocity    NUMERIC(5,1),
  notes                 TEXT,
  next_evaluation_date  DATE,
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_re_evaluations_kid_id
  ON public.re_evaluations (kid_id, evaluated_on DESC);

ALTER TABLE public.re_evaluations ENABLE ROW LEVEL SECURITY;

-- Coaches (in coaches table) can read/write for their tenant
CREATE POLICY "coaches_read_write_re_evaluations"
  ON public.re_evaluations
  FOR ALL
  TO authenticated
  USING (
    tenant_id IN (
      SELECT c.tenant_id FROM public.coaches c WHERE c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    tenant_id IN (
      SELECT c.tenant_id FROM public.coaches c WHERE c.user_id = auth.uid()
    )
  );

-- Staff/admins (in staff_locations) can read/write for their tenant
CREATE POLICY "staff_read_write_re_evaluations"
  ON public.re_evaluations
  FOR ALL
  TO authenticated
  USING (
    tenant_id IN (
      SELECT sl.tenant_id FROM public.staff_locations sl WHERE sl.user_id = auth.uid()
    )
  )
  WITH CHECK (
    tenant_id IN (
      SELECT sl.tenant_id FROM public.staff_locations sl WHERE sl.user_id = auth.uid()
    )
  );

-- Parents can read their own kid's re-evaluations (read-only)
CREATE POLICY "parents_read_own_re_evaluations"
  ON public.re_evaluations
  FOR SELECT
  TO authenticated
  USING (
    kid_id IN (
      SELECT k.id
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
      WHERE f.parent_user_id = auth.uid()
    )
  );

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION public.re_evaluations_set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER re_evaluations_updated_at
  BEFORE UPDATE ON public.re_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.re_evaluations_set_updated_at();

COMMIT;
