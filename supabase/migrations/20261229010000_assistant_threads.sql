-- Personal Ask or jump history. Existing interactions remain independent tasks.
-- Keep the existing interaction id, rating and review lifecycle intact.
alter table public.assistant_interactions
  add column thread_id uuid,
  add column turn_no int not null default 1 check (turn_no > 0),
  add column request_id uuid unique,
  add column audience text,
  add column pending boolean not null default false,
  add column presentation jsonb,
  add column activity_at timestamptz;
create unique index assistant_turn_position on public.assistant_interactions(coalesce(thread_id,id),turn_no);
create index assistant_personal_history on public.assistant_interactions(user_id,role,tenant_id, audience,coalesce(activity_at,created_at) desc);

-- Only the portal may call this. Recompute authority, including changes since
-- the cookie was minted. A null thread_id is a singleton, never a time group.
create function public.assistant_history(p_user uuid,p_tenant uuid,p_role text,p_coach uuid,p_staff boolean,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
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
  scope_key := md5(jsonb_build_array(p_user,p_tenant,p_role,p_coach,p_staff,sites,grants,coach_sites,crm_access)::text);
  -- Old logs lack a location/preset snapshot. Only full coverage is provable.
  legacy := p_role='hq' or (p_role='owner' and cardinality(grants)=0)
    or (p_role in ('admin','owner') and cardinality(sites)>0 and sites=grants);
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
end $$;
revoke all on function public.assistant_history(uuid,uuid,text,uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.assistant_history(uuid,uuid,text,uuid,boolean,jsonb) to service_role;
