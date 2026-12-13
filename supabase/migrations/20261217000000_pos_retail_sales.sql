-- =============================================================================
-- Front-Desk Retail & Non-Membership POS Sales
-- =============================================================================
-- 1. Extend public.products with optional SKU and retail/drop-in/misc categories.
-- 2. Add optional flat POS tax rate (basis points) on public.locations.
-- 3. Create public.pos_orders and public.pos_order_items for multi-item
--    front-desk sales (existing families and walk-ins).
-- 4. Extend public.payment_events so non-membership retail/POS sales record
--    into the unified payment ledger (including walk-ins with NULL family_id)
--    with an explicit revenue_category distinct from recurring membership MRR.
-- 5. Add atomic multi-quantity inventory reserve/restore RPCs.
-- =============================================================================

-- ─── 1. Products catalog readiness ────────────────────────────────────────────
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sku text;

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_category_check;

ALTER TABLE public.products
  ADD CONSTRAINT products_category_check
  CHECK (category IN (
    'apparel',
    'equipment',
    'sessions',
    'gear',
    'experience',
    'drop_in',
    'concessions',
    'misc'
  ));

CREATE INDEX IF NOT EXISTS idx_products_tenant_sku
  ON public.products (tenant_id, lower(sku))
  WHERE sku IS NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'products' AND policyname = 'products_staff_manage'
  ) THEN
    CREATE POLICY products_staff_manage ON public.products
      FOR ALL TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      )
      WITH CHECK (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      );
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.products TO authenticated;

-- ─── 2. Optional flat POS tax rate per location (basis points, e.g. 700 = 7%) ─
ALTER TABLE public.locations
  ADD COLUMN IF NOT EXISTS pos_tax_rate_bps integer NOT NULL DEFAULT 0
  CHECK (pos_tax_rate_bps >= 0 AND pos_tax_rate_bps <= 2500);

COMMENT ON COLUMN public.locations.pos_tax_rate_bps IS
  'Optional flat sales tax rate for front-desk POS sales in basis points (e.g. 700 = 7.00%).';

-- ─── 3. POS Orders & Line Items ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pos_orders (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid        NOT NULL REFERENCES public.tenants(id)   ON DELETE CASCADE,
  location_id              uuid        REFERENCES public.locations(id)          ON DELETE SET NULL,
  family_id                uuid        REFERENCES public.families(id)           ON DELETE SET NULL,
  sold_by_user_id          uuid,
  customer_type            text        NOT NULL CHECK (customer_type IN ('family', 'walk_in')),
  customer_name            text,
  customer_email           text,
  payment_mode             text        NOT NULL CHECK (payment_mode IN ('saved_card', 'new_card')),
  subtotal_cents           integer     NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents           integer     NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  tax_rate_bps             integer     NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 2500),
  tax_cents                integer     NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  total_cents              integer     NOT NULL CHECK (total_cents >= 0),
  promo_code_id            uuid        REFERENCES public.promo_codes(id)        ON DELETE SET NULL,
  promo_code               text,
  stripe_payment_intent_id text,
  stripe_account_id        text,
  idempotency_key          text        NOT NULL,
  card_brand               text,
  card_last4               text,
  status                   text        NOT NULL DEFAULT 'pending'
                                       CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  failure_reason           text,
  receipt_email            text,
  receipt_sent_at          timestamptz,
  notes                    text,
  paid_at                  timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS pos_orders_tenant_idempotency_uniq
  ON public.pos_orders (tenant_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS pos_orders_stripe_pi_uniq
  ON public.pos_orders (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS pos_orders_tenant_created_idx
  ON public.pos_orders (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS pos_orders_family_idx
  ON public.pos_orders (family_id)
  WHERE family_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.pos_order_items (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  pos_order_id     uuid        NOT NULL REFERENCES public.pos_orders(id) ON DELETE CASCADE,
  tenant_id        uuid        NOT NULL REFERENCES public.tenants(id)    ON DELETE CASCADE,
  product_id       uuid        REFERENCES public.products(id)            ON DELETE SET NULL,
  item_type        text        NOT NULL CHECK (item_type IN ('catalog', 'custom')),
  name             text        NOT NULL,
  sku              text,
  category         text        NOT NULL DEFAULT 'misc',
  quantity         integer     NOT NULL CHECK (quantity > 0),
  unit_price_cents integer     NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents integer     NOT NULL CHECK (line_total_cents >= 0),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pos_order_items_order_idx  ON public.pos_order_items (pos_order_id);
CREATE INDEX IF NOT EXISTS pos_order_items_tenant_idx ON public.pos_order_items (tenant_id);

ALTER TABLE public.pos_orders      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_order_items ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pos_orders' AND policyname = 'pos_orders_staff_select'
  ) THEN
    CREATE POLICY pos_orders_staff_select ON public.pos_orders
      FOR SELECT TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pos_orders' AND policyname = 'pos_orders_service_all'
  ) THEN
    CREATE POLICY pos_orders_service_all ON public.pos_orders
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pos_order_items' AND policyname = 'pos_order_items_staff_select'
  ) THEN
    CREATE POLICY pos_order_items_staff_select ON public.pos_order_items
      FOR SELECT TO authenticated
      USING (
        tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
        AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pos_order_items' AND policyname = 'pos_order_items_service_all'
  ) THEN
    CREATE POLICY pos_order_items_service_all ON public.pos_order_items
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

GRANT SELECT ON public.pos_orders, public.pos_order_items TO authenticated;
GRANT ALL    ON public.pos_orders, public.pos_order_items TO service_role;

-- ─── 4. Extend payment_events for non-membership retail/POS sales ─────────────
ALTER TABLE public.payment_events
  ALTER COLUMN family_id DROP NOT NULL;

ALTER TABLE public.payment_events
  ADD COLUMN IF NOT EXISTS revenue_category text NOT NULL DEFAULT 'membership',
  ADD COLUMN IF NOT EXISTS pos_order_id     uuid REFERENCES public.pos_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS description      text,
  ADD COLUMN IF NOT EXISTS customer_name    text;

ALTER TABLE public.payment_events
  DROP CONSTRAINT IF EXISTS payment_events_revenue_category_check;

ALTER TABLE public.payment_events
  ADD CONSTRAINT payment_events_revenue_category_check
  CHECK (revenue_category IN ('membership', 'retail', 'drop_in', 'misc', 'pack'));

CREATE INDEX IF NOT EXISTS payment_events_pos_order_idx
  ON public.payment_events (pos_order_id)
  WHERE pos_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payment_events_revenue_category_idx
  ON public.payment_events (tenant_id, revenue_category);

CREATE UNIQUE INDEX IF NOT EXISTS payment_events_pos_order_paid_uniq
  ON public.payment_events (pos_order_id)
  WHERE pos_order_id IS NOT NULL AND status = 'paid';

-- ─── 5. Multi-quantity atomic inventory RPCs ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.reserve_product_inventory_qty(
  p_product_id uuid,
  p_qty        integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated int;
  v_count   int;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RETURN FALSE;
  END IF;

  SELECT inventory_count INTO v_count FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  -- Unlimited stock (NULL) — no decrement needed
  IF v_count IS NULL THEN
    RETURN TRUE;
  END IF;

  UPDATE public.products
     SET inventory_count = inventory_count - p_qty,
         updated_at      = now()
   WHERE id = p_product_id
     AND inventory_count >= p_qty;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

ALTER FUNCTION public.reserve_product_inventory_qty(uuid, integer) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.reserve_product_inventory_qty(uuid, integer) FROM public, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.reserve_product_inventory_qty(uuid, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.restore_product_inventory_qty(
  p_product_id uuid,
  p_qty        integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RETURN;
  END IF;

  UPDATE public.products
     SET inventory_count = inventory_count + p_qty,
         updated_at      = now()
   WHERE id = p_product_id
     AND inventory_count IS NOT NULL;
END;
$$;

ALTER FUNCTION public.restore_product_inventory_qty(uuid, integer) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.restore_product_inventory_qty(uuid, integer) FROM public, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.restore_product_inventory_qty(uuid, integer) TO service_role;
