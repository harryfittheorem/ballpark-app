-- =============================================================================
-- Embedded Clubhouse Payments & Blended Fees (Task #923)
-- =============================================================================
-- 1. Adds structured blended processing-fee configuration to `public.tenants`
--    (Option A defaults: 3.49% + $0.30 one-off card, 3.50% flat recurring).
-- 2. Adds payout / dispute / compliance alert tracking columns and account
--    controller mode to `public.locations`.
-- =============================================================================

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS processing_fee_config JSONB NOT NULL
  DEFAULT '{"one_off_percent": 3.49, "one_off_fixed_cents": 30, "recurring_percent": 3.50}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'tenants_processing_fee_config_object_check'
      AND conrelid = 'public.tenants'::regclass
  ) THEN
    ALTER TABLE public.tenants
      ADD CONSTRAINT tenants_processing_fee_config_object_check
      CHECK (jsonb_typeof(processing_fee_config) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN public.tenants.processing_fee_config IS
  'Option A blended processing fee rates: { one_off_percent (default 3.49), one_off_fixed_cents (default 30), recurring_percent (default 3.50) }.';

ALTER TABLE public.locations
  ADD COLUMN IF NOT EXISTS stripe_account_controller_mode TEXT NULL,
  ADD COLUMN IF NOT EXISTS stripe_payout_alert_status TEXT NULL,
  ADD COLUMN IF NOT EXISTS stripe_payout_alert_message TEXT NULL,
  ADD COLUMN IF NOT EXISTS stripe_payout_alert_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS stripe_last_payout_status TEXT NULL,
  ADD COLUMN IF NOT EXISTS stripe_last_payout_amount_cents INTEGER NULL,
  ADD COLUMN IF NOT EXISTS stripe_last_payout_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS stripe_open_dispute_count INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'locations_stripe_payout_alert_status_check'
      AND conrelid = 'public.locations'::regclass
  ) THEN
    ALTER TABLE public.locations
      ADD CONSTRAINT locations_stripe_payout_alert_status_check
      CHECK (
        stripe_payout_alert_status IS NULL OR
        stripe_payout_alert_status IN ('none', 'payout_failed', 'dispute_open', 'action_required')
      );
  END IF;
END $$;

COMMENT ON COLUMN public.locations.stripe_account_controller_mode IS
  'Stripe Connect controller mode: platform_embedded (Option A, platform-paid fees/losses, no external dashboard) or legacy_express.';
COMMENT ON COLUMN public.locations.stripe_payout_alert_status IS
  'Current payout/compliance alert state surfaced in Owner Payments and HQ Locations/Revenue.';
COMMENT ON COLUMN public.locations.stripe_open_dispute_count IS
  'Count of open Stripe disputes associated with this location connected account.';
