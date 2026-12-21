-- =============================================================================
-- Task #924: HQ Monthly Franchisor Royalty Billing
-- =============================================================================
-- 1. hq_royalty_config               — Franchisor (Infinite Hitting HQ) receiving
--                                      Stripe account & default royalty rate (6%)
-- 2. location_royalty_payment_methods — Per-location ACH Direct Debit mandate &
--                                      Stripe customer / us_bank_account refs
-- 3. royalty_statements              — Monthly per-location royalty statements
--                                      UNIQUE (location_id, billing_month)
-- 4. royalty_statement_adjustments   — Manual line-item credits/debits on drafts
-- 5. royalty_collection_attempts     — Idempotent ACH charge attempt ledger
-- =============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. HQ FRANCHISOR ROYALTY CONFIG
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hq_royalty_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hq_tenant_id uuid NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  default_royalty_rate numeric(6, 4) NOT NULL DEFAULT 0.0600
    CHECK (default_royalty_rate >= 0 AND default_royalty_rate <= 1),
  franchisor_stripe_account_id text,
  franchisor_account_name text,
  franchisor_account_status text NOT NULL DEFAULT 'not_connected'
    CHECK (franchisor_account_status IN ('not_connected', 'pending', 'connected', 'restricted')),
  notification_email text,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.hq_royalty_config IS
  'Franchisor (Infinite Hitting HQ) receiving Stripe account and default monthly royalty rate (6%).';

-- Seed default HQ config row when the primary Infinite Hitting tenant exists.
INSERT INTO public.hq_royalty_config (hq_tenant_id, default_royalty_rate)
SELECT id, 0.0600
FROM public.tenants
WHERE id = '00000000-0000-0000-0000-000000000001'
ON CONFLICT (hq_tenant_id) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. LOCATION ROYALTY ACH PAYMENT METHODS / MANDATES
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.location_royalty_payment_methods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL UNIQUE REFERENCES public.locations(id) ON DELETE CASCADE,
  stripe_customer_id text NOT NULL,
  stripe_payment_method_id text,
  stripe_setup_intent_id text,
  stripe_mandate_id text,
  bank_name text,
  bank_last4 text,
  account_type text,
  mandate_status text NOT NULL DEFAULT 'not_connected'
    CHECK (mandate_status IN ('not_connected', 'pending', 'active', 'revoked', 'failed')),
  authorized_at timestamptz,
  authorized_by uuid,
  authorized_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS location_royalty_pm_tenant_idx
  ON public.location_royalty_payment_methods (tenant_id);

CREATE INDEX IF NOT EXISTS location_royalty_pm_setup_intent_idx
  ON public.location_royalty_payment_methods (stripe_setup_intent_id)
  WHERE stripe_setup_intent_id IS NOT NULL;

COMMENT ON TABLE public.location_royalty_payment_methods IS
  'Franchisee ACH Direct Debit bank account and Stripe mandate references for monthly franchisor royalty collection.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. MONTHLY ROYALTY STATEMENTS
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.royalty_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  billing_month text NOT NULL
    CHECK (billing_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  gross_revenue_cents integer NOT NULL DEFAULT 0 CHECK (gross_revenue_cents >= 0),
  refunds_cents integer NOT NULL DEFAULT 0 CHECK (refunds_cents >= 0),
  net_eligible_revenue_cents integer NOT NULL DEFAULT 0 CHECK (net_eligible_revenue_cents >= 0),
  royalty_rate numeric(6, 4) NOT NULL DEFAULT 0.0600
    CHECK (royalty_rate >= 0 AND royalty_rate <= 1),
  calculated_royalty_cents integer NOT NULL DEFAULT 0 CHECK (calculated_royalty_cents >= 0),
  adjustment_cents integer NOT NULL DEFAULT 0,
  total_due_cents integer NOT NULL DEFAULT 0 CHECK (total_due_cents >= 0),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'ready', 'processing', 'paid', 'failed')),
  stripe_payment_intent_id text,
  stripe_transfer_destination text,
  idempotency_key text,
  charge_initiated_at timestamptz,
  charge_initiated_by uuid,
  paid_at timestamptz,
  failed_at timestamptz,
  failure_reason text,
  receipt_url text,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT royalty_statements_location_month_unique UNIQUE (location_id, billing_month)
);

CREATE UNIQUE INDEX IF NOT EXISTS royalty_statements_stripe_pi_unique
  ON public.royalty_statements (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS royalty_statements_month_idx
  ON public.royalty_statements (billing_month, status);

CREATE INDEX IF NOT EXISTS royalty_statements_tenant_month_idx
  ON public.royalty_statements (tenant_id, billing_month DESC);

COMMENT ON TABLE public.royalty_statements IS
  'One monthly franchisor royalty statement per (location_id, billing_month) with idempotency protection against duplicate charges.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. ROYALTY STATEMENT LINE-ITEM ADJUSTMENTS
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.royalty_statement_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.royalty_statements(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  amount_cents integer NOT NULL CHECK (amount_cents <> 0),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 2 AND 500),
  created_by uuid,
  created_by_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS royalty_statement_adjustments_stmt_idx
  ON public.royalty_statement_adjustments (statement_id, created_at);

COMMENT ON TABLE public.royalty_statement_adjustments IS
  'Manual HQ credits (negative amount_cents) or debits (positive amount_cents) applied to a monthly royalty statement before collection.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. ROYALTY COLLECTION ATTEMPTS
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.royalty_collection_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.royalty_statements(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  billing_month text NOT NULL
    CHECK (billing_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  attempt_number integer NOT NULL CHECK (attempt_number >= 1),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  idempotency_key text NOT NULL UNIQUE,
  stripe_payment_intent_id text,
  stripe_customer_id text,
  stripe_payment_method_id text,
  stripe_destination_account_id text,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'paid', 'failed', 'canceled')),
  failure_code text,
  failure_reason text,
  initiated_by uuid,
  initiated_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT royalty_collection_attempts_stmt_attempt_unique UNIQUE (statement_id, attempt_number)
);

CREATE INDEX IF NOT EXISTS royalty_collection_attempts_stmt_idx
  ON public.royalty_collection_attempts (statement_id, attempt_number DESC);

CREATE INDEX IF NOT EXISTS royalty_collection_attempts_pi_idx
  ON public.royalty_collection_attempts (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;

COMMENT ON TABLE public.royalty_collection_attempts IS
  'Audit ledger of every HQ-initiated ACH royalty collection attempt with deterministic idempotency keys.';

-- ─────────────────────────────────────────────────────────────────────────────
-- RLS & GRANTS
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.hq_royalty_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_royalty_payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.royalty_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.royalty_statement_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.royalty_collection_attempts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Service role full access on all 5 tables
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'hq_royalty_config' AND policyname = 'hq_royalty_config_service_all') THEN
    CREATE POLICY hq_royalty_config_service_all ON public.hq_royalty_config FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'location_royalty_payment_methods' AND policyname = 'location_royalty_pm_service_all') THEN
    CREATE POLICY location_royalty_pm_service_all ON public.location_royalty_payment_methods FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'royalty_statements' AND policyname = 'royalty_statements_service_all') THEN
    CREATE POLICY royalty_statements_service_all ON public.royalty_statements FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'royalty_statement_adjustments' AND policyname = 'royalty_adjustments_service_all') THEN
    CREATE POLICY royalty_adjustments_service_all ON public.royalty_statement_adjustments FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'royalty_collection_attempts' AND policyname = 'royalty_attempts_service_all') THEN
    CREATE POLICY royalty_attempts_service_all ON public.royalty_collection_attempts FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  -- Owner / Admin read-only access for their own tenant
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'location_royalty_payment_methods' AND policyname = 'location_royalty_pm_owner_select') THEN
    CREATE POLICY location_royalty_pm_owner_select ON public.location_royalty_payment_methods
      FOR SELECT TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'royalty_statements' AND policyname = 'royalty_statements_owner_select') THEN
    CREATE POLICY royalty_statements_owner_select ON public.royalty_statements
      FOR SELECT TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'royalty_statement_adjustments' AND policyname = 'royalty_adjustments_owner_select') THEN
    CREATE POLICY royalty_adjustments_owner_select ON public.royalty_statement_adjustments
      FOR SELECT TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'royalty_collection_attempts' AND policyname = 'royalty_attempts_owner_select') THEN
    CREATE POLICY royalty_attempts_owner_select ON public.royalty_collection_attempts
      FOR SELECT TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      );
  END IF;
END $$;

REVOKE ALL ON public.hq_royalty_config FROM anon, authenticated;
GRANT ALL ON public.hq_royalty_config TO service_role;

REVOKE ALL ON public.location_royalty_payment_methods FROM anon, authenticated;
GRANT SELECT ON public.location_royalty_payment_methods TO authenticated;
GRANT ALL ON public.location_royalty_payment_methods TO service_role;

REVOKE ALL ON public.royalty_statements FROM anon, authenticated;
GRANT SELECT ON public.royalty_statements TO authenticated;
GRANT ALL ON public.royalty_statements TO service_role;

REVOKE ALL ON public.royalty_statement_adjustments FROM anon, authenticated;
GRANT SELECT ON public.royalty_statement_adjustments TO authenticated;
GRANT ALL ON public.royalty_statement_adjustments TO service_role;

REVOKE ALL ON public.royalty_collection_attempts FROM anon, authenticated;
GRANT SELECT ON public.royalty_collection_attempts TO authenticated;
GRANT ALL ON public.royalty_collection_attempts TO service_role;
