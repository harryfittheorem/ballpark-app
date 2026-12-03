-- Fix: inject tenant_id into JWT for super_admin users who have tenant_slug
-- in their raw_user_meta_data.
--
-- Previously the super_admin branch returned early with only app_role='super_admin'
-- and no tenant_id claim. This caused canEnrollStaff() to fail for super_admin
-- users who have a tenant_slug set (e.g. owner@infinitehitting.com), showing
-- "Your owner/admin login is missing business access" when tapping New Family Enrollment.
--
-- Fix: before returning in the super_admin branch, attempt to resolve tenant_id
-- from raw_user_meta_data->>'tenant_slug'. If found, inject it alongside app_role.
-- Super_admins without a tenant_slug get the same behaviour as before (no tenant_id).

CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id   uuid;
  v_claims    jsonb;
  v_is_sa     boolean;
  v_tenant_id uuid;
  v_family_id uuid;
  v_app_role  text;
  v_slug      text;
BEGIN
  v_user_id := (event->>'user_id')::uuid;
  v_claims  := COALESCE(event->'claims', '{}'::jsonb);

  -- ── 0. Super admin ──────────────────────────────────────────────────────
  SELECT EXISTS(
    SELECT 1 FROM public.super_admins WHERE user_id = v_user_id
  ) INTO v_is_sa;

  IF v_is_sa THEN
    -- Also inject tenant_id if the super_admin has a tenant_slug in metadata.
    SELECT raw_user_meta_data->>'tenant_slug'
      INTO v_slug
      FROM auth.users
     WHERE id = v_user_id;

    IF v_slug IS NOT NULL THEN
      SELECT id INTO v_tenant_id
        FROM public.tenants
       WHERE slug = v_slug;
    END IF;

    IF v_tenant_id IS NOT NULL THEN
      v_claims := v_claims || jsonb_build_object(
        'app_role',  'super_admin',
        'tenant_id', v_tenant_id
      );
    ELSE
      v_claims := v_claims || jsonb_build_object('app_role', 'super_admin');
    END IF;

    RETURN jsonb_set(event, '{claims}', v_claims);
  END IF;

  -- ── 1. Parent / family ──────────────────────────────────────────────────
  SELECT tenant_id, id, role
    INTO v_tenant_id, v_family_id, v_app_role
    FROM public.families
   WHERE parent_user_id = v_user_id;

  IF v_tenant_id IS NOT NULL THEN
    v_claims := v_claims
      || jsonb_build_object(
           'tenant_id', v_tenant_id,
           'family_id', v_family_id,
           'app_role',  v_app_role
         );

  ELSE
    -- ── 2. Coach ────────────────────────────────────────────────────────
    SELECT tenant_id INTO v_tenant_id
      FROM public.coaches
     WHERE user_id = v_user_id AND is_active = true;

    IF v_tenant_id IS NOT NULL THEN
      v_claims := v_claims
        || jsonb_build_object(
             'tenant_id', v_tenant_id,
             'app_role',  'coach'
           );

    ELSE
      -- ── 3. Owner / admin ──────────────────────────────────────────────
      SELECT
        raw_user_meta_data->>'app_role',
        raw_user_meta_data->>'tenant_slug'
      INTO v_app_role, v_slug
      FROM auth.users
      WHERE id = v_user_id
        AND raw_user_meta_data->>'app_role' IN ('owner', 'admin');

      IF v_slug IS NOT NULL THEN
        SELECT id INTO v_tenant_id
          FROM public.tenants
         WHERE slug = v_slug;

        IF v_tenant_id IS NOT NULL THEN
          v_claims := v_claims
            || jsonb_build_object(
                 'tenant_id', v_tenant_id,
                 'app_role',  v_app_role
               );
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_set(event, '{claims}', v_claims);
END;
$$;

ALTER FUNCTION public.custom_access_token_hook(jsonb) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) FROM public, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;
