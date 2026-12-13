BEGIN;

-- =============================================================================
-- 1. Announcements, Location Updates, News & Featured Camps
-- =============================================================================

CREATE TABLE public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid REFERENCES public.locations(id) ON DELETE CASCADE,
  category text NOT NULL DEFAULT 'announcement'
    CHECK (category IN ('announcement', 'location_update', 'news', 'camp')),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 2000),
  camp_event_id uuid REFERENCES public.camp_events(id) ON DELETE SET NULL,
  is_pinned boolean NOT NULL DEFAULT false,
  is_published boolean NOT NULL DEFAULT true,
  published_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  updated_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at IS NULL OR expires_at > published_at)
);

CREATE INDEX announcements_tenant_feed_idx
  ON public.announcements (tenant_id, is_published, is_pinned DESC, published_at DESC);

CREATE INDEX announcements_location_idx
  ON public.announcements (location_id)
  WHERE location_id IS NOT NULL;

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.announcements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.announcements TO authenticated;
GRANT ALL ON public.announcements TO service_role;

-- Staff (owners, admins, coaches, super_admins) can read all announcements in their tenant
CREATE POLICY announcements_staff_read ON public.announcements
  FOR SELECT TO authenticated
  USING (
    tenant_id = (auth.jwt()->>'tenant_id')::uuid
    AND COALESCE(auth.jwt()->>'app_role', '') IN ('owner', 'admin', 'coach', 'super_admin')
    AND (location_id IS NULL OR public.can_manage_booking_location(tenant_id, location_id))
  );

-- Owners and authorized location admins can insert announcements
CREATE POLICY announcements_staff_insert ON public.announcements
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (auth.jwt()->>'tenant_id')::uuid
    AND COALESCE(auth.jwt()->>'app_role', '') IN ('owner', 'admin', 'super_admin')
    AND (location_id IS NULL OR public.can_manage_booking_location(tenant_id, location_id))
    AND created_by = auth.uid()
    AND updated_by = auth.uid()
  );

-- Owners and authorized location admins can update announcements
CREATE POLICY announcements_staff_update ON public.announcements
  FOR UPDATE TO authenticated
  USING (
    tenant_id = (auth.jwt()->>'tenant_id')::uuid
    AND COALESCE(auth.jwt()->>'app_role', '') IN ('owner', 'admin', 'super_admin')
    AND (location_id IS NULL OR public.can_manage_booking_location(tenant_id, location_id))
  )
  WITH CHECK (
    tenant_id = (auth.jwt()->>'tenant_id')::uuid
    AND COALESCE(auth.jwt()->>'app_role', '') IN ('owner', 'admin', 'super_admin')
    AND (location_id IS NULL OR public.can_manage_booking_location(tenant_id, location_id))
    AND updated_by = auth.uid()
  );

-- Owners and authorized location admins can delete announcements
CREATE POLICY announcements_staff_delete ON public.announcements
  FOR DELETE TO authenticated
  USING (
    tenant_id = (auth.jwt()->>'tenant_id')::uuid
    AND COALESCE(auth.jwt()->>'app_role', '') IN ('owner', 'admin', 'super_admin')
    AND (location_id IS NULL OR public.can_manage_booking_location(tenant_id, location_id))
  );

-- Families can read published, non-expired announcements for all locations or their primary location
CREATE POLICY announcements_family_read ON public.announcements
  FOR SELECT TO authenticated
  USING (
    tenant_id = (auth.jwt()->>'tenant_id')::uuid
    AND is_published = true
    AND published_at <= now()
    AND (expires_at IS NULL OR expires_at > now())
    AND (
      location_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.families f
        WHERE f.parent_user_id = auth.uid()
          AND f.tenant_id = announcements.tenant_id
          AND f.primary_location_id = announcements.location_id
      )
    )
  );

-- =============================================================================
-- 2. Camp Pricing, Descriptions, Paid Sales Enablement & Family Read Access
-- =============================================================================

ALTER TABLE public.camp_events
  ADD COLUMN IF NOT EXISTS price_cents integer
    CHECK (price_cents IS NULL OR price_cents >= 50),
  ADD COLUMN IF NOT EXISTS description text;

-- Extend payment_events revenue_category check to include 'camp'
ALTER TABLE public.payment_events
  DROP CONSTRAINT IF EXISTS payment_events_revenue_category_check;

ALTER TABLE public.payment_events
  ADD CONSTRAINT payment_events_revenue_category_check
  CHECK (revenue_category IN ('membership', 'retail', 'drop_in', 'misc', 'pack', 'camp'));

-- Families can read live purchasable camps at their primary location
CREATE POLICY camp_events_family_read ON public.camp_events
  FOR SELECT TO authenticated
  USING (
    status = 'ready'
    AND sales_enabled = true
    AND price_cents IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.families f
      WHERE f.parent_user_id = auth.uid()
        AND f.tenant_id = camp_events.tenant_id
        AND f.primary_location_id = camp_events.location_id
    )
  );

CREATE POLICY camp_days_family_read ON public.camp_event_days
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.camp_events e
      JOIN public.families f
        ON f.tenant_id = e.tenant_id
       AND f.primary_location_id = e.location_id
      WHERE e.id = camp_event_days.event_id
        AND e.status = 'ready'
        AND e.sales_enabled = true
        AND e.price_cents IS NOT NULL
        AND f.parent_user_id = auth.uid()
    )
  );

CREATE POLICY camp_enrollments_family_read ON public.camp_enrollments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
      WHERE k.id = camp_enrollments.kid_id
        AND f.parent_user_id = auth.uid()
    )
  );

-- Update commercial details (price + description) on a camp event
CREATE OR REPLACE FUNCTION public.update_camp_commercial_details(
  p_event_id uuid,
  p_price_cents integer,
  p_description text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_event public.camp_events%ROWTYPE;
BEGIN
  SELECT * INTO v_event FROM public.camp_events WHERE id = p_event_id;
  IF NOT FOUND
    OR COALESCE(auth.jwt()->>'app_role', '') NOT IN ('owner', 'admin', 'super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_event.tenant_id, v_event.location_id), false)
  THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;

  IF p_price_cents IS NOT NULL AND p_price_cents < 50 THEN
    RAISE EXCEPTION 'camp_price_minimum_50_cents';
  END IF;

  IF p_description IS NOT NULL AND char_length(trim(p_description)) > 1000 THEN
    RAISE EXCEPTION 'camp_description_too_long';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || v_event.tenant_id::text, 0));
  SELECT * INTO v_event FROM public.camp_events WHERE id = p_event_id FOR UPDATE;

  IF v_event.status = 'archived' THEN
    RAISE EXCEPTION 'camp_schedule_locked';
  END IF;

  IF p_price_cents IS DISTINCT FROM v_event.price_cents
    AND (
      EXISTS (SELECT 1 FROM public.camp_enrollments WHERE event_id = p_event_id)
      OR EXISTS (SELECT 1 FROM public.camp_purchase_confirmations WHERE event_id = p_event_id AND status = 'confirmed')
    )
  THEN
    RAISE EXCEPTION 'camp_price_locked_after_enrollment';
  END IF;

  UPDATE public.camp_events
  SET price_cents = p_price_cents,
      description = NULLIF(trim(COALESCE(p_description, '')), ''),
      updated_by = auth.uid(),
      updated_at = now(),
      version = version + 1
  WHERE id = p_event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_camp_commercial_details(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_camp_commercial_details(uuid, integer, text) TO authenticated;

-- Enable live paid sales on a camp event (sets status='ready', sales_enabled=true, policy approval)
CREATE OR REPLACE FUNCTION public.enable_camp_sales(
  p_event_id uuid,
  p_price_cents integer,
  p_description text DEFAULT NULL,
  p_policy_reference text DEFAULT 'Standard camp policy — manual staff refunds'
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_event public.camp_events%ROWTYPE;
BEGIN
  SELECT * INTO v_event FROM public.camp_events WHERE id = p_event_id;
  IF NOT FOUND
    OR COALESCE(auth.jwt()->>'app_role', '') NOT IN ('owner', 'admin', 'super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_event.tenant_id, v_event.location_id), false)
  THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;

  IF p_price_cents IS NULL OR p_price_cents < 50 THEN
    RAISE EXCEPTION 'camp_price_minimum_50_cents';
  END IF;

  IF NULLIF(trim(COALESCE(p_policy_reference, '')), '') IS NULL THEN
    RAISE EXCEPTION 'financial_policy_reference_required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || v_event.tenant_id::text, 0));
  SELECT * INTO v_event FROM public.camp_events WHERE id = p_event_id FOR UPDATE;

  IF v_event.status = 'archived' THEN
    RAISE EXCEPTION 'camp_schedule_locked';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.camp_event_days WHERE event_id = p_event_id)
    OR EXISTS (SELECT 1 FROM public.camp_event_days WHERE event_id = p_event_id AND starts_at <= now())
  THEN
    RAISE EXCEPTION 'full_future_camp_schedule_required';
  END IF;

  IF p_price_cents IS DISTINCT FROM v_event.price_cents
    AND (
      EXISTS (SELECT 1 FROM public.camp_enrollments WHERE event_id = p_event_id)
      OR EXISTS (SELECT 1 FROM public.camp_purchase_confirmations WHERE event_id = p_event_id AND status = 'confirmed')
    )
  THEN
    RAISE EXCEPTION 'camp_price_locked_after_enrollment';
  END IF;

  UPDATE public.camp_events
  SET status = 'ready',
      sales_enabled = true,
      price_cents = p_price_cents,
      description = COALESCE(NULLIF(trim(COALESCE(p_description, '')), ''), description),
      financial_policy_reference = trim(p_policy_reference),
      financial_policy_approved_by = auth.uid(),
      financial_policy_approved_at = now(),
      updated_by = auth.uid(),
      updated_at = now(),
      version = version + 1
  WHERE id = p_event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.enable_camp_sales(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enable_camp_sales(uuid, integer, text, text) TO authenticated;

-- Pause / disable live paid sales on a camp event
CREATE OR REPLACE FUNCTION public.disable_camp_sales(p_event_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_event public.camp_events%ROWTYPE;
  v_has_enrollments boolean;
BEGIN
  SELECT * INTO v_event FROM public.camp_events WHERE id = p_event_id;
  IF NOT FOUND
    OR COALESCE(auth.jwt()->>'app_role', '') NOT IN ('owner', 'admin', 'super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_event.tenant_id, v_event.location_id), false)
  THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || v_event.tenant_id::text, 0));
  SELECT * INTO v_event FROM public.camp_events WHERE id = p_event_id FOR UPDATE;

  IF v_event.status = 'archived' THEN
    RETURN;
  END IF;

  v_has_enrollments := EXISTS (SELECT 1 FROM public.camp_enrollments WHERE event_id = p_event_id)
    OR EXISTS (SELECT 1 FROM public.camp_purchase_confirmations WHERE event_id = p_event_id AND status = 'confirmed');

  UPDATE public.camp_events
  SET sales_enabled = false,
      status = CASE WHEN v_has_enrollments THEN 'ready' ELSE 'draft' END,
      updated_by = auth.uid(),
      updated_at = now(),
      version = version + 1
  WHERE id = p_event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.disable_camp_sales(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disable_camp_sales(uuid) TO authenticated;

-- =============================================================================
-- 3. Idempotent Camp Checkout Intents
-- =============================================================================

CREATE TABLE public.camp_checkout_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.locations(id),
  event_id uuid NOT NULL REFERENCES public.camp_events(id),
  family_id uuid NOT NULL REFERENCES public.families(id),
  kid_id uuid NOT NULL REFERENCES public.kids(id),
  amount_cents integer NOT NULL CHECK (amount_cents >= 50),
  stripe_account_id text NOT NULL,
  stripe_payment_intent_id text NOT NULL UNIQUE,
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'succeeded', 'failed', 'cancelled')),
  confirmation_id uuid REFERENCES public.camp_purchase_confirmations(id),
  enrollment_id uuid REFERENCES public.camp_enrollments(id),
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX camp_checkout_intents_event_kid_idx
  ON public.camp_checkout_intents (event_id, kid_id, status);

ALTER TABLE public.camp_checkout_intents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.camp_checkout_intents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.camp_checkout_intents TO authenticated;
GRANT ALL ON public.camp_checkout_intents TO service_role;

CREATE POLICY camp_checkout_intents_family_read ON public.camp_checkout_intents
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.families f
      WHERE f.id = camp_checkout_intents.family_id
        AND f.parent_user_id = auth.uid()
    )
  );

-- =============================================================================
-- 4. Family Upcoming Camps RPC (with aggregate remaining spots & Stripe readiness)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_family_upcoming_camps(p_kid_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_family public.families%ROWTYPE;
  v_result jsonb;
BEGIN
  SELECT * INTO v_family
  FROM public.families
  WHERE parent_user_id = auth.uid()
  LIMIT 1;

  IF NOT FOUND OR v_family.primary_location_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(row_obj ORDER BY first_start ASC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      MIN(d.starts_at) AS first_start,
      jsonb_build_object(
        'id', e.id,
        'name', e.name,
        'offering_category', e.offering_category,
        'description', e.description,
        'price_cents', e.price_cents,
        'capacity', e.capacity,
        'enrolled_count', (SELECT count(*)::int FROM public.camp_enrollments ce WHERE ce.event_id = e.id),
        'remaining_spots', GREATEST(0, e.capacity - (SELECT count(*)::int FROM public.camp_enrollments ce WHERE ce.event_id = e.id)),
        'already_enrolled', CASE
          WHEN p_kid_id IS NULL THEN false
          ELSE EXISTS (
            SELECT 1 FROM public.camp_enrollments ce
            WHERE ce.event_id = e.id AND ce.kid_id = p_kid_id
          )
        END,
        'location_id', e.location_id,
        'location_name', l.name,
        'stripe_ready', (l.stripe_onboarding_status = 'connected' AND l.stripe_account_id IS NOT NULL),
        'days', (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'id', cd.id,
              'day_number', cd.day_number,
              'starts_at', cd.starts_at,
              'ends_at', cd.ends_at,
              'cage_number', cd.cage_number
            ) ORDER BY cd.day_number ASC
          ), '[]'::jsonb)
          FROM public.camp_event_days cd
          WHERE cd.event_id = e.id
        )
      ) AS row_obj
    FROM public.camp_events e
    JOIN public.locations l ON l.id = e.location_id
    JOIN public.camp_event_days d ON d.event_id = e.id
    WHERE e.tenant_id = v_family.tenant_id
      AND e.location_id = v_family.primary_location_id
      AND e.status = 'ready'
      AND e.sales_enabled = true
      AND e.price_cents IS NOT NULL
      AND e.price_cents >= 50
    GROUP BY e.id, l.name, l.stripe_onboarding_status, l.stripe_account_id
    HAVING MIN(d.starts_at) > now()
  ) sub;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_family_upcoming_camps(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_family_upcoming_camps(uuid) TO authenticated;

COMMIT;
