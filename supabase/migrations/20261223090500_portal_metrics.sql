-- No request IDs, URLs, text, IPs, credentials, usernames or tenant IDs.
-- Store numeric observations with minute precision. No scheduler changes.
CREATE SCHEMA portal_metrics;
REVOKE ALL ON SCHEMA portal_metrics FROM public, anon, authenticated, service_role;
CREATE TABLE portal_metrics.samples (
 minute timestamptz NOT NULL,
 metric text NOT NULL CHECK(metric IN ('TTFB','LCP','INP','CLS','snapshot','batch404','jobFailure','cold','origin','database','jobDuration')),
 area text NOT NULL CHECK(area IN ('hq','owner','admin','staff','coach','calendar','crm','members','payments','agents','dashboard','mcp','api','contacts','sales','suite','bulk','workflow','other')),
 region text NOT NULL CHECK(region IN ('unobserved','us-west-2','us-central1','us-east1','us-west1','other')),
 value double precision NOT NULL CHECK(value BETWEEN 0 AND 3600000)
);
ALTER TABLE portal_metrics.samples ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE portal_metrics.samples FROM public,anon,authenticated,service_role;
CREATE INDEX portal_sample_minute ON portal_metrics.samples(minute);
CREATE FUNCTION public.portal_record_metrics(p_samples jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE stamp timestamptz:=date_trunc('minute',now()); alerts jsonb;
BEGIN
 IF jsonb_typeof(p_samples) IS DISTINCT FROM 'array' OR jsonb_array_length(p_samples)>500 THEN RAISE EXCEPTION 'Invalid sample batch'; END IF;
 IF jsonb_array_length(p_samples)=0 THEN RETURN '[]'; END IF;
 INSERT INTO portal_metrics.samples(minute,metric,area,region,value)
 SELECT least(stamp,greatest(stamp-interval '2 minutes',date_trunc('minute',coalesce(to_timestamp(s.at_ms/1000),now())))),s.metric,s.area,coalesce(s.region,'unobserved'),s.value
 FROM jsonb_to_recordset(p_samples) s(metric text,area text,region text,value double precision,at_ms double precision);
 DELETE FROM portal_metrics.samples WHERE ctid IN (SELECT ctid FROM portal_metrics.samples WHERE minute<stamp-interval '30 days' LIMIT 2000);
 WITH recent AS MATERIALIZED (
   SELECT * FROM portal_metrics.samples WHERE minute>=stamp-interval '15 minutes' AND minute<=stamp AND metric IN ('TTFB','snapshot','batch404','jobFailure','cold')
 ), breach AS (
   SELECT area,minute FROM recent WHERE metric='TTFB' AND minute<stamp GROUP BY area,minute
   HAVING percentile_disc(0.95) WITHIN GROUP(ORDER BY value)>CASE WHEN area IN ('payments','crm') THEN 800 ELSE 500 END
 ), flags AS (
   SELECT 'ttfb' reason,area FROM breach GROUP BY area HAVING count(*)=15
   UNION SELECT 'snapshot',area FROM recent WHERE metric='snapshot' AND minute>stamp-interval '15 minutes' GROUP BY area HAVING percentile_disc(0.95) WITHIN GROUP(ORDER BY value)>2000
   UNION SELECT metric,area FROM recent WHERE (metric IN ('batch404','jobFailure') OR (metric='cold' AND value>3000)) AND minute>=stamp-interval '1 minute'
   UNION SELECT 'jobFailure',CASE j.jobname WHEN 'crm-workflow-advance' THEN 'workflow' WHEN 'crm-bulk-messaging-dispatch' THEN 'bulk' ELSE 'suite' END
   FROM cron.job_run_details d JOIN cron.job j USING(jobid) WHERE j.jobname IN ('crm-workflow-advance','crm-bulk-messaging-dispatch','crm-workflow-advance-every-1min') AND d.status='failed' AND d.end_time>=stamp-interval '2 minutes'
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('reason',reason,'area',area) ORDER BY reason,area),'[]') INTO alerts FROM flags;
 RETURN alerts;
END $$;
CREATE FUNCTION public.portal_metric_history() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.hour DESC,h.metric,h.area,h.region),'[]') FROM (
  SELECT date_trunc('hour',minute AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS hour,metric,area,region,count(*) AS n,
    percentile_disc(0.5) WITHIN GROUP(ORDER BY value) AS p50,percentile_disc(0.95) WITHIN GROUP(ORDER BY value) AS p95,max(value) AS maximum
  FROM portal_metrics.samples WHERE minute>=now()-interval '30 days' GROUP BY 1,2,3,4
 ) h;
$$;
REVOKE ALL ON FUNCTION public.portal_record_metrics(jsonb),public.portal_metric_history() FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_record_metrics(jsonb),public.portal_metric_history() TO service_role;
