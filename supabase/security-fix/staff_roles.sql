-- Staff role security fix. NOT in supabase/migrations on purpose: an automatic
-- database push must never run it. Rollout order: docs/database-fix-plan.md.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE raw_app_meta_data->>'app_role' = 'owner' AND raw_app_meta_data->>'role_reviewed' = 'true'
  ) THEN
    RAISE EXCEPTION 'Stop: run the reviewed staff backfill first, or owners will lose access.';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      -- app_metadata only: users can edit their own user_metadata.
      SELECT
        raw_app_meta_data->>'app_role',
        raw_app_meta_data->>'tenant_slug'
      INTO v_app_role, v_slug
      FROM auth.users
      WHERE id = v_user_id
        AND raw_app_meta_data->>'app_role' IN ('owner', 'admin');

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
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant_slug         text;
  v_tenant_id           uuid;
  v_app_role            text;
  v_primary_location_id uuid;
BEGIN
  v_tenant_slug := NEW.raw_user_meta_data->>'tenant_slug';
  IF v_tenant_slug IS NULL OR v_tenant_slug = '' THEN
    RAISE EXCEPTION 'handle_new_user: tenant_slug missing from raw_user_meta_data';
  END IF;

  SELECT id INTO v_tenant_id FROM public.tenants WHERE slug = v_tenant_slug;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'handle_new_user: unknown tenant_slug %', v_tenant_slug;
  END IF;

  v_app_role := NEW.raw_user_meta_data->>'app_role';

  IF v_app_role IN ('owner', 'admin', 'staff', 'instructor', 'coach') THEN
    -- Asking for a staff role at signup grants nothing and creates no rows.
    -- Coaches are created by handle_trusted_staff_role, from app_metadata.
    NULL;

  ELSE
    -- Default: parent / family.
    SELECT id
      INTO v_primary_location_id
      FROM public.locations
     WHERE tenant_id = v_tenant_id
     ORDER BY name ASC
     LIMIT 1;

    INSERT INTO public.families (
      tenant_id,
      parent_user_id,
      parent_first_name,
      parent_last_name,
      parent_phone,
      parent_email,
      primary_location_id
    ) VALUES (
      v_tenant_id,
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'first_name', ''),
      COALESCE(NEW.raw_user_meta_data->>'last_name', ''),
      NEW.raw_user_meta_data->>'phone',
      NEW.email,
      v_primary_location_id
    );
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.training_apply_rules(p_tenant uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare rule training_rules; usr record; c training_courses; cid uuid; cids uuid[];
  cycle_no integer; aid uuid; prereqs uuid[]; inserted integer:=0; due timestamptz;
begin
  -- Transaction-scoped lock makes concurrent portal opens idempotent.
  perform pg_advisory_xact_lock(hashtextextended('training-rules:'||p_tenant::text,0));
  for rule in select * from training_rules where tenant_id=p_tenant and enabled and starts_at<=now() order by id loop
    if rule.path_id is not null then
      select course_ids into cids from training_paths where id=rule.path_id and tenant_id=p_tenant;
    else cids:=array[rule.course_id]; end if;
    if cids is null or exists(select 1 from unnest(cids) x left join training_courses tc on tc.id=x
      where tc.id is null or tc.tenant_id<>p_tenant or tc.archived or tc.published_version is null) then continue; end if;
    for usr in select u.id from auth.users u join tenants t on t.id=p_tenant
      where (p_user is null or u.id=p_user)
      and (u.raw_app_meta_data->>'tenant_slug'=t.slug or u.raw_app_meta_data->>'tenant_id'=t.id::text)
      and (u.raw_app_meta_data->>'app_role'=rule.audience or
        rule.audience='staff' and u.raw_app_meta_data->>'app_role'='coach' and exists(
          select 1 from coaches co where co.user_id=u.id and co.tenant_id=t.id and co.capabilities->>'preset'='staff'))
      and (u.banned_until is null or u.banned_until<now())
    loop
      prereqs:='{}';
      foreach cid in array cids loop
        select * into c from training_courses where id=cid;
        -- Do not create a new cycle while an earlier enrollment remains unfinished.
        select id into aid from training_assignments where tenant_id=p_tenant and course_id=cid and user_id=usr.id and completed_at is null order by created_at desc limit 1;
        if aid is not null then prereqs:=array_append(prereqs,aid); continue; end if;
        if exists(select 1 from training_assignments where tenant_id=p_tenant and course_id=cid and user_id=usr.id and version=c.published_version and
          (rule.repeat_days is null or completed_at > now()-make_interval(days=>rule.repeat_days))) then
          select id into aid from training_assignments where tenant_id=p_tenant and course_id=cid and user_id=usr.id order by created_at desc limit 1;
          prereqs:=array_append(prereqs,aid); continue;
        end if;
        select coalesce(max(cycle),-1)+1 into cycle_no from training_assignments where course_id=cid and user_id=usr.id and version=c.published_version;
        due:=now()+make_interval(days=>rule.due_days);
        insert into training_assignments(tenant_id,course_id,version,user_id,assigned_by,due_at,path_id,prerequisite_ids,cycle,source)
        values(p_tenant,cid,c.published_version,usr.id,c.created_by,due,rule.path_id,prereqs,cycle_no,'rule:'||rule.id::text)
        on conflict(course_id,version,user_id,cycle) do nothing
        returning id into aid;
        if aid is not null then inserted:=inserted+1;
        else select id into aid from training_assignments where course_id=cid and version=c.published_version and user_id=usr.id and cycle=cycle_no; end if;
        prereqs:=array_append(prereqs,aid);
      end loop;
    end loop;
  end loop;
  return inserted;
end $function$;

CREATE OR REPLACE FUNCTION public.handle_trusted_staff_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant_id  uuid;
  v_first_name text := NEW.raw_user_meta_data->>'first_name';
  v_last_name  text := NEW.raw_user_meta_data->>'last_name';
BEGIN
  IF NEW.raw_app_meta_data->>'app_role' IS DISTINCT FROM 'coach' THEN
    RETURN NEW;
  END IF;
  -- Only when the role is newly granted, so a deactivated coach stays deactivated.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.raw_app_meta_data->>'app_role' = 'coach' THEN RETURN NEW; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.coaches WHERE user_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  SELECT id INTO v_tenant_id FROM public.tenants WHERE slug = NEW.raw_app_meta_data->>'tenant_slug';
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'handle_trusted_staff_role: unknown tenant_slug in app_metadata';
  END IF;
  IF COALESCE(v_first_name, '') = '' OR COALESCE(v_last_name, '') = '' THEN
    RAISE EXCEPTION 'handle_trusted_staff_role: a coach requires first_name and last_name';
  END IF;

  INSERT INTO public.coaches (tenant_id, user_id, first_name, last_name, is_active)
  VALUES (v_tenant_id, NEW.id, v_first_name, v_last_name, true);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.handle_trusted_staff_role() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_staff_role ON auth.users;
CREATE TRIGGER on_auth_user_staff_role
  AFTER INSERT OR UPDATE OF raw_app_meta_data ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_trusted_staff_role();

COMMIT;
