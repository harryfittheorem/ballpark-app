-- Parity, permissions, rollback and timings. Disposable private profile only.
\set ON_ERROR_STOP on
\set QUIET on
BEGIN;
\ir suite-fixture.sql
\set loc '20000000-0000-0000-0000-000000000001'
UPDATE crm_operators SET can_export=true WHERE user_id='90000000-0000-0000-0000-000000000010';
INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data) VALUES
 ('10000000-0000-0000-0000-000000000001',:'loc','template','odd',
  '{"text":"quote \" slash \\ newline \n tab \t emoji \u26be accent \u00e9 </script>","n":12345678901234567890.000100,"e":1e-7,"z":null,"empty":{},"list":[]}'),
 ('10000000-0000-0000-0000-000000000001',:'loc','stage','main','{"stages":["A","B"],"labels":{"New inquiry":"Fresh"}}');

-- Each identity and filter, successes and refusals alike. generated_at is
-- now(), constant inside this transaction, so the text must match exactly.
CREATE FUNCTION pg_temp.sample(who int,role text,l uuid,f jsonb) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','app_role',role,
  'tenant_id','10000000-0000-0000-0000-000000000001','sub','90000000-0000-0000-0000-0000000000'||who)::text,true);
 RETURN crm_suite_snapshot(l,f)::text;
EXCEPTION WHEN raise_exception THEN RETURN 'refused: '||SQLERRM;
END $$;
CREATE TEMP TABLE cases AS
SELECT who,role,l::uuid,f::jsonb
FROM (VALUES(10,'admin'),(10,'coach'),(10,'owner'),(10,'parent'),(11,'coach'),(12,'coach'),(13,'admin'),(99,'coach')) a(who,role),
 (VALUES('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002'),('20000000-0000-0000-0000-0000000000ff')) b(l),
 (VALUES('{}'),('{"source":"website"}'),('{"date_from":"2000-01-01","date_to":"2000-01-02"}')) c(f);
-- The json reader, compared as jsonb text (key order is not part of JSON).
CREATE FUNCTION pg_temp.sample_json(who int,role text,l uuid,f jsonb) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','app_role',role,
  'tenant_id','10000000-0000-0000-0000-000000000001','sub','90000000-0000-0000-0000-0000000000'||who)::text,true);
 RETURN crm_suite_snapshot_json(l,f)::jsonb::text;
EXCEPTION WHEN raise_exception THEN RETURN 'refused: '||SQLERRM;
END $$;
CREATE TEMP TABLE before_out AS SELECT *,pg_temp.sample(who,role,l,f) out FROM cases;
CREATE TEMP TABLE before_fn AS SELECT proacl,provolatile,prosecdef,proconfig,prorettype,pg_get_functiondef(oid) def
 FROM pg_proc WHERE oid='crm_suite_snapshot(uuid,jsonb)'::regprocedure;

CREATE TEMP TABLE timing(variant text,ms numeric,bytes int);
CREATE FUNCTION pg_temp.time_it(v text,n int,fn text DEFAULT 'crm_suite_snapshot') RETURNS void LANGUAGE plpgsql AS $$
DECLARE t timestamptz; size int;
BEGIN
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 FOR i IN 1..n LOOP
  t:=clock_timestamp();
  EXECUTE format('SELECT octet_length(%I($1)::text)',fn) INTO size USING '20000000-0000-0000-0000-000000000001'::uuid;
  INSERT INTO timing VALUES(v,extract(epoch FROM clock_timestamp()-t)*1000,size);
 END LOOP;
END $$;
SELECT pg_temp.time_it('warmup',2) \g /dev/null
SELECT pg_temp.time_it('before',15) \g /dev/null

SAVEPOINT install;
\ir suite-snapshot.sql
\ir suite-snapshot.sql
SELECT pg_temp.time_it('warmup',2) \g /dev/null
SELECT pg_temp.time_it('after: jsonb wrapper',15) \g /dev/null
SELECT pg_temp.time_it('warmup',2,'crm_suite_snapshot_json') \g /dev/null
SELECT pg_temp.time_it('after: json reader',15,'crm_suite_snapshot_json') \g /dev/null
DO $$ BEGIN
 IF EXISTS(SELECT FROM before_out b WHERE b.out IS DISTINCT FROM pg_temp.sample(b.who,b.role,b.l,b.f)
  OR b.out IS DISTINCT FROM pg_temp.sample_json(b.who,b.role,b.l,b.f)) THEN RAISE EXCEPTION 'output differs'; END IF;
 IF NOT EXISTS(SELECT FROM before_out WHERE out LIKE 'refused%') OR NOT EXISTS(SELECT FROM before_out WHERE out LIKE '{%"corporate": true%')
  OR NOT EXISTS(SELECT FROM before_out WHERE out LIKE '{%"export": true%') THEN RAISE EXCEPTION 'role coverage missing'; END IF;
 IF EXISTS(SELECT FROM before_fn b, pg_proc p WHERE p.oid='crm_suite_snapshot(uuid,jsonb)'::regprocedure
  AND (p.proacl,p.provolatile,p.prosecdef,p.proconfig,p.prorettype) IS DISTINCT FROM (b.proacl,b.provolatile,b.prosecdef,b.proconfig,b.prorettype)) THEN RAISE EXCEPTION 'function attributes differ'; END IF;
END $$;
DO $$ DECLARE a aclitem[]; j aclitem[]; BEGIN
 SELECT proacl INTO a FROM pg_proc WHERE oid='crm_suite_snapshot(uuid,jsonb)'::regprocedure;
 SELECT proacl INTO j FROM pg_proc WHERE oid='crm_suite_snapshot_json(uuid,jsonb)'::regprocedure;
 IF a IS DISTINCT FROM j OR has_function_privilege('anon','crm_suite_snapshot_json(uuid,jsonb)','execute')
  OR EXISTS(SELECT FROM pg_proc WHERE oid='crm_suite_snapshot_json(uuid,jsonb)'::regprocedure AND (NOT prosecdef OR provolatile<>'s')) THEN
  RAISE EXCEPTION 'json reader privileges differ'; END IF;
END $$;
\echo parity: all cases identical
SELECT count(*) AS cases, count(*) FILTER(WHERE out LIKE 'refused%') AS refused FROM before_out;
\ir restore-suite-snapshot.sql
DO $$ BEGIN
 IF (SELECT def FROM before_fn) IS DISTINCT FROM pg_get_functiondef('crm_suite_snapshot(uuid,jsonb)'::regprocedure)
  OR to_regprocedure('crm_suite_snapshot_json(uuid,jsonb)') IS NOT NULL THEN RAISE EXCEPTION 'restore differs'; END IF;
END $$;
\echo restore: original definition back
SELECT variant,count(*) n,round(percentile_cont(0.5) WITHIN GROUP(ORDER BY ms)::numeric,1) median_ms,
 round(percentile_cont(0.95) WITHIN GROUP(ORDER BY ms)::numeric,1) p95_ms,max(bytes) bytes
 FROM timing WHERE variant<>'warmup' GROUP BY 1 ORDER BY 1 DESC;
ROLLBACK;
