-- Daily GM checklist: HQ defaults, per-location overrides, one run per
-- location per local date, checkbox items, and a rule-change audit.
-- Also records when a family confirmed an appointment. Lead appointments are
-- inserted with bookings.status = 'confirmed', so status cannot mean
-- "confirmed with the family".
--
-- Not applied by the agent. Dev and prod share one database; apply only
-- after review. Does not change release locks.
--
-- Re-evaluation items are computed from memberships.started_at (location
-- timezone) plus the absence of a future evaluation booking. See
-- portal/lib/checklist/logic.ts.

BEGIN;

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS confirmed_with_family_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_with_family_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.bookings.confirmed_with_family_at IS
  'When staff recorded that the family confirmed this appointment. Null means not confirmed with the family. Independent of bookings.status.';
COMMENT ON COLUMN public.bookings.confirmed_with_family_by IS
  'Staff user who recorded confirmed_with_family_at.';

CREATE INDEX IF NOT EXISTS bookings_unconfirmed_family_idx
  ON public.bookings (location_id, scheduled_start)
  WHERE confirmed_with_family_at IS NULL
    AND status IN ('pending', 'confirmed');

CREATE TABLE IF NOT EXISTS public.gm_checklist_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id uuid REFERENCES public.locations(id) ON DELETE CASCADE,
  source_key text NOT NULL CHECK (source_key IN (
    'appointments_to_confirm',
    'declined_payments',
    'first_day_members',
    'reeval_due',
    'pack_renewals'
  )),
  section text NOT NULL CHECK (char_length(section) BETWEEN 1 AND 40),
  priority text NOT NULL CHECK (priority IN ('must_do', 'nice_to_have')),
  enabled boolean NOT NULL DEFAULT true,
  locked boolean NOT NULL DEFAULT false,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT gm_checklist_rules_scope_chk CHECK (
    (tenant_id IS NULL AND location_id IS NULL)
    OR (tenant_id IS NOT NULL AND location_id IS NOT NULL)
  ),
  CONSTRAINT gm_checklist_rules_locked_chk CHECK (
    locked = false OR (tenant_id IS NULL AND location_id IS NULL)
  )
);

-- One HQ default and one override per location, per closed-catalogue source.
CREATE UNIQUE INDEX IF NOT EXISTS gm_checklist_rules_hq_source_idx
  ON public.gm_checklist_rules (source_key)
  WHERE tenant_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS gm_checklist_rules_location_source_idx
  ON public.gm_checklist_rules (location_id, source_key)
  WHERE location_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS gm_checklist_rules_tenant_idx
  ON public.gm_checklist_rules (tenant_id);

CREATE TABLE IF NOT EXISTS public.gm_checklist_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  timezone text NOT NULL,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'empty')),
  generated_at timestamptz NOT NULL DEFAULT now(),
  rule_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gm_checklist_runs_location_date_key UNIQUE (location_id, local_date)
);

CREATE INDEX IF NOT EXISTS gm_checklist_runs_tenant_date_idx
  ON public.gm_checklist_runs (tenant_id, local_date DESC);

CREATE TABLE IF NOT EXISTS public.gm_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.gm_checklist_runs(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  rule_id uuid REFERENCES public.gm_checklist_rules(id) ON DELETE SET NULL,
  source_key text NOT NULL,
  section text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('must_do', 'nice_to_have')),
  entity_key text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  detail text CHECK (detail IS NULL OR char_length(detail) <= 300),
  kid_id uuid,
  family_id uuid,
  membership_id uuid,
  booking_id uuid,
  payment_event_id uuid,
  sort_order integer NOT NULL DEFAULT 0,
  completed_at timestamptz,
  completed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gm_checklist_items_run_entity_key UNIQUE (run_id, source_key, entity_key)
);

CREATE INDEX IF NOT EXISTS gm_checklist_items_run_idx
  ON public.gm_checklist_items (run_id, sort_order);

CREATE INDEX IF NOT EXISTS gm_checklist_items_booking_idx
  ON public.gm_checklist_items (booking_id)
  WHERE booking_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.gm_checklist_rule_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid,
  tenant_id uuid,
  location_id uuid,
  source_key text NOT NULL,
  actor_id uuid,
  actor_role text,
  via text NOT NULL CHECK (via IN ('ui', 'agent', 'seed', 'system')),
  action text NOT NULL CHECK (action IN ('create', 'update', 'toggle')),
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gm_checklist_rule_audit_location_idx
  ON public.gm_checklist_rule_audit (location_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.gm_checklist_enforce_location_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.locations
    WHERE id = NEW.location_id AND tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'location does not belong to tenant';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gm_checklist_rules_location ON public.gm_checklist_rules;
CREATE TRIGGER trg_gm_checklist_rules_location
  BEFORE INSERT OR UPDATE ON public.gm_checklist_rules
  FOR EACH ROW EXECUTE FUNCTION public.gm_checklist_enforce_location_tenant();

DROP TRIGGER IF EXISTS trg_gm_checklist_runs_location ON public.gm_checklist_runs;
CREATE TRIGGER trg_gm_checklist_runs_location
  BEFORE INSERT OR UPDATE ON public.gm_checklist_runs
  FOR EACH ROW EXECUTE FUNCTION public.gm_checklist_enforce_location_tenant();

DROP TRIGGER IF EXISTS trg_gm_checklist_items_location ON public.gm_checklist_items;
CREATE TRIGGER trg_gm_checklist_items_location
  BEFORE INSERT OR UPDATE ON public.gm_checklist_items
  FOR EACH ROW EXECUTE FUNCTION public.gm_checklist_enforce_location_tenant();

DROP TRIGGER IF EXISTS trg_gm_checklist_rules_updated_at ON public.gm_checklist_rules;
CREATE TRIGGER trg_gm_checklist_rules_updated_at
  BEFORE UPDATE ON public.gm_checklist_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_gm_checklist_runs_updated_at ON public.gm_checklist_runs;
CREATE TRIGGER trg_gm_checklist_runs_updated_at
  BEFORE UPDATE ON public.gm_checklist_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_gm_checklist_items_updated_at ON public.gm_checklist_items;
CREATE TRIGGER trg_gm_checklist_items_updated_at
  BEFORE UPDATE ON public.gm_checklist_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Server-only, same as assistant_knowledge. The portal checks the signed-in
-- role before using the service role. No client policies.
ALTER TABLE public.gm_checklist_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gm_checklist_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gm_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gm_checklist_rule_audit ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.gm_checklist_rules FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.gm_checklist_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.gm_checklist_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.gm_checklist_rule_audit FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gm_checklist_enforce_location_tenant() FROM PUBLIC, anon, authenticated;

INSERT INTO public.gm_checklist_rules
  (tenant_id, location_id, source_key, section, priority, enabled, locked, params, sort_order)
VALUES
  (NULL, NULL, 'appointments_to_confirm', 'Confirm appointments', 'must_do', true, false, '{"horizon_hours":48}'::jsonb, 10),
  (NULL, NULL, 'declined_payments', 'Payments', 'must_do', true, false, '{"window_days":7}'::jsonb, 20),
  (NULL, NULL, 'first_day_members', 'First day', 'must_do', true, false, '{"visit_numbers":[1]}'::jsonb, 30),
  (NULL, NULL, 'reeval_due', 'Re-evaluations', 'must_do', true, false, '{"milestones":[30,60,90],"lead_days":5}'::jsonb, 40),
  (NULL, NULL, 'pack_renewals', 'Pack renewals', 'nice_to_have', true, false, '{"sessions_remaining_lte":1,"expiring_within_days":14}'::jsonb, 50)
ON CONFLICT (source_key) WHERE tenant_id IS NULL DO NOTHING;

-- Hourly tick. The edge function generates a location during its 6 AM hour,
-- and later the same local day if that hour was missed. Re-runs are idempotent.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron not installed — skipping generate-gm-checklists schedule';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_net not installed — skipping generate-gm-checklists schedule';
    RETURN;
  END IF;

  BEGIN
    PERFORM cron.unschedule('generate-gm-checklists');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  PERFORM cron.schedule(
    'generate-gm-checklists',
    '5 * * * *',
    $job$
      SELECT net.http_post(
        url := current_setting('app.settings.supabase_url', true)
                 || '/functions/v1/generate-gm-checklists',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key', true)
        ),
        body := '{}'::jsonb
      ) AS request_id;
    $job$
  );
  RAISE NOTICE 'pg_cron: generate-gm-checklists scheduled hourly at minute 5';
END;
$$;

COMMIT;
