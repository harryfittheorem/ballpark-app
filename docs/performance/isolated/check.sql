\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '%/generated-artifacts/crm-perf1007/data' THEN RAISE EXCEPTION 'private profile required'; END IF; END $$;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
\set loc '20000000-0000-0000-0000-000000000001'
\ir roles.sql
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
SAVEPOINT small;
INSERT INTO crm_threads(tenant_id,location_id,phone,data)
SELECT '10000000-0000-0000-0000-000000000001',:'loc','+1555000'||(1000+i),jsonb_build_object('parent','Sample '||i,'athlete','Test','events','[]'::jsonb,'stage','New inquiry','revision',1)
FROM generate_series(1,160) i;
CREATE TEMP TABLE saved AS SELECT crm_sales_snapshot(:'loc') sales,crm_contacts_snapshot(:'loc') contacts,crm_suite_snapshot(:'loc') suite;
select jsonb_array_length(contacts->'contacts') as contacts from saved;
\ir sample.sql
\ir snapshots.sql
\ir snapshots.sql
DO $$ DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; old record;
BEGIN
 SELECT * INTO old FROM saved;
 IF old.sales IS DISTINCT FROM crm_sales_snapshot(l) THEN RAISE EXCEPTION 'sales mismatch'; END IF;
 IF old.contacts IS DISTINCT FROM crm_contacts_snapshot(l) THEN RAISE EXCEPTION 'contacts mismatch'; END IF;
 IF old.suite IS DISTINCT FROM crm_suite_snapshot(l) THEN RAISE EXCEPTION 'suite mismatch'; END IF;
END $$;
\ir sample.sql
ROLLBACK TO small;
\ir snapshots.sql
\ir policies.sql
DO $$ BEGIN
 IF EXISTS(SELECT FROM role_samples WHERE val IS DISTINCT FROM pg_temp.sample_role(i)) THEN RAISE EXCEPTION 'Role output changed'; END IF;
END $$;
ROLLBACK;
