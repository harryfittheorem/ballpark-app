-- Private rehearsal only. Preserve function ownership, ACLs, locking, limits and
-- dispatch code. Skip statements only when a superset of all due/recoverable
-- rows is empty. No negative cache and no change to the scheduler.
DO $install$
DECLARE job record; def text; patched text;
BEGIN
 FOR job IN SELECT * FROM (VALUES
 ('public.crm_workflow_claim_pending_sms(uuid,integer,text)', $guard$
  IF NOT EXISTS (SELECT FROM public.crm_suite_records r WHERE kind='run'
    AND (p_location IS NULL OR r.location_id=p_location) AND (data->>'status'='pending_sms' OR
     (data->>'status'='dispatching_sms' AND updated_at<now()-interval '2 minutes')))
  THEN RETURN '[]'::jsonb; END IF;
 $guard$),
 ('public.crm_workflow_claim_pending_email(uuid,integer,text)', $guard$
  IF NOT EXISTS (SELECT FROM public.crm_suite_records r WHERE kind='run'
    AND (p_location IS NULL OR r.location_id=p_location) AND data->>'status'='pending_email')
  THEN RETURN '[]'::jsonb; END IF;
 $guard$),
 ('public.crm_bulk_claim_due(uuid,integer,text)', $guard$
  IF NOT EXISTS (SELECT FROM public.crm_bulk_recipients r WHERE (p_location IS NULL OR r.location_id=p_location)
    AND ((r.status='queued' AND r.scheduled_for<=now()) OR (r.status='claiming' AND r.claimed_at<now()-interval '5 minutes')))
  THEN RETURN '[]'::jsonb; END IF;
 $guard$),
 ('public.claim_marketing_report()', $guard$
  IF NOT EXISTS (SELECT FROM public.marketing_report_snapshots WHERE (state IN ('queued','error') AND next_attempt_at<=now())
    OR (state='running' AND lease_until<=now())) THEN RETURN; END IF;
 $guard$),
 ('public.queue_due_marketing_reports()', $guard$
  IF NOT EXISTS (SELECT FROM public.marketing_report_snapshots WHERE state='idle' AND last_viewed_at>now()-interval '24 hours'
   AND last_success_at<now()-interval '1 hour') THEN RETURN 0; END IF;
 $guard$)
 ) AS jobs(signature,guard) LOOP
  IF to_regprocedure(job.signature) IS NULL THEN CONTINUE; END IF;
  def:=pg_get_functiondef(job.signature::regprocedure);
  IF position('/* idle check */' in def)>0 THEN CONTINUE; END IF;
  patched:=regexp_replace(def,'\mBEGIN\M','BEGIN /* idle check */'||job.guard,'i');
  IF patched=def THEN RAISE EXCEPTION 'Missing body: %',job.signature; END IF;
  EXECUTE patched;
 END LOOP;
END $install$;
