-- Drops the setup function only. Rows already written to
-- crm_evaluation_services stay until a manager removes them.
BEGIN;
DROP FUNCTION IF EXISTS public.crm_calendar_set_evaluation_service(uuid, uuid);
COMMIT;
