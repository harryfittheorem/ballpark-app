\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '/tmp/club-metrics.%/data' THEN RAISE EXCEPTION 'Private instance required'; END IF; END $$;
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA cron;
CREATE TABLE cron.job(jobid bigint,jobname text);
CREATE TABLE cron.job_run_details(jobid bigint,status text,end_time timestamptz);
INSERT INTO cron.job VALUES(1,'crm-workflow-advance-every-1min');
SAVEPOINT migration;
\ir monitor.sql
DO $$ DECLARE role_name text; BEGIN
 FOREACH role_name IN ARRAY ARRAY['authenticated','anon'] LOOP
  ASSERT NOT has_function_privilege(role_name,'public.portal_record_metrics(jsonb)','execute');
  ASSERT NOT has_function_privilege(role_name,'public.portal_metric_history()','execute');
 END LOOP;
 ASSERT NOT has_table_privilege('service_role','portal_metrics.samples','select');
END $$;
INSERT INTO portal_metrics.samples SELECT date_trunc('minute',now())-i*interval '1 min','TTFB',area,'unobserved',600 FROM generate_series(1,14)i CROSS JOIN unnest(array['owner','crm']) area;
INSERT INTO portal_metrics.samples VALUES(now()-interval '31 days','LCP','owner','unobserved',200);
SET LOCAL ROLE service_role;
DO $$ BEGIN
 ASSERT portal_record_metrics('[{"metric":"cold","area":"api","value":3000}]')='[]'::jsonb;
 ASSERT jsonb_array_length(portal_metric_history())>=3;
 BEGIN PERFORM portal_record_metrics('[{"metric":"TTFB","area":"invalid","value":12}]');RAISE EXCEPTION 'Unsafe input';EXCEPTION WHEN check_violation THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT FROM portal_metrics.samples WHERE metric='LCP'); END $$;
INSERT INTO portal_metrics.samples SELECT date_trunc('minute',now())-interval '15 min','TTFB',area,'unobserved',600 FROM unnest(array['owner','crm']) area;
INSERT INTO cron.job_run_details VALUES(1,'failed',now());
SET LOCAL ROLE service_role;
DO $$ DECLARE alerts jsonb; BEGIN
 alerts:=portal_record_metrics('[{"metric":"snapshot","area":"contacts","value":2100},{"metric":"cold","area":"api","value":3001},{"metric":"batch404","area":"agents","value":1},{"metric":"jobFailure","area":"bulk","value":1},{"metric":"database","area":"owner","value":5}]');
 ASSERT jsonb_array_length(alerts)=6 AND alerts @> '[{"reason":"ttfb","area":"owner"},{"reason":"jobFailure","area":"suite"},{"reason":"jobFailure","area":"bulk"},{"reason":"snapshot"},{"reason":"cold"},{"reason":"batch404"}]';
 ASSERT portal_metric_history() @> '[{"metric":"database","region":"unobserved","p50":5,"p95":5}]';
END $$;
RESET ROLE;
ROLLBACK TO migration;
DO $$ BEGIN ASSERT to_regnamespace('portal_metrics') IS NULL AND to_regprocedure('public.portal_record_metrics(jsonb)') IS NULL AND to_regprocedure('public.portal_metric_history()') IS NULL;END $$;
ROLLBACK;
\echo Monitoring checks passed
