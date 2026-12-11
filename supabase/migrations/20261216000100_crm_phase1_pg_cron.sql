-- Phase 1 Production Scheduler: 1-minute pg_cron schedules for multi-location
-- workflow advancement (/api/crm/workflows/advance) and bulk/drip messaging
-- dispatch (/api/crm/bulk-messaging/dispatch).
-- Safely guarded: only registers schedules when pg_cron and pg_net extensions
-- are installed and app.settings.portal_url + app.settings.crm_worker_secret
-- GUCs are configured. Never fails migrations in local/dev environments.

DO $$
DECLARE
  v_portal_url text := NULLIF(trim(COALESCE(current_setting('app.settings.portal_url', true), '')), '');
  v_worker_secret text := NULLIF(trim(COALESCE(current_setting('app.settings.crm_worker_secret', true), '')), '');
  v_existing_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_cron or pg_net not installed; skipping CRM Phase 1 cron schedule registration.';
    RETURN;
  END IF;

  IF v_portal_url IS NULL OR v_worker_secret IS NULL THEN
    RAISE NOTICE 'app.settings.portal_url or app.settings.crm_worker_secret not configured; skipping CRM Phase 1 cron schedule registration.';
    RETURN;
  END IF;

  v_portal_url := rtrim(v_portal_url, '/');

  -- 1. Workflow advancement across all active locations (every minute).
  SELECT jobid INTO v_existing_id FROM cron.job WHERE jobname = 'crm-workflow-advance';
  IF v_existing_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_existing_id);
  END IF;
  PERFORM cron.schedule(
    'crm-workflow-advance',
    '* * * * *',
    format(
      $job$
      SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.settings.crm_worker_secret', true)
        ),
        body := '{}'::jsonb
      );
      $job$,
      v_portal_url || '/api/crm/workflows/advance'
    )
  );

  -- 2. Bulk / drip messaging dispatch across all locations with active batches (every minute).
  SELECT jobid INTO v_existing_id FROM cron.job WHERE jobname = 'crm-bulk-messaging-dispatch';
  IF v_existing_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_existing_id);
  END IF;
  PERFORM cron.schedule(
    'crm-bulk-messaging-dispatch',
    '* * * * *',
    format(
      $job$
      SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.settings.crm_worker_secret', true)
        ),
        body := '{"limit":25}'::jsonb
      );
      $job$,
      v_portal_url || '/api/crm/bulk-messaging/dispatch'
    )
  );
END $$;
