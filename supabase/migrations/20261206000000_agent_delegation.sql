-- Delegated agent access for the Clubhouse MCP server.
--
-- An owner (or other staff member) signs in once and delegates their own,
-- current authority to a named external agent client (Grok, a Slack bot, …).
-- The agent then calls MCP with short-lived opaque access tokens that are
-- valid only for the Clubhouse MCP resource. Nothing here grants anything the
-- person could not already do: every operation re-derives the person's role,
-- tenant and location grants from a fresh Supabase session at execution time.
--
-- Tokens and codes are stored only as SHA-256 hashes. All tables are read and
-- written by the portal server (service role) after it has verified the
-- caller, so RLS is enabled with no client policies.
--
-- Re-runnable. Every table and index is created only when missing. Enabling
-- row level security and revoking client access can run again without
-- changing that end state. There are no policies to recreate.

-- OAuth clients (dynamic client registration, RFC 7591). Public clients only;
-- client identity is the registered name plus exact redirect URIs.
CREATE TABLE IF NOT EXISTS public.agent_clients (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name    text NOT NULL CHECK (char_length(client_name) BETWEEN 1 AND 120),
  redirect_uris  text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 0 AND 10), -- empty = header-token client (no OAuth redirects)
  software_id    text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- One delegation = one person → one named agent client, revocable.
CREATE TABLE IF NOT EXISTS public.agent_grants (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      uuid NOT NULL REFERENCES public.agent_clients(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL,
  tenant_id      uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  label          text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
  -- NULL = full delegation of the person's current authority. Otherwise an
  -- owner-chosen subset of capability groups (see portal/lib/agent/scopes.ts).
  capability_groups text[],
  -- NULL = every location the person is currently authorized for.
  location_ids   uuid[],
  -- Optional owner-chosen limits, e.g. {"max_amount_cents": 50000}. Empty = none.
  limits         jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Emergency stop: blocks every write without revoking the connection.
  stopped_at     timestamptz,
  stopped_by     uuid,
  revoked_at     timestamptz,
  revoked_by     uuid,
  revoke_reason  text,
  expires_at     timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  last_used_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_grants_user_idx ON public.agent_grants (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_grants_tenant_idx ON public.agent_grants (tenant_id, created_at DESC);

-- Authorization codes (single use, 5 minutes, PKCE S256 required).
CREATE TABLE IF NOT EXISTS public.agent_auth_codes (
  code_hash      text PRIMARY KEY,
  grant_id       uuid NOT NULL REFERENCES public.agent_grants(id) ON DELETE CASCADE,
  client_id      uuid NOT NULL REFERENCES public.agent_clients(id) ON DELETE CASCADE,
  redirect_uri   text NOT NULL,
  code_challenge text NOT NULL,
  resource       text NOT NULL,
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz
);

-- Access (1 hour) and refresh (rotating, 30 days) tokens, hashed.
CREATE TABLE IF NOT EXISTS public.agent_tokens (
  token_hash     text PRIMARY KEY,
  grant_id       uuid NOT NULL REFERENCES public.agent_grants(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('access', 'refresh')),
  audience       text NOT NULL,
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  -- Set when a refresh token is rotated; reuse of a rotated token revokes the grant.
  replaced_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_tokens_grant_idx ON public.agent_tokens (grant_id);

-- Durable operation ledger: one row per logical business command.
CREATE TABLE IF NOT EXISTS public.agent_operations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  grant_id         uuid REFERENCES public.agent_grants(id) ON DELETE SET NULL,
  actor_user_id    uuid NOT NULL,
  client_label     text,
  command          text NOT NULL,
  -- Stable identity: the caller's key, or a hash of the command + arguments.
  idempotency_key  text NOT NULL,
  -- Business target used to stop two operations racing on the same record.
  target_key       text,
  summary          jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Redacted request (no contact details or card data).
  request          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status           text NOT NULL DEFAULT 'queued' CHECK (status IN (
                     'queued', 'running', 'succeeded', 'failed', 'blocked',
                     'needs_reconciliation', 'cancelled')),
  result           jsonb,
  error            text,
  -- What the agent said about its own approval conversation. Recorded as
  -- agent-reported, never as verified human consent or as extra authority.
  reported_approval jsonb,
  authorization_basis jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts         int NOT NULL DEFAULT 0,
  lease_until      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  UNIQUE (actor_user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS agent_operations_tenant_idx ON public.agent_operations (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_operations_grant_idx ON public.agent_operations (grant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_operations_target_idx ON public.agent_operations (target_key, status)
  WHERE target_key IS NOT NULL;

ALTER TABLE public.agent_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_auth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_clients, public.agent_grants, public.agent_auth_codes,
  public.agent_tokens, public.agent_operations FROM anon, authenticated;
