-- AI Bots, Phase 4: model routing (log and conversation state), test-chat
-- comparison settings, spend-limit alerts and limit management.
--
-- PENDING: NOT APPROVED FOR THE SHARED DATABASE.
-- Lives outside supabase/migrations/ on purpose (post-merge pushes that folder
-- to the shared production project). Apply after the foundation, engine and
-- manager files. Rehearse with scripts/ai-bots-sql-rehearsal.mjs (always rolls
-- back) against a staging project only.
--
-- Additive only: two new tables, new functions, new columns (with defaults or
-- nullable), one new constraint on crm_ai_conversations and a column comment. Reverse with
-- 20261220000000_crm_ai_bots_routing.rollback.sql.

-- ---------------------------------------------------------------------------
-- Conversation routing state and test comparison settings
-- ---------------------------------------------------------------------------
-- sticky_model / sticky_reason exist since Phase 1.
ALTER TABLE public.crm_ai_conversations
  ADD COLUMN sticky_calm_turns integer NOT NULL DEFAULT 0 CHECK (sticky_calm_turns >= 0),
  ADD COLUMN turns_since_progress integer NOT NULL DEFAULT 0 CHECK (turns_since_progress >= 0),
  ADD COLUMN test_overrides jsonb,
  -- When the chat was last handed to a person: a staff reply after this keeps
  -- it with staff even when handoff_until has passed.
  ADD COLUMN handoff_at timestamptz;

-- Routing settings live in each bot version (settings.routing); this Phase 1
-- column is not read by anything.
COMMENT ON COLUMN public.crm_ai_bots.router_mode IS
  'Unused. Routing is set per bot version in settings.routing (Phase 4).';

-- Comparison settings are for the private test chat only, never a real channel.
ALTER TABLE public.crm_ai_conversations
  ADD CONSTRAINT crm_ai_conversations_test_overrides_check CHECK (
    test_overrides IS NULL OR (channel = 'test' AND jsonb_typeof(test_overrides) = 'object')
  );

-- ---------------------------------------------------------------------------
-- Routing log: one decision per inbound event (retries reuse it)
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_route_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  bot_id uuid NOT NULL REFERENCES public.crm_ai_bots(id),
  bot_version_id uuid NOT NULL REFERENCES public.crm_ai_bot_versions(id),
  conversation_id uuid NOT NULL REFERENCES public.crm_ai_conversations(id),
  event_id uuid NOT NULL UNIQUE REFERENCES public.crm_ai_inbound_events(id),
  model_id text NOT NULL REFERENCES public.crm_ai_models(model_id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  signals text[] NOT NULL DEFAULT '{}'::text[] CHECK (
    signals <@ ARRAY['upset', 'sensitive', 'multi_step', 'keyword', 'no_progress', 'tool_failure', 'output_check']::text[]
  ),
  sticky boolean NOT NULL DEFAULT false,
  -- answered / no_actions: the turn does not count toward "no progress".
  outcome text CHECK (outcome IS NULL OR outcome IN ('tool_failure', 'output_check', 'progress', 'answered', 'no_actions', 'no_progress')),
  outcome_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((outcome IS NULL) = (outcome_at IS NULL))
);
CREATE INDEX crm_ai_route_decisions_bot_time ON public.crm_ai_route_decisions (bot_id, created_at DESC);
CREATE INDEX crm_ai_route_decisions_conversation ON public.crm_ai_route_decisions (conversation_id, created_at);

CREATE TRIGGER crm_ai_route_decisions_updated_at BEFORE UPDATE ON public.crm_ai_route_decisions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Writes the router state the app computed. Keys: sticky_model,
-- sticky_reason, calm_turns, turns_since_progress.
CREATE FUNCTION public.crm_ai_apply_route_state(p_conversation uuid, p_state jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_state IS NULL OR jsonb_typeof(p_state) <> 'object' THEN
    RAISE EXCEPTION 'Route state must be an object';
  END IF;
  UPDATE crm_ai_conversations
     SET sticky_model = NULLIF(p_state->>'sticky_model', ''),
         sticky_reason = left(NULLIF(p_state->>'sticky_reason', ''), 200),
         sticky_calm_turns = greatest(coalesce((p_state->>'calm_turns')::integer, 0), 0),
         turns_since_progress = greatest(coalesce((p_state->>'turns_since_progress')::integer, 0), 0)
   WHERE id = p_conversation;
END;
$$;

-- Log the routing decision for an inbound event and move the conversation to
-- the new state, once. A second call (retry) returns the stored decision.
CREATE FUNCTION public.crm_ai_record_route(
  p_event uuid,
  p_model text,
  p_reason text,
  p_signals text[],
  p_sticky boolean,
  p_state jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conversation uuid;
  c crm_ai_conversations%ROWTYPE;
  d crm_ai_route_decisions%ROWTYPE;
BEGIN
  SELECT e.conversation_id INTO v_conversation FROM crm_ai_inbound_events e WHERE e.id = p_event;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown inbound event';
  END IF;
  -- Serialise decisions per conversation, then look for an earlier one.
  SELECT * INTO c FROM crm_ai_conversations WHERE id = v_conversation FOR UPDATE;
  SELECT * INTO d FROM crm_ai_route_decisions WHERE event_id = p_event;
  IF FOUND THEN
    RETURN jsonb_build_object('model', d.model_id, 'reason', d.reason, 'signals', to_jsonb(d.signals), 'sticky', d.sticky, 'replayed', true);
  END IF;

  INSERT INTO crm_ai_route_decisions (tenant_id, bot_id, bot_version_id, conversation_id, event_id, model_id, reason, signals, sticky)
  VALUES (c.tenant_id, c.bot_id, c.bot_version_id, c.id, p_event, p_model, p_reason, coalesce(p_signals, '{}'::text[]), coalesce(p_sticky, false));
  PERFORM public.crm_ai_apply_route_state(c.id, p_state);
  RETURN jsonb_build_object('model', p_model, 'reason', p_reason, 'signals', to_jsonb(coalesce(p_signals, '{}'::text[])),
    'sticky', coalesce(p_sticky, false), 'replayed', false);
END;
$$;

-- Record how the turn went (failed action, rejected reply, progress) and
-- apply the next router state, once per event.
CREATE FUNCTION public.crm_ai_record_turn_outcome(p_event uuid, p_outcome text, p_state jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  d crm_ai_route_decisions%ROWTYPE;
BEGIN
  SELECT * INTO d FROM crm_ai_route_decisions WHERE event_id = p_event FOR UPDATE;
  IF NOT FOUND OR d.outcome IS NOT NULL THEN
    RETURN false;
  END IF;
  UPDATE crm_ai_route_decisions SET outcome = p_outcome, outcome_at = now() WHERE id = d.id;
  PERFORM public.crm_ai_apply_route_state(d.conversation_id, p_state);
  RETURN true;
END;
$$;

-- ---------------------------------------------------------------------------
-- Spend alerts: warning (80% by default), over the limit (alert-only limits)
-- and blocked (limits that pause and hand over). One per limit, period, kind
-- and limit amount: after a limit is changed mid-period it can alert again.
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_spend_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  cap_id uuid NOT NULL REFERENCES public.crm_ai_spend_caps(id),
  bot_id uuid REFERENCES public.crm_ai_bots(id),
  scope text NOT NULL CHECK (scope IN ('tenant', 'bot', 'eval_run')),
  period text NOT NULL CHECK (period IN ('day', 'month', 'total')),
  period_start date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('warning', 'over_cap', 'blocked')),
  limit_usd numeric(12, 4) NOT NULL CHECK (limit_usd > 0),
  spent_usd numeric(14, 8) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cap_id, period_start, kind, limit_usd)
);
CREATE INDEX crm_ai_spend_alerts_tenant_time ON public.crm_ai_spend_alerts (tenant_id, created_at DESC);
CREATE INDEX crm_ai_spend_alerts_bot_time ON public.crm_ai_spend_alerts (bot_id, created_at DESC) WHERE bot_id IS NOT NULL;

-- Same period rule as crm_ai_reserve_spend.
CREATE FUNCTION public.crm_ai_spend_period_start(p_period text, p_timezone text)
RETURNS date
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE p_period
    WHEN 'day' THEN (now() AT TIME ZONE p_timezone)::date
    WHEN 'month' THEN date_trunc('month', now() AT TIME ZONE p_timezone)::date
    ELSE DATE '1970-01-01'
  END;
$$;

-- Record an alert for a limit's current period. true: first of its kind.
CREATE FUNCTION public.crm_ai_note_spend_alert(p_cap uuid, p_kind text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cap crm_ai_spend_caps%ROWTYPE;
  v_start date;
  v_spent numeric := 0;
  v_rows integer;
BEGIN
  IF p_kind NOT IN ('warning', 'over_cap', 'blocked') THEN
    RAISE EXCEPTION 'Unknown spend alert kind';
  END IF;
  SELECT * INTO cap FROM crm_ai_spend_caps WHERE id = p_cap;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown spend cap';
  END IF;
  v_start := public.crm_ai_spend_period_start(cap.period, cap.timezone);
  SELECT coalesce(c.spent_usd + c.reserved_usd, 0) INTO v_spent
    FROM crm_ai_spend_counters c WHERE c.cap_id = cap.id AND c.period_start = v_start;
  INSERT INTO crm_ai_spend_alerts (tenant_id, cap_id, bot_id, scope, period, period_start, kind, limit_usd, spent_usd)
  VALUES (cap.tenant_id, cap.id, cap.bot_id, cap.scope, cap.period, v_start, p_kind, cap.limit_usd, coalesce(v_spent, 0))
  ON CONFLICT (cap_id, period_start, kind, limit_usd) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

-- Active limits that apply to a bot (its own and the account's), with the
-- current period's spend. Reserved = calls in flight, charged at worst case.
CREATE FUNCTION public.crm_ai_spend_overview(p_tenant uuid, p_bot uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(s.item ORDER BY s.item->>'scope' DESC, s.item->>'period'), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'id', cap.id, 'scope', cap.scope, 'bot_id', cap.bot_id, 'period', cap.period,
      'limit_usd', cap.limit_usd, 'on_cap', cap.on_cap, 'warn_ratio', cap.warn_ratio, 'timezone', cap.timezone,
      'period_start', public.crm_ai_spend_period_start(cap.period, cap.timezone),
      'spent_usd', coalesce(c.spent_usd, 0), 'reserved_usd', coalesce(c.reserved_usd, 0)
    ) AS item
    FROM crm_ai_spend_caps cap
    LEFT JOIN crm_ai_spend_counters c
      ON c.cap_id = cap.id AND c.period_start = public.crm_ai_spend_period_start(cap.period, cap.timezone)
    WHERE cap.tenant_id = p_tenant AND cap.active
      AND (cap.scope = 'tenant' OR (cap.scope = 'bot' AND cap.bot_id = p_bot))
  ) s;
$$;

-- Set, change or remove (p_limit NULL) a daily or monthly limit for a bot or
-- the whole account. Audited. A limit's time zone is fixed when created, so
-- changing it never moves an open period. A new amount (or a re-enabled
-- limit) may warn again in the current period.
CREATE FUNCTION public.crm_ai_set_spend_cap(
  p_tenant uuid,
  p_scope text,
  p_bot uuid,
  p_period text,
  p_limit numeric,
  p_on_cap text,
  p_warn_ratio numeric,
  p_timezone text,
  p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  existing crm_ai_spend_caps%ROWTYPE;
  v_found boolean;
  v_location uuid;
  v_id uuid;
BEGIN
  IF p_scope NOT IN ('tenant', 'bot') THEN
    RAISE EXCEPTION 'Only bot and account limits can be set here';
  END IF;
  IF p_period NOT IN ('day', 'month') THEN
    RAISE EXCEPTION 'Limits are daily or monthly';
  END IF;
  IF (p_scope = 'bot') <> (p_bot IS NOT NULL) THEN
    RAISE EXCEPTION 'A bot limit needs its bot, an account limit none';
  END IF;
  IF p_limit IS NOT NULL AND (p_limit <= 0 OR p_limit > 100000) THEN
    RAISE EXCEPTION 'Limit must be above zero and at most 100000';
  END IF;
  IF p_on_cap NOT IN ('pause_handoff', 'alert_only') THEN
    RAISE EXCEPTION 'Unknown behaviour at the limit';
  END IF;
  IF p_warn_ratio IS NULL OR p_warn_ratio < 0.5 OR p_warn_ratio > 0.95 THEN
    RAISE EXCEPTION 'Warning level must be between 50 and 95 percent';
  END IF;
  IF p_bot IS NOT NULL THEN
    SELECT b.location_id INTO v_location FROM crm_ai_bots b WHERE b.id = p_bot AND b.tenant_id = p_tenant;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bot not found';
    END IF;
  END IF;

  SELECT * INTO existing FROM crm_ai_spend_caps c
   WHERE c.tenant_id = p_tenant AND c.scope = p_scope AND c.bot_id IS NOT DISTINCT FROM p_bot
     AND c.eval_run_id IS NULL AND c.period = p_period
   FOR UPDATE;
  v_found := FOUND;

  IF p_limit IS NULL THEN
    IF v_found AND existing.active THEN
      UPDATE crm_ai_spend_caps SET active = false WHERE id = existing.id;
      INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
      VALUES (p_tenant, v_location, p_bot, p_actor, 'spend_cap.remove',
        jsonb_build_object('cap_id', existing.id, 'scope', p_scope, 'period', p_period, 'previous_limit_usd', existing.limit_usd));
    END IF;
    RETURN jsonb_build_object('cap_id', CASE WHEN v_found THEN existing.id END, 'active', false);
  END IF;

  IF v_found THEN
    UPDATE crm_ai_spend_caps
       SET limit_usd = p_limit, on_cap = p_on_cap, warn_ratio = p_warn_ratio, active = true
     WHERE id = existing.id;
    IF NOT existing.active OR existing.limit_usd <> p_limit THEN
      UPDATE crm_ai_spend_counters SET warned_at = NULL WHERE cap_id = existing.id AND warned_at IS NOT NULL;
    END IF;
    v_id := existing.id;
  ELSE
    IF p_timezone IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_timezone) THEN
      RAISE EXCEPTION 'Unknown time zone';
    END IF;
    INSERT INTO crm_ai_spend_caps (tenant_id, scope, bot_id, period, limit_usd, on_cap, warn_ratio, timezone)
    VALUES (p_tenant, p_scope, p_bot, p_period, p_limit, p_on_cap, p_warn_ratio, p_timezone)
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
  VALUES (p_tenant, v_location, p_bot, p_actor, 'spend_cap.set', jsonb_build_object(
    'cap_id', v_id, 'scope', p_scope, 'period', p_period, 'limit_usd', p_limit, 'on_cap', p_on_cap, 'warn_ratio', p_warn_ratio,
    'previous_limit_usd', CASE WHEN v_found AND existing.active THEN existing.limit_usd END));
  RETURN jsonb_build_object('cap_id', v_id, 'active', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- Access: server (service_role) only
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_ai_route_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_spend_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_ai_route_decisions, public.crm_ai_spend_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.crm_ai_route_decisions, public.crm_ai_spend_alerts TO service_role;

REVOKE ALL ON FUNCTION
  public.crm_ai_apply_route_state(uuid, jsonb),
  public.crm_ai_record_route(uuid, text, text, text[], boolean, jsonb),
  public.crm_ai_record_turn_outcome(uuid, text, jsonb),
  public.crm_ai_spend_period_start(text, text),
  public.crm_ai_note_spend_alert(uuid, text),
  public.crm_ai_spend_overview(uuid, uuid),
  public.crm_ai_set_spend_cap(uuid, text, uuid, text, numeric, text, numeric, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.crm_ai_record_route(uuid, text, text, text[], boolean, jsonb),
  public.crm_ai_record_turn_outcome(uuid, text, jsonb),
  public.crm_ai_note_spend_alert(uuid, text),
  public.crm_ai_spend_overview(uuid, uuid),
  public.crm_ai_set_spend_cap(uuid, text, uuid, text, numeric, text, numeric, text, uuid)
  TO service_role;
