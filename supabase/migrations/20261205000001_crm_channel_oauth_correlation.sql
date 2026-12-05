BEGIN;
-- Server-generated reference only, never the OAuth state/code/token.
-- Re-runnable. A second run leaves the same NOT NULL column and default.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'crm_google_oauth_states'
      AND column_name = 'correlation_id'
  ) THEN
    ALTER TABLE public.crm_google_oauth_states
      ADD COLUMN correlation_id uuid NOT NULL DEFAULT gen_random_uuid();
  ELSE
    UPDATE public.crm_google_oauth_states
      SET correlation_id = gen_random_uuid()
      WHERE correlation_id IS NULL;
    ALTER TABLE public.crm_google_oauth_states
      ALTER COLUMN correlation_id SET DEFAULT gen_random_uuid();
    ALTER TABLE public.crm_google_oauth_states
      ALTER COLUMN correlation_id SET NOT NULL;
  END IF;
END $$;
COMMIT;
