-- Supplement the timing run with non-empty optional projections and rollback.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '%/generated-artifacts/crm-perf1007/data' THEN RAISE EXCEPTION 'private profile required'; END IF; END $$;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
\set loc '20000000-0000-0000-0000-000000000001'
INSERT INTO crm_threads(tenant_id,location_id,phone,data)
VALUES ('10000000-0000-0000-0000-000000000001',:'loc','+15550009999','{"parent":"Fixture","athlete":"Test","stage":"New inquiry","revision":2}') RETURNING id AS tid \gset
INSERT INTO crm_contact_profiles(location_id,contact_id,data) VALUES(:'loc','thread:'||:'tid','{"owner":"Fixture","note":"Test note","source":"Test source","timezone":"America/Chicago"}');
INSERT INTO crm_sales_contacts(location_id,name) VALUES(:'loc','Standalone test') RETURNING id AS sid \gset
INSERT INTO crm_custom_catalog(location_id,id,kind,data) VALUES(:'loc',gen_random_uuid(),'definition','{"scope":"contact","key":"fixture_note"}') RETURNING id AS did \gset
INSERT INTO crm_custom_values(location_id,definition_id,subject_id,value,version) VALUES
(:'loc',:'did','thread:'||:'tid','"Synthetic"',1),(:'loc',:'did','sales:'||:'sid','"Standalone"',1);
CREATE TEMP TABLE before_defs AS SELECT oid,proacl,pg_get_functiondef(oid) def FROM pg_proc WHERE proname IN ('crm_contacts_snapshot','crm_sales_snapshot','crm_suite_snapshot','crm_contacts_snapshot_before_sales','crm_contacts_snapshot_before_workspace','crm_sales_contacts_for');
CREATE TEMP TABLE expected AS SELECT crm_sales_snapshot(:'loc') sales,crm_contacts_snapshot(:'loc') contacts,crm_suite_snapshot(:'loc') suite;
SAVEPOINT install;
\ir snapshots.sql
\ir snapshots.sql
DO $$ DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; old record;
BEGIN
 SELECT * INTO old FROM expected;
 IF old.contacts IS DISTINCT FROM crm_contacts_snapshot(l) OR old.sales IS DISTINCT FROM crm_sales_snapshot(l) OR old.suite IS DISTINCT FROM crm_suite_snapshot(l) THEN RAISE EXCEPTION 'Optional projection mismatch'; END IF;
 IF EXISTS(SELECT FROM before_defs b JOIN pg_proc p USING(oid) WHERE p.proacl IS DISTINCT FROM b.proacl OR p.provolatile<>'s') THEN RAISE EXCEPTION 'Privilege or volatility mismatch'; END IF;
END $$;
-- Exercise the post-commit restore plan as well as transactional rollback.
\ir restore-snapshots.sql
DO $$ DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; old record;
BEGIN
 SELECT * INTO old FROM expected;
 IF old.contacts IS DISTINCT FROM crm_contacts_snapshot(l) OR old.sales IS DISTINCT FROM crm_sales_snapshot(l) OR old.suite IS DISTINCT FROM crm_suite_snapshot(l) THEN RAISE EXCEPTION 'Restore output mismatch'; END IF;
END $$;
ROLLBACK TO install;
DO $$ BEGIN
 IF EXISTS(SELECT FROM before_defs b LEFT JOIN pg_proc p USING(oid) WHERE pg_get_functiondef(p.oid) IS DISTINCT FROM b.def OR p.proacl IS DISTINCT FROM b.proacl) OR to_regprocedure('perf_seed_board(uuid)') IS NOT NULL THEN RAISE EXCEPTION 'Rollback mismatch'; END IF;
END $$;
-- Keep all data synthetic and transactional. An archived, non-default
-- pipeline must survive backfill. A last active non-default archive must
-- also seed the board, even though the read no longer performs writes.
SAVEPOINT archive;
\ir snapshots.sql
UPDATE crm_sales_pipelines SET archived=true,is_default=false WHERE location_id=:'loc';
DO $$ DECLARE l uuid:='20000000-0000-0000-0000-000000000001';
BEGIN
 IF NOT EXISTS(SELECT FROM crm_sales_pipelines WHERE location_id=l AND NOT archived AND id=md5(l::text||':default-sales')::uuid) THEN RAISE EXCEPTION 'Archive did not seed'; END IF;
END $$;
ROLLBACK TO archive;
UPDATE crm_sales_pipelines SET archived=true,is_default=false WHERE location_id=:'loc';
\ir snapshots.sql
DO $$ DECLARE l uuid:='20000000-0000-0000-0000-000000000001';
BEGIN
 IF (SELECT count(*) FROM crm_sales_pipelines WHERE location_id=l AND NOT archived AND is_default)<>1 THEN RAISE EXCEPTION 'Missing board'; END IF;
 IF (SELECT count(*) FROM crm_sales_stages WHERE location_id=l AND pipeline_id=md5(l::text||':default-sales')::uuid)<>4 THEN RAISE EXCEPTION 'Missing stages'; END IF;
END $$;
ROLLBACK;
