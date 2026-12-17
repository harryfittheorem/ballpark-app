-- AI Bots, Phase 1 foundation schema.
--
-- PENDING: NOT APPROVED FOR THE SHARED DATABASE.
-- This file lives outside supabase/migrations/ on purpose: post-merge pushes
-- every file in that folder to the shared (production) Supabase project.
-- Do not move it there until the schema change is approved. Rehearse it with
-- scripts/ai-bots-sql-rehearsal.mjs, which always rolls back.
-- When promoting: wrap in BEGIN; ... COMMIT; like the other migrations.
--
-- Additive only: new crm_ai_* tables, functions and triggers. Nothing existing
-- is altered. Reverse with 20261217000000_crm_ai_bots_foundation.rollback.sql.
--
-- Access model (same as the other CRM tables): RLS on, no policies, no grants
-- to anon/authenticated. Only the server (service_role) reads and writes, after
-- checking the person's role and location in the portal.

-- ---------------------------------------------------------------------------
-- Model catalog
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id text NOT NULL UNIQUE CHECK (model_id ~ '^claude-[a-z0-9-]{1,60}$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  capabilities jsonb NOT NULL CHECK (jsonb_typeof(capabilities) = 'object'),
  prices jsonb NOT NULL CHECK (jsonb_typeof(prices) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Bots and immutable versions
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_bots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  description text CHECK (description IS NULL OR length(description) <= 500),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  live_version_id uuid,
  router_mode text NOT NULL DEFAULT 'rules' CHECK (router_mode IN ('off', 'rules', 'rules_plus_classifier')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'active' OR live_version_id IS NOT NULL)
);
CREATE UNIQUE INDEX crm_ai_bots_location_name ON public.crm_ai_bots (location_id, lower(btrim(name)));
CREATE INDEX crm_ai_bots_tenant ON public.crm_ai_bots (tenant_id, location_id);

-- A version is a full snapshot of every bot setting. Once published it can
-- never change or be deleted; rollback points the bot at an older version.
CREATE TABLE public.crm_ai_bot_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  bot_id uuid NOT NULL REFERENCES public.crm_ai_bots(id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  knowledge_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(knowledge_snapshot) = 'array'),
  content_hash text CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  published_at timestamptz,
  published_by uuid,
  -- Publish gate: a passing regression run, or an admin override with a reason.
  eval_run_id uuid,
  publish_override_reason text CHECK (publish_override_reason IS NULL OR length(btrim(publish_override_reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bot_id, version),
  UNIQUE (id, bot_id),
  CHECK (status <> 'published' OR (
    published_at IS NOT NULL AND published_by IS NOT NULL AND content_hash IS NOT NULL
    AND (eval_run_id IS NOT NULL OR publish_override_reason IS NOT NULL)
  ))
);

-- The live version must belong to the same bot.
ALTER TABLE public.crm_ai_bots
  ADD CONSTRAINT crm_ai_bots_live_version_fk
  FOREIGN KEY (live_version_id, id) REFERENCES public.crm_ai_bot_versions (id, bot_id);

-- ---------------------------------------------------------------------------
-- Conversations (pinned to the version that started them)
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  bot_id uuid NOT NULL REFERENCES public.crm_ai_bots(id),
  bot_version_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('test', 'sms')),
  thread_id uuid REFERENCES public.crm_threads(id),
  test_actor_id uuid,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handoff', 'closed')),
  sticky_model text REFERENCES public.crm_ai_models(model_id),
  sticky_reason text CHECK (sticky_reason IS NULL OR length(sticky_reason) <= 200),
  handoff_reason text CHECK (handoff_reason IS NULL OR length(handoff_reason) <= 500),
  handoff_until timestamptz,
  turn_count integer NOT NULL DEFAULT 0 CHECK (turn_count >= 0),
  last_inbound_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (bot_version_id, bot_id) REFERENCES public.crm_ai_bot_versions (id, bot_id),
  CHECK (channel <> 'sms' OR thread_id IS NOT NULL),
  CHECK (channel <> 'test' OR (thread_id IS NULL AND test_actor_id IS NOT NULL)),
  CHECK (state <> 'closed' OR closed_at IS NOT NULL)
);
CREATE UNIQUE INDEX crm_ai_conversations_open_thread
  ON public.crm_ai_conversations (thread_id) WHERE channel = 'sms' AND state <> 'closed';
CREATE INDEX crm_ai_conversations_bot ON public.crm_ai_conversations (bot_id, state, created_at DESC);

-- ---------------------------------------------------------------------------
-- Spend caps: hard limits enforced by worst-case reservations
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_spend_caps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  scope text NOT NULL CHECK (scope IN ('tenant', 'bot', 'eval_run')),
  bot_id uuid REFERENCES public.crm_ai_bots(id),
  eval_run_id uuid,
  period text NOT NULL CHECK (period IN ('day', 'month', 'total')),
  limit_usd numeric(12, 4) NOT NULL CHECK (limit_usd > 0),
  -- pause_handoff blocks the call (the bot pauses and a human takes over);
  -- alert_only lets it through and raises a warning.
  on_cap text NOT NULL DEFAULT 'pause_handoff' CHECK (on_cap IN ('pause_handoff', 'alert_only')),
  warn_ratio numeric(4, 3) NOT NULL DEFAULT 0.8 CHECK (warn_ratio > 0 AND warn_ratio <= 1),
  timezone text NOT NULL DEFAULT 'America/Chicago',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (scope <> 'tenant' OR (bot_id IS NULL AND eval_run_id IS NULL)),
  CHECK (scope <> 'bot' OR (bot_id IS NOT NULL AND eval_run_id IS NULL)),
  CHECK (scope <> 'eval_run' OR (eval_run_id IS NOT NULL AND bot_id IS NULL AND period = 'total')),
  UNIQUE NULLS NOT DISTINCT (tenant_id, scope, bot_id, eval_run_id, period)
);

CREATE TABLE public.crm_ai_spend_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cap_id uuid NOT NULL REFERENCES public.crm_ai_spend_caps(id),
  -- Local date in the cap's timezone; 1970-01-01 for 'total' caps.
  period_start date NOT NULL,
  spent_usd numeric(14, 8) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  reserved_usd numeric(14, 8) NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
  warned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cap_id, period_start)
);

CREATE TABLE public.crm_ai_spend_reservations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  bot_id uuid REFERENCES public.crm_ai_bots(id),
  eval_run_id uuid,
  amount_usd numeric(14, 8) NOT NULL CHECK (amount_usd >= 0),
  settled_usd numeric(14, 8) CHECK (settled_usd IS NULL OR settled_usd >= 0),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'settled', 'expired')),
  counters jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(counters) = 'array'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'reserved') = (settled_usd IS NULL))
);
CREATE INDEX crm_ai_spend_reservations_open ON public.crm_ai_spend_reservations (expires_at) WHERE status = 'reserved';

-- ---------------------------------------------------------------------------
-- Cost ledger (append-only): one row per Claude API response
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid REFERENCES public.crm_locations(location_id),
  bot_id uuid REFERENCES public.crm_ai_bots(id),
  bot_version_id uuid REFERENCES public.crm_ai_bot_versions(id),
  conversation_id uuid REFERENCES public.crm_ai_conversations(id),
  reservation_id uuid REFERENCES public.crm_ai_spend_reservations(id),
  purpose text NOT NULL CHECK (purpose IN ('reply', 'max_tokens_retry', 'classifier', 'eval', 'smoke')),
  route_reason text CHECK (route_reason IS NULL OR length(route_reason) <= 200),
  model_id text NOT NULL REFERENCES public.crm_ai_models(model_id),
  response_id text CHECK (response_id IS NULL OR length(response_id) <= 200),
  attempt smallint NOT NULL CHECK (attempt BETWEEN 1 AND 2),
  input_tokens integer NOT NULL CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL CHECK (output_tokens >= 0),
  cache_read_tokens integer NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_5m_tokens integer NOT NULL DEFAULT 0 CHECK (cache_write_5m_tokens >= 0),
  cache_write_1h_tokens integer NOT NULL DEFAULT 0 CHECK (cache_write_1h_tokens >= 0),
  price_tier text NOT NULL CHECK (price_tier IN ('base', 'long_context')),
  rates jsonb NOT NULL CHECK (jsonb_typeof(rates) = 'object'),
  cost_usd numeric(14, 8) NOT NULL CHECK (cost_usd >= 0),
  latency_ms integer NOT NULL CHECK (latency_ms >= 0),
  stop_reason text CHECK (stop_reason IS NULL OR length(stop_reason) <= 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_ai_usage_tenant_time ON public.crm_ai_usage (tenant_id, created_at DESC);
CREATE INDEX crm_ai_usage_bot_time ON public.crm_ai_usage (bot_id, created_at DESC) WHERE bot_id IS NOT NULL;
CREATE INDEX crm_ai_usage_conversation ON public.crm_ai_usage (conversation_id) WHERE conversation_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Audit trail (append-only): settings changes, publish, rollback, overrides
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid REFERENCES public.crm_locations(location_id),
  bot_id uuid REFERENCES public.crm_ai_bots(id),
  actor_id uuid,
  action text NOT NULL CHECK (action ~ '^[a-z_.]{3,60}$'),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_ai_audit_bot_time ON public.crm_ai_audit (bot_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.crm_ai_check_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  bot_tenant uuid;
  bot_location uuid;
BEGIN
  IF TG_TABLE_NAME = 'crm_ai_bots' THEN
    IF NOT EXISTS (SELECT 1 FROM crm_locations l WHERE l.location_id = NEW.location_id AND l.tenant_id = NEW.tenant_id) THEN
      RAISE EXCEPTION 'AI bot location does not belong to its tenant';
    END IF;
    IF NEW.live_version_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM crm_ai_bot_versions v WHERE v.id = NEW.live_version_id AND v.status = 'published'
    ) THEN
      RAISE EXCEPTION 'Only a published version can be live';
    END IF;
  ELSIF TG_TABLE_NAME = 'crm_ai_bot_versions' THEN
    SELECT b.tenant_id INTO bot_tenant FROM crm_ai_bots b WHERE b.id = NEW.bot_id;
    IF bot_tenant IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'AI bot version tenant does not match its bot';
    END IF;
  ELSIF TG_TABLE_NAME = 'crm_ai_conversations' THEN
    SELECT b.tenant_id, b.location_id INTO bot_tenant, bot_location FROM crm_ai_bots b WHERE b.id = NEW.bot_id;
    IF bot_tenant IS DISTINCT FROM NEW.tenant_id OR bot_location IS DISTINCT FROM NEW.location_id THEN
      RAISE EXCEPTION 'AI conversation scope does not match its bot';
    END IF;
    IF NEW.thread_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM crm_threads t WHERE t.id = NEW.thread_id AND t.location_id = NEW.location_id AND t.tenant_id = NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'AI conversation thread belongs to another location';
    END IF;
  ELSIF TG_TABLE_NAME IN ('crm_ai_usage', 'crm_ai_audit', 'crm_ai_spend_caps', 'crm_ai_spend_reservations') THEN
    IF NEW.bot_id IS NOT NULL THEN
      SELECT b.tenant_id INTO bot_tenant FROM crm_ai_bots b WHERE b.id = NEW.bot_id;
      IF bot_tenant IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'AI bot belongs to another tenant';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Published versions are frozen: only a draft may change, be published or be deleted.
CREATE FUNCTION public.crm_ai_guard_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Published bot versions cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'Published bot versions cannot be changed';
  END IF;
  IF NEW.bot_id IS DISTINCT FROM OLD.bot_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.version IS DISTINCT FROM OLD.version OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'A bot version cannot move to another bot or number';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.crm_ai_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER crm_ai_bots_scope BEFORE INSERT OR UPDATE ON public.crm_ai_bots
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_scope();
CREATE TRIGGER crm_ai_bot_versions_scope BEFORE INSERT OR UPDATE ON public.crm_ai_bot_versions
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_scope();
CREATE TRIGGER crm_ai_bot_versions_guard BEFORE UPDATE OR DELETE ON public.crm_ai_bot_versions
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_guard_version();
CREATE TRIGGER crm_ai_conversations_scope BEFORE INSERT OR UPDATE ON public.crm_ai_conversations
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_scope();
CREATE TRIGGER crm_ai_spend_caps_scope BEFORE INSERT OR UPDATE ON public.crm_ai_spend_caps
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_scope();
CREATE TRIGGER crm_ai_spend_reservations_scope BEFORE INSERT ON public.crm_ai_spend_reservations
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_scope();
CREATE TRIGGER crm_ai_usage_scope BEFORE INSERT ON public.crm_ai_usage
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_scope();
CREATE TRIGGER crm_ai_usage_append_only BEFORE UPDATE OR DELETE ON public.crm_ai_usage
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_append_only();
CREATE TRIGGER crm_ai_audit_scope BEFORE INSERT ON public.crm_ai_audit
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_scope();
CREATE TRIGGER crm_ai_audit_append_only BEFORE UPDATE OR DELETE ON public.crm_ai_audit
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_append_only();

CREATE TRIGGER crm_ai_models_updated_at BEFORE UPDATE ON public.crm_ai_models
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_bots_updated_at BEFORE UPDATE ON public.crm_ai_bots
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_bot_versions_updated_at BEFORE UPDATE ON public.crm_ai_bot_versions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_conversations_updated_at BEFORE UPDATE ON public.crm_ai_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_spend_caps_updated_at BEFORE UPDATE ON public.crm_ai_spend_caps
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_spend_counters_updated_at BEFORE UPDATE ON public.crm_ai_spend_counters
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_spend_reservations_updated_at BEFORE UPDATE ON public.crm_ai_spend_reservations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Spend reservation functions
-- ---------------------------------------------------------------------------
-- Reserve a call's worst-case cost against every active cap that applies
-- (tenant, the bot, the eval run). A check (eval) run counts toward its own
-- cap and the tenant's, never the bot's, so a check cannot stop replies to
-- parents. All counters are locked in cap-id order, so concurrent calls
-- serialise and can never overshoot a 'pause_handoff' cap.
-- When blocked, resume_at is when every blocking cap's period has ended
-- (NULL if one of them is a 'total' cap). Idempotent on p_reservation.
CREATE FUNCTION public.crm_ai_reserve_spend(
  p_reservation uuid,
  p_tenant uuid,
  p_bot uuid,
  p_eval_run uuid,
  p_amount numeric,
  p_ttl_seconds integer DEFAULT 900
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  existing crm_ai_spend_reservations%ROWTYPE;
  cap crm_ai_spend_caps%ROWTYPE;
  counter crm_ai_spend_counters%ROWTYPE;
  v_start date;
  v_keys jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_total numeric;
  v_block jsonb;
  v_next timestamptz;
  v_resume timestamptz;
  v_never boolean := false;
BEGIN
  IF p_reservation IS NULL OR p_tenant IS NULL THEN
    RAISE EXCEPTION 'Reservation id and tenant are required';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'Reservation amount must be zero or more';
  END IF;
  IF p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 30 AND 86400 THEN
    RAISE EXCEPTION 'Reservation lifetime must be between 30 seconds and one day';
  END IF;

  SELECT * INTO existing FROM crm_ai_spend_reservations WHERE id = p_reservation;
  IF FOUND THEN
    IF existing.tenant_id <> p_tenant OR existing.amount_usd <> p_amount THEN
      RAISE EXCEPTION 'Reservation id reused with different values';
    END IF;
    RETURN jsonb_build_object('ok', true, 'reservation_id', existing.id, 'replayed', true, 'warnings', '[]'::jsonb);
  END IF;

  -- Pass 1: lock every applicable counter and check hard caps. Nothing is
  -- written until every cap has room.
  FOR cap IN
    SELECT * FROM crm_ai_spend_caps c
    WHERE c.tenant_id = p_tenant AND c.active
      AND (c.scope = 'tenant'
        OR (c.scope = 'bot' AND p_bot IS NOT NULL AND c.bot_id = p_bot AND p_eval_run IS NULL)
        OR (c.scope = 'eval_run' AND p_eval_run IS NOT NULL AND c.eval_run_id = p_eval_run))
    ORDER BY c.id
  LOOP
    v_start := CASE cap.period
      WHEN 'day' THEN (now() AT TIME ZONE cap.timezone)::date
      WHEN 'month' THEN date_trunc('month', now() AT TIME ZONE cap.timezone)::date
      ELSE DATE '1970-01-01'
    END;
    INSERT INTO crm_ai_spend_counters (cap_id, period_start) VALUES (cap.id, v_start)
      ON CONFLICT (cap_id, period_start) DO NOTHING;
    SELECT * INTO counter FROM crm_ai_spend_counters
      WHERE cap_id = cap.id AND period_start = v_start FOR UPDATE;
    v_total := counter.spent_usd + counter.reserved_usd + p_amount;
    IF cap.on_cap = 'pause_handoff' AND v_total > cap.limit_usd THEN
      -- Keep looking: the call may resume only when every blocking cap has reset.
      IF v_block IS NULL THEN
        v_block := jsonb_build_object('ok', false, 'reason', 'spend_cap', 'cap_id', cap.id, 'scope', cap.scope,
          'period', cap.period, 'limit_usd', cap.limit_usd);
      END IF;
      v_next := CASE cap.period
        WHEN 'day' THEN (v_start + 1)::timestamp AT TIME ZONE cap.timezone
        WHEN 'month' THEN (v_start + interval '1 month')::timestamp AT TIME ZONE cap.timezone
      END;
      IF v_next IS NULL THEN
        v_never := true;
      ELSIF v_resume IS NULL OR v_next > v_resume THEN
        v_resume := v_next;
      END IF;
      CONTINUE;
    END IF;
    CONTINUE WHEN v_block IS NOT NULL;
    IF v_total > cap.limit_usd THEN
      v_warnings := v_warnings || jsonb_build_object('cap_id', cap.id, 'scope', cap.scope, 'kind', 'over_cap', 'limit_usd', cap.limit_usd);
    ELSIF v_total >= cap.limit_usd * cap.warn_ratio AND counter.warned_at IS NULL THEN
      v_warnings := v_warnings || jsonb_build_object('cap_id', cap.id, 'scope', cap.scope, 'kind', 'warning', 'limit_usd', cap.limit_usd);
    END IF;
    v_keys := v_keys || jsonb_build_object('cap_id', cap.id, 'period_start', v_start);
  END LOOP;

  IF v_block IS NOT NULL THEN
    RETURN v_block || jsonb_build_object('resume_at', CASE WHEN v_never THEN NULL ELSE v_resume END);
  END IF;

  -- Pass 2: hold the amount on every counter (rows are already locked).
  UPDATE crm_ai_spend_counters c
     SET reserved_usd = c.reserved_usd + p_amount,
         warned_at = CASE WHEN c.warned_at IS NULL AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(v_warnings) w
           WHERE (w->>'cap_id')::uuid = c.cap_id AND w->>'kind' = 'warning'
         ) THEN now() ELSE c.warned_at END
    FROM jsonb_to_recordset(v_keys) AS k(cap_id uuid, period_start date)
   WHERE c.cap_id = k.cap_id AND c.period_start = k.period_start;

  INSERT INTO crm_ai_spend_reservations (id, tenant_id, bot_id, eval_run_id, amount_usd, counters, expires_at)
  VALUES (p_reservation, p_tenant, p_bot, p_eval_run, p_amount, v_keys, now() + make_interval(secs => p_ttl_seconds));

  RETURN jsonb_build_object('ok', true, 'reservation_id', p_reservation, 'replayed', false, 'warnings', v_warnings);
END;
$$;

-- Move a reservation into spent. Idempotent: a settled reservation is left alone.
CREATE FUNCTION public.crm_ai_settle_spend(p_reservation uuid, p_actual numeric, p_status text DEFAULT 'settled')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r crm_ai_spend_reservations%ROWTYPE;
BEGIN
  IF p_actual IS NULL OR p_actual < 0 THEN
    RAISE EXCEPTION 'Settled amount must be zero or more';
  END IF;
  IF p_status NOT IN ('settled', 'expired') THEN
    RAISE EXCEPTION 'Unknown settlement status';
  END IF;
  SELECT * INTO r FROM crm_ai_spend_reservations WHERE id = p_reservation FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown spend reservation';
  END IF;
  IF r.status <> 'reserved' THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true);
  END IF;

  -- Same lock order as crm_ai_reserve_spend.
  PERFORM 1 FROM crm_ai_spend_counters c
    JOIN jsonb_to_recordset(r.counters) AS k(cap_id uuid, period_start date)
      ON c.cap_id = k.cap_id AND c.period_start = k.period_start
   ORDER BY c.cap_id
   FOR UPDATE OF c;

  UPDATE crm_ai_spend_counters c
     SET reserved_usd = greatest(c.reserved_usd - r.amount_usd, 0),
         spent_usd = c.spent_usd + p_actual
    FROM jsonb_to_recordset(r.counters) AS k(cap_id uuid, period_start date)
   WHERE c.cap_id = k.cap_id AND c.period_start = k.period_start;

  UPDATE crm_ai_spend_reservations
     SET status = p_status, settled_usd = p_actual
   WHERE id = r.id;
  RETURN jsonb_build_object('ok', true, 'replayed', false);
END;
$$;

-- Reservations whose call never settled (crash, lost response) are charged at
-- their full worst-case amount: the call may have run and been billed.
CREATE FUNCTION public.crm_ai_expire_spend_reservations(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT id, amount_usd FROM crm_ai_spend_reservations
     WHERE status = 'reserved' AND expires_at < now()
     ORDER BY expires_at
     LIMIT greatest(p_limit, 0)
  LOOP
    PERFORM public.crm_ai_settle_spend(r.id, r.amount_usd, 'expired');
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- ---------------------------------------------------------------------------
-- Access: server (service_role) only
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_ai_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_bot_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_spend_caps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_spend_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_spend_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_audit ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_ai_models, public.crm_ai_bots, public.crm_ai_bot_versions, public.crm_ai_conversations,
  public.crm_ai_spend_caps, public.crm_ai_spend_counters, public.crm_ai_spend_reservations,
  public.crm_ai_usage, public.crm_ai_audit
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_ai_models, public.crm_ai_bots, public.crm_ai_bot_versions,
  public.crm_ai_conversations, public.crm_ai_spend_caps, public.crm_ai_spend_counters, public.crm_ai_spend_reservations
  TO service_role;
GRANT SELECT, INSERT ON public.crm_ai_usage, public.crm_ai_audit TO service_role;

REVOKE ALL ON FUNCTION public.crm_ai_check_scope(), public.crm_ai_guard_version(), public.crm_ai_append_only()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_reserve_spend(uuid, uuid, uuid, uuid, numeric, integer),
  public.crm_ai_settle_spend(uuid, numeric, text),
  public.crm_ai_expire_spend_reservations(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_ai_reserve_spend(uuid, uuid, uuid, uuid, numeric, integer),
  public.crm_ai_settle_spend(uuid, numeric, text),
  public.crm_ai_expire_spend_reservations(integer)
  TO service_role;

-- ---------------------------------------------------------------------------
-- Catalog seed. The JSON between the markers must equal
-- portal/lib/crm/ai-bots/catalog-seed.json (checked by tests/crm-ai-catalog.test.cjs).
-- ---------------------------------------------------------------------------
INSERT INTO public.crm_ai_models (model_id, display_name, sort_order, active, capabilities, prices)
SELECT s.model_id, s.display_name, s.sort_order, s.active, s.capabilities, s.prices
FROM jsonb_to_recordset(
-- CATALOG_SEED_BEGIN
$catalog$[
  {
    "model_id": "claude-haiku-5-5",
    "display_name": "Claude Haiku 5.5",
    "sort_order": 10,
    "active": true,
    "capabilities": {
      "sampling": false,
      "thinking_off": "disabled",
      "thinking_off_efforts": ["low", "medium", "high"],
      "efforts": ["low", "medium", "high", "xhigh", "max"],
      "default_effort": "medium",
      "forced_tool_choice": true,
      "forced_tool_choice_skips_thinking": true,
      "max_output_tokens": 128000,
      "context_window": 1000000,
      "min_cacheable_tokens": 512,
      "server_side_fallback": false
    },
    "prices": {
      "currency": "USD",
      "unit": "per_million_tokens",
      "base": { "input": 0.1, "output": 0.5, "cache_write_5m": 0.125, "cache_write_1h": 0.2, "cache_read": 0.01 },
      "long_context": {
        "over_prompt_tokens": 100000,
        "rates": { "input": 0.5, "output": 2.5, "cache_write_5m": 0.625, "cache_write_1h": 1, "cache_read": 0.05 }
      },
      "verified_at": "2026-12-17",
      "source": "https://platform.claude.com/docs/en/about-claude/pricing"
    }
  },
  {
    "model_id": "claude-sonnet-5-5",
    "display_name": "Claude Sonnet 5.5",
    "sort_order": 20,
    "active": true,
    "capabilities": {
      "sampling": false,
      "thinking_off": "between_tools",
      "thinking_off_efforts": ["low", "medium", "high"],
      "efforts": ["low", "medium", "high", "xhigh", "max"],
      "default_effort": "high",
      "forced_tool_choice": false,
      "forced_tool_choice_skips_thinking": false,
      "max_output_tokens": 128000,
      "context_window": 1000000,
      "min_cacheable_tokens": 512,
      "server_side_fallback": true
    },
    "prices": {
      "currency": "USD",
      "unit": "per_million_tokens",
      "base": { "input": 2, "output": 10, "cache_write_5m": 2.5, "cache_write_1h": 4, "cache_read": 0.1 },
      "long_context": null,
      "verified_at": "2026-12-17",
      "source": "https://platform.claude.com/docs/en/about-claude/pricing"
    }
  },
  {
    "model_id": "claude-sonnet-4-6",
    "display_name": "Claude Sonnet 4.6",
    "sort_order": 30,
    "active": false,
    "capabilities": {
      "sampling": false,
      "thinking_off": "disabled",
      "thinking_off_efforts": ["low", "medium", "high", "max"],
      "efforts": ["low", "medium", "high", "max"],
      "default_effort": "high",
      "forced_tool_choice": false,
      "forced_tool_choice_skips_thinking": false,
      "max_output_tokens": 128000,
      "context_window": 1000000,
      "min_cacheable_tokens": 1024,
      "server_side_fallback": false
    },
    "prices": {
      "currency": "USD",
      "unit": "per_million_tokens",
      "base": { "input": 3, "output": 15, "cache_write_5m": 3.75, "cache_write_1h": 6, "cache_read": 0.3 },
      "long_context": null,
      "verified_at": "2026-12-17",
      "source": "https://platform.claude.com/docs/en/about-claude/pricing"
    }
  }
]$catalog$
-- CATALOG_SEED_END
::jsonb) AS s(model_id text, display_name text, sort_order integer, active boolean, capabilities jsonb, prices jsonb)
ON CONFLICT (model_id) DO NOTHING;
