\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '/tmp/member-window.%/data' THEN RAISE EXCEPTION 'Private instance required'; END IF; END $$;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE families(id uuid,tenant_id uuid,primary_location_id uuid,parent_first_name text,parent_last_name text,parent_phone text,parent_email text,card_last4 text,card_brand text,card_exp_month int,card_exp_year int,last_active_at timestamptz);
CREATE TABLE kids(id uuid,family_id uuid,first_name text,last_name text);
CREATE TABLE memberships(id uuid,tenant_id uuid,kid_id uuid,family_id uuid,plan_name text,plan_type text,status text,amount_cents int,billing_anchor_day smallint,started_at timestamptz);
CREATE TABLE payment_events(membership_id uuid,tenant_id uuid,family_id uuid,status text,created_at timestamptz);
CREATE TABLE bookings(kid_id uuid,tenant_id uuid,location_id uuid,status text,scheduled_start timestamptz);
CREATE TABLE coaching_measurements(kid_id uuid,tenant_id uuid,location_id uuid,recorded_on date);
INSERT INTO families SELECT md5(n::text)::uuid,md5(CASE WHEN n>36 THEN 'other' ELSE 'tenant' END)::uuid,md5(CASE WHEN n%3=0 THEN 'Frisco' ELSE 'Plano' END)::uuid,'Test',CASE WHEN n%3=0 THEN 'Frisco' ELSE 'Plano' END,'(555) 000-'||lpad(n::text,4,'0'),n||'@example.test','1234','visa',1,2027,null FROM generate_series(1,40)n;
INSERT INTO kids SELECT id,id,'Athlete',parent_last_name FROM families;
INSERT INTO memberships SELECT id,tenant_id,id,id,'Plan','eft','active',1200,5,'2026-10-01' FROM families;
INSERT INTO memberships SELECT md5('second')::uuid,tenant_id,kid_id,family_id,'Pack','otc','paused',1000,null,'2026-12-22' FROM memberships WHERE id=md5('1')::uuid;
INSERT INTO bookings SELECT id,tenant_id,primary_location_id,'completed','2026-12-20' FROM families WHERE id IN (md5('1')::uuid,md5('2')::uuid);
INSERT INTO payment_events SELECT id,tenant_id,id,'failed','2026-12-21' FROM families WHERE id=md5('2')::uuid;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
SAVEPOINT candidate;
\ir member-window.sql
SET LOCAL ROLE service_role;
DO $$ DECLARE t uuid:=md5('tenant')::uuid; scope uuid[]:=array[md5('Plano')::uuid]; stamp timestamptz:='2026-12-23'; result jsonb; fullset jsonb; pages jsonb; k text; d text; i int; BEGIN
 IF has_function_privilege('authenticated','owner_member_window(uuid,uuid[],jsonb,timestamptz)','execute') OR has_function_privilege('anon','owner_member_window(uuid,uuid[],jsonb,timestamptz)','execute') THEN RAISE EXCEPTION 'ACL'; END IF;
 result:=owner_member_window(t,scope,'{}',stamp);
 IF result->'counts' IS DISTINCT FROM '{"all":24,"active":24,"at_risk":23,"pending":0,"paused":1,"cancelled":0,"card_expiring":24,"totalActiveMrr":288}'::jsonb OR jsonb_array_length(result->'ids')<>10 THEN RAISE EXCEPTION 'counts %',result; END IF;
 IF owner_member_window(t,null,'{}',stamp)->>'total'<>'36' OR owner_member_window(t,'{}','{}',stamp)->>'total'<>'0' THEN RAISE EXCEPTION 'scope'; END IF;
 result:=owner_member_window(t,scope,'{"searchQuery":"Frisco","candidate":{"parentEmail":"3@example.test"}}',stamp);
 IF result->>'total'<>'0' OR result->'duplicates'<>'[]' THEN RAISE EXCEPTION 'cross scope'; END IF;
 result:=owner_member_window(t,scope,'{"searchQuery":"5550000001","candidate":{"parentPhone":"5550000001"},"programFilter":"Pack","statusFilter":"paused"}',stamp);
 IF result->>'total'<>'1' OR jsonb_array_length(result->'ids'->0)<>2 OR jsonb_array_length(result->'duplicates')<>2 THEN RAISE EXCEPTION 'multi plan'; END IF;
 FOREACH k IN ARRAY ARRAY['name','payment','program','status','engagement','lastSession','mrr','nextCharge'] LOOP
 FOREACH d IN ARRAY ARRAY['asc','desc'] LOOP
  fullset:=owner_member_window(t,scope,jsonb_build_object('sortKey',k,'sortDir',d,'exportAll',true),stamp)->'ids';pages:='[]';
  FOR i IN 1..3 LOOP pages:=pages||(owner_member_window(t,scope,jsonb_build_object('sortKey',k,'sortDir',d,'page',i),stamp)->'ids'); END LOOP;
  IF pages IS DISTINCT FROM fullset OR jsonb_array_length(fullset)<>24 THEN RAISE EXCEPTION 'page/export mismatch %',k; END IF;
 END LOOP; END LOOP;
END $$;
ROLLBACK TO candidate;
DO $$ BEGIN IF to_regprocedure('owner_member_window(uuid,uuid[],jsonb,timestamptz)') IS NOT NULL THEN RAISE EXCEPTION 'rollback'; END IF; END $$;
ROLLBACK;
\echo Member window passed
