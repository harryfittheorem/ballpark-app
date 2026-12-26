create table retention_membership_history(kid_id uuid,tenant_id uuid);
alter table auth.users add column deleted_at timestamptz,add column banned_until timestamptz,add column email text;
alter table tenants add column name text;
alter table locations add primary key(id),add column name text;
alter table coaches add column primary_location_id uuid;
alter table staff_locations add column tenant_id uuid;
alter table families add column primary_location_id uuid;
create table kids(id uuid,family_id uuid);
create table booking_creation_requests(tenant_id uuid,actor_id uuid,request_id uuid,payload jsonb,booking_id uuid);
create table bookings(id uuid primary key default gen_random_uuid(),tenant_id uuid,location_id uuid,kid_id uuid,coach_id uuid,session_type_id uuid,scheduled_start timestamptz,scheduled_end timestamptz,cage_number text,notes text,status text);
create table session_types(id uuid,tenant_id uuid,is_active boolean,type_category text,duration_minutes int);
create table memberships(id uuid,kid_id uuid,plan_type text,sessions_remaining integer,updated_at timestamptz,sessions_per_week integer,weekly_period_start date,weekly_sessions_used integer);
create table booking_credit_debits(booking_id uuid primary key,membership_id uuid,weekly_period date);
create function auth.jwt() returns jsonb language sql as $$select '{"role":"service_role"}'::jsonb$$;
create function auth.uid() returns uuid language sql as $$select null::uuid$$;
-- Minimal fixture for eligibility; real debit body below.
create function evaluate_booking_entitlement_internal(uuid,uuid,timestamptz,int,boolean) returns jsonb language sql as $$select jsonb_build_object('eligible',sessions_remaining>0,'membership_id',id) from memberships where kid_id=$1 for update$$;
CREATE OR REPLACE FUNCTION public.deduct_session_credit(p_booking_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role              text;
  v_kid_id            uuid;
  v_tenant_id         uuid;
  v_scheduled_start   timestamptz;
  v_eval              jsonb;
  v_membership_id     uuid;
  v_m                 public.memberships%ROWTYPE;
  v_new_remaining     integer;
  v_week_monday       date := date_trunc('week', current_date)::date;
  v_weekly_used       integer;
  v_new_weekly_used   integer;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  SELECT kid_id, tenant_id, scheduled_start
  INTO   v_kid_id, v_tenant_id, v_scheduled_start
  FROM   public.bookings
  WHERE  id = p_booking_id AND status = 'confirmed' FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = v_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Evaluate and lock eligible membership row atomically
  v_eval := public.evaluate_booking_entitlement_internal(
    v_kid_id, v_tenant_id, v_scheduled_start, 1, true
  );

  IF NOT COALESCE((v_eval ->> 'eligible')::boolean, false) THEN
    RAISE EXCEPTION '%', COALESCE(v_eval ->> 'reason', 'no_active_membership')
      USING ERRCODE = 'P0001';
  END IF;

  v_membership_id := (v_eval ->> 'membership_id')::uuid;
  SELECT * INTO v_m FROM public.memberships WHERE id = v_membership_id;

  IF v_m.plan_type = 'otc' AND v_m.sessions_remaining IS NOT NULL THEN
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 1,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    INSERT INTO public.booking_credit_debits(booking_id, membership_id) VALUES(p_booking_id, v_membership_id);
    RETURN v_new_remaining;
  END IF;

  IF v_m.plan_type = 'eft' AND v_m.sessions_per_week IS NOT NULL THEN
    v_weekly_used := CASE
      WHEN v_m.weekly_period_start IS NULL OR v_m.weekly_period_start < v_week_monday THEN 0
      ELSE v_m.weekly_sessions_used
    END;
    v_new_weekly_used := v_weekly_used + 1;

    UPDATE public.memberships
    SET    weekly_sessions_used = v_new_weekly_used,
           weekly_period_start  = v_week_monday,
           updated_at           = now()
    WHERE  id = v_membership_id;

    INSERT INTO public.booking_credit_debits(booking_id, membership_id, weekly_period) VALUES(p_booking_id, v_membership_id, v_week_monday);
    RETURN GREATEST(0, v_m.sessions_per_week - v_new_weekly_used);
  END IF;

  -- Eligible active unlimited EFT or untracked active OTC
  RETURN -1;
END;
$function$
;
