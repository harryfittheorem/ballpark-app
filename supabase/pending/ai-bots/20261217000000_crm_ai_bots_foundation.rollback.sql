-- Reverses 20261217000000_crm_ai_bots_foundation.sql.
-- PENDING with the foundation file: see its header. Drops only crm_ai_* objects
-- created there; nothing existing is touched. Deletes all AI Bots data.

DROP FUNCTION IF EXISTS public.crm_ai_expire_spend_reservations(integer);
DROP FUNCTION IF EXISTS public.crm_ai_settle_spend(uuid, numeric, text);
DROP FUNCTION IF EXISTS public.crm_ai_reserve_spend(uuid, uuid, uuid, uuid, numeric, integer);

DROP TABLE IF EXISTS public.crm_ai_audit;
DROP TABLE IF EXISTS public.crm_ai_usage;
DROP TABLE IF EXISTS public.crm_ai_spend_reservations;
DROP TABLE IF EXISTS public.crm_ai_spend_counters;
DROP TABLE IF EXISTS public.crm_ai_spend_caps;
DROP TABLE IF EXISTS public.crm_ai_conversations;
ALTER TABLE IF EXISTS public.crm_ai_bots DROP CONSTRAINT IF EXISTS crm_ai_bots_live_version_fk;
DROP TABLE IF EXISTS public.crm_ai_bot_versions;
DROP TABLE IF EXISTS public.crm_ai_bots;
DROP TABLE IF EXISTS public.crm_ai_models;

DROP FUNCTION IF EXISTS public.crm_ai_append_only();
DROP FUNCTION IF EXISTS public.crm_ai_guard_version();
DROP FUNCTION IF EXISTS public.crm_ai_check_scope();
