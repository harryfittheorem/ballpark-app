-- =============================================================================
-- Task #778: Install refund & chargeback adjustment storage (standalone)
-- =============================================================================
-- Creates ONLY the adjustment and provider-amount tables from the Billing Safety
-- design (billing_adjustments, billing_provider_inputs), the immutability guard,
-- nullable payment_events.stripe_account_id for merchant-scoped matching, and
-- tenant-scoped RLS with owner/admin read access.
--
-- Leaves the rest of Billing Safety (billing_agreements, billing_obligations,
-- billing_requests, billing_reconciliation, payment/location/family guards, and
-- in-app refund RPCs) uninstalled and untouched.
--
-- Idempotent: safe to run more than once.
-- =============================================================================

-- 1. Nullable merchant column on payment_events so new and reconciled payments
--    can be matched by (stripe_payment_intent_id, stripe_account_id).
ALTER TABLE public.payment_events
  ADD COLUMN IF NOT EXISTS stripe_account_id text;

-- 2. Append-only refund & dispute adjustment ledger
CREATE TABLE IF NOT EXISTS public.billing_adjustments (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES public.tenants(id),
  payment_event_id  uuid        NOT NULL REFERENCES public.payment_events(id),
  stripe_account_id text        NOT NULL,
  kind              text        NOT NULL CHECK (kind IN ('refund','dispute','credit','void','write_off')),
  amount_cents      integer     NOT NULL CHECK (amount_cents > 0),
  reason            text        NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 500),
  actor_id          uuid,
  stripe_object_id  text,
  state             text        NOT NULL DEFAULT 'reserved' CHECK (state IN (
    'reserved','unknown','pending','requires_action','succeeded','failed','canceled',
    'needs_response','won','lost','under_review',
    'warning_closed','warning_needs_response','warning_under_review'
  )),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stripe_account_id, kind, stripe_object_id)
);

CREATE INDEX IF NOT EXISTS billing_adjustments_tenant_idx
  ON public.billing_adjustments (tenant_id);
CREATE INDEX IF NOT EXISTS billing_adjustments_payment_event_idx
  ON public.billing_adjustments (payment_event_id);
CREATE INDEX IF NOT EXISTS billing_adjustments_tenant_created_idx
  ON public.billing_adjustments (tenant_id, created_at DESC);

-- 3. Immutability guard on billing_adjustments
CREATE OR REPLACE FUNCTION public.billing_adjustment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Adjustment audit cannot be deleted';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.payment_event_id, NEW.stripe_account_id, NEW.kind, NEW.amount_cents, NEW.reason, NEW.actor_id)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.payment_event_id, OLD.stripe_account_id, OLD.kind, OLD.amount_cents, OLD.reason, OLD.actor_id)
     OR (OLD.stripe_object_id IS NOT NULL AND NEW.stripe_object_id IS DISTINCT FROM OLD.stripe_object_id) THEN
    RAISE EXCEPTION 'Adjustment identity and authorization are immutable';
  END IF;
  IF OLD.kind = 'refund' AND OLD.state IN ('succeeded', 'failed', 'canceled') AND NEW.state <> OLD.state THEN
    NEW.state := OLD.state; -- stale create response cannot regress a settled refund
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS billing_adjustment_guard ON public.billing_adjustments;
CREATE TRIGGER billing_adjustment_guard
  BEFORE UPDATE OR DELETE ON public.billing_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.billing_adjustment_guard();

-- 4. Provider charge/fee/refund snapshot table
CREATE TABLE IF NOT EXISTS public.billing_provider_inputs (
  stripe_account_id      text        NOT NULL,
  stripe_charge_id       text        NOT NULL,
  tenant_id              uuid        NOT NULL REFERENCES public.tenants(id),
  gross_cents            integer     NOT NULL,
  refunded_cents         integer     NOT NULL,
  fee_cents              integer,
  net_cents              integer,
  currency               text        NOT NULL,
  balance_transaction_id text,
  observed_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (stripe_account_id, stripe_charge_id)
);

CREATE INDEX IF NOT EXISTS billing_provider_inputs_tenant_idx
  ON public.billing_provider_inputs (tenant_id);

-- 5. Privileges & tenant-scoped RLS (owner/admin read-only; service_role full access)
ALTER TABLE public.billing_adjustments     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_provider_inputs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.billing_adjustments, public.billing_provider_inputs FROM anon, authenticated;
GRANT SELECT ON public.billing_adjustments, public.billing_provider_inputs TO authenticated;
GRANT ALL ON public.billing_adjustments, public.billing_provider_inputs TO service_role;

REVOKE ALL ON FUNCTION public.billing_adjustment_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_adjustment_guard() TO service_role;

DROP POLICY IF EXISTS billing_adjustments_owner_admin_select ON public.billing_adjustments;
CREATE POLICY billing_adjustments_owner_admin_select ON public.billing_adjustments
  FOR SELECT TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

DROP POLICY IF EXISTS billing_adjustments_service_all ON public.billing_adjustments;
CREATE POLICY billing_adjustments_service_all ON public.billing_adjustments
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS billing_provider_inputs_owner_admin_select ON public.billing_provider_inputs;
CREATE POLICY billing_provider_inputs_owner_admin_select ON public.billing_provider_inputs
  FOR SELECT TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

DROP POLICY IF EXISTS billing_provider_inputs_service_all ON public.billing_provider_inputs;
CREATE POLICY billing_provider_inputs_service_all ON public.billing_provider_inputs
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);
