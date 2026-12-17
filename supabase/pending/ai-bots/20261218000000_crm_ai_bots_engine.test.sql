-- Rehearsal assertions for 20261218000000_crm_ai_bots_engine.sql. Runs after
-- the foundation test file (reuses its pg_temp helpers and ai_fx fixtures),
-- inside the rehearsal transaction that always rolls back.

DO $$
DECLARE
  f record;
  v_bot uuid := gen_random_uuid();
  v_ver uuid := gen_random_uuid();
  v_conv uuid := gen_random_uuid();
  r jsonb;
  r2 jsonb;
  v_event uuid;
  v_token uuid;
  v_delivery uuid;
  v_seq bigint;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor, (SELECT v FROM ai_fx WHERE k = 'other_loc') AS other_loc
  INTO f;
  INSERT INTO crm_ai_bots (id, tenant_id, location_id, name, created_by) VALUES (v_bot, f.tenant, f.loc, 'Engine rehearsal bot', f.actor);
  INSERT INTO crm_ai_bot_versions (id, tenant_id, bot_id, version, settings, created_by) VALUES (v_ver, f.tenant, v_bot, 1, '{}', f.actor);
  INSERT INTO crm_ai_conversations (id, tenant_id, location_id, bot_id, bot_version_id, channel, test_actor_id)
  VALUES (v_conv, f.tenant, f.loc, v_bot, v_ver, 'test', f.actor);

  -- Accept: one event and one transcript row per dedupe key.
  r := crm_ai_accept_inbound(v_conv, 'test:rehearsal-1', 'Hello', now());
  PERFORM pg_temp.ai_assert((r->>'duplicate')::boolean = false, 'first accept is new');
  v_event := (r->'event'->>'id')::uuid;
  v_seq := (r->'event'->>'seq')::bigint;
  r2 := crm_ai_accept_inbound(v_conv, 'test:rehearsal-1', 'Hello', now());
  PERFORM pg_temp.ai_assert((r2->>'duplicate')::boolean AND (r2->'event'->>'id')::uuid = v_event, 'replayed accept returns the same event');
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_messages WHERE conversation_id = v_conv) = 1, 'one transcript row');
  PERFORM pg_temp.ai_assert((SELECT last_inbound_at IS NOT NULL FROM crm_ai_conversations WHERE id = v_conv), 'conversation last inbound set');

  -- Claim: one live claim, token-guarded finish.
  r := crm_ai_claim_event(v_event, 60);
  PERFORM pg_temp.ai_assert(r IS NOT NULL AND (r->>'attempts')::int = 1, 'first claim');
  v_token := (r->>'lease_token')::uuid;
  PERFORM pg_temp.ai_assert(crm_ai_claim_event(v_event, 60) IS NULL, 'second claim refused while leased');
  PERFORM pg_temp.ai_assert(NOT crm_ai_finish_event(v_event, gen_random_uuid(), 'done', 'x', NULL), 'finish with a stale token is ignored');
  PERFORM pg_temp.ai_assert(crm_ai_finish_event(v_event, v_token, 'deferred', 'quiet_hours', now() + interval '1 hour'), 'finish with the live token');
  PERFORM pg_temp.ai_assert(crm_ai_claim_event(v_event, 60) IS NULL, 'deferred event not due yet');
  UPDATE crm_ai_inbound_events SET process_after = now() - interval '1 second' WHERE id = v_event;
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_claim_due_events(10, 60) x WHERE (x->>'id')::uuid = v_event) = 1, 'sweeper claims the due event');
  UPDATE crm_ai_inbound_events SET lease_until = now() - interval '1 second' WHERE id = v_event;
  r := crm_ai_claim_event(v_event, 60);
  PERFORM pg_temp.ai_assert(r IS NOT NULL AND (r->>'attempts')::int = 3, 'expired lease can be reclaimed');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_claim_event(%L, 5)', v_event), 'lease below 10 seconds');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_finish_event(%L, %L, %L, %L, NULL)', v_event, (r->>'lease_token'), 'processing', 'x'), 'finish into processing');

  -- Newer inbound gets a higher seq.
  r2 := crm_ai_accept_inbound(v_conv, 'test:rehearsal-2', 'Also this', now());
  PERFORM pg_temp.ai_assert((r2->'event'->>'seq')::bigint > v_seq, 'seq increases');

  -- Deliveries: one per key, compare-and-set transitions, transcript once.
  r := crm_ai_create_delivery(v_conv, v_event, v_seq, 'reply:' || v_event, 'reply', 'Hi there', 'claude-haiku-5-5');
  v_delivery := (r->>'id')::uuid;
  r2 := crm_ai_create_delivery(v_conv, v_event, v_seq, 'reply:' || v_event, 'reply', 'A different text', NULL);
  PERFORM pg_temp.ai_assert((r2->>'id')::uuid = v_delivery AND r2->>'body' = 'Hi there', 'same key returns the first delivery unchanged');
  PERFORM pg_temp.ai_assert(crm_ai_transition_delivery(v_delivery, ARRAY['accepted'], 'sending', '{}') IS NULL, 'transition from the wrong state refused');
  r := crm_ai_transition_delivery(v_delivery, ARRAY['prepared'], 'held', jsonb_build_object('release_at', now() + interval '8 hours', 'reason', 'quiet_hours'));
  PERFORM pg_temp.ai_assert(r->>'state' = 'held' AND r->>'reason' = 'quiet_hours', 'held with release time');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_transition_delivery(%L, ARRAY[%L], %L, %L)', v_delivery, 'held', 'held', '{"release_at":null}'), 'held needs a release time');
  r := crm_ai_transition_delivery(v_delivery, ARRAY['prepared', 'held'], 'sending', '{"count_attempt": true, "release_at": null}');
  PERFORM pg_temp.ai_assert((r->>'attempts')::int = 1 AND r->>'release_at' IS NULL, 'sending checkpoint counts the attempt');
  PERFORM pg_temp.ai_assert(crm_ai_transition_delivery(v_delivery, ARRAY['prepared', 'held'], 'sending', '{}') IS NULL, 'a second sender is refused');
  PERFORM pg_temp.ai_assert(NOT crm_ai_append_outbound(v_delivery), 'not in the transcript before acceptance');
  PERFORM crm_ai_transition_delivery(v_delivery, ARRAY['sending'], 'accepted', '{"provider_ref": "test:1"}');
  PERFORM pg_temp.ai_assert(crm_ai_append_outbound(v_delivery), 'accepted delivery appended');
  PERFORM pg_temp.ai_assert(NOT crm_ai_append_outbound(v_delivery), 'appended only once');
  PERFORM pg_temp.ai_assert((SELECT turn_count FROM crm_ai_conversations WHERE id = v_conv) = 1, 'turn counted once');
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_messages WHERE conversation_id = v_conv AND author = 'bot') = 1, 'one bot message');

  -- Suppression, tool calls and mock bookings: unique keys and scope.
  INSERT INTO crm_ai_suppressions (tenant_id, location_id, conversation_id, suppression_key, source) VALUES (f.tenant, f.loc, v_conv, 'test:' || v_conv, 'keyword');
  INSERT INTO crm_ai_suppressions (tenant_id, location_id, conversation_id, suppression_key, source) VALUES (f.tenant, f.loc, v_conv, 'test:' || v_conv, 'keyword')
  ON CONFLICT (suppression_key) DO NOTHING;
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_suppressions WHERE conversation_id = v_conv) = 1, 'one suppression per key');
  INSERT INTO crm_ai_tool_calls (tenant_id, location_id, conversation_id, idempotency_key, tool, side_effect) VALUES (f.tenant, f.loc, v_conv, 'book:k1', 'book_appointment', true);
  PERFORM pg_temp.ai_expect_error(format('INSERT INTO crm_ai_tool_calls (tenant_id, location_id, conversation_id, idempotency_key, tool, side_effect) VALUES (%L, %L, %L, %L, %L, true)', f.tenant, f.loc, v_conv, 'book:k1', 'book_appointment'), 'duplicate tool idempotency key');
  INSERT INTO crm_ai_mock_bookings (tenant_id, location_id, conversation_id, request_key, slot_id, session_type, attendee_name, starts_at)
  VALUES (f.tenant, f.loc, v_conv, 'aibot:r1', 'slot_2026-12-17_1500', 'Evaluation', 'A', now() + interval '1 day');
  PERFORM pg_temp.ai_expect_error(format('INSERT INTO crm_ai_mock_bookings (tenant_id, location_id, conversation_id, request_key, slot_id, session_type, attendee_name, starts_at) VALUES (%L, %L, %L, %L, %L, %L, %L, now())',
    f.tenant, f.loc, v_conv, 'aibot:r2', 'slot_2026-12-17_1500', 'Evaluation', 'B'), 'second confirmed booking for one slot');
  IF f.other_loc IS NOT NULL THEN
    PERFORM pg_temp.ai_expect_error(format('INSERT INTO crm_ai_suppressions (tenant_id, location_id, conversation_id, suppression_key, source) VALUES (%L, %L, %L, %L, %L)',
      f.tenant, f.other_loc, v_conv, 'test:x', 'staff'), 'row scoped to another location');
  END IF;
  PERFORM pg_temp.ai_expect_error(format('INSERT INTO crm_ai_messages (tenant_id, location_id, conversation_id, seq, author, body) VALUES (%L, %L, %L, nextval(%L), %L, %L)',
    f.tenant, f.loc, v_conv, 'crm_ai_message_seq', 'contact', 'no event'), 'contact message without an event');
END;
$$;

-- Access: RLS on, nothing granted to the browser roles.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_ai_inbound_events', 'crm_ai_messages', 'crm_ai_deliveries', 'crm_ai_tool_calls', 'crm_ai_suppressions', 'crm_ai_mock_bookings'] LOOP
    PERFORM pg_temp.ai_assert((SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass), t || ' has RLS on');
    PERFORM pg_temp.ai_assert(NOT has_table_privilege('anon', 'public.' || t, 'SELECT'), t || ' hidden from anon');
    PERFORM pg_temp.ai_assert(NOT has_table_privilege('authenticated', 'public.' || t, 'SELECT'), t || ' hidden from authenticated');
  END LOOP;
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_accept_inbound(uuid, text, text, timestamptz)', 'EXECUTE'), 'accept not callable by authenticated');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('anon', 'public.crm_ai_transition_delivery(uuid, text[], text, jsonb)', 'EXECUTE'), 'transition not callable by anon');
END;
$$;
