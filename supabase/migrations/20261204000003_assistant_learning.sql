-- Ask or jump assistant: question log and team-approved answers.
--
-- The assistant learns only through answers that an owner (for their location)
-- or HQ (network-wide, tenant_id NULL) has reviewed and approved. It never
-- changes its own code, tools or permissions.
--
-- Both tables are read and written only by the portal server (service role)
-- after it has verified the signed-in person's role and location, so RLS is
-- enabled with no client policies.

CREATE TABLE IF NOT EXISTS public.assistant_interactions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  role          text NOT NULL CHECK (role IN ('owner', 'admin', 'coach', 'hq')),
  question      text NOT NULL CHECK (char_length(question) <= 1000),
  answer        text,
  tools         text[] NOT NULL DEFAULT '{}',
  outcome       text NOT NULL CHECK (outcome IN ('answered', 'unsure', 'error')),
  rating        smallint CHECK (rating IN (-1, 1)),
  review_status text NOT NULL DEFAULT 'open' CHECK (review_status IN ('open', 'resolved', 'dismissed')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_interactions_tenant_created_idx
  ON public.assistant_interactions (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.assistant_knowledge (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  question              text NOT NULL CHECK (char_length(question) <= 500),
  answer                text NOT NULL CHECK (char_length(answer) <= 4000),
  source_interaction_id uuid REFERENCES public.assistant_interactions(id) ON DELETE SET NULL,
  created_by            uuid NOT NULL,
  active                boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_knowledge_tenant_idx
  ON public.assistant_knowledge (tenant_id, active, created_at DESC);

ALTER TABLE public.assistant_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_knowledge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assistant_interactions FROM anon, authenticated;
REVOKE ALL ON public.assistant_knowledge FROM anon, authenticated;
