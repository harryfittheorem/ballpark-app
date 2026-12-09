-- Additive CRM Facebook Lead Ads integration schema.
-- Stores per-location Meta Page connections (encrypted tokens via credentialVault),
-- cached Lead Ad forms & GoHighLevel-style field mappings, and replayable webhook logs.
-- Strict RLS: service_role only; browser never reads encrypted tokens directly.
BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_meta_page_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL UNIQUE REFERENCES public.crm_locations(location_id),
  state text NOT NULL DEFAULT 'disconnected'
    CHECK (state IN ('disconnected', 'oauth_pending', 'authorized', 'page_selected', 'subscribed', 'error')),
  fb_user_id text,
  fb_user_name text,
  page_id text,
  page_name text,
  page_category text,
  webhook_subscribed boolean NOT NULL DEFAULT false,
  webhook_subscribed_at timestamptz,
  available_pages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(available_pages) = 'array'),
  encrypted_user_token text,
  encrypted_page_token text,
  token_expires_at timestamptz,
  oauth_state jsonb,
  last_forms_synced_at timestamptz,
  last_webhook_at timestamptz,
  last_error text,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A connected Facebook Page can only belong to one facility location at a time.
CREATE UNIQUE INDEX IF NOT EXISTS crm_meta_page_connections_active_page_uidx
  ON public.crm_meta_page_connections(page_id)
  WHERE page_id IS NOT NULL AND state IN ('page_selected', 'subscribed');

CREATE INDEX IF NOT EXISTS crm_meta_page_connections_tenant_idx
  ON public.crm_meta_page_connections(tenant_id, location_id);

CREATE TABLE IF NOT EXISTS public.crm_meta_lead_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  page_id text NOT NULL CHECK (length(trim(page_id)) BETWEEN 1 AND 80),
  meta_form_id text NOT NULL CHECK (length(trim(meta_form_id)) BETWEEN 1 AND 80),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  meta_status text NOT NULL DEFAULT 'ACTIVE' CHECK (length(meta_status) <= 40),
  active boolean NOT NULL DEFAULT false,
  locale text,
  questions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(questions) = 'array'),
  field_mappings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(field_mappings) = 'array'),
  routing jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(routing) = 'object'),
  sample_payload jsonb,
  leads_count integer NOT NULL DEFAULT 0,
  last_lead_at timestamptz,
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, page_id, meta_form_id)
);

CREATE INDEX IF NOT EXISTS crm_meta_lead_forms_location_idx
  ON public.crm_meta_lead_forms(location_id, page_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS crm_meta_lead_forms_lookup_idx
  ON public.crm_meta_lead_forms(page_id, meta_form_id);

CREATE TABLE IF NOT EXISTS public.crm_meta_webhook_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id),
  location_id uuid REFERENCES public.crm_locations(location_id),
  page_id text NOT NULL CHECK (length(trim(page_id)) BETWEEN 1 AND 80),
  meta_form_id text,
  leadgen_id text NOT NULL CHECK (length(trim(leadgen_id)) BETWEEN 1 AND 80),
  status text NOT NULL
    CHECK (status IN ('received', 'committed', 'duplicate', 'unmapped', 'paused', 'failed', 'replayed', 'test')),
  error_message text,
  ad_id text,
  adset_id text,
  campaign_id text,
  ad_name text,
  adset_name text,
  campaign_name text,
  raw_webhook jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(raw_webhook) = 'object'),
  raw_lead jsonb,
  submission_id uuid REFERENCES public.crm_lead_form_submissions(id) ON DELETE SET NULL,
  contact_id text,
  thread_id uuid REFERENCES public.crm_threads(id) ON DELETE SET NULL,
  attempts integer NOT NULL DEFAULT 1,
  replayed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_meta_webhook_logs_location_idx
  ON public.crm_meta_webhook_logs(location_id, created_at DESC);

CREATE INDEX IF NOT EXISTS crm_meta_webhook_logs_page_lead_idx
  ON public.crm_meta_webhook_logs(page_id, leadgen_id, created_at DESC);

ALTER TABLE public.crm_meta_page_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_meta_lead_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_meta_webhook_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_meta_page_connections, public.crm_meta_lead_forms, public.crm_meta_webhook_logs
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_meta_page_connections, public.crm_meta_lead_forms, public.crm_meta_webhook_logs
  TO service_role;

COMMIT;
