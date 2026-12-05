BEGIN;
-- Server-generated reference only, never the OAuth state/code/token.
ALTER TABLE public.crm_google_oauth_states ADD COLUMN correlation_id uuid NOT NULL DEFAULT gen_random_uuid();
COMMIT;
