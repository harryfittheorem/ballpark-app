BEGIN;
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '/tmp/minute-jobs.%/data' THEN RAISE EXCEPTION 'Private instance required'; END IF; END $$;
CREATE ROLE service_role;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO service_role;
CREATE TABLE crm_suite_records(id uuid default gen_random_uuid(),location_id uuid,tenant_id uuid,kind text,data jsonb,created_at timestamptz default now(),updated_at timestamptz default now());
CREATE TABLE staff_locations(user_id uuid, location_id uuid);
CREATE TABLE crm_threads(id uuid,location_id uuid,family_id uuid,data jsonb);
CREATE TABLE crm_locations(location_id uuid,timezone text);
CREATE TABLE locations(id uuid,name text,timezone text);
CREATE TABLE crm_messaging_attempts(id uuid);
CREATE TABLE crm_bulk_batches(id uuid,status text,started_at timestamptz,updated_at timestamptz,channel text,actor_id uuid,subject_template text,body_template text,name text);
CREATE TABLE crm_bulk_recipients(id uuid default gen_random_uuid(),batch_id uuid,tenant_id uuid,location_id uuid,contact_id uuid,family_id uuid,thread_id uuid,contact_name text,endpoint text,attempt_key uuid,attempt_id uuid,scheduled_for timestamptz,created_at timestamptz default now(),updated_at timestamptz,status text,claimed_at timestamptz,claimed_by text);
CREATE TABLE simulated(location_id uuid);
CREATE FUNCTION crm_suite_advance(uuid) RETURNS void LANGUAGE sql AS 'insert into simulated values($1)';
\i :defs
CREATE TEMP TABLE originals AS SELECT oid,pg_get_functiondef(oid) def,proacl FROM pg_proc WHERE pronamespace='public'::regnamespace;
CREATE INDEX crm_suite_location_kind ON crm_suite_records(location_id,kind,created_at);
INSERT INTO crm_suite_records(location_id,kind,data) SELECT gen_random_uuid(),CASE WHEN n%3=0 THEN 'run' ELSE 'other' END,'{"status":"complete"}' FROM generate_series(1,2000)n;
ANALYZE crm_suite_records;
SAVEPOINT before_install;
EXPLAIN (ANALYZE,BUFFERS) SELECT 1 FROM crm_suite_records WHERE kind='run' AND (data->>'status'='pending_sms' OR (data->>'status' IN ('active','waiting') AND coalesce((data->>'next_run_at')::timestamptz,(data->>'next_at')::timestamptz,created_at)<=now())) LIMIT 1;
\ir minute-jobs.sql
ANALYZE crm_suite_records;
EXPLAIN (ANALYZE,BUFFERS) SELECT 1 FROM crm_suite_records WHERE kind='run' AND (data->>'status'='pending_sms' OR (data->>'status' IN ('active','waiting') AND coalesce((data->>'next_run_at')::timestamptz,(data->>'next_at')::timestamptz,created_at)<=now())) LIMIT 1;
SET LOCAL ROLE service_role;
DO $$ DECLARE site uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); th uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid(); r jsonb; BEGIN
 ASSERT crm_suite_advance_all()='{"locations_processed":0,"pending_sms_count":0}';
 ASSERT crm_bulk_claim_due()='[]' AND crm_workflow_claim_pending_sms()='[]' AND crm_workflow_claim_pending_email()='[]';
END $$;
RESET ROLE;
DO $$ DECLARE site uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); th uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid(); r jsonb; BEGIN
 INSERT INTO crm_threads VALUES(th,site,null,'{}');
 INSERT INTO crm_suite_records(location_id,kind,data) VALUES
 (site,'run',jsonb_build_object('status','waiting','next_at',now()+interval '1 hour')),
 (site,'run',jsonb_build_object('status','pending_sms','thread_id',th)),
 (site,'run',jsonb_build_object('status','pending_email','pending_email','{}'::jsonb,'thread_id',th));
 ASSERT crm_suite_advance_all()='{"locations_processed":0,"pending_sms_count":1}';
 INSERT INTO crm_suite_records(location_id,kind,data) VALUES(site,'run','{"status":"active"}');
 ASSERT crm_suite_advance_all()='{"locations_processed":1,"pending_sms_count":1}';
 ASSERT (SELECT count(*) FROM simulated)=1;
 ASSERT crm_workflow_claim_pending_sms(other)='[]';
 ASSERT jsonb_array_length(crm_workflow_claim_pending_sms())=1 AND jsonb_array_length(crm_workflow_claim_pending_email())=1;
 ASSERT crm_workflow_claim_pending_sms()='[]' AND crm_workflow_claim_pending_email()='[]';
 UPDATE crm_suite_records SET updated_at=now()-interval '3 minutes' WHERE data->>'status'='dispatching_sms';
 UPDATE crm_suite_records SET data=jsonb_set(data,'{pending_email,claimed_at}',to_jsonb(now()-interval '3 minutes')) WHERE data->>'status'='pending_email';
 ASSERT jsonb_array_length(crm_workflow_claim_pending_sms())=1 AND jsonb_array_length(crm_workflow_claim_pending_email())=1;
 INSERT INTO crm_bulk_batches(id,status) VALUES(batch,'queued');
 INSERT INTO crm_bulk_recipients(batch_id,location_id,status,scheduled_for) VALUES(batch,site,'queued',now()),(batch,site,'queued',now()+interval '1 hour');
 ASSERT crm_bulk_claim_due(other)='[]';
 ASSERT jsonb_array_length(crm_bulk_claim_due())=1;
 ASSERT crm_bulk_claim_due()='[]';
 UPDATE crm_bulk_recipients SET claimed_at=now()-interval '6 minutes' WHERE status='claiming';
 ASSERT jsonb_array_length(crm_bulk_claim_due())=1;
 UPDATE crm_bulk_recipients SET claimed_at=now()-interval '6 minutes',attempt_id=gen_random_uuid() WHERE status='claiming';
 ASSERT crm_bulk_claim_due()='[]';
 INSERT INTO crm_suite_records(location_id,kind,data) VALUES(other,'run','{"status":"waiting","next_at":"invalid"}');
 BEGIN PERFORM crm_suite_advance_all(other); RAISE EXCEPTION 'Failure swallowed'; EXCEPTION WHEN invalid_datetime_format THEN NULL; END;
END $$;
ROLLBACK TO before_install;
DO $$ BEGIN ASSERT to_regclass('public.crm_minute_runs_idx') IS NULL; ASSERT NOT EXISTS(SELECT FROM originals o JOIN pg_proc p USING(oid) WHERE pg_get_functiondef(p.oid)<>o.def OR o.proacl IS DISTINCT FROM p.proacl); END $$;
ROLLBACK;
