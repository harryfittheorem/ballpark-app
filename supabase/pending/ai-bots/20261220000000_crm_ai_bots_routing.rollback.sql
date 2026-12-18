-- Reverses 20261220000000_crm_ai_bots_routing.sql. Run before the manager,
-- engine and foundation rollbacks. Drops only objects created there: the
-- routing log, spend alerts and the new conversation columns. Spend limits
-- set through crm_ai_set_spend_cap are plain Phase 1 rows and stay.

DROP FUNCTION IF EXISTS public.crm_ai_set_spend_cap(uuid, text, uuid, text, numeric, text, numeric, text, uuid);
DROP FUNCTION IF EXISTS public.crm_ai_spend_overview(uuid, uuid);
DROP FUNCTION IF EXISTS public.crm_ai_note_spend_alert(uuid, text);
DROP FUNCTION IF EXISTS public.crm_ai_spend_period_start(text, text);
DROP TABLE IF EXISTS public.crm_ai_spend_alerts;

DROP FUNCTION IF EXISTS public.crm_ai_record_turn_outcome(uuid, text, jsonb);
DROP FUNCTION IF EXISTS public.crm_ai_record_route(uuid, text, text, text[], boolean, jsonb);
DROP FUNCTION IF EXISTS public.crm_ai_apply_route_state(uuid, jsonb);
DROP TABLE IF EXISTS public.crm_ai_route_decisions;

ALTER TABLE IF EXISTS public.crm_ai_conversations DROP CONSTRAINT IF EXISTS crm_ai_conversations_test_overrides_check;
ALTER TABLE IF EXISTS public.crm_ai_conversations
  DROP COLUMN IF EXISTS handoff_at,
  DROP COLUMN IF EXISTS test_overrides,
  DROP COLUMN IF EXISTS turns_since_progress,
  DROP COLUMN IF EXISTS sticky_calm_turns;

COMMENT ON COLUMN public.crm_ai_bots.router_mode IS NULL;
