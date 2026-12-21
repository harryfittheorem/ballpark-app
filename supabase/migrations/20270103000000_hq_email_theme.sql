-- =============================================================================
-- Obsidian & Gold Email Branding — HQ Email Theme setting on tenant_config
-- =============================================================================
-- Adds an additive `email_theme` column to `public.tenant_config` with allowed
-- values 'light' (Obsidian & Gold Light, default) and 'dark' (Obsidian & Gold
-- Dark). Stored globally on the primary HQ tenant row and managed via
-- /hq/settings.
-- =============================================================================

ALTER TABLE public.tenant_config
  ADD COLUMN IF NOT EXISTS email_theme TEXT NOT NULL DEFAULT 'light';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'tenant_config_email_theme_check'
      AND conrelid = 'public.tenant_config'::regclass
  ) THEN
    ALTER TABLE public.tenant_config
      ADD CONSTRAINT tenant_config_email_theme_check
      CHECK (email_theme IN ('light', 'dark'));
  END IF;
END $$;

COMMENT ON COLUMN public.tenant_config.email_theme IS
  'Global HQ transactional email theme: light (Obsidian & Gold Light, default) or dark (Obsidian & Gold Dark). Only meaningful on the primary (HQ) tenant row.';
