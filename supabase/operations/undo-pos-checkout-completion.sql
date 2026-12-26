-- Reverses 20270116120000_pos_checkout_completion.sql. Run by hand only.
-- It refuses once any sale has been recorded the new way, because removing
-- the tables would then lose payment records.
BEGIN;
SET LOCAL lock_timeout = '3s';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.pos_order_payments)
     OR EXISTS (SELECT 1 FROM public.pos_orders WHERE payment_mode IN ('cash', 'link', 'split')) THEN
    RAISE EXCEPTION 'New-style POS sales exist. Do not undo; fix forward.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.products WHERE pack_sessions IS NOT NULL) THEN
    RAISE NOTICE 'Session pack settings entered on products will be removed.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'pos-reconcile-payments') THEN
      PERFORM cron.unschedule('pos-reconcile-payments');
    END IF;
  END IF;
END $$;

DROP FUNCTION public.pos_record_payment(uuid, text, text, text);
DROP FUNCTION public.pos_complete_order(uuid);

DROP INDEX public.payment_events_pos_order_paid_uniq;
ALTER TABLE public.payment_events DROP COLUMN pos_order_payment_id;
CREATE UNIQUE INDEX payment_events_pos_order_paid_uniq
  ON public.payment_events (pos_order_id) WHERE pos_order_id IS NOT NULL AND status = 'paid';

DROP TABLE public.pos_order_payments;
DROP INDEX public.memberships_pos_order_item_uniq;
ALTER TABLE public.memberships DROP COLUMN pos_order_item_id;
ALTER TABLE public.pos_order_items
  DROP COLUMN pack_session_type_id, DROP COLUMN pack_sessions, DROP COLUMN stock_applied_at;
ALTER TABLE public.pos_orders
  DROP COLUMN kid_id, DROP COLUMN fulfillment_error, DROP COLUMN receipt_error, DROP COLUMN receipt_claimed_at;
ALTER TABLE public.pos_orders DROP CONSTRAINT pos_orders_payment_mode_check;
ALTER TABLE public.pos_orders ADD CONSTRAINT pos_orders_payment_mode_check
  CHECK (payment_mode IN ('saved_card', 'new_card'));
ALTER TABLE public.products DROP COLUMN pack_session_type_id, DROP COLUMN pack_sessions;

DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270116120000';
NOTIFY pgrst, 'reload schema';
COMMIT;
