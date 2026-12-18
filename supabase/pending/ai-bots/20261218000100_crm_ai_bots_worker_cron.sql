-- AI Bots sweeper schedule: every minute, POST /api/crm/ai-bots/worker.
--
-- PENDING: NOT APPROVED FOR THE SHARED DATABASE, and separate from the schema
-- files on purpose: scheduling the job starts background processing, so it is
-- applied last and only when AI Bots is switched on. Not part of the SQL
-- rehearsal. Same pattern as 20261224160000_crm_workflow_advance_cron.sql
-- (Vault cron secrets portal_url and crm_worker_secret).
--
-- Reverse with:
--   SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'crm-ai-bots-worker';

DO $$
DECLARE
  v_existing_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_cron or pg_net not installed; skipping crm-ai-bots-worker schedule.';
    RETURN;
  END IF;

  SELECT jobid INTO v_existing_id FROM cron.job WHERE jobname = 'crm-ai-bots-worker';
  IF v_existing_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_existing_id);
  END IF;

  PERFORM cron.schedule(
    'crm-ai-bots-worker',
    '* * * * *',
    $job$
    SELECT net.http_post(
      url := rtrim(public.get_cron_secret('portal_url'), '/') || '/api/crm/ai-bots/worker',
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
