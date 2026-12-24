-- Reverses 20270108000000_crm_call_dispositions.sql.
-- Drops only what that file added. Saved outcomes are deleted with the table:
-- copy them first if you want to keep them (SELECT * FROM crm_call_dispositions).
-- A "Follow up" outcome also marked the contact's callback as due; that change
-- to crm_threads.data is ordinary contact data and stays.

DROP FUNCTION IF EXISTS public.crm_call_history(uuid, uuid, uuid, integer);
DROP FUNCTION IF EXISTS public.crm_call_disposition_set(uuid, uuid, uuid, uuid, text, text, uuid);
DROP TRIGGER IF EXISTS crm_call_dispositions_scope ON public.crm_call_dispositions;
DROP FUNCTION IF EXISTS public.crm_call_disposition_check_scope();
DROP TABLE IF EXISTS public.crm_call_dispositions;
