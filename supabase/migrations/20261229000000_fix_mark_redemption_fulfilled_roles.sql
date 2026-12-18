-- =============================================================================
-- Authorize admin, owner, coach, and super_admin in mark_redemption_fulfilled
-- =============================================================================
-- Previously mark_redemption_fulfilled only allowed app_role = 'admin', which
-- caused both coach and owner/super_admin accounts in the mobile app's
-- ScanRedemptionScreen to fail with:
--   "mark_redemption_fulfilled: caller is not an admin [42501]"
-- =============================================================================

CREATE OR REPLACE FUNCTION public.mark_redemption_fulfilled(p_code text)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id       uuid := auth.uid();
  v_app_role      text := auth.jwt() ->> 'app_role';
  v_jwt_tenant_id uuid;
  v_order         public.orders%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: not authenticated' USING ERRCODE = '28000';
  END IF;

  IF v_app_role IS NULL OR v_app_role NOT IN ('admin', 'owner', 'coach', 'super_admin') THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: caller is not authorized staff' USING ERRCODE = '42501';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;

  IF v_app_role <> 'super_admin' AND v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  IF v_app_role = 'coach' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.coaches c
      WHERE c.user_id = v_user_id
        AND c.tenant_id = v_jwt_tenant_id
        AND c.is_active = true
    ) THEN
      RAISE EXCEPTION 'mark_redemption_fulfilled: caller is not an active coach' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE redemption_code = upper(btrim(p_code))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: code % not found', p_code USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_tenant_id IS NOT NULL AND v_order.tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  IF v_order.fulfilled_at IS NOT NULL THEN
    RETURN v_order; -- idempotent re-tap on an already-fulfilled order
  END IF;

  IF v_order.payment_method <> 'points' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: order % is %, only points redemptions can be fulfilled here',
      v_order.id, v_order.payment_method
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.status <> 'ordered' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: order % status is %, expected ordered',
      v_order.id, v_order.status
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.orders
     SET status               = 'fulfilled',
         fulfilled_at         = now(),
         fulfilled_by_user_id = v_user_id
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  RETURN v_order;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_redemption_fulfilled(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_redemption_fulfilled(text) TO authenticated;
