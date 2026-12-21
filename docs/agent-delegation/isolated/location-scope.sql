-- Manual release gate. Never run via post-merge.
begin;
alter table public.agent_grants add column if not exists role_at_creation text, add column if not exists read_only boolean not null default false;
create index if not exists agent_grants_user_revocation on public.agent_grants(user_id,revoked_at);
create index if not exists agent_grants_sites on public.agent_grants using gin(location_ids);
alter table public.agent_tokens add column if not exists token_prefix text;
alter table public.agent_operations add column if not exists location_id uuid references public.locations(id), add column if not exists effective_role text, add column if not exists token_prefix text, add column if not exists source text, add column if not exists covered_location_ids uuid[];
create index if not exists agent_operations_site_time on public.agent_operations(tenant_id,location_id,created_at desc);
create index if not exists agent_operations_actor_time on public.agent_operations(actor_user_id,created_at desc);
create table if not exists public.agent_owner_scope(user_id uuid not null, tenant_id uuid not null, mode text not null check(mode in ('tenant','assigned')), primary key(user_id,tenant_id));
alter table public.agent_owner_scope enable row level security;
revoke all on public.agent_owner_scope from public,anon,authenticated;
lock table public.staff_locations in share row exclusive mode;
create or replace function public.agent_pin_assignment() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_op <> 'INSERT' then
  insert into public.agent_owner_scope values(old.user_id,old.tenant_id,'assigned') on conflict(user_id,tenant_id) do update set mode='assigned';
 end if;
 if tg_op <> 'DELETE' then
  insert into public.agent_owner_scope values(new.user_id,new.tenant_id,'assigned') on conflict(user_id,tenant_id) do update set mode='assigned';
 end if;
 return null;
end $$;
revoke all on function public.agent_pin_assignment() from public,anon,authenticated;
create or replace trigger agent_pin_assignment after insert or update or delete on public.staff_locations for each row execute function public.agent_pin_assignment();
-- One-time snapshot marker (not per-row upsert on reruns).
do $$ begin
 if to_regclass('public.agent_owner_snapshot_taken') is null then
  create table public.agent_owner_snapshot_taken(taken_at timestamptz default now());
  revoke all on public.agent_owner_snapshot_taken from public,anon,authenticated;
  alter table public.agent_owner_snapshot_taken enable row level security;
  insert into public.agent_owner_snapshot_taken default values;
  insert into public.agent_owner_scope select distinct user_id,tenant_id,'assigned' from public.staff_locations on conflict do nothing;
  insert into public.agent_owner_scope
   select u.id,t.id,'tenant' from auth.users u join public.tenants t on t.slug=u.raw_user_meta_data->>'tenant_slug'
   where u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) and u.raw_user_meta_data->>'app_role'='owner'
   and (public.custom_access_token_hook(jsonb_build_object('user_id',u.id,'claims','{}'::jsonb))->'claims') @> jsonb_build_object('app_role','owner','tenant_id',t.id)
   on conflict do nothing;
 end if;
end $$;
-- Resolve authority and assignments in one snapshot. Only the portal service can call.
create or replace function public.agent_live_access(p_user uuid) returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare claims jsonb; r text; t uuid; c uuid; home uuid; mode text; sites jsonb; mail text;
begin
 select email into mail from auth.users where id=p_user and deleted_at is null and (banned_until is null or banned_until<=now());
 if not found then return null; end if;
 claims:=public.custom_access_token_hook(jsonb_build_object('user_id',p_user,'claims','{}'::jsonb))->'claims';
 r:=claims->>'app_role'; t:=(claims->>'tenant_id')::uuid;
 if r='super_admin' and exists(select from public.super_admins where user_id=p_user) then t:=null;
 elsif t is null then return null;
 elsif r='coach' then
  select id,primary_location_id,case when capabilities->>'preset'='staff' then 'staff' else 'instructor' end into strict c,home,r from public.coaches where user_id=p_user and tenant_id=t and is_active;
 elsif r='owner' then
  select s.mode into mode from public.agent_owner_scope s where user_id=p_user and tenant_id=t;
  if mode is null then return null; end if;
 elsif r is distinct from 'admin' then return null;
 end if;
 select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'tenantId',l.tenant_id,'tenantName',tn.name) order by l.id) into sites
 from public.locations l join public.tenants tn on tn.id=l.tenant_id where l.is_active and (r='super_admin' or (l.tenant_id=t and (
   (r='owner' and mode='tenant' and not exists(select from public.staff_locations where user_id=p_user and tenant_id=t))
   or (r in ('owner','admin','staff') and exists(select from public.staff_locations where user_id=p_user and tenant_id=t and location_id=l.id))
   or (c is not null and (home=l.id or exists(select from public.coach_locations where coach_id=c and location_id=l.id)))
 )));
 return jsonb_build_object('email',mail,'effectiveRole',r,'tenantId',t,'coachId',c,'locations',coalesce(sites,'[]'::jsonb),'tenantWide',mode='tenant');
end $$;
revoke all on function public.agent_live_access(uuid) from public,anon,authenticated;
grant execute on function public.agent_live_access(uuid) to service_role;
-- Agent-only variant of installed create_staff_booking: explicit actor, same business checks and debit.
CREATE OR REPLACE FUNCTION public.agent_create_staff_booking(p_actor uuid, p_kid_id uuid, p_location_id uuid, p_session_type_id uuid, p_scheduled_start timestamp with time zone, p_scheduled_end timestamp with time zone, p_coach_id uuid DEFAULT NULL::uuid, p_cage_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_tenant uuid := null;
  v_booking public.bookings%ROWTYPE;
  v_request public.booking_creation_requests%ROWTYPE;
  v_payload jsonb := jsonb_build_array(p_kid_id,p_location_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_coach_id,p_cage_number,p_notes);
  v_type public.session_types%ROWTYPE;
BEGIN
  select (site->>'tenantId')::uuid into v_tenant from public.agent_live_access(p_actor) a,
   lateral jsonb_array_elements(a->'locations') site where site->>'id'=p_location_id::text
   and a->>'effectiveRole' in ('staff','admin','owner','super_admin');
  if v_tenant is null then raise exception 'PERMISSION_DENIED'; end if;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_request FROM public.booking_creation_requests
    WHERE tenant_id=v_tenant AND actor_id=p_actor AND request_id=p_request_id;
  IF FOUND THEN
    IF v_request.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    SELECT * INTO v_booking FROM public.bookings WHERE id=v_request.booking_id;
    RETURN to_jsonb(v_booking);
  END IF;
  SELECT * INTO v_type FROM public.session_types WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND OR v_type.type_category NOT IN ('private','cage') THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start) OR p_scheduled_start<now() OR
    p_scheduled_end IS DISTINCT FROM p_scheduled_start + make_interval(mins=>v_type.duration_minutes)
  THEN RAISE EXCEPTION 'invalid_booking_dates_or_duration'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.tenant_id=v_tenant AND f.primary_location_id=p_location_id)
  THEN RAISE EXCEPTION 'athlete_not_at_location'; END IF;
  INSERT INTO public.bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,notes,status)
  VALUES(v_tenant,p_location_id,p_kid_id,p_coach_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_cage_number,p_notes,'confirmed')
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  INSERT INTO public.booking_creation_requests VALUES(v_tenant,p_actor,p_request_id,v_payload,v_booking.id);
  RETURN to_jsonb(v_booking);
END;
$function$
;
revoke all on function public.agent_create_staff_booking from public,anon,authenticated; grant execute on function public.agent_create_staff_booking to service_role;
-- Preserve existing history RPC. Partition new assistant threads by verified location scope.
CREATE OR REPLACE FUNCTION public.agent_assistant_history(p_user uuid, p_tenant uuid, p_role text, p_coach uuid, p_staff boolean, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  claims jsonb;
  scope_key text;
  legacy boolean;
  sites uuid[];
  grants uuid[];
  coach_sites uuid[];
  crm_access jsonb;
  task uuid := (p_args->>'thread')::uuid;
  token uuid := (p_args->>'request')::uuid;
  result jsonb;
  n int;
  page_size int := least(20,greatest(1,coalesce((p_args->>'size')::int,5)));
begin
  claims := public.custom_access_token_hook(jsonb_build_object('user_id',p_user,'claims','{}'::jsonb))->'claims';
  if claims->>'app_role' is distinct from (case when p_role='hq' then 'super_admin' else p_role end)
    or (p_role='hq' and p_tenant is not null)
    or (p_role<>'hq' and (p_tenant is null or (claims->>'tenant_id')::uuid is distinct from p_tenant)) then
    return '{"status":403}';
  end if;
  if p_role='coach' then
    if not exists(select from coaches where id=p_coach and tenant_id=p_tenant and user_id=p_user and is_active
      and coalesce(capabilities->>'preset'='staff',false)=p_staff) then return '{"status":403}'; end if;
    coach_sites := array(select location_id from coach_locations where coach_id=p_coach order by 1);
  end if;
  sites := array(select id from locations where tenant_id=p_tenant and is_active order by 1);
  grants := array(select location_id from staff_locations where user_id=p_user and location_id=any(sites) order by 1);
  select jsonb_agg(jsonb_build_array(location_id,access_role) order by location_id,access_role)
    into crm_access from crm_operators where user_id=p_user and tenant_id=p_tenant;
  scope_key := md5(jsonb_build_array(p_user,p_tenant,p_role,p_coach,p_staff,sites,grants,coach_sites,crm_access,p_args->'agent_scope')::text);
  -- Old logs lack a location/preset snapshot. Only full coverage is provable.
  legacy := p_role='owner' and (public.agent_live_access(p_user)->>'tenantWide')::boolean and cardinality(sites)=jsonb_array_length(p_args->'agent_scope');
  if p_args ? 'scope' and p_args->>'scope' is distinct from scope_key then return '{"status":403}'; end if;
  if task is null and token is null then
    select coalesce(jsonb_agg(t order by t.activity desc,t.id desc),'[]') into result from (
      select coalesce(thread_id,id) id, left(max(question) filter(where turn_no=1),80) title,
        max(coalesce(activity_at,created_at)) activity
      from assistant_interactions where user_id=p_user and role=p_role and tenant_id is not distinct from p_tenant
      group by coalesce(thread_id,id)
      having bool_and(case when audience is null then legacy else audience=scope_key end)
      order by activity desc,1 desc limit page_size+1 offset greatest(0,(p_args->>'offset')::int)
    ) t;
    return jsonb_build_object('scope',scope_key,'tasks',result-page_size,'more',jsonb_array_length(result)>page_size);
  end if;
  if task is not null then
    select jsonb_agg(jsonb_build_object('id',id,'question',question,'answer',answer,'outcome',outcome,
      'pending',pending,'stalled',pending and created_at < now()-interval '6 minutes','presentation',presentation) order by turn_no)
    into result from assistant_interactions where user_id=p_user and role=p_role and tenant_id is not distinct from p_tenant
      and coalesce(thread_id,id)=task
      having bool_and(case when audience is null then legacy else audience=scope_key end);
    if result is null then return '{"status":404}'; end if;
  else
    task := gen_random_uuid(); result := '[]';
  end if;
  if token is not null then
    n := jsonb_array_length(result);
    if (p_args->>'version')::int is distinct from n or (result->-1->>'pending')::boolean then return '{"status":409}'; end if;
    -- One winner even across concurrent servers, retries and stale tabs.
    insert into assistant_interactions(user_id,tenant_id,role,thread_id,turn_no,request_id,audience,question,outcome,pending)
      values(p_user,p_tenant,p_role,task,n+1,token,scope_key,p_args->>'question','answered',true)
      on conflict do nothing;
    if not found then return '{"status":409}'; end if;
  end if;
  return jsonb_build_object('thread',task,'scope',scope_key,'rows',result);
end $function$
;
revoke all on function public.agent_assistant_history from public,anon,authenticated; grant execute on function public.agent_assistant_history to service_role;
create or replace view public.agent_retention_history with (security_invoker=true) as
 select h.*,f.primary_location_id as agent_location_id from public.retention_membership_history h
 join public.kids k on k.id=h.kid_id join public.families f on f.id=k.family_id and f.tenant_id=h.tenant_id;
revoke all on public.agent_retention_history from public,anon,authenticated;
grant select on public.agent_retention_history to service_role;
commit;
