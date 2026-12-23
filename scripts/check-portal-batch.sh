#!/usr/bin/env bash
# Synthetic PostgreSQL only. No remote connection or existing data directory.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(mktemp -d /tmp/portal-batch.XXXXXXXX)
trap 'pg_ctl -D "$root/data" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
initdb -U postgres -D "$root/data" -A trust >/dev/null
pg_ctl -D "$root/data" -o "-k $root -c listen_addresses=''" -l "$root/log" -w start >/dev/null
sed -n '/^create or replace function public.agent_live_access(p_user uuid)/,/^grant execute on function public.agent_live_access(uuid)/p' docs/agent-delegation/isolated/location-scope.sql > "$root/canonical.sql"
psql -Xq -v ON_ERROR_STOP=1 -v canonical="$root/canonical.sql" -h "$root" -U postgres -d postgres <<'SQL'
BEGIN;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid, email text, deleted_at timestamptz, banned_until timestamptz, role text);
CREATE TABLE tenants(id uuid,name text);
CREATE TABLE locations(id uuid,tenant_id uuid,name text,is_active boolean);
CREATE TABLE coaches(id uuid,user_id uuid,tenant_id uuid,primary_location_id uuid,capabilities jsonb,is_active boolean);
CREATE TABLE super_admins(user_id uuid);
CREATE TABLE agent_owner_scope(user_id uuid,tenant_id uuid,mode text);
CREATE TABLE staff_locations(user_id uuid,tenant_id uuid,location_id uuid);
CREATE TABLE coach_locations(coach_id uuid,location_id uuid);
CREATE FUNCTION custom_access_token_hook(j jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('claims',jsonb_build_object('app_role',role,'tenant_id',md5('tenant'))) FROM auth.users WHERE id=(j->>'user_id')::uuid
$$;
INSERT INTO auth.users SELECT md5(i::text)::uuid,null,CASE WHEN i=8 THEN now() END,CASE WHEN i=7 THEN now()+interval '1 day' END,
 (array['super_admin','owner','owner','admin','coach','coach','admin','admin'])[i] FROM generate_series(1,8) i;
INSERT INTO super_admins VALUES(md5('1')::uuid);
INSERT INTO tenants VALUES(md5('tenant')::uuid,'One'),(md5('other')::uuid,'Other');
INSERT INTO locations SELECT md5(n)::uuid,md5(CASE WHEN n='Third' THEN 'other' ELSE 'tenant' END)::uuid,n,true FROM unnest(array['Plano','Frisco','Third']) n;
INSERT INTO agent_owner_scope VALUES(md5('2')::uuid,md5('tenant')::uuid,'tenant'),(md5('3')::uuid,md5('tenant')::uuid,'assigned');
INSERT INTO staff_locations SELECT md5(i::text)::uuid,md5('tenant')::uuid,md5('Plano')::uuid FROM generate_series(3,5) i;
INSERT INTO coaches SELECT id,id,md5('tenant')::uuid,md5('Plano')::uuid,jsonb_build_object('preset',CASE WHEN id=md5('5')::uuid THEN 'staff' ELSE 'lesson' END),true FROM auth.users WHERE role='coach';
\i :canonical
SAVEPOINT candidate;
\i supabase/migrations/20261223090000_agent_live_access_batch.sql
\i docs/performance/isolated/agent-batch.sql
SET LOCAL ROLE service_role;
DO $$ DECLARE ids uuid[]; result jsonb; i int; BEGIN
 IF has_function_privilege('anon','agent_live_access_batch(uuid[])','execute') OR has_function_privilege('authenticated','agent_live_access_batch(uuid[])','execute') THEN RAISE EXCEPTION 'unexpected grant'; END IF;
 SELECT array_agg(md5(n::text)::uuid ORDER BY n) INTO ids FROM generate_series(1,9) n;
 result:=agent_live_access_batch(ids||ids);
 IF agent_live_access_batch('{}') <> '{}'::jsonb THEN RAISE EXCEPTION 'empty input'; END IF;
 FOR i IN 1..9 LOOP
  IF (result->ids[i]::text) IS DISTINCT FROM coalesce(agent_live_access(ids[i]),'null'::jsonb) THEN RAISE EXCEPTION 'parity %',i; END IF;
  IF i<=6 AND jsonb_array_length(result->ids[i]::text->'locations') IS DISTINCT FROM (array[3,2,1,1,1,1])[i] THEN RAISE EXCEPTION 'scope %',i; END IF;
  IF i>6 AND result->ids[i]::text <> 'null'::jsonb THEN RAISE EXCEPTION 'inactive %',i; END IF;
 END LOOP;
END $$;
RESET ROLE;
DELETE FROM staff_locations WHERE user_id=md5('3')::uuid;
DO $$ BEGIN IF agent_live_access_batch(array[md5('3')::uuid])->(md5('3')::uuid::text)->'locations' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'stale scope'; END IF; END $$;
ROLLBACK TO candidate;
DO $$ BEGIN IF to_regprocedure('agent_live_access_batch(uuid[])') IS NOT NULL THEN RAISE EXCEPTION 'rollback failed'; END IF; END $$;
ROLLBACK;
SQL
echo 'Synthetic batch parity, grants, removal and rollback passed'
