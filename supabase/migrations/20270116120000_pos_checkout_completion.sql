-- =============================================================================
-- Front-desk POS: retry-safe payment parts, cash sales, session packs, paid links
-- =============================================================================
-- Additive only. The database is shared with the published portal and app:
--  * existing columns and values are unchanged;
--  * payment_mode accepts three more values;
--  * the one-paid-ledger-row-per-order index becomes one per order per part
--    (rows written without a part, as published code does, stay unique).
-- =============================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS pack_session_type_id uuid REFERENCES public.session_types(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pack_sessions integer CHECK (pack_sessions BETWEEN 1 AND 52);

ALTER TABLE public.pos_orders DROP CONSTRAINT IF EXISTS pos_orders_payment_mode_check;
ALTER TABLE public.pos_orders ADD CONSTRAINT pos_orders_payment_mode_check
  CHECK (payment_mode IN ('saved_card', 'new_card', 'cash', 'link', 'split'));

ALTER TABLE public.pos_orders
  ADD COLUMN IF NOT EXISTS kid_id uuid REFERENCES public.kids(id) ON DELETE SET NULL,
  -- What could not be done after the money was collected (stock, pack credits).
  ADD COLUMN IF NOT EXISTS fulfillment_error text,
  ADD COLUMN IF NOT EXISTS receipt_error text,
  ADD COLUMN IF NOT EXISTS receipt_claimed_at timestamptz;

ALTER TABLE public.pos_order_items
  ADD COLUMN IF NOT EXISTS pack_session_type_id uuid,
  ADD COLUMN IF NOT EXISTS pack_sessions integer,
  ADD COLUMN IF NOT EXISTS stock_applied_at timestamptz;

-- Ties session credits to the order line that paid for them, so a retry or a
-- repeated payment notification cannot grant them twice.
ALTER TABLE public.memberships ADD COLUMN IF NOT EXISTS pos_order_item_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS memberships_pos_order_item_uniq
  ON public.memberships (pos_order_item_id) WHERE pos_order_item_id IS NOT NULL;

-- One row per way of paying for a sale (two for a split).
CREATE TABLE IF NOT EXISTS public.pos_order_payments (
  id                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  pos_order_id                uuid        NOT NULL REFERENCES public.pos_orders(id) ON DELETE CASCADE,
  tenant_id                   uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  part_no                     smallint    NOT NULL CHECK (part_no IN (1, 2)),
  method                      text        NOT NULL CHECK (method IN ('saved_card', 'new_card', 'cash', 'link')),
  amount_cents                integer     NOT NULL CHECK (amount_cents >= 0),
  status                      text        NOT NULL DEFAULT 'pending'
                                          CHECK (status IN ('pending', 'paid', 'failed', 'cancelled')),
  -- Moves on each new try, so each try has its own Stripe idempotency key.
  attempt                     integer     NOT NULL DEFAULT 1,
  stripe_payment_intent_id    text,
  stripe_checkout_session_id  text,
  -- Set only for a card that lives on the location's own Stripe account.
  stripe_account_id           text,
  checkout_url                text,
  failure_reason              text,
  paid_at                     timestamptz,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pos_order_id, part_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS pos_order_payments_pi_uniq
  ON public.pos_order_payments (stripe_payment_intent_id) WHERE stripe_payment_intent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pos_order_payments_pending_idx
  ON public.pos_order_payments (created_at) WHERE status = 'pending';

ALTER TABLE public.pos_order_payments ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pos_order_payments' AND policyname = 'pos_order_payments_service_all') THEN
    CREATE POLICY pos_order_payments_service_all ON public.pos_order_payments
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;
REVOKE ALL ON public.pos_order_payments FROM anon, authenticated;
GRANT ALL ON public.pos_order_payments TO service_role;

ALTER TABLE public.payment_events ADD COLUMN IF NOT EXISTS pos_order_payment_id uuid;
DROP INDEX IF EXISTS public.payment_events_pos_order_paid_uniq;
CREATE UNIQUE INDEX payment_events_pos_order_paid_uniq
  ON public.payment_events (pos_order_id, (COALESCE(pos_order_payment_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  WHERE pos_order_id IS NOT NULL AND status = 'paid';

-- ─── Completion ──────────────────────────────────────────────────────────────
-- Runs everything a collected sale owes, once. Safe to call again: it redoes
-- only the stock and pack credits that are still missing.
CREATE OR REPLACE FUNCTION public.pos_complete_order(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order     public.pos_orders%ROWTYPE;
  v_item      public.pos_order_items%ROWTYPE;
  v_collected integer;
  v_parts     integer;
  v_problems  text[] := '{}';
  v_type_name text;
BEGIN
  SELECT * INTO v_order FROM public.pos_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pos_order_not_found';
  END IF;

  SELECT COALESCE(SUM(amount_cents), 0), COUNT(*) INTO v_collected, v_parts
    FROM public.pos_order_payments WHERE pos_order_id = p_order_id AND status = 'paid';

  IF v_parts = 0 OR v_collected < v_order.total_cents OR v_order.status = 'refunded' THEN
    RETURN jsonb_build_object('status', v_order.status, 'collected_cents', v_collected);
  END IF;

  IF v_order.status <> 'paid' THEN
    UPDATE public.pos_orders
       SET status = 'paid', paid_at = now(), updated_at = now(), failure_reason = NULL
     WHERE id = p_order_id;
    IF v_order.promo_code_id IS NOT NULL THEN
      UPDATE public.promo_codes SET redemptions_used = redemptions_used + 1
       WHERE id = v_order.promo_code_id AND tenant_id = v_order.tenant_id;
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM public.pos_order_items WHERE pos_order_id = p_order_id ORDER BY created_at, id
  LOOP
    IF v_item.item_type = 'catalog' AND v_item.product_id IS NOT NULL AND v_item.stock_applied_at IS NULL THEN
      IF public.reserve_product_inventory_qty(v_item.product_id, v_item.quantity) THEN
        UPDATE public.pos_order_items SET stock_applied_at = now() WHERE id = v_item.id;
      ELSE
        v_problems := v_problems || format('Stock for %s was not reduced (not enough on hand). Correct the count in the catalog, then retry.', v_item.name);
      END IF;
    END IF;

    IF v_item.pack_sessions IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.memberships WHERE pos_order_item_id = v_item.id) THEN
      BEGIN
        SELECT st.name INTO v_type_name FROM public.session_types st
         WHERE st.id = v_item.pack_session_type_id AND st.tenant_id = v_order.tenant_id;
        IF v_type_name IS NULL THEN
          RAISE EXCEPTION 'the session type no longer exists';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM public.kids k JOIN public.families f ON f.id = k.family_id
           WHERE k.id = v_order.kid_id AND f.id = v_order.family_id AND f.tenant_id = v_order.tenant_id
        ) THEN
          RAISE EXCEPTION 'the athlete is no longer on file';
        END IF;
        -- Same pack membership the web "assign pack" action creates.
        INSERT INTO public.memberships (
          tenant_id, family_id, kid_id, plan_name, plan_type, status, amount_cents,
          sessions_total, sessions_remaining, expires_at, started_at, pos_order_item_id
        ) VALUES (
          v_order.tenant_id, v_order.family_id, v_order.kid_id,
          format('%s-Pack: %s', v_item.pack_sessions * v_item.quantity, v_type_name),
          'otc', 'active', v_item.line_total_cents,
          v_item.pack_sessions * v_item.quantity, v_item.pack_sessions * v_item.quantity,
          (now() + interval '365 days')::date, now(), v_item.id
        );
      EXCEPTION WHEN OTHERS THEN
        v_problems := v_problems || format('Session credits for %s were not added: %s.', v_item.name, SQLERRM);
      END;
    END IF;
  END LOOP;

  IF v_collected > v_order.total_cents THEN
    v_problems := v_problems || format('This sale was paid more than once (%s cents collected for %s cents). Refund the extra payment.', v_collected, v_order.total_cents);
  END IF;

  UPDATE public.pos_orders SET fulfillment_error = NULLIF(array_to_string(v_problems, ' '), ''), updated_at = now()
   WHERE id = p_order_id;

  RETURN jsonb_build_object('status', 'paid', 'collected_cents', v_collected);
END;
$$;

-- Records that one part's money was collected: the ledger row, then completion.
CREATE OR REPLACE FUNCTION public.pos_record_payment(
  p_payment_id  uuid,
  p_intent      text DEFAULT NULL,
  p_card_brand  text DEFAULT NULL,
  p_card_last4  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order    public.pos_orders%ROWTYPE;
  v_part     public.pos_order_payments%ROWTYPE;
  v_order_id uuid;
  v_category text;
  v_summary  text;
  v_count    integer;
BEGIN
  SELECT pos_order_id INTO v_order_id FROM public.pos_order_payments WHERE id = p_payment_id;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'pos_payment_not_found';
  END IF;
  -- Order first, then part: every writer takes the locks in this order.
  SELECT * INTO v_order FROM public.pos_orders WHERE id = v_order_id FOR UPDATE;
  SELECT * INTO v_part FROM public.pos_order_payments WHERE id = p_payment_id FOR UPDATE;

  IF v_part.status <> 'paid' THEN
    UPDATE public.pos_order_payments
       SET status = 'paid', paid_at = now(), updated_at = now(), failure_reason = NULL,
           stripe_payment_intent_id = COALESCE(p_intent, stripe_payment_intent_id)
     WHERE id = p_payment_id;

    IF v_part.method <> 'cash' THEN
      UPDATE public.pos_orders
         SET stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, p_intent),
             card_brand = COALESCE(p_card_brand, card_brand),
             card_last4 = COALESCE(p_card_last4, card_last4)
       WHERE id = v_order_id;
    END IF;

    IF v_part.amount_cents > 0 THEN
      SELECT CASE
               WHEN bool_and(pack_sessions IS NOT NULL) THEN 'pack'
               WHEN bool_and(category = 'drop_in') THEN 'drop_in'
               WHEN bool_and(category IN ('misc', 'other')) THEN 'misc'
               ELSE 'retail'
             END,
             COUNT(*)
        INTO v_category, v_count
        FROM public.pos_order_items WHERE pos_order_id = v_order_id;

      SELECT string_agg(CASE WHEN quantity > 1 THEN name || ' ×' || quantity ELSE name END, ', ' ORDER BY created_at, id)
        INTO v_summary
        FROM (SELECT * FROM public.pos_order_items WHERE pos_order_id = v_order_id ORDER BY created_at, id LIMIT 3) first_items;

      INSERT INTO public.payment_events (
        tenant_id, family_id, membership_id, pos_order_id, pos_order_payment_id, amount_cents, status,
        payment_method, stripe_payment_intent_id, revenue_category, description, customer_name
      ) VALUES (
        v_order.tenant_id, v_order.family_id, NULL, v_order_id, p_payment_id, v_part.amount_cents, 'paid',
        CASE WHEN v_part.method = 'cash' THEN 'cash' ELSE 'card' END,
        COALESCE(p_intent, v_part.stripe_payment_intent_id),
        COALESCE(v_category, 'retail'),
        COALESCE('Retail · ' || v_summary || CASE WHEN v_count > 3 THEN ' +' || (v_count - 3) || ' more' ELSE '' END, 'Retail Sale'),
        COALESCE(NULLIF(btrim(v_order.customer_name), ''), CASE WHEN v_order.customer_type = 'walk_in' THEN 'Walk-in Customer' END)
      );
    END IF;
  END IF;

  RETURN public.pos_complete_order(v_order_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pos_complete_order(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_record_payment(uuid, text, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_complete_order(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.pos_record_payment(uuid, text, text, text) TO service_role;

-- ─── Automatic recording of paid card links ──────────────────────────────────
-- The Stripe webhook only listens to connected accounts, and POS links are paid
-- on the platform account. Once a minute, while anything is unpaid, ask the
-- portal to check Stripe. Uses the same vault secrets as the other portal jobs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    PERFORM cron.schedule(
      'pos-reconcile-payments',
      '* * * * *',
      $job$
        SELECT net.http_post(
          url := rtrim(public.get_cron_secret('portal_url'), '/') || '/api/pos/reconcile',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || public.get_cron_secret('crm_worker_secret')
          ),
          body := '{}'::jsonb
        )
        WHERE EXISTS (
          SELECT 1 FROM public.pos_order_payments
           WHERE status = 'pending' AND method <> 'cash' AND created_at > now() - interval '3 days'
        ) OR EXISTS (
          SELECT 1 FROM public.pos_orders
           WHERE status = 'paid' AND receipt_email IS NOT NULL AND receipt_sent_at IS NULL
             AND receipt_error IS NULL AND paid_at > now() - interval '1 day'
             AND EXISTS (SELECT 1 FROM public.pos_order_payments p WHERE p.pos_order_id = pos_orders.id)
        );
      $job$
    );
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
