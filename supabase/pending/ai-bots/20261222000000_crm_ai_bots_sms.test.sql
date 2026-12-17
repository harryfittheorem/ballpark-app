-- Rehearsal assertions for 20261222000000_crm_ai_bots_sms.sql. Runs after the
-- other test files (reuses pg_temp helpers and ai_fx), inside the rehearsal
-- transaction that always rolls back. Nothing is sent: no code here calls
-- Twilio. Parts that need an existing contact or a text-message channel at the
-- rehearsal location are skipped with a notice when there is none.

DO $$
DECLARE
  f record;
  r jsonb;
  v_bot uuid;
  v_version uuid;
  v_day uuid;
  v_month uuid;
  v_cap uuid;
  v_alert uuid;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor, (SELECT v FROM ai_fx WHERE k = 'bot') AS bot,
         (SELECT v FROM ai_fx WHERE k = 'cal') AS cal
  INTO f;

  -- Access: service role only.
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_sms_begin(text)', 'EXECUTE'), 'signed-in users cannot start a bot text');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_sms_inbound(uuid, text)', 'EXECUTE'), 'signed-in users cannot hand texts to the bot');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('anon', 'public.crm_ai_claim_spend_alert_emails(integer, integer)', 'EXECUTE'), 'anon cannot claim alert emails');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('service_role', 'public.crm_ai_spend_alert_recipients(uuid, uuid)', 'EXECUTE'), 'recipient emails are only read inside the claim');

  -- Unknown keys and messages: refused or skipped, nothing written.
  r := crm_ai_sms_begin('no-such-delivery');
  PERFORM pg_temp.ai_assert(r->>'reason' = 'delivery_not_found' AND NOT (r->>'retryable')::boolean, 'begin refuses an unknown delivery');
  PERFORM pg_temp.ai_assert(crm_ai_sms_attempt('no-such-delivery') = '{"found":false}'::jsonb, 'no attempt for an unknown delivery');
  PERFORM pg_temp.ai_assert(crm_ai_sms_finish('no-such-delivery', 'accepted', NULL, NULL) = '{"recorded":false}'::jsonb, 'finish ignores an unknown delivery');
  PERFORM pg_temp.ai_expect_error_like($q$SELECT crm_ai_sms_finish('x', 'sent', NULL, NULL)$q$, '%Invalid provider result%', 'finish rejects an unknown status');
  r := crm_ai_sms_inbound(f.loc, 'SM' || repeat('0', 32));
  PERFORM pg_temp.ai_assert(r->>'skipped' = 'not_received', 'an unknown inbound text is skipped');

  -- The gate reports staff replies.
  PERFORM pg_temp.ai_assert(crm_ai_contact_gate(gen_random_uuid(), NULL) ? 'staff_replied_at', 'gate includes staff_replied_at');

  -- Spending limit: the rehearsal bot is on and has a daily and a monthly limit.
  PERFORM pg_temp.ai_assert((SELECT status FROM crm_ai_bots WHERE id = f.bot) = 'active', 'rehearsal bot is on');
  SELECT id INTO v_day FROM crm_ai_spend_caps WHERE bot_id = f.bot AND scope = 'bot' AND period = 'day' AND active;
  SELECT id INTO v_month FROM crm_ai_spend_caps WHERE bot_id = f.bot AND scope = 'bot' AND period = 'month' AND active;
  PERFORM pg_temp.ai_assert(v_day IS NOT NULL AND v_month IS NOT NULL, 'rehearsal bot has both limits');
  UPDATE crm_ai_spend_caps SET active = false WHERE id = v_month;
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_spend_caps SET active = false WHERE id = %L', v_day),
    '%needs its own daily or monthly spending limit%', 'removing the last limit of an active bot');
  PERFORM pg_temp.ai_expect_error_like(format('DELETE FROM crm_ai_spend_caps WHERE id = %L', v_day),
    '%needs its own daily or monthly spending limit%', 'deleting the last limit of an active bot');
  UPDATE crm_ai_spend_caps SET active = true WHERE id = v_month;

  -- A bot without its own limit cannot be turned on (checked before the one-bot rule).
  r := crm_ai_create_bot(f.tenant, f.loc, 'No limit rehearsal bot', NULL,
    jsonb_build_object('stop_on_booking', jsonb_build_object('calendar_ids', jsonb_build_array(f.cal))), f.actor);
  v_bot := (r->>'bot_id')::uuid;
  v_version := (r->>'version_id')::uuid;
  UPDATE crm_ai_bot_versions SET status = 'published', published_at = now(), published_by = f.actor,
    content_hash = repeat('e', 64), publish_override_reason = 'Rehearsal override' WHERE id = v_version;
  UPDATE crm_ai_bots SET live_version_id = v_version WHERE id = v_bot;
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_bots SET status = %L WHERE id = %L', 'active', v_bot),
    '%needs its own daily or monthly spending limit%', 'turning on without a spending limit');
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_bots SET real_texts = true WHERE id = %L', v_bot),
    '%Turn the bot on%', 'real texts on a bot that is off');

  -- Real texts need live texting at the location.
  IF NOT EXISTS (SELECT 1 FROM crm_messaging_channels WHERE location_id = f.loc AND channel = 'sms' AND mode = 'live') THEN
    PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_bots SET real_texts = true WHERE id = %L', f.bot),
      '%live text messaging%', 'real texts without live texting');
  END IF;
  IF EXISTS (SELECT 1 FROM crm_messaging_channels WHERE location_id = f.loc AND channel = 'sms') THEN
    UPDATE crm_messaging_channels SET mode = 'live' WHERE location_id = f.loc AND channel = 'sms';
    UPDATE crm_ai_bots SET real_texts = true WHERE id = f.bot;
    PERFORM pg_temp.ai_assert((SELECT real_texts FROM crm_ai_bots WHERE id = f.bot), 'real texts on');
    UPDATE crm_ai_bots SET status = 'paused' WHERE id = f.bot;
    PERFORM pg_temp.ai_assert(NOT (SELECT real_texts FROM crm_ai_bots WHERE id = f.bot), 'pausing turns real texts off');
    UPDATE crm_ai_bots SET status = 'active' WHERE id = f.bot;
    PERFORM pg_temp.ai_assert(NOT (SELECT real_texts FROM crm_ai_bots WHERE id = f.bot), 'turning on again does not turn real texts back on');
  ELSE
    RAISE NOTICE 'skipped: no text-message channel at the rehearsal location for the real-texts switch';
  END IF;

  -- Alert emails: new alerts wait to be emailed; claimed once; retried at most three times.
  SELECT id INTO v_cap FROM crm_ai_spend_caps WHERE bot_id = f.bot AND scope = 'bot' AND period = 'month';
  PERFORM crm_ai_note_spend_alert(v_cap, 'warning');
  SELECT id INTO v_alert FROM crm_ai_spend_alerts WHERE cap_id = v_cap AND kind = 'warning' ORDER BY created_at DESC LIMIT 1;
  PERFORM pg_temp.ai_assert((SELECT email_state FROM crm_ai_spend_alerts WHERE id = v_alert) = 'pending', 'a new alert waits to be emailed');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM crm_ai_claim_spend_alert_emails(50, 60) x WHERE (x->>'id')::uuid = v_alert
    AND jsonb_typeof(x->'recipients') = 'array'), 'the alert is claimed with its recipients');
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM crm_ai_claim_spend_alert_emails(50, 60) x WHERE (x->>'id')::uuid = v_alert),
    'a claimed alert is not claimed twice');
  PERFORM crm_ai_finish_spend_alert_email(v_alert, 'retry');
  PERFORM pg_temp.ai_assert((SELECT email_state FROM crm_ai_spend_alerts WHERE id = v_alert) = 'pending', 'a failed email is retried');
  PERFORM crm_ai_claim_spend_alert_emails(50, 60);
  PERFORM crm_ai_finish_spend_alert_email(v_alert, 'sent');
  PERFORM pg_temp.ai_assert((SELECT email_state = 'sent' AND emailed_at IS NOT NULL FROM crm_ai_spend_alerts WHERE id = v_alert), 'sent once');
  PERFORM crm_ai_finish_spend_alert_email(v_alert, 'retry');
  PERFORM pg_temp.ai_assert((SELECT email_state FROM crm_ai_spend_alerts WHERE id = v_alert) = 'sent', 'a sent alert stays sent');
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM crm_ai_spend_alerts WHERE scope = 'eval_run' AND email_state IN ('pending', 'sending', 'sent')),
    'check-run alerts are never emailed');
END;
$$;

-- Sending to a real contact: only where the rehearsal location has a contact.
DO $$
DECLARE
  f record;
  v_thread uuid;
  v_conv uuid;
  v_event uuid;
  v_delivery uuid;
  r jsonb;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'bot') AS bot
  INTO f;
  SELECT id INTO v_thread FROM crm_threads
  WHERE location_id = f.loc AND tenant_id = f.tenant
    AND id NOT IN (SELECT thread_id FROM crm_ai_conversations WHERE channel = 'sms' AND state <> 'closed' AND thread_id IS NOT NULL)
  ORDER BY id LIMIT 1;
  IF v_thread IS NULL THEN
    RAISE NOTICE 'skipped: no crm_threads row at the rehearsal location for the send checks';
    RETURN;
  END IF;

  INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel, thread_id)
  SELECT f.tenant, f.loc, b.id, b.live_version_id, 'sms', v_thread FROM crm_ai_bots b WHERE b.id = f.bot
  RETURNING id INTO v_conv;
  r := crm_ai_accept_inbound(v_conv, 'sms:rehearsal-inbound', 'Do you have lessons this week?', now());
  v_event := (r->'event'->>'id')::uuid;
  r := crm_ai_create_delivery(v_conv, v_event, (r->'event'->>'seq')::bigint, 'rehearsal-sms-reply', 'reply', 'Yes, we do.', NULL);
  v_delivery := (r->>'id')::uuid;

  -- Not yet at the send checkpoint: refused.
  r := crm_ai_sms_begin('rehearsal-sms-reply');
  PERFORM pg_temp.ai_assert(r->>'reason' = 'not_sending', 'begin needs the send checkpoint');
  PERFORM crm_ai_transition_delivery(v_delivery, ARRAY['prepared'], 'sending', '{}'::jsonb);

  -- Real texts off (the earlier block leaves them off): refused, nothing written.
  r := crm_ai_sms_begin('rehearsal-sms-reply');
  PERFORM pg_temp.ai_assert(r->>'reason' = 'real_texts_off' AND NOT (r->>'retryable')::boolean, 'no real texts while the switch is off');
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM crm_messaging_attempts WHERE id = v_delivery), 'a refused begin writes nothing');

  IF NOT EXISTS (SELECT 1 FROM crm_messaging_channels WHERE location_id = f.loc AND channel = 'sms') THEN
    RAISE NOTICE 'skipped: no text-message channel at the rehearsal location for the begin/finish checks';
    RETURN;
  END IF;
  UPDATE crm_messaging_channels SET mode = 'live' WHERE location_id = f.loc AND channel = 'sms';
  UPDATE crm_ai_bots SET real_texts = true WHERE id = f.bot;

  -- A reply to a text older than 24 hours is refused.
  UPDATE crm_ai_inbound_events SET received_at = now() - interval '25 hours' WHERE id = v_event;
  r := crm_ai_sms_begin('rehearsal-sms-reply');
  PERFORM pg_temp.ai_assert(r->>'reason' = 'reply_window_expired', 'replies only within 24 hours of their text');
  UPDATE crm_ai_inbound_events SET received_at = now() WHERE id = v_event;

  r := crm_ai_sms_begin('rehearsal-sms-reply');
  IF NOT (r->>'ok')::boolean THEN
    -- The existing send policy refused (for example the rehearsal connection is not current, or the contact is on STOP).
    RAISE NOTICE 'skipped: the existing send policy refused the rehearsal contact (%)', r->>'reason';
    RETURN;
  END IF;
  PERFORM pg_temp.ai_assert((SELECT actor_id = f.bot AND status = 'attempting' AND body = 'Yes, we do.' FROM crm_messaging_attempts WHERE id = v_delivery),
    'the bot text is an outbound record with the bot as its actor');
  PERFORM pg_temp.ai_assert((SELECT data->'events'->-1->>'author' FROM crm_threads WHERE id = v_thread) = 'ai bot', 'the timeline shows the bot text');
  PERFORM pg_temp.ai_assert(crm_ai_sms_begin('rehearsal-sms-reply') = '{"ok":false,"existing":"in_flight"}'::jsonb, 'a second begin never sends twice');
  PERFORM pg_temp.ai_assert((crm_ai_contact_gate(v_thread, NULL)->>'staff_replied_at') IS NULL
    OR (crm_ai_contact_gate(v_thread, NULL)->>'staff_replied_at')::timestamptz < (SELECT attempted_at FROM crm_messaging_attempts WHERE id = v_delivery),
    'a bot text is not a staff reply');

  PERFORM crm_ai_sms_finish('rehearsal-sms-reply', 'accepted', 'SM' || repeat('a', 32), NULL);
  PERFORM pg_temp.ai_assert((SELECT status FROM crm_messaging_attempts WHERE id = v_delivery) = 'accepted', 'finish records Twilio''s answer');
  r := crm_ai_sms_begin('rehearsal-sms-reply');
  PERFORM pg_temp.ai_assert(r->>'existing' = 'accepted' AND r->>'provider_id' = 'SM' || repeat('a', 32), 'an accepted text is reported, not resent');
  PERFORM pg_temp.ai_assert(crm_ai_sms_finish('rehearsal-sms-reply', 'failed', NULL, '21610') = '{"preserved":true}'::jsonb, 'a settled result is not overwritten');
END;
$$;
