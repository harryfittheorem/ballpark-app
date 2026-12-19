-- AI Bots, Phase 3: manager tab (drafts, publish gate, rollback) and the
-- minimal evaluation runner.
--
-- PENDING: NOT APPROVED FOR THE SHARED DATABASE.
-- Lives outside supabase/migrations/ on purpose (post-merge pushes that folder
-- to the shared production project). Apply after the foundation and engine
-- files. Rehearse with scripts/ai-bots-sql-rehearsal.mjs (always rolls back)
-- against a staging project only.
--
-- Additive only: one new table, new functions and triggers, new nullable
-- columns and constraints on crm_ai_* tables from the earlier pending files.
-- Reverse with 20261219000000_crm_ai_bots_manager.rollback.sql.

-- ---------------------------------------------------------------------------
-- Evaluation runs (publish gate + side-by-side model comparison)
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_eval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  bot_id uuid NOT NULL REFERENCES public.crm_ai_bots(id),
  bot_version_id uuid NOT NULL,
  -- sha256 of the version settings the run tested; publish requires a match.
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  -- Client-generated; a repeated start (double click, retry) returns the same run.
  request_key uuid NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'passed', 'failed', 'stopped', 'error')),
  -- [{ "label": ..., "model": ..., "effort": ..., "thinking": ..., "gate": true|false }]
  arms jsonb NOT NULL CHECK (jsonb_typeof(arms) = 'array' AND jsonb_array_length(arms) BETWEEN 1 AND 2),
  scenario_keys text[] NOT NULL CHECK (cardinality(scenario_keys) BETWEEN 1 AND 20),
  -- Approved: a hard cap of $2 per run. Raising it is a schema change on purpose.
  cap_usd numeric(12, 4) NOT NULL DEFAULT 2 CHECK (cap_usd > 0 AND cap_usd <= 2),
  estimate_usd numeric(12, 4) NOT NULL CHECK (estimate_usd >= 0),
  spent_usd numeric(14, 8) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  gate_passed boolean,
  results jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(results) = 'array'),
  error text CHECK (error IS NULL OR length(error) <= 300),
  started_by uuid NOT NULL,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (bot_version_id, bot_id) REFERENCES public.crm_ai_bot_versions (id, bot_id),
  CHECK (estimate_usd <= cap_usd),
  CHECK (status <> 'passed' OR gate_passed IS TRUE),
  CHECK ((status IN ('passed', 'failed', 'stopped', 'error')) = (finished_at IS NOT NULL))
);
CREATE INDEX crm_ai_eval_runs_bot ON public.crm_ai_eval_runs (bot_id, created_at DESC);
CREATE INDEX crm_ai_eval_runs_version ON public.crm_ai_eval_runs (bot_version_id, created_at DESC);

CREATE FUNCTION public.crm_ai_check_eval_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  bot_tenant uuid;
  bot_location uuid;
BEGIN
  SELECT b.tenant_id, b.location_id INTO bot_tenant, bot_location FROM crm_ai_bots b WHERE b.id = NEW.bot_id;
  IF bot_tenant IS DISTINCT FROM NEW.tenant_id OR bot_location IS DISTINCT FROM NEW.location_id THEN
    RAISE EXCEPTION 'AI eval run scope does not match its bot';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.bot_id <> OLD.bot_id OR NEW.bot_version_id <> OLD.bot_version_id
     OR NEW.content_hash <> OLD.content_hash OR NEW.cap_usd <> OLD.cap_usd OR NEW.request_key <> OLD.request_key) THEN
    RAISE EXCEPTION 'An eval run cannot change what it tested or its cap';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.finished_at IS NOT NULL THEN
    RAISE EXCEPTION 'A finished eval run cannot change';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER crm_ai_eval_runs_scope BEFORE INSERT OR UPDATE ON public.crm_ai_eval_runs
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_eval_scope();
CREATE TRIGGER crm_ai_eval_runs_updated_at BEFORE UPDATE ON public.crm_ai_eval_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- The publish gate's run gets a real reference. (crm_ai_spend_caps and
-- crm_ai_spend_reservations keep their plain eval_run_id from Phase 1: the
-- spend functions are tested there with free-standing run ids.)
ALTER TABLE public.crm_ai_bot_versions
  ADD CONSTRAINT crm_ai_bot_versions_eval_run_fk FOREIGN KEY (eval_run_id) REFERENCES public.crm_ai_eval_runs(id);

-- Cost ledger: which inbound message (test chat) or eval run a call was for.
ALTER TABLE public.crm_ai_usage
  ADD COLUMN event_id uuid REFERENCES public.crm_ai_inbound_events(id),
  ADD COLUMN eval_run_id uuid REFERENCES public.crm_ai_eval_runs(id);
CREATE INDEX crm_ai_usage_event ON public.crm_ai_usage (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX crm_ai_usage_eval_run ON public.crm_ai_usage (eval_run_id) WHERE eval_run_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Version rules added for the manager
-- ---------------------------------------------------------------------------
-- At most one editable draft per bot.
CREATE UNIQUE INDEX crm_ai_bot_versions_one_draft ON public.crm_ai_bot_versions (bot_id) WHERE status = 'draft';

-- Publishing with an eval run needs a passing run of this very version and content.
CREATE FUNCTION public.crm_ai_guard_publish()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'published' AND OLD.status = 'draft' AND NEW.eval_run_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM crm_ai_eval_runs r
     WHERE r.id = NEW.eval_run_id AND r.bot_version_id = NEW.id AND r.status = 'passed'
       AND r.content_hash = NEW.content_hash
  ) THEN
    RAISE EXCEPTION 'The eval run did not pass for this version''s current settings';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER crm_ai_bot_versions_publish_gate BEFORE UPDATE ON public.crm_ai_bot_versions
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_guard_publish();

-- Only staff test chats may use a draft; real channels need a published version.
CREATE FUNCTION public.crm_ai_check_conversation_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.channel <> 'test' AND NOT EXISTS (
    SELECT 1 FROM crm_ai_bot_versions v WHERE v.id = NEW.bot_version_id AND v.status = 'published'
  ) THEN
    RAISE EXCEPTION 'Only a published bot version can talk on a real channel';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER crm_ai_conversations_version BEFORE INSERT OR UPDATE OF bot_version_id, channel ON public.crm_ai_conversations
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_conversation_version();

-- ---------------------------------------------------------------------------
-- Manager functions. Callers (the portal server) have already checked the
-- person's role and location; tenant ids are re-checked here.
-- ---------------------------------------------------------------------------

-- New bot with its version 1 draft, in one transaction.
CREATE FUNCTION public.crm_ai_create_bot(
  p_tenant uuid, p_location uuid, p_name text, p_description text, p_settings jsonb, p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bot uuid;
  v_version uuid;
BEGIN
  IF p_tenant IS NULL OR p_location IS NULL OR p_actor IS NULL THEN
    RAISE EXCEPTION 'Tenant, location and actor are required';
  END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN
    RAISE EXCEPTION 'Settings must be an object';
  END IF;
  INSERT INTO crm_ai_bots (tenant_id, location_id, name, description, created_by)
  VALUES (p_tenant, p_location, btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), p_actor)
  RETURNING id INTO v_bot;
  INSERT INTO crm_ai_bot_versions (tenant_id, bot_id, version, settings, created_by)
  VALUES (p_tenant, v_bot, 1, p_settings, p_actor)
  RETURNING id INTO v_version;
  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
  VALUES (p_tenant, p_location, v_bot, p_actor, 'bot.create', jsonb_build_object('version_id', v_version));
  RETURN jsonb_build_object('bot_id', v_bot, 'version_id', v_version);
END;
$$;

-- The bot's draft: the existing one, or a new one copied from a published
-- version (default: the live one). Idempotent.
CREATE FUNCTION public.crm_ai_create_draft(p_bot uuid, p_tenant uuid, p_from_version uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  b crm_ai_bots%ROWTYPE;
  src crm_ai_bot_versions%ROWTYPE;
  v_existing crm_ai_bot_versions%ROWTYPE;
  v_id uuid;
  v_number integer;
BEGIN
  SELECT * INTO b FROM crm_ai_bots WHERE id = p_bot FOR UPDATE;
  IF NOT FOUND OR b.tenant_id <> p_tenant THEN
    RAISE EXCEPTION 'Bot not found';
  END IF;
  SELECT * INTO v_existing FROM crm_ai_bot_versions WHERE bot_id = p_bot AND status = 'draft';
  IF FOUND THEN
    RETURN jsonb_build_object('version_id', v_existing.id, 'version', v_existing.version, 'created', false);
  END IF;
  SELECT * INTO src FROM crm_ai_bot_versions
   WHERE id = coalesce(p_from_version, b.live_version_id) AND bot_id = p_bot AND status = 'published';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choose a published version to start the draft from';
  END IF;
  SELECT coalesce(max(version), 0) + 1 INTO v_number FROM crm_ai_bot_versions WHERE bot_id = p_bot;
  INSERT INTO crm_ai_bot_versions (tenant_id, bot_id, version, settings, created_by)
  VALUES (b.tenant_id, p_bot, v_number, src.settings, p_actor)
  RETURNING id INTO v_id;
  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
  VALUES (b.tenant_id, b.location_id, p_bot, p_actor, 'version.draft',
    jsonb_build_object('version_id', v_id, 'version', v_number, 'from_version', src.version));
  RETURN jsonb_build_object('version_id', v_id, 'version', v_number, 'created', true);
END;
$$;

-- Publish a draft and make it live. The gate: a passing eval run of exactly
-- these settings, or an override with a reason (logged). p_expected_updated_at
-- proves the settings the server hashed are the ones being published.
CREATE FUNCTION public.crm_ai_publish_version(
  p_bot uuid, p_tenant uuid, p_version uuid, p_expected_updated_at timestamptz, p_content_hash text,
  p_eval_run uuid, p_override_reason text, p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  b crm_ai_bots%ROWTYPE;
  v crm_ai_bot_versions%ROWTYPE;
  r crm_ai_eval_runs%ROWTYPE;
  v_reason text := nullif(btrim(coalesce(p_override_reason, '')), '');
  v_previous uuid;
BEGIN
  SELECT * INTO b FROM crm_ai_bots WHERE id = p_bot FOR UPDATE;
  IF NOT FOUND OR b.tenant_id <> p_tenant THEN
    RAISE EXCEPTION 'Bot not found';
  END IF;
  SELECT * INTO v FROM crm_ai_bot_versions WHERE id = p_version AND bot_id = p_bot FOR UPDATE;
  IF NOT FOUND OR v.status <> 'draft' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_draft');
  END IF;
  IF v.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'conflict');
  END IF;
  IF p_content_hash IS NULL OR p_content_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'A content hash is required';
  END IF;
  IF p_eval_run IS NOT NULL THEN
    SELECT * INTO r FROM crm_ai_eval_runs WHERE id = p_eval_run AND bot_id = p_bot;
    IF NOT FOUND OR r.bot_version_id <> p_version OR r.status <> 'passed' OR r.content_hash <> p_content_hash THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'gate_not_passed');
    END IF;
  ELSIF v_reason IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'gate_required');
  ELSIF length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Override reason is too long';
  END IF;

  UPDATE crm_ai_bot_versions
     SET status = 'published', published_at = now(), published_by = p_actor, content_hash = p_content_hash,
         eval_run_id = p_eval_run, publish_override_reason = CASE WHEN p_eval_run IS NULL THEN v_reason END,
         knowledge_snapshot = CASE WHEN jsonb_typeof(v.settings->'knowledge') = 'array' THEN v.settings->'knowledge' ELSE '[]'::jsonb END
   WHERE id = p_version;
  v_previous := b.live_version_id;
  UPDATE crm_ai_bots SET live_version_id = p_version WHERE id = p_bot;
  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
  VALUES (b.tenant_id, b.location_id, p_bot, p_actor, 'version.publish', jsonb_build_object(
    'version_id', p_version, 'version', v.version, 'previous_live_version_id', v_previous,
    'eval_run_id', p_eval_run, 'override', p_eval_run IS NULL, 'override_reason', CASE WHEN p_eval_run IS NULL THEN v_reason END));
  RETURN jsonb_build_object('ok', true, 'version', v.version);
END;
$$;

-- Point the bot at another published version (rollback or roll forward).
CREATE FUNCTION public.crm_ai_set_live_version(p_bot uuid, p_tenant uuid, p_version uuid, p_reason text, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  b crm_ai_bots%ROWTYPE;
  v crm_ai_bot_versions%ROWTYPE;
  v_from integer;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF v_reason IS NULL OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason of up to 500 characters is required';
  END IF;
  SELECT * INTO b FROM crm_ai_bots WHERE id = p_bot FOR UPDATE;
  IF NOT FOUND OR b.tenant_id <> p_tenant THEN
    RAISE EXCEPTION 'Bot not found';
  END IF;
  SELECT * INTO v FROM crm_ai_bot_versions WHERE id = p_version AND bot_id = p_bot;
  IF NOT FOUND OR v.status <> 'published' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_published');
  END IF;
  IF b.live_version_id = p_version THEN
    RETURN jsonb_build_object('ok', true, 'unchanged', true, 'version', v.version);
  END IF;
  SELECT version INTO v_from FROM crm_ai_bot_versions WHERE id = b.live_version_id;
  UPDATE crm_ai_bots SET live_version_id = p_version WHERE id = p_bot;
  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
  VALUES (b.tenant_id, b.location_id, p_bot, p_actor,
    CASE WHEN v.version < coalesce(v_from, 0) THEN 'version.rollback' ELSE 'version.set_live' END,
    jsonb_build_object('from_version', v_from, 'to_version', v.version, 'version_id', p_version, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'unchanged', false, 'version', v.version, 'from_version', v_from);
END;
$$;

-- Move the bot's open conversations onto its live version (explicit admin action).
CREATE FUNCTION public.crm_ai_move_open_conversations(p_bot uuid, p_tenant uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  b crm_ai_bots%ROWTYPE;
  n integer;
BEGIN
  SELECT * INTO b FROM crm_ai_bots WHERE id = p_bot FOR UPDATE;
  IF NOT FOUND OR b.tenant_id <> p_tenant THEN
    RAISE EXCEPTION 'Bot not found';
  END IF;
  IF b.live_version_id IS NULL THEN
    RAISE EXCEPTION 'The bot has no live version';
  END IF;
  UPDATE crm_ai_conversations SET bot_version_id = b.live_version_id
   WHERE bot_id = p_bot AND state <> 'closed' AND bot_version_id <> b.live_version_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
  VALUES (b.tenant_id, b.location_id, p_bot, p_actor, 'conversations.move',
    jsonb_build_object('to_version_id', b.live_version_id, 'moved', n));
  RETURN n;
END;
$$;

-- Start an eval run and its $2 spend cap together, so no model call can run
-- uncapped. Idempotent on p_request_key. One active run per bot; a run with
-- no heartbeat for 15 minutes is marked interrupted.
CREATE FUNCTION public.crm_ai_start_eval_run(
  p_request_key uuid, p_tenant uuid, p_bot uuid, p_version uuid, p_content_hash text,
  p_arms jsonb, p_scenarios text[], p_estimate numeric, p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  b crm_ai_bots%ROWTYPE;
  existing crm_ai_eval_runs%ROWTYPE;
  v_run uuid;
BEGIN
  SELECT * INTO existing FROM crm_ai_eval_runs WHERE request_key = p_request_key;
  IF FOUND THEN
    IF existing.bot_id <> p_bot OR existing.tenant_id <> p_tenant THEN
      RAISE EXCEPTION 'Request key reused for another bot';
    END IF;
    RETURN jsonb_build_object('ok', true, 'run_id', existing.id, 'created', false);
  END IF;
  SELECT * INTO b FROM crm_ai_bots WHERE id = p_bot FOR UPDATE;
  IF NOT FOUND OR b.tenant_id <> p_tenant THEN
    RAISE EXCEPTION 'Bot not found';
  END IF;
  IF p_estimate IS NULL OR p_estimate > 2 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'over_cap');
  END IF;
  UPDATE crm_ai_eval_runs SET status = 'error', error = 'interrupted', finished_at = now()
   WHERE bot_id = p_bot AND status IN ('queued', 'running') AND updated_at < now() - interval '15 minutes';
  IF EXISTS (SELECT 1 FROM crm_ai_eval_runs WHERE bot_id = p_bot AND status IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'busy');
  END IF;
  INSERT INTO crm_ai_eval_runs (tenant_id, location_id, bot_id, bot_version_id, content_hash, request_key,
    arms, scenario_keys, estimate_usd, started_by)
  VALUES (b.tenant_id, b.location_id, p_bot, p_version, p_content_hash, p_request_key,
    p_arms, p_scenarios, p_estimate, p_actor)
  RETURNING id INTO v_run;
  INSERT INTO crm_ai_spend_caps (tenant_id, scope, eval_run_id, period, limit_usd, on_cap)
  VALUES (b.tenant_id, 'eval_run', v_run, 'total', 2, 'pause_handoff');
  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
  VALUES (b.tenant_id, b.location_id, p_bot, p_actor, 'eval.start',
    jsonb_build_object('eval_run_id', v_run, 'version_id', p_version, 'estimate_usd', p_estimate, 'arms', p_arms));
  RETURN jsonb_build_object('ok', true, 'run_id', v_run, 'created', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- Access: server (service_role) only
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_ai_eval_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_ai_eval_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.crm_ai_eval_runs TO service_role;

REVOKE ALL ON FUNCTION public.crm_ai_check_eval_scope(), public.crm_ai_guard_publish(), public.crm_ai_check_conversation_version()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_create_bot(uuid, uuid, text, text, jsonb, uuid),
  public.crm_ai_create_draft(uuid, uuid, uuid, uuid),
  public.crm_ai_publish_version(uuid, uuid, uuid, timestamptz, text, uuid, text, uuid),
  public.crm_ai_set_live_version(uuid, uuid, uuid, text, uuid),
  public.crm_ai_move_open_conversations(uuid, uuid, uuid),
  public.crm_ai_start_eval_run(uuid, uuid, uuid, uuid, text, jsonb, text[], numeric, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_ai_create_bot(uuid, uuid, text, text, jsonb, uuid),
  public.crm_ai_create_draft(uuid, uuid, uuid, uuid),
  public.crm_ai_publish_version(uuid, uuid, uuid, timestamptz, text, uuid, text, uuid),
  public.crm_ai_set_live_version(uuid, uuid, uuid, text, uuid),
  public.crm_ai_move_open_conversations(uuid, uuid, uuid),
  public.crm_ai_start_eval_run(uuid, uuid, uuid, uuid, text, jsonb, text[], numeric, uuid)
  TO service_role;
