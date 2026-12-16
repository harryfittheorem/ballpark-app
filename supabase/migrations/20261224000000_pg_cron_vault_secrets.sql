-- Hosted Supabase Postgres 17 rejects
--   ALTER DATABASE postgres SET app.settings.*
-- for the non-superuser migration role (42501). pg_cron jobs that read
-- those GUCs therefore cannot be configured on hosted the way local dev is.
--
-- public.get_cron_secret(name) reads Vault at execution time
-- (vault.decrypted_secrets.decrypted_secret) and falls back to
-- app.settings.<name> so local databases that still use GUCs keep working.
-- The cron command stores the function call, not the URL or secret.
--
-- Vault secret names (Dashboard → Vault, or vault.create_secret). Do not
-- put the values in a migration:
--   supabase_url       Edge Function origin, no trailing path
--   service_role_key   service role key for the five Edge Function jobs
--   portal_url         portal origin for crm-bulk-messaging-dispatch
--   crm_worker_secret  bearer secret for that portal route
--
-- Not applied by the agent.

CREATE OR REPLACE FUNCTION public.get_cron_secret(p_name text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
  SELECT COALESCE(
    NULLIF(
      (
        SELECT decrypted_secret
        FROM vault.decrypted_secrets
        WHERE name = p_name
        LIMIT 1
      ),
      ''
    ),
    NULLIF(current_setting('app.settings.' || p_name, true), '')
  );
$$;

COMMENT ON FUNCTION public.get_cron_secret(text) IS
  'Vault secret for pg_cron HTTP jobs, with app.settings.<name> fallback for local dev. Executable only by postgres and service_role.';

REVOKE ALL ON FUNCTION public.get_cron_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_cron_secret(text) TO postgres, service_role;

-- Reschedule the HTTP jobs that currently call current_setting('app.settings.*').
-- Job names and schedules are unchanged. Missing pg_cron/pg_net skips cleanly.
-- A missing secret makes the command a no-op instead of posting a null URL.
DO $$
DECLARE
  v_edge record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_cron or pg_net not installed; skipping cron secret rewire.';
    RETURN;
  END IF;

  FOR v_edge IN
    SELECT *
    FROM (VALUES
      ('process-membership-cancellations-daily', '0 2 * * *', '/functions/v1/process-membership-cancellations'),
      ('resume-paused-memberships-daily',        '0 6 * * *', '/functions/v1/resume-paused-memberships'),
      ('collect-scheduled-charges',              '0 7 * * *', '/functions/v1/collect-scheduled-charges'),
      ('enforce-payment-pause',                  '0 8 * * *', '/functions/v1/enforce-payment-pause'),
      ('generate-gm-checklists',                 '5 * * * *', '/functions/v1/generate-gm-checklists')
    ) AS t(jobname, schedule, path)
  LOOP
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = v_edge.jobname) THEN
      PERFORM cron.unschedule(v_edge.jobname);
    END IF;

    PERFORM cron.schedule(
      v_edge.jobname,
      v_edge.schedule,
      format(
        $cron$
        SELECT net.http_post(
          url := public.get_cron_secret('supabase_url') || %L,
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || public.get_cron_secret('service_role_key')
          ),
          body := '{}'::jsonb
        ) AS request_id
        WHERE NULLIF(public.get_cron_secret('supabase_url'), '') IS NOT NULL
          AND NULLIF(public.get_cron_secret('service_role_key'), '') IS NOT NULL;
        $cron$,
        v_edge.path
      )
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'crm-bulk-messaging-dispatch') THEN
    PERFORM cron.unschedule('crm-bulk-messaging-dispatch');
  END IF;

  PERFORM cron.schedule(
    'crm-bulk-messaging-dispatch',
    '* * * * *',
    $cron$
    SELECT net.http_post(
      url := rtrim(public.get_cron_secret('portal_url'), '/') || '/api/crm/bulk-messaging/dispatch',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || public.get_cron_secret('crm_worker_secret')
      ),
      body := '{"limit":25}'::jsonb
    ) AS request_id
    WHERE NULLIF(public.get_cron_secret('portal_url'), '') IS NOT NULL
      AND NULLIF(public.get_cron_secret('crm_worker_secret'), '') IS NOT NULL;
    $cron$
  );
END;
$$;
