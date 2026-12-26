-- Idempotent migration: add atomic claim/fencing and retry tracking to
-- public.scheduled_charges so collect-scheduled-charges cannot double-charge
-- on interruption/overlap and automatically retries failed balances.

DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT con.conname INTO constraint_name
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE nsp.nspname = 'public'
    AND rel.relname = 'scheduled_charges'
    AND con.contype = 'c'
    AND pg_get_constraintdef(con.oid) LIKE '%status%';

  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.scheduled_charges DROP CONSTRAINT %I', constraint_name);
  END IF;

  ALTER TABLE public.scheduled_charges
    ADD CONSTRAINT scheduled_charges_status_check
    CHECK (status IN ('pending', 'processing', 'paid', 'failed', 'cancelled'));
END $$;

ALTER TABLE public.scheduled_charges
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts  integer NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS claimed_at    timestamptz,
  ADD COLUMN IF NOT EXISTS claim_token   uuid;

CREATE INDEX IF NOT EXISTS idx_scheduled_charges_retry
  ON public.scheduled_charges (status, next_retry_at)
  WHERE status = 'failed' AND next_retry_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduled_charges_processing_stale
  ON public.scheduled_charges (claimed_at)
  WHERE status = 'processing';

-- Atomically claim due scheduled charges using FOR UPDATE SKIP LOCKED so
-- overlapping or interrupted runs never charge the same balance twice.
-- Claims:
--   1. pending charges due on or before p_today
--   2. failed charges with attempts remaining whose next_retry_at has elapsed
--   3. stale processing charges whose previous worker crashed/timed out
CREATE OR REPLACE FUNCTION public.claim_due_scheduled_charges(
  p_today         date,
  p_stale_minutes integer DEFAULT 30
)
RETURNS TABLE (
  id                       uuid,
  tenant_id                uuid,
  family_id                uuid,
  membership_id            uuid,
  amount_cents             integer,
  charge_date              date,
  stripe_payment_intent_id text,
  attempt_count            integer,
  max_attempts             integer,
  claim_token              uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now   timestamptz := now();
  v_stale timestamptz := v_now - make_interval(mins => GREATEST(1, COALESCE(p_stale_minutes, 30)));
BEGIN
  RETURN QUERY
  WITH eligible AS (
    SELECT sc.id
    FROM public.scheduled_charges sc
    WHERE (
      (sc.status = 'pending' AND sc.charge_date <= p_today)
      OR (
        sc.status = 'failed'
        AND sc.attempt_count < sc.max_attempts
        AND sc.next_retry_at IS NOT NULL
        AND sc.next_retry_at <= v_now
      )
      OR (
        sc.status = 'processing'
        AND (sc.claimed_at IS NULL OR sc.claimed_at <= v_stale)
      )
    )
    ORDER BY sc.charge_date ASC, sc.id ASC
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.scheduled_charges sc
  SET
    status      = 'processing',
    claimed_at  = v_now,
    claim_token = gen_random_uuid(),
    updated_at  = v_now
  FROM eligible e
  WHERE sc.id = e.id
  RETURNING
    sc.id,
    sc.tenant_id,
    sc.family_id,
    sc.membership_id,
    sc.amount_cents,
    sc.charge_date,
    sc.stripe_payment_intent_id,
    sc.attempt_count,
    sc.max_attempts,
    sc.claim_token;
END $$;

REVOKE ALL ON FUNCTION public.claim_due_scheduled_charges(date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_scheduled_charges(date, integer) TO service_role;
