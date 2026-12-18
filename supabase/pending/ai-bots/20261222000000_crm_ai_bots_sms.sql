-- AI Bots, Phase 6 Stop A: replies to known contacts on real text messages.
--
-- PENDING: NOT APPROVED FOR THE SHARED DATABASE. Apply after
-- 20261221000000_crm_ai_bots_contacts.sql, only on staging until the rehearsal
-- passes and the production owner signs off. Never move it into
-- supabase/migrations/ (that folder auto-pushes to production).
--
-- Additive: new columns on crm_ai_bots and crm_ai_spend_alerts, new crm_ai_*
-- functions and triggers. It replaces two functions from the pending contacts
-- file (go-live guard, contact gate); the rollback restores them. Nothing in
-- the existing messaging schema is changed: bot texts are written to
-- crm_messaging_attempts through the same records staff texts use, with the
-- bot's id as the actor, so delivery updates, replies and the inbox work as
-- they do today. Reverse with 20261222000000_crm_ai_bots_sms.rollback.sql.
--
-- Error codes for the portal: AIB02 needs a spending limit, AIB03 real texts
-- need the bot on, AIB04 real texts need live texting at the location.

-- ---------------------------------------------------------------------------
-- Real-texts switch (per bot, off by default)
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_ai_bots
  ADD COLUMN real_texts boolean NOT NULL DEFAULT false,
  ADD COLUMN real_texts_at timestamptz,
  ADD COLUMN real_texts_by uuid;

-- The go-live guard from the contacts file, plus: turning on needs the bot's
-- own daily or monthly spending limit; real texts need the bot on, that limit
-- and live texting at the location; leaving "active" turns real texts off.
CREATE OR REPLACE FUNCTION public.crm_ai_guard_bot_active()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids jsonb;
  v_turning_on boolean := true;
  v_real_on boolean := NEW.real_texts;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_turning_on := OLD.status IS DISTINCT FROM 'active';
    v_real_on := NEW.real_texts AND NOT OLD.real_texts;
  END IF;
  IF NEW.status <> 'active' THEN
    IF v_real_on THEN
      RAISE EXCEPTION 'Turn the bot on before it can reply to real texts' USING ERRCODE = 'AIB03';
    END IF;
    NEW.real_texts := false;
    RETURN NEW;
  END IF;
  IF NEW.live_version_id IS NOT NULL THEN
    SELECT v.settings->'stop_on_booking'->'calendar_ids' INTO v_ids FROM crm_ai_bot_versions v WHERE v.id = NEW.live_version_id;
    IF NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_ids) = 'array' THEN v_ids ELSE '[]'::jsonb END) AS w(id)
      JOIN crm_lead_calendars c ON c.id::text = w.id AND c.location_id = NEW.location_id AND c.tenant_id = NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'An active AI bot needs a watched calendar at its location' USING ERRCODE = 'AIB01';
    END IF;
  END IF;
  IF (v_turning_on OR v_real_on) AND NOT EXISTS (
    SELECT 1 FROM crm_ai_spend_caps
    WHERE bot_id = NEW.id AND scope = 'bot' AND active AND period IN ('day', 'month')
  ) THEN
    RAISE EXCEPTION 'An active AI bot needs its own daily or monthly spending limit' USING ERRCODE = 'AIB02';
  END IF;
  IF v_real_on AND NOT EXISTS (
    SELECT 1 FROM crm_messaging_channels WHERE location_id = NEW.location_id AND channel = 'sms' AND mode = 'live'
  ) THEN
    RAISE EXCEPTION 'Real texts need live text messaging at the location' USING ERRCODE = 'AIB04';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER crm_ai_bots_go_live ON public.crm_ai_bots;
CREATE TRIGGER crm_ai_bots_go_live BEFORE INSERT OR UPDATE OF status, live_version_id, location_id, real_texts ON public.crm_ai_bots
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_guard_bot_active();

-- An active bot keeps at least one of its own daily or monthly limits.
CREATE FUNCTION public.crm_ai_guard_last_bot_cap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.scope <> 'bot' OR NOT OLD.active OR OLD.period NOT IN ('day', 'month') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.active AND NEW.period IN ('day', 'month') AND NEW.bot_id = OLD.bot_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM crm_ai_bots WHERE id = OLD.bot_id AND status = 'active')
     AND NOT EXISTS (
       SELECT 1 FROM crm_ai_spend_caps
       WHERE bot_id = OLD.bot_id AND scope = 'bot' AND active AND period IN ('day', 'month') AND id <> OLD.id
     ) THEN
    RAISE EXCEPTION 'An active AI bot needs its own daily or monthly spending limit; pause it first' USING ERRCODE = 'AIB02';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER crm_ai_spend_caps_keep_bot_limit BEFORE UPDATE OR DELETE ON public.crm_ai_spend_caps
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_guard_last_bot_cap();

-- ---------------------------------------------------------------------------
-- Contact gate: a team member's message after the last Enable pauses the bot.
-- Same as the contacts file, plus staff_replied_at. Bot texts (actor = a bot
-- id), workflow and bulk sends, inbound texts and texts that never went out
-- do not count.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_ai_contact_gate(p_thread uuid, p_calendar_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'thread_id', p_thread,
    'enabled', coalesce(c.enabled, false),
    'enabled_at', c.enabled_at,
    'enabled_by', c.enabled_by,
    'disabled_at', c.disabled_at,
    'disabled_by', c.disabled_by,
    'dnd', coalesce((SELECT coalesce(th.data->>'hold', '') = 'STOP' FROM crm_threads th WHERE th.id = p_thread), true),
    'staff_replied_at', (
      SELECT max(coalesce(ma.attempted_at, ma.created_at))
      FROM crm_messaging_attempts ma
      WHERE ma.thread_id = p_thread
        AND ma.status IN ('attempting', 'accepted', 'delivered', 'unknown')
        AND ma.workflow_id IS NULL AND ma.bulk_batch_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM crm_ai_bots b WHERE b.id = ma.actor_id)
    ),
    'bookings', coalesce((
      SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC)
      FROM (
        SELECT jsonb_build_object('appointment_id', a.id, 'calendar_id', a.calendar_id,
          'calendar_name', cal.data->>'name', 'created_at', b.created_at, 'status', b.status) AS x
        FROM crm_lead_appointments a
        JOIN bookings b ON b.id = a.booking_id
        JOIN crm_lead_calendars cal ON cal.id = a.calendar_id
        WHERE a.thread_id = p_thread AND a.calendar_id = ANY (coalesce(p_calendar_ids, '{}'::uuid[]))
        ORDER BY b.created_at DESC
        LIMIT 20
      ) q
    ), '[]'::jsonb)
  )
  FROM (SELECT 1) one
  LEFT JOIN crm_ai_contact_controls c ON c.thread_id = p_thread;
$$;

-- ---------------------------------------------------------------------------
-- Inbound: a matched text (already stored by crm_messaging_receive) is handed
-- to the location's bot only when it is on with real texts and the contact is
-- Enabled. Otherwise nothing is stored for the bot.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.crm_ai_sms_inbound(p_location uuid, p_provider_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  a crm_messaging_attempts%ROWTYPE;
  bot crm_ai_bots%ROWTYPE;
  conv crm_ai_conversations%ROWTYPE;
BEGIN
  SELECT * INTO a FROM crm_messaging_attempts
  WHERE location_id = p_location AND channel = 'sms' AND provider_id = p_provider_id AND status = 'received'
  ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN '{"skipped":"not_received"}'::jsonb; END IF;

  SELECT * INTO bot FROM crm_ai_bots
  WHERE location_id = p_location AND status = 'active' AND real_texts AND live_version_id IS NOT NULL;
  IF NOT FOUND THEN RETURN '{"skipped":"no_bot"}'::jsonb; END IF;

  IF NOT EXISTS (SELECT 1 FROM crm_ai_contact_controls WHERE thread_id = a.thread_id AND enabled) THEN
    RETURN '{"skipped":"not_enabled"}'::jsonb;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm-ai-sms:' || a.thread_id::text, 0));
  SELECT * INTO conv FROM crm_ai_conversations
  WHERE thread_id = a.thread_id AND channel = 'sms' AND state <> 'closed' FOR UPDATE;
  IF FOUND AND conv.bot_id <> bot.id THEN
    UPDATE crm_ai_conversations SET state = 'closed', closed_at = now() WHERE id = conv.id;
    conv := NULL;
  END IF;
  IF conv.id IS NULL THEN
    INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel, thread_id)
    VALUES (bot.tenant_id, p_location, bot.id, bot.live_version_id, 'sms', a.thread_id)
    RETURNING * INTO conv;
  END IF;
  RETURN jsonb_build_object('conversation_id', conv.id, 'body', a.body, 'received_at', a.created_at);
END;
$$;

-- ---------------------------------------------------------------------------
-- Sending: begin / finish / read, one outbound record per delivery
-- (crm_messaging_attempts.id = crm_ai_deliveries.id).
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.crm_ai_sms_begin(p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  d crm_ai_deliveries%ROWTYPE;
  a crm_messaging_attempts%ROWTYPE;
  conv crm_ai_conversations%ROWTYPE;
  bot crm_ai_bots%ROWTYPE;
  ev crm_ai_inbound_events%ROWTYPE;
  c crm_messaging_channels%ROWTYPE;
  t crm_threads%ROWTYPE;
  v_reason text;
  refuse CONSTANT text := '{"ok":false,"retryable":false}';
BEGIN
  SELECT * INTO d FROM crm_ai_deliveries WHERE idempotency_key = p_key FOR UPDATE;
  IF NOT FOUND THEN RETURN refuse::jsonb || '{"reason":"delivery_not_found"}'; END IF;

  SELECT * INTO a FROM crm_messaging_attempts WHERE id = d.id;
  IF FOUND THEN
    IF a.status IN ('accepted', 'delivered') THEN
      RETURN jsonb_build_object('ok', false, 'existing', 'accepted', 'provider_id', a.provider_id);
    END IF;
    IF a.status IN ('queued', 'attempting', 'unknown') THEN RETURN '{"ok":false,"existing":"in_flight"}'::jsonb; END IF;
    RETURN refuse::jsonb || '{"reason":"already_failed"}';
  END IF;
  IF d.state <> 'sending' THEN RETURN refuse::jsonb || '{"reason":"not_sending"}'; END IF;

  SELECT * INTO conv FROM crm_ai_conversations WHERE id = d.conversation_id;
  IF conv.channel <> 'sms' OR conv.thread_id IS NULL THEN RETURN refuse::jsonb || '{"reason":"not_sms"}'; END IF;
  SELECT * INTO bot FROM crm_ai_bots WHERE id = conv.bot_id;
  IF bot.status <> 'active' OR NOT bot.real_texts THEN RETURN refuse::jsonb || '{"reason":"real_texts_off"}'; END IF;
  IF NOT EXISTS (SELECT 1 FROM crm_ai_spend_caps WHERE bot_id = bot.id AND scope = 'bot' AND active AND period IN ('day', 'month')) THEN
    RETURN refuse::jsonb || '{"reason":"no_spend_limit"}';
  END IF;

  -- Replying to their text: every bot text answers a text from the last 24 hours.
  IF d.event_id IS NULL THEN RETURN refuse::jsonb || '{"reason":"not_a_reply"}'; END IF;
  SELECT * INTO ev FROM crm_ai_inbound_events WHERE id = d.event_id;
  IF ev.received_at IS NULL OR ev.received_at < now() - interval '24 hours' THEN
    RETURN refuse::jsonb || '{"reason":"reply_window_expired"}';
  END IF;

  SELECT * INTO c FROM crm_messaging_channels WHERE location_id = conv.location_id AND channel = 'sms' FOR UPDATE;
  IF c.mode IS DISTINCT FROM 'live' THEN RETURN refuse::jsonb || '{"reason":"texting_not_live"}'; END IF;
  SELECT * INTO t FROM crm_threads WHERE id = conv.thread_id AND location_id = conv.location_id AND tenant_id = conv.tenant_id;
  -- The existing send policy: texting on, current connection, no uncertain send, not on STOP, has a phone.
  v_reason := crm_messaging_policy_reason(conv.location_id, 'sms', conv.thread_id, t.phone);
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_reason,
      'retryable', v_reason = 'Reconcile uncertain sends before sending another message');
  END IF;

  INSERT INTO crm_messaging_attempts (
    id, tenant_id, location_id, channel, generation, lifecycle_revision, thread_id, actor_id, mode, endpoint,
    fingerprint, body, sender, callback_url, status, attempted_at
  ) VALUES (
    d.id, conv.tenant_id, conv.location_id, 'sms', c.generation, c.revision, conv.thread_id, bot.id, c.mode, t.phone,
    md5('crm-ai-bot:' || d.id::text), d.body, c.sender, c.callback_url, 'attempting', now()
  ) RETURNING * INTO a;
  UPDATE crm_threads SET data = data || jsonb_build_object(
    'revision', coalesce((data->>'revision')::int, 0) + 1,
    'events', coalesce(data->'events', '[]') || (
      crm_event('sms outbound', 'ai bot', a.body, 'attempting; not delivered', false) || jsonb_build_object('attempt_id', a.id)
    )
  ) WHERE id = conv.thread_id AND location_id = conv.location_id;
  RETURN jsonb_build_object('ok', true, 'attempt_id', a.id, 'sender', a.sender, 'endpoint', a.endpoint,
    'body', a.body, 'callback_url', a.callback_url);
END;
$$;

CREATE FUNCTION public.crm_ai_sms_finish(p_key text, p_status text, p_provider_id text, p_error_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  a crm_messaging_attempts%ROWTYPE;
BEGIN
  IF p_status NOT IN ('accepted', 'failed', 'unknown') THEN RAISE EXCEPTION 'Invalid provider result'; END IF;
  SELECT m.* INTO a FROM crm_messaging_attempts m JOIN crm_ai_deliveries d ON d.id = m.id
  WHERE d.idempotency_key = p_key FOR UPDATE OF m;
  IF NOT FOUND THEN RETURN '{"recorded":false}'::jsonb; END IF;
  IF a.status NOT IN ('attempting', 'unknown') THEN RETURN '{"preserved":true}'::jsonb; END IF;
  UPDATE crm_messaging_attempts SET status = p_status, provider_id = coalesce(p_provider_id, provider_id) WHERE id = a.id;
  UPDATE crm_threads SET data = data || jsonb_build_object(
    'events', coalesce(data->'events', '[]') || crm_event('sms result', 'provider', 'Message status', p_status, false)
  ) WHERE id = a.thread_id AND location_id = a.location_id;
  -- Twilio 21610: the number has unsubscribed. Same effect as a STOP reply.
  IF p_status = 'failed' AND p_error_code = '21610' THEN
    UPDATE crm_threads SET data = data || jsonb_build_object(
      'hold', 'STOP', 'consent', false,
      'events', coalesce(data->'events', '[]') || crm_event('sms opt-out', 'provider',
        'Twilio reports this number has unsubscribed (replied STOP). The contact is now on DND.', 'received', false)
    ) WHERE id = a.thread_id AND location_id = a.location_id;
  END IF;
  RETURN '{"recorded":true}'::jsonb;
END;
$$;

CREATE FUNCTION public.crm_ai_sms_attempt(p_key text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((
    SELECT jsonb_build_object('found', true, 'status', m.status, 'attempt_id', m.id, 'sender', m.sender,
      'endpoint', m.endpoint, 'body', m.body, 'attempted_at', m.attempted_at, 'provider_id', m.provider_id)
    FROM crm_messaging_attempts m JOIN crm_ai_deliveries d ON d.id = m.id
    WHERE d.idempotency_key = p_key
  ), '{"found":false}'::jsonb);
$$;

-- ---------------------------------------------------------------------------
-- Spend alert emails: an outbox on crm_ai_spend_alerts. Alerts that exist
-- when this file is applied are marked "skipped", so nothing old is emailed.
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_ai_spend_alerts
  ADD COLUMN email_state text NOT NULL DEFAULT 'skipped' CHECK (email_state IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  ADD COLUMN email_attempts integer NOT NULL DEFAULT 0 CHECK (email_attempts >= 0),
  ADD COLUMN email_lease_until timestamptz,
  ADD COLUMN emailed_at timestamptz;
ALTER TABLE public.crm_ai_spend_alerts ALTER COLUMN email_state SET DEFAULT 'pending';
CREATE INDEX crm_ai_spend_alerts_email_due ON public.crm_ai_spend_alerts (created_at) WHERE email_state IN ('pending', 'sending');

-- Owners of the account, and for a bot's alert the admins granted its location.
CREATE FUNCTION public.crm_ai_spend_alert_recipients(p_tenant uuid, p_location uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(array_agg(DISTINCT lower(u.email)), '{}')
  FROM auth.users u
  JOIN public.tenants tn ON tn.slug = u.raw_user_meta_data->>'tenant_slug' AND tn.id = p_tenant
  WHERE u.email IS NOT NULL AND u.email <> ''
    AND (
      u.raw_user_meta_data->>'app_role' = 'owner'
      OR (u.raw_user_meta_data->>'app_role' = 'admin' AND p_location IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.staff_locations sl WHERE sl.user_id = u.id AND sl.location_id = p_location))
    );
$$;

-- Claim up to p_limit alerts to email (three tries each, two days at most).
CREATE FUNCTION public.crm_ai_claim_spend_alert_emails(p_limit integer, p_lease_seconds integer)
RETURNS SETOF jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE crm_ai_spend_alerts SET email_state = 'skipped'
  WHERE email_state = 'pending' AND (scope = 'eval_run' OR created_at < now() - interval '2 days');
  UPDATE crm_ai_spend_alerts SET email_state = 'failed', email_lease_until = NULL
  WHERE email_state = 'sending' AND email_lease_until < now() AND email_attempts >= 3;
  RETURN QUERY
  WITH picked AS (
    SELECT s.id FROM crm_ai_spend_alerts s
    WHERE (s.email_state = 'pending' OR (s.email_state = 'sending' AND s.email_lease_until < now()))
      AND s.email_attempts < 3
    ORDER BY s.created_at
    LIMIT greatest(1, least(p_limit, 50))
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE crm_ai_spend_alerts s
    SET email_state = 'sending', email_attempts = s.email_attempts + 1,
        email_lease_until = now() + make_interval(secs => greatest(30, least(p_lease_seconds, 900)))
    FROM picked WHERE s.id = picked.id
    RETURNING s.*
  )
  SELECT jsonb_build_object(
    'id', u.id, 'kind', u.kind, 'scope', u.scope, 'period', u.period, 'period_start', u.period_start,
    'limit_usd', u.limit_usd, 'spent_usd', u.spent_usd, 'attempt', u.email_attempts, 'on_cap', cap.on_cap,
    'bot_name', b.name, 'location_name', l.name,
    'recipients', to_jsonb(crm_ai_spend_alert_recipients(u.tenant_id, b.location_id))
  )
  FROM claimed u
  JOIN crm_ai_spend_caps cap ON cap.id = u.cap_id
  LEFT JOIN crm_ai_bots b ON b.id = u.bot_id
  LEFT JOIN locations l ON l.id = b.location_id;
END;
$$;

CREATE FUNCTION public.crm_ai_finish_spend_alert_email(p_alert uuid, p_result text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_result NOT IN ('sent', 'retry', 'skipped') THEN RAISE EXCEPTION 'Unknown email result'; END IF;
  UPDATE crm_ai_spend_alerts SET
    email_state = CASE WHEN p_result = 'sent' THEN 'sent' WHEN p_result = 'skipped' THEN 'skipped'
                       WHEN email_attempts >= 3 THEN 'failed' ELSE 'pending' END,
    emailed_at = CASE WHEN p_result = 'sent' THEN now() ELSE emailed_at END,
    email_lease_until = NULL
  WHERE id = p_alert AND email_state = 'sending';
END;
$$;

-- ---------------------------------------------------------------------------
-- Access: service role only (the portal checks staff roles first)
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.crm_ai_guard_last_bot_cap(),
  public.crm_ai_sms_inbound(uuid, text),
  public.crm_ai_sms_begin(text),
  public.crm_ai_sms_finish(text, text, text, text),
  public.crm_ai_sms_attempt(text),
  public.crm_ai_spend_alert_recipients(uuid, uuid),
  public.crm_ai_claim_spend_alert_emails(integer, integer),
  public.crm_ai_finish_spend_alert_email(uuid, text)
FROM PUBLIC, anon, authenticated;
-- Staff emails are read only inside the claim (SECURITY DEFINER), never directly.
REVOKE ALL ON FUNCTION public.crm_ai_spend_alert_recipients(uuid, uuid), public.crm_ai_guard_last_bot_cap() FROM service_role;
GRANT EXECUTE ON FUNCTION
  public.crm_ai_sms_inbound(uuid, text),
  public.crm_ai_sms_begin(text),
  public.crm_ai_sms_finish(text, text, text, text),
  public.crm_ai_sms_attempt(text),
  public.crm_ai_claim_spend_alert_emails(integer, integer),
  public.crm_ai_finish_spend_alert_email(uuid, text)
TO service_role;
