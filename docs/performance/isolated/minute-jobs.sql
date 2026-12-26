-- Preserve the installed locking/claim/retry logic verbatim. Fail closed on
-- definition drift, including the two different bulk implementations in Git.
DO $install$
DECLARE job record; original text; patched text; signature regprocedure; acl aclitem[];
BEGIN
 FOR job IN SELECT * FROM (VALUES
 ('public.crm_suite_advance_all(uuid)','dd0eb4bca921d3c6901a8a9b516550f5', $guard$
  IF NOT EXISTS (SELECT FROM public.crm_suite_records r WHERE kind='run'
    AND (p_location IS NULL OR r.location_id=p_location)
    AND (data->>'status'='pending_sms' OR (data->>'status' IN ('active','waiting') AND
      coalesce((data->>'next_run_at')::timestamptz,(data->>'next_at')::timestamptz,r.created_at)<=now())))
  THEN RETURN jsonb_build_object('locations_processed',0,'pending_sms_count',0); END IF;
 $guard$),
 ('public.crm_workflow_claim_pending_sms(uuid,integer,text)','c481b3a6b13ba043867d2b1d502b5eba', $guard$
  IF NOT EXISTS (SELECT FROM public.crm_suite_records r WHERE kind='run'
    AND (p_location IS NULL OR r.location_id=p_location) AND (data->>'status'='pending_sms' OR
     (data->>'status'='dispatching_sms' AND updated_at<now()-interval '2 minutes')))
  THEN RETURN '[]'::jsonb; END IF;
 $guard$),
 ('public.crm_workflow_claim_pending_email(uuid,integer,text)','ea5005bf53f34373e838496aecb35982', $guard$
  IF NOT EXISTS (SELECT FROM public.crm_suite_records r WHERE kind='run'
    AND (p_location IS NULL OR r.location_id=p_location) AND data->>'status'='pending_email')
  THEN RETURN '[]'::jsonb; END IF;
 $guard$),
 ('public.crm_bulk_claim_due(uuid,integer,text)','9be137d05df8b322a8f74a737b18ceda', $guard$
  IF NOT EXISTS (SELECT FROM public.crm_bulk_recipients r WHERE (p_location IS NULL OR r.location_id=p_location)
    AND ((r.status='queued' AND r.scheduled_for<=now()) OR (r.status='claiming' AND r.claimed_at<now()-interval '5 minutes')))
  THEN RETURN '[]'::jsonb; END IF;
 $guard$)
 ) AS jobs(sig,fingerprint,guard) LOOP
  signature:=job.sig::regprocedure;
  SELECT pg_get_functiondef(oid),proacl INTO STRICT original,acl FROM pg_proc WHERE oid=signature;
  IF md5(original)<>job.fingerprint THEN RAISE EXCEPTION 'Unexpected definition: %',signature; END IF;
  patched:=replace(original,E'\nBEGIN\n',E'\nBEGIN\n  /* minute idle guard */'||job.guard||E'\n');
  IF patched=original THEN RAISE EXCEPTION 'Missing body: %',signature; END IF;
  IF job.sig='public.crm_suite_advance_all(uuid)' THEN
   patched:=replace(patched,E'\nDECLARE\n',E'\nDECLARE\n  job_start timestamptz := clock_timestamp();\n');
   patched:=replace(patched,'RETURN jsonb_build_object(', $log$
     RAISE LOG 'portal_job name=suite status=ok duration_ms=%',extract(epoch from clock_timestamp()-job_start)*1000;
     RETURN jsonb_build_object($log$);
   patched:=replace(patched,E'\nEND;\n', $log$
 EXCEPTION WHEN OTHERS THEN
   RAISE LOG 'portal_job name=suite status=failed duration_ms=% code=%',extract(epoch from clock_timestamp()-job_start)*1000,SQLSTATE;
   RAISE;
END;
$log$);
  END IF;
  EXECUTE patched;
  IF (SELECT proacl FROM pg_proc WHERE oid=signature) IS DISTINCT FROM acl THEN RAISE EXCEPTION 'ACL drift'; END IF;
 END LOOP;
END $install$;
-- Only workflow runs need the status expression. No volatile timestamp casts.
CREATE INDEX crm_minute_runs_idx ON public.crm_suite_records ((data->>'status'),location_id) WHERE kind='run';
