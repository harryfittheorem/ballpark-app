-- Add 'waived' status to payment_events and waived_at/waived_by columns.
ALTER TABLE public.payment_events
  DROP CONSTRAINT IF EXISTS payment_events_status_check;

ALTER TABLE public.payment_events
  ADD CONSTRAINT payment_events_status_check
  CHECK (status IN ('paid', 'failed', 'refunded', 'waived'));

ALTER TABLE public.payment_events
  ADD COLUMN IF NOT EXISTS waived_at  timestamptz,
  ADD COLUMN IF NOT EXISTS waived_by  text;
