-- Add notification_config JSONB to tenant_config for per-tenant alert preferences.
ALTER TABLE public.tenant_config
  ADD COLUMN IF NOT EXISTS notification_config JSONB NOT NULL DEFAULT '{}';
