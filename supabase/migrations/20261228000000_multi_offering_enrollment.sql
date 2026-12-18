-- ============================================================
-- Task #839: Multi-Offering Enroll New Member Flow
--
-- Strictly additive, backwards-compatible enrollment metadata
-- columns on public.memberships. Existing rows remain valid
-- with NULL values and legacy membership_plans are untouched.
-- ============================================================

ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS offering_type text,
  ADD COLUMN IF NOT EXISTS offering_id   text,
  ADD COLUMN IF NOT EXISTS billing_type  text;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'memberships_offering_type_check'
      AND conrelid = 'public.memberships'::regclass
  ) THEN
    ALTER TABLE public.memberships
      ADD CONSTRAINT memberships_offering_type_check
      CHECK (
        offering_type IS NULL
        OR offering_type IN (
          'membership',
          'cage_rental',
          'camps_clinics',
          'individual_membership',
          'package'
        )
      );
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'memberships_billing_type_check'
      AND conrelid = 'public.memberships'::regclass
  ) THEN
    ALTER TABLE public.memberships
      ADD CONSTRAINT memberships_billing_type_check
      CHECK (
        billing_type IS NULL
        OR billing_type IN ('recurring', 'one_time', 'free')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS memberships_tenant_offering_type_idx
  ON public.memberships (tenant_id, offering_type)
  WHERE offering_type IS NOT NULL;
