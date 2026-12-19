-- Reverses 20261219000000_crm_ai_bots_manager.sql. Run before the engine and
-- foundation rollbacks. Drops only objects created there; deletes all eval runs.

DROP FUNCTION IF EXISTS public.crm_ai_start_eval_run(uuid, uuid, uuid, uuid, text, jsonb, text[], numeric, uuid);
DROP FUNCTION IF EXISTS public.crm_ai_move_open_conversations(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.crm_ai_set_live_version(uuid, uuid, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.crm_ai_publish_version(uuid, uuid, uuid, timestamptz, text, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.crm_ai_create_draft(uuid, uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.crm_ai_create_bot(uuid, uuid, text, text, jsonb, uuid);

DROP TRIGGER IF EXISTS crm_ai_conversations_version ON public.crm_ai_conversations;
DROP FUNCTION IF EXISTS public.crm_ai_check_conversation_version();
DROP TRIGGER IF EXISTS crm_ai_bot_versions_publish_gate ON public.crm_ai_bot_versions;
DROP FUNCTION IF EXISTS public.crm_ai_guard_publish();
DROP INDEX IF EXISTS public.crm_ai_bot_versions_one_draft;

DROP INDEX IF EXISTS public.crm_ai_usage_eval_run;
DROP INDEX IF EXISTS public.crm_ai_usage_event;
ALTER TABLE IF EXISTS public.crm_ai_usage DROP COLUMN IF EXISTS eval_run_id, DROP COLUMN IF EXISTS event_id;
ALTER TABLE IF EXISTS public.crm_ai_bot_versions DROP CONSTRAINT IF EXISTS crm_ai_bot_versions_eval_run_fk;
-- Eval-run spend caps (scope 'eval_run') stay; they are plain Phase 1 rows.

DROP TABLE IF EXISTS public.crm_ai_eval_runs;
DROP FUNCTION IF EXISTS public.crm_ai_check_eval_scope();
