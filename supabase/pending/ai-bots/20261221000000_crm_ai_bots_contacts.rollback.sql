-- Reverses 20261221000000_crm_ai_bots_contacts.sql. Run before the routing,
-- manager, engine and foundation rollbacks. Drops only objects created there.
-- Audit rows written by crm_ai_set_contact_bot are plain Phase 1 rows and are
-- removed with crm_ai_audit by the foundation rollback. Timeline rows in
-- crm_activity are history and stay.

DROP TRIGGER IF EXISTS crm_ai_bots_go_live ON public.crm_ai_bots;
DROP FUNCTION IF EXISTS public.crm_ai_guard_bot_active();
DROP INDEX IF EXISTS public.crm_ai_bots_one_active;
DROP FUNCTION IF EXISTS public.crm_ai_contact_gate(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.crm_ai_set_contact_bot(uuid, uuid, boolean, uuid);
DROP TABLE IF EXISTS public.crm_ai_contact_controls;
DROP FUNCTION IF EXISTS public.crm_ai_contact_controls_scope();
