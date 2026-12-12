-- Rolls back supabase/migrations/20261217000000_gm_checklist.sql.
-- Drops checklist tables, the location-tenant trigger, the hourly cron job,
-- and the family-confirmation columns on bookings.
-- Does not touch other tables or release locks.
-- Apply only with the same approval as the forward migration. Not run by the agent.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261217_gm_checklist.sql
\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('generate-gm-checklists');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.gm_checklist_items') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_gm_checklist_items_updated_at ON public.gm_checklist_items;
    DROP TRIGGER IF EXISTS trg_gm_checklist_items_location ON public.gm_checklist_items;
  END IF;
  IF to_regclass('public.gm_checklist_runs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_gm_checklist_runs_updated_at ON public.gm_checklist_runs;
    DROP TRIGGER IF EXISTS trg_gm_checklist_runs_location ON public.gm_checklist_runs;
  END IF;
  IF to_regclass('public.gm_checklist_rules') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_gm_checklist_rules_updated_at ON public.gm_checklist_rules;
    DROP TRIGGER IF EXISTS trg_gm_checklist_rules_location ON public.gm_checklist_rules;
  END IF;
END;
$$;

DROP TABLE IF EXISTS public.gm_checklist_rule_audit;
DROP TABLE IF EXISTS public.gm_checklist_items;
DROP TABLE IF EXISTS public.gm_checklist_runs;
DROP TABLE IF EXISTS public.gm_checklist_rules;

DROP FUNCTION IF EXISTS public.gm_checklist_enforce_location_tenant();

DROP INDEX IF EXISTS public.bookings_unconfirmed_family_idx;
ALTER TABLE public.bookings DROP COLUMN IF EXISTS confirmed_with_family_by;
ALTER TABLE public.bookings DROP COLUMN IF EXISTS confirmed_with_family_at;

COMMIT;
