-- Private rehearsal only. Deliberately delegate to the canonical function for banned,
-- deleted and unassigned identities. JSON object avoids a PostgREST row cap.
create or replace function public.agent_live_access_batch(p_users uuid[]) returns jsonb
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(jsonb_object_agg(id,public.agent_live_access(id)),'{}'::jsonb)
 from (select distinct unnest(p_users) as id) owners;
$$;
revoke all on function public.agent_live_access_batch(uuid[]) from public,anon,authenticated;
grant execute on function public.agent_live_access_batch(uuid[]) to service_role;
