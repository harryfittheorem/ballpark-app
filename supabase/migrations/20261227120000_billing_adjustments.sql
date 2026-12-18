-- Refund and dispute adjustments. Idempotent.
--
-- recordAdjustment in supabase/functions/_shared/billing-reconciliation.ts
-- writes one row per Stripe refund (re_) or dispute (dp_) and then updates
-- that row when the same object is delivered again. The unique key is
-- (stripe_account_id, kind, stripe_object_id). A second partial refund is a
-- different refund id, so it is a second row. A replay of the same id is not.
--
-- This migration does not enable BILLING_SAFETY_ENABLED, does not deploy
-- stripe-webhook, and does not subscribe the Connect endpoint to new events.
--
-- Rollback, only after an explicit decision to remove the ledger:
--   DROP POLICY IF EXISTS billing_adjustments_owner_select ON public.billing_adjustments;
--   DROP POLICY IF EXISTS billing_adjustments_parent_select ON public.billing_adjustments;
--   DROP POLICY IF EXISTS billing_adjustments_service_all ON public.billing_adjustments;
--   DROP POLICY IF EXISTS billing_provider_inputs_service_all ON public.billing_provider_inputs;
--   DROP TRIGGER IF EXISTS billing_adjustment_guard ON public.billing_adjustments;
--   DROP FUNCTION IF EXISTS public.billing_adjustment_guard();
--   DROP TABLE IF EXISTS public.billing_provider_inputs;
--   DROP TABLE IF EXISTS public.billing_adjustments;
--   ALTER TABLE public.payment_events DROP COLUMN IF EXISTS stripe_account_id;
-- Dropping the tables removes the adjustment history. It does not change
-- payment_events cash rows.

CREATE TABLE IF NOT EXISTS public.billing_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  payment_event_id uuid NOT NULL REFERENCES public.payment_events(id),
  stripe_account_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('refund', 'dispute')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 500),
  actor_id uuid,
  stripe_object_id text,
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN (
    'reserved', 'unknown', 'pending', 'requires_action', 'succeeded', 'failed', 'canceled',
    'needs_response', 'under_review', 'charge_refunded', 'won', 'lost',
    'warning_needs_response', 'warning_under_review', 'warning_closed'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS payment_event_id uuid;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS stripe_account_id text;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS kind text;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS amount_cents integer;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS actor_id uuid;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS stripe_object_id text;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS state text;
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.billing_adjustments ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'billing_adjustments_stripe_object_key'
      AND conrelid = 'public.billing_adjustments'::regclass
  ) THEN
    ALTER TABLE public.billing_adjustments
      ADD CONSTRAINT billing_adjustments_stripe_object_key
      UNIQUE (stripe_account_id, kind, stripe_object_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS billing_adjustments_payment_event_idx
  ON public.billing_adjustments (payment_event_id);

-- recordAdjustment reads payment_events.stripe_account_id. Existing cash rows
-- stay null until a new paid receipt is written with the connected account.
ALTER TABLE public.payment_events
  ADD COLUMN IF NOT EXISTS stripe_account_id text;

-- Same function stores the charge's fee and net beside the adjustment.
-- Null fee or net means unknown, not zero.
CREATE TABLE IF NOT EXISTS public.billing_provider_inputs (
  stripe_account_id text NOT NULL,
  stripe_charge_id text NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  gross_cents integer NOT NULL,
  refunded_cents integer NOT NULL,
  fee_cents integer,
  net_cents integer,
  currency text NOT NULL,
  balance_transaction_id text,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (stripe_account_id, stripe_charge_id)
);

CREATE OR REPLACE FUNCTION public.billing_adjustment_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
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
    NEW.state := OLD.state;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS billing_adjustment_guard ON public.billing_adjustments;
CREATE TRIGGER billing_adjustment_guard
  BEFORE UPDATE OR DELETE ON public.billing_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.billing_adjustment_guard();

ALTER TABLE public.billing_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_provider_inputs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'billing_adjustments' AND policyname = 'billing_adjustments_owner_select'
  ) THEN
    CREATE POLICY billing_adjustments_owner_select ON public.billing_adjustments
      FOR SELECT TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') = 'owner'
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'billing_adjustments' AND policyname = 'billing_adjustments_parent_select'
  ) THEN
    CREATE POLICY billing_adjustments_parent_select ON public.billing_adjustments
      FOR SELECT TO authenticated
      USING (
        (auth.jwt() ->> 'app_role') = 'parent'
        AND payment_event_id IN (
          SELECT pe.id
          FROM public.payment_events pe
          JOIN public.families f ON f.id = pe.family_id
          WHERE f.parent_user_id = auth.uid()
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'billing_adjustments' AND policyname = 'billing_adjustments_service_all'
  ) THEN
    CREATE POLICY billing_adjustments_service_all ON public.billing_adjustments
      FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'billing_provider_inputs' AND policyname = 'billing_provider_inputs_service_all'
  ) THEN
    CREATE POLICY billing_provider_inputs_service_all ON public.billing_provider_inputs
      FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END $$;

REVOKE ALL ON public.billing_adjustments FROM anon, authenticated;
GRANT SELECT ON public.billing_adjustments TO authenticated;
GRANT ALL ON public.billing_adjustments TO service_role;

REVOKE ALL ON public.billing_provider_inputs FROM anon, authenticated;
GRANT ALL ON public.billing_provider_inputs TO service_role;

REVOKE ALL ON FUNCTION public.billing_adjustment_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_adjustment_guard() TO service_role;
