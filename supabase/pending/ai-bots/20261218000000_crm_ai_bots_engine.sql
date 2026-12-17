-- AI Bots, Phase 2: message pipeline tables and functions.
--
-- PENDING: NOT APPROVED FOR THE SHARED DATABASE. Same rules as
-- 20261217000000_crm_ai_bots_foundation.sql (apply after it). Do not move into
-- supabase/migrations/ until the schema change is approved.
--
-- Additive only: new crm_ai_* tables, one sequence and functions. Nothing
-- existing is altered. Reverse with 20261218000000_crm_ai_bots_engine.rollback.sql.
-- RLS on, no policies, service_role only, like the other CRM tables.
--
-- Personal data: message bodies and booking names are stored here. Retention
-- is not yet decided (Phase 6 approval step).

-- One global, increasing sequence orders every message, so "is there a newer
-- inbound message?" is a single comparison.
CREATE SEQUENCE public.crm_ai_message_seq;

-- ---------------------------------------------------------------------------
-- Raw inbound events: dedupe key, claim lease, retry schedule
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_inbound_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  conversation_id uuid NOT NULL REFERENCES public.crm_ai_conversations(id),
  dedupe_key text NOT NULL UNIQUE CHECK (length(dedupe_key) BETWEEN 3 AND 200),
  seq bigint NOT NULL UNIQUE,
  body text NOT NULL CHECK (length(body) <= 4000),
  received_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'deferred', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_until timestamptz,
  lease_token uuid,
  process_after timestamptz,
  outcome text CHECK (outcome IS NULL OR length(outcome) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'processing' OR (lease_until IS NOT NULL AND lease_token IS NOT NULL))
);
CREATE INDEX crm_ai_inbound_events_due ON public.crm_ai_inbound_events (process_after NULLS FIRST, seq)
  WHERE status IN ('pending', 'deferred');
CREATE INDEX crm_ai_inbound_events_leased ON public.crm_ai_inbound_events (lease_until) WHERE status = 'processing';
CREATE INDEX crm_ai_inbound_events_conversation ON public.crm_ai_inbound_events (conversation_id, seq);

-- ---------------------------------------------------------------------------
-- Transcript: plain text only (history is rebuilt from it each turn)
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  conversation_id uuid NOT NULL REFERENCES public.crm_ai_conversations(id),
  seq bigint NOT NULL UNIQUE,
  author text NOT NULL CHECK (author IN ('contact', 'bot', 'staff')),
  body text NOT NULL CHECK (length(body) <= 4000),
  event_id uuid UNIQUE REFERENCES public.crm_ai_inbound_events(id),
  delivery_id uuid UNIQUE,
  model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((author = 'contact') = (event_id IS NOT NULL)),
  CHECK (author <> 'bot' OR delivery_id IS NOT NULL)
);
CREATE INDEX crm_ai_messages_conversation ON public.crm_ai_messages (conversation_id, seq);

-- ---------------------------------------------------------------------------
-- Deliveries: one per idempotency key, with a send checkpoint
--   prepared -> sending -> accepted | unknown | failed ; prepared/held -> dropped
--   "unknown" is reconciled with the channel, never resent blindly.
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  conversation_id uuid NOT NULL REFERENCES public.crm_ai_conversations(id),
  event_id uuid REFERENCES public.crm_ai_inbound_events(id),
  answers_seq bigint,
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 3 AND 200),
  kind text NOT NULL CHECK (kind IN ('reply', 'fallback', 'handoff_notice')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1600),
  state text NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared', 'held', 'sending', 'accepted', 'unknown', 'failed', 'dropped')),
  release_at timestamptz,
  reason text CHECK (reason IS NULL OR length(reason) <= 200),
  provider_ref text CHECK (provider_ref IS NULL OR length(provider_ref) <= 200),
  model text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (state <> 'held' OR release_at IS NOT NULL)
);
CREATE INDEX crm_ai_deliveries_held ON public.crm_ai_deliveries (release_at) WHERE state = 'held';
CREATE INDEX crm_ai_deliveries_unconfirmed ON public.crm_ai_deliveries (updated_at) WHERE state IN ('sending', 'unknown');
CREATE INDEX crm_ai_deliveries_conversation ON public.crm_ai_deliveries (conversation_id, created_at);

ALTER TABLE public.crm_ai_messages
  ADD CONSTRAINT crm_ai_messages_delivery_fk FOREIGN KEY (delivery_id) REFERENCES public.crm_ai_deliveries(id);

-- ---------------------------------------------------------------------------
-- Tool calls: idempotency and audit (inputs are redacted by the app)
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_tool_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  conversation_id uuid NOT NULL REFERENCES public.crm_ai_conversations(id),
  event_id uuid REFERENCES public.crm_ai_inbound_events(id),
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 3 AND 200),
  tool text NOT NULL CHECK (tool ~ '^[a-z_]{3,60}$'),
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  side_effect boolean NOT NULL,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'succeeded', 'failed')),
  result text CHECK (result IS NULL OR length(result) <= 8000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_ai_tool_calls_conversation ON public.crm_ai_tool_calls (conversation_id, created_at);

-- ---------------------------------------------------------------------------
-- Opt-outs for AI Bots channels. SMS (Phase 6) also honours crm_threads.hold.
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  conversation_id uuid NOT NULL REFERENCES public.crm_ai_conversations(id),
  suppression_key text NOT NULL UNIQUE CHECK (length(suppression_key) BETWEEN 3 AND 200),
  source text NOT NULL CHECK (source IN ('keyword', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Mock calendar (Phase 2 only; replaced by the native lead calendars in Phase 5)
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_mock_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  conversation_id uuid NOT NULL REFERENCES public.crm_ai_conversations(id),
  request_key text NOT NULL UNIQUE CHECK (length(request_key) BETWEEN 3 AND 200),
  slot_id text NOT NULL CHECK (slot_id ~ '^slot_\d{4}-\d{2}-\d{2}_\d{4}$'),
  session_type text NOT NULL CHECK (length(session_type) BETWEEN 1 AND 60),
  attendee_name text NOT NULL CHECK (length(attendee_name) BETWEEN 1 AND 80),
  starts_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One confirmed booking per slot, enforced by the database.
CREATE UNIQUE INDEX crm_ai_mock_bookings_slot ON public.crm_ai_mock_bookings (location_id, slot_id) WHERE status = 'confirmed';
CREATE INDEX crm_ai_mock_bookings_conversation ON public.crm_ai_mock_bookings (conversation_id);

-- ---------------------------------------------------------------------------
-- Scope: every row matches its conversation's tenant and location
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.crm_ai_check_conversation_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM crm_ai_conversations c
    WHERE c.id = NEW.conversation_id AND c.tenant_id = NEW.tenant_id AND c.location_id = NEW.location_id
  ) THEN
    RAISE EXCEPTION '% row scope does not match its conversation', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER crm_ai_inbound_events_scope BEFORE INSERT OR UPDATE ON public.crm_ai_inbound_events
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_conversation_scope();
CREATE TRIGGER crm_ai_messages_scope BEFORE INSERT OR UPDATE ON public.crm_ai_messages
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_conversation_scope();
CREATE TRIGGER crm_ai_deliveries_scope BEFORE INSERT OR UPDATE ON public.crm_ai_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_conversation_scope();
CREATE TRIGGER crm_ai_tool_calls_scope BEFORE INSERT OR UPDATE ON public.crm_ai_tool_calls
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_conversation_scope();
CREATE TRIGGER crm_ai_suppressions_scope BEFORE INSERT OR UPDATE ON public.crm_ai_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_conversation_scope();
CREATE TRIGGER crm_ai_mock_bookings_scope BEFORE INSERT OR UPDATE ON public.crm_ai_mock_bookings
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_check_conversation_scope();

CREATE TRIGGER crm_ai_inbound_events_updated_at BEFORE UPDATE ON public.crm_ai_inbound_events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_messages_updated_at BEFORE UPDATE ON public.crm_ai_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_deliveries_updated_at BEFORE UPDATE ON public.crm_ai_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_tool_calls_updated_at BEFORE UPDATE ON public.crm_ai_tool_calls
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_suppressions_updated_at BEFORE UPDATE ON public.crm_ai_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER crm_ai_mock_bookings_updated_at BEFORE UPDATE ON public.crm_ai_mock_bookings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Functions (SECURITY DEFINER, service_role only)
-- ---------------------------------------------------------------------------

-- Store an inbound message once per dedupe key, with its transcript row.
CREATE FUNCTION public.crm_ai_accept_inbound(p_conversation uuid, p_dedupe_key text, p_body text, p_received_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c crm_ai_conversations%ROWTYPE;
  e crm_ai_inbound_events%ROWTYPE;
  v_seq bigint;
BEGIN
  SELECT * INTO c FROM crm_ai_conversations WHERE id = p_conversation;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AI conversation not found';
  END IF;
  SELECT * INTO e FROM crm_ai_inbound_events WHERE dedupe_key = p_dedupe_key;
  IF FOUND THEN
    RETURN jsonb_build_object('event', to_jsonb(e), 'duplicate', true);
  END IF;
  v_seq := nextval('crm_ai_message_seq');
  INSERT INTO crm_ai_inbound_events (tenant_id, location_id, conversation_id, dedupe_key, seq, body, received_at)
  VALUES (c.tenant_id, c.location_id, c.id, p_dedupe_key, v_seq, p_body, p_received_at)
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING * INTO e;
  IF NOT FOUND THEN
    -- A concurrent call inserted it first.
    SELECT * INTO e FROM crm_ai_inbound_events WHERE dedupe_key = p_dedupe_key;
    RETURN jsonb_build_object('event', to_jsonb(e), 'duplicate', true);
  END IF;
  INSERT INTO crm_ai_messages (tenant_id, location_id, conversation_id, seq, author, body, event_id, created_at)
  VALUES (c.tenant_id, c.location_id, c.id, v_seq, 'contact', p_body, e.id, p_received_at);
  UPDATE crm_ai_conversations SET last_inbound_at = greatest(coalesce(last_inbound_at, p_received_at), p_received_at) WHERE id = c.id;
  RETURN jsonb_build_object('event', to_jsonb(e), 'duplicate', false);
END;
$$;

-- Claim one event if it is due, or if its lease has expired.
CREATE FUNCTION public.crm_ai_claim_event(p_event uuid, p_lease_seconds integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  e crm_ai_inbound_events%ROWTYPE;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 10 AND 3600 THEN
    RAISE EXCEPTION 'Lease must be between 10 and 3600 seconds';
  END IF;
  UPDATE crm_ai_inbound_events
  SET status = 'processing', attempts = attempts + 1, lease_token = gen_random_uuid(),
      lease_until = now() + make_interval(secs => p_lease_seconds)
  WHERE id = p_event
    AND ((status IN ('pending', 'deferred') AND (process_after IS NULL OR process_after <= now()))
      OR (status = 'processing' AND lease_until <= now()))
  RETURNING * INTO e;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN to_jsonb(e);
END;
$$;

-- Claim due and expired events for the sweeper, skipping rows other workers hold.
CREATE FUNCTION public.crm_ai_claim_due_events(p_limit integer, p_lease_seconds integer)
RETURNS SETOF jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 10 AND 3600 THEN
    RAISE EXCEPTION 'Lease must be between 10 and 3600 seconds';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT id FROM crm_ai_inbound_events
    WHERE (status IN ('pending', 'deferred') AND (process_after IS NULL OR process_after <= now()))
       OR (status = 'processing' AND lease_until <= now())
    ORDER BY seq
    LIMIT greatest(1, least(coalesce(p_limit, 25), 100))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE crm_ai_inbound_events e
  SET status = 'processing', attempts = e.attempts + 1, lease_token = gen_random_uuid(),
      lease_until = now() + make_interval(secs => p_lease_seconds)
  FROM due WHERE e.id = due.id
  RETURNING to_jsonb(e.*);
END;
$$;

-- Finish an event; ignored unless the caller still holds the live claim.
CREATE FUNCTION public.crm_ai_finish_event(p_event uuid, p_token uuid, p_status text, p_outcome text, p_process_after timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_status NOT IN ('pending', 'deferred', 'done', 'failed') THEN
    RAISE EXCEPTION 'Invalid event status %', p_status;
  END IF;
  UPDATE crm_ai_inbound_events
  SET status = p_status, outcome = left(p_outcome, 200), process_after = p_process_after,
      lease_until = NULL, lease_token = NULL
  WHERE id = p_event AND status = 'processing' AND lease_token = p_token;
  RETURN FOUND;
END;
$$;

-- Insert a delivery, or return the existing one with the same key unchanged.
CREATE FUNCTION public.crm_ai_create_delivery(p_conversation uuid, p_event uuid, p_answers_seq bigint, p_key text, p_kind text, p_body text, p_model text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c crm_ai_conversations%ROWTYPE;
  d crm_ai_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO c FROM crm_ai_conversations WHERE id = p_conversation;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AI conversation not found';
  END IF;
  INSERT INTO crm_ai_deliveries (tenant_id, location_id, conversation_id, event_id, answers_seq, idempotency_key, kind, body, model)
  VALUES (c.tenant_id, c.location_id, c.id, p_event, p_answers_seq, p_key, p_kind, p_body, p_model)
  ON CONFLICT (idempotency_key) DO NOTHING;
  SELECT * INTO d FROM crm_ai_deliveries WHERE idempotency_key = p_key;
  RETURN to_jsonb(d);
END;
$$;

-- Compare-and-set a delivery's state. Patch keys present are applied:
-- release_at, reason, provider_ref, count_attempt.
CREATE FUNCTION public.crm_ai_transition_delivery(p_delivery uuid, p_from text[], p_to text, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  d crm_ai_deliveries%ROWTYPE;
  p jsonb := coalesce(p_patch, '{}'::jsonb);
BEGIN
  UPDATE crm_ai_deliveries
  SET state = p_to,
      release_at = CASE WHEN p ? 'release_at' THEN (p->>'release_at')::timestamptz ELSE release_at END,
      reason = CASE WHEN p ? 'reason' THEN left(p->>'reason', 200) ELSE reason END,
      provider_ref = CASE WHEN p ? 'provider_ref' THEN left(p->>'provider_ref', 200) ELSE provider_ref END,
      attempts = attempts + CASE WHEN coalesce((p->>'count_attempt')::boolean, false) THEN 1 ELSE 0 END
  WHERE id = p_delivery AND state = ANY (p_from)
  RETURNING * INTO d;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN to_jsonb(d);
END;
$$;

-- Add an accepted delivery to the transcript, once.
CREATE FUNCTION public.crm_ai_append_outbound(p_delivery uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  d crm_ai_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO d FROM crm_ai_deliveries WHERE id = p_delivery;
  IF NOT FOUND OR d.state <> 'accepted' THEN
    RETURN false;
  END IF;
  INSERT INTO crm_ai_messages (tenant_id, location_id, conversation_id, seq, author, body, delivery_id, model)
  VALUES (d.tenant_id, d.location_id, d.conversation_id, nextval('crm_ai_message_seq'), 'bot', d.body, d.id, d.model)
  ON CONFLICT (delivery_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE crm_ai_conversations SET turn_count = turn_count + 1 WHERE id = d.conversation_id;
  RETURN true;
END;
$$;

-- ---------------------------------------------------------------------------
-- Access: service_role only
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_ai_inbound_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_tool_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_ai_mock_bookings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_ai_inbound_events, public.crm_ai_messages, public.crm_ai_deliveries,
  public.crm_ai_tool_calls, public.crm_ai_suppressions, public.crm_ai_mock_bookings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.crm_ai_message_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.crm_ai_inbound_events, public.crm_ai_messages, public.crm_ai_deliveries,
  public.crm_ai_tool_calls, public.crm_ai_suppressions, public.crm_ai_mock_bookings TO service_role;
GRANT USAGE ON SEQUENCE public.crm_ai_message_seq TO service_role;

REVOKE ALL ON FUNCTION public.crm_ai_check_conversation_scope() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_accept_inbound(uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_claim_event(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_claim_due_events(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_finish_event(uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_create_delivery(uuid, uuid, bigint, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_transition_delivery(uuid, text[], text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_ai_append_outbound(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_ai_accept_inbound(uuid, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_ai_claim_event(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_ai_claim_due_events(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_ai_finish_event(uuid, uuid, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_ai_create_delivery(uuid, uuid, bigint, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_ai_transition_delivery(uuid, text[], text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_ai_append_outbound(uuid) TO service_role;
