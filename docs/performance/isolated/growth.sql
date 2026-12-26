\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '%/generated-artifacts/crm-perf1007/data' THEN RAISE EXCEPTION 'private profile required'; END IF; END $$;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
\set loc '20000000-0000-0000-0000-000000000001'
\ir snapshots.sql
INSERT INTO crm_threads(tenant_id,location_id,phone,data)
SELECT '10000000-0000-0000-0000-000000000001',:'loc','+1555000'||(1000+i),jsonb_build_object('parent','Sample '||i,'athlete','Test','events','[]'::jsonb,'stage','New inquiry','revision',1) FROM generate_series(1,160)i;
ANALYZE crm_threads;
\ir growth-sample.sql
INSERT INTO crm_threads(tenant_id,location_id,phone,data)
SELECT '10000000-0000-0000-0000-000000000001',:'loc','+1555000'||(1000+i),jsonb_build_object('parent','Sample '||i,'athlete','Test','events','[]'::jsonb,'stage','New inquiry','revision',1) FROM generate_series(161,1627)i;
ANALYZE crm_threads;
\ir growth-sample.sql
ROLLBACK;
