-- Reverses 20261218000000_crm_ai_bots_engine.sql. Run before the foundation
-- rollback. Drops only objects created there; deletes all AI Bots pipeline data.

DROP FUNCTION IF EXISTS public.crm_ai_append_outbound(uuid);
DROP FUNCTION IF EXISTS public.crm_ai_transition_delivery(uuid, text[], text, jsonb);
DROP FUNCTION IF EXISTS public.crm_ai_create_delivery(uuid, uuid, bigint, text, text, text, text);
DROP FUNCTION IF EXISTS public.crm_ai_finish_event(uuid, uuid, text, text, timestamptz);
DROP FUNCTION IF EXISTS public.crm_ai_claim_due_events(integer, integer);
DROP FUNCTION IF EXISTS public.crm_ai_claim_event(uuid, integer);
DROP FUNCTION IF EXISTS public.crm_ai_accept_inbound(uuid, text, text, timestamptz);

DROP TABLE IF EXISTS public.crm_ai_mock_bookings;
DROP TABLE IF EXISTS public.crm_ai_suppressions;
DROP TABLE IF EXISTS public.crm_ai_tool_calls;
ALTER TABLE IF EXISTS public.crm_ai_messages DROP CONSTRAINT IF EXISTS crm_ai_messages_delivery_fk;
DROP TABLE IF EXISTS public.crm_ai_deliveries;
DROP TABLE IF EXISTS public.crm_ai_messages;
DROP TABLE IF EXISTS public.crm_ai_inbound_events;
DROP SEQUENCE IF EXISTS public.crm_ai_message_seq;

DROP FUNCTION IF EXISTS public.crm_ai_check_conversation_scope();
