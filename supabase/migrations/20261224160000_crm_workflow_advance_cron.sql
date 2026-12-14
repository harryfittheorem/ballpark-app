-- Register 1-minute pg_cron schedule for /api/crm/workflows/advance using Vault cron secrets
-- (matches crm-bulk-messaging-dispatch) so pending_sms and pending_email workflow steps
-- are dispatched and advanced automatically every minute.

DO $$
DECLARE
  v_existing_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_cron or pg_net not installed; skipping crm-workflow-advance schedule.';
    RETURN;
  END IF;

  SELECT jobid INTO v_existing_id FROM cron.job WHERE jobname = 'crm-workflow-advance';
  IF v_existing_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_existing_id);
  END IF;

  PERFORM cron.schedule(
    'crm-workflow-advance',
    '* * * * *',
    $job$
    SELECT net.http_post(
      url := rtrim(public.get_cron_secret('portal_url'), '/') || '/api/crm/workflows/advance',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || public.get_cron_secret('crm_worker_secret')
      ),
      body := '{"limit":25}'::jsonb
    ) AS request_id
    WHERE NULLIF(public.get_cron_secret('portal_url'), '') IS NOT NULL
      AND NULLIF(public.get_cron_secret('crm_worker_secret'), '') IS NOT NULL;
    $job$
  );
END $$;
