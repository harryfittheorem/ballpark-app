-- Rehearsal assertions for 20261220000000_crm_ai_bots_routing.sql. Runs after
-- the foundation, engine and manager test files (reuses pg_temp helpers and
-- ai_fx), inside the rehearsal transaction that always rolls back.

-- 1. Routing log and conversation state.
DO $$
DECLARE
  f record;
  r jsonb;
  v_bot uuid;
  v_ver uuid;
  v_conv uuid;
  v_event uuid;
  v_event2 uuid;
  state_strong jsonb := '{"sticky_model":"claude-sonnet-5-5","sticky_reason":"signal:upset","calm_turns":0,"turns_since_progress":1}';
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor
  INTO f;
  r := crm_ai_create_bot(f.tenant, f.loc, 'Routing rehearsal bot', NULL, '{"persona":"routing"}', f.actor);
  v_bot := (r->>'bot_id')::uuid;
  v_ver := (r->>'version_id')::uuid;
  INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel, test_actor_id, test_overrides)
  VALUES (f.tenant, f.loc, v_bot, v_ver, 'test', f.actor, '{"default_model":"claude-sonnet-5-5","effort":"low"}')
  RETURNING id INTO v_conv;
  PERFORM pg_temp.ai_assert((SELECT sticky_calm_turns = 0 AND turns_since_progress = 0 FROM crm_ai_conversations WHERE id = v_conv), 'new routing columns default to zero');
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_conversations SET test_overrides = %L WHERE id = %L', '[1]', v_conv),
    '%test_overrides_check%', 'comparison settings must be an object');

  v_event := (crm_ai_accept_inbound(v_conv, 'test:routing-1', 'This is ridiculous', now())->'event'->>'id')::uuid;
  r := crm_ai_record_route(v_event, 'claude-sonnet-5-5', 'signal:upset', ARRAY['upset'], false, state_strong);
  PERFORM pg_temp.ai_assert(NOT (r->>'replayed')::boolean AND r->>'model' = 'claude-sonnet-5-5', 'route recorded');
  PERFORM pg_temp.ai_assert((SELECT sticky_model = 'claude-sonnet-5-5' AND sticky_reason = 'signal:upset' AND turns_since_progress = 1
    FROM crm_ai_conversations WHERE id = v_conv), 'route state applied to the conversation');
  PERFORM pg_temp.ai_assert((SELECT bot_id = v_bot AND bot_version_id = v_ver AND tenant_id = f.tenant FROM crm_ai_route_decisions WHERE event_id = v_event),
    'decision scoped from the conversation');

  -- A retry returns the first decision and does not move the state again.
  r := crm_ai_record_route(v_event, 'claude-haiku-5-5', 'default_model', ARRAY[]::text[], false, '{"calm_turns":9}');
  PERFORM pg_temp.ai_assert((r->>'replayed')::boolean AND r->>'model' = 'claude-sonnet-5-5' AND r->>'reason' = 'signal:upset', 'route retry returns the stored decision');
  PERFORM pg_temp.ai_assert((SELECT sticky_calm_turns FROM crm_ai_conversations WHERE id = v_conv) = 0, 'route retry leaves the state alone');
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_route_decisions WHERE event_id = v_event) = 1, 'one decision per event');

  -- Outcome: once per event.
  PERFORM pg_temp.ai_assert(crm_ai_record_turn_outcome(v_event, 'progress', '{"sticky_model":"claude-sonnet-5-5","sticky_reason":"signal:upset","calm_turns":0,"turns_since_progress":0}'), 'outcome recorded');
  PERFORM pg_temp.ai_assert(NOT crm_ai_record_turn_outcome(v_event, 'no_progress', '{"turns_since_progress":7}'), 'second outcome ignored');
  PERFORM pg_temp.ai_assert((SELECT turns_since_progress FROM crm_ai_conversations WHERE id = v_conv) = 0, 'outcome applied once');
  PERFORM pg_temp.ai_assert((SELECT outcome = 'progress' AND outcome_at IS NOT NULL FROM crm_ai_route_decisions WHERE event_id = v_event), 'outcome stored');
  v_event2 := (crm_ai_accept_inbound(v_conv, 'test:routing-2', 'ok', now())->'event'->>'id')::uuid;
  PERFORM pg_temp.ai_assert(NOT crm_ai_record_turn_outcome(v_event2, 'progress', '{}'), 'outcome without a decision ignored');

  -- Bad values are refused by the table.
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_record_route(%L, %L, %L, ARRAY[%L], false, %L)', v_event2, 'claude-haiku-5-5', 'x', 'length', '{}'), 'unknown routing signal');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_record_route(%L, %L, %L, NULL, false, %L)', v_event2, 'gpt-4o', 'x', '{}'), 'model not in the catalog');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_record_route(%L, %L, %L, NULL, false, NULL)', gen_random_uuid(), 'claude-haiku-5-5', 'x'), 'unknown event');
  r := crm_ai_record_route(v_event2, 'claude-sonnet-5-5', 'sticky:signal:upset', NULL, true,
    '{"sticky_model":"claude-sonnet-5-5","sticky_reason":"signal:upset","calm_turns":1,"turns_since_progress":0}');
  PERFORM pg_temp.ai_assert((SELECT sticky_calm_turns FROM crm_ai_conversations WHERE id = v_conv) = 1, 'sticky turn counted');
  PERFORM pg_temp.ai_assert(crm_ai_record_turn_outcome(v_event2, 'no_progress', '{"sticky_model":"","sticky_reason":"","calm_turns":0,"turns_since_progress":1}'), 'second event outcome recorded');
  PERFORM pg_temp.ai_assert((SELECT sticky_model IS NULL AND sticky_reason IS NULL FROM crm_ai_conversations WHERE id = v_conv), 'empty sticky model clears it');

  -- Turns that do not count toward "no progress".
  v_event2 := (crm_ai_accept_inbound(v_conv, 'test:routing-3', 'what time do you open?', now())->'event'->>'id')::uuid;
  PERFORM crm_ai_record_route(v_event2, 'claude-haiku-5-5', 'default_model', NULL, false, '{"turns_since_progress":1}');
  PERFORM pg_temp.ai_assert(crm_ai_record_turn_outcome(v_event2, 'answered', '{"turns_since_progress":1}'), 'answered outcome accepted');
  v_event2 := (crm_ai_accept_inbound(v_conv, 'test:routing-4', 'ok thanks', now())->'event'->>'id')::uuid;
  PERFORM crm_ai_record_route(v_event2, 'claude-haiku-5-5', 'default_model', NULL, false, '{"turns_since_progress":1}');
  PERFORM pg_temp.ai_assert(crm_ai_record_turn_outcome(v_event2, 'no_actions', '{"turns_since_progress":1}'), 'no_actions outcome accepted');
  PERFORM pg_temp.ai_assert((SELECT turns_since_progress FROM crm_ai_conversations WHERE id = v_conv) = 1, 'neutral turns leave the counter alone');

  -- Handoff time (for the staff-reply rule) and the unused router_mode note.
  UPDATE crm_ai_conversations SET handoff_at = now() WHERE id = v_conv;
  PERFORM pg_temp.ai_assert((SELECT handoff_at IS NOT NULL FROM crm_ai_conversations WHERE id = v_conv), 'handoff time stored');
  PERFORM pg_temp.ai_assert(col_description('public.crm_ai_bots'::regclass,
    (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.crm_ai_bots'::regclass AND attname = 'router_mode')) LIKE 'Unused.%', 'router_mode marked unused');

  INSERT INTO ai_fx VALUES ('route_bot', v_bot) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
END;
$$;

-- 2. Spend limits: set, change, remove; alerts once per period; overview.
DO $$
DECLARE
  f record;
  r jsonb;
  v_cap uuid;
  v_month uuid;
  res1 uuid := gen_random_uuid();
  res2 uuid := gen_random_uuid();
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor, (SELECT v FROM ai_fx WHERE k = 'route_bot') AS bot
  INTO f;

  r := crm_ai_set_spend_cap(f.tenant, 'bot', f.bot, 'day', 1.00, 'pause_handoff', 0.8, 'America/Chicago', f.actor);
  v_cap := (r->>'cap_id')::uuid;
  PERFORM pg_temp.ai_assert((r->>'active')::boolean AND v_cap IS NOT NULL, 'bot daily limit set');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM crm_ai_audit WHERE bot_id = f.bot AND action = 'spend_cap.set'), 'limit change audited');
  r := crm_ai_set_spend_cap(f.tenant, 'bot', f.bot, 'day', 2.00, 'alert_only', 0.9, 'Europe/London', f.actor);
  PERFORM pg_temp.ai_assert((r->>'cap_id')::uuid = v_cap, 'same limit updated in place');
  PERFORM pg_temp.ai_assert((SELECT limit_usd = 2 AND on_cap = 'alert_only' AND warn_ratio = 0.9 AND timezone = 'America/Chicago'
    FROM crm_ai_spend_caps WHERE id = v_cap), 'limit changed; time zone kept');
  r := crm_ai_set_spend_cap(f.tenant, 'bot', f.bot, 'day', 1.00, 'pause_handoff', 0.8, 'America/Chicago', f.actor);

  PERFORM pg_temp.ai_expect_error_like(format('SELECT crm_ai_set_spend_cap(%L, %L, %L, %L, 1, %L, 0.8, %L, %L)', f.tenant, 'eval_run', NULL, 'total', 'pause_handoff', 'UTC', f.actor),
    '%bot and account limits%', 'eval-run limits not settable here');
  PERFORM pg_temp.ai_expect_error_like(format('SELECT crm_ai_set_spend_cap(%L, %L, %L, %L, 1, %L, 0.8, %L, %L)', f.tenant, 'bot', f.bot, 'week', 'pause_handoff', 'UTC', f.actor),
    '%daily or monthly%', 'weekly limit refused');
  PERFORM pg_temp.ai_expect_error_like(format('SELECT crm_ai_set_spend_cap(%L, %L, %L, %L, 0, %L, 0.8, %L, %L)', f.tenant, 'bot', f.bot, 'month', 'pause_handoff', 'UTC', f.actor),
    '%above zero%', 'zero limit refused');
  PERFORM pg_temp.ai_expect_error_like(format('SELECT crm_ai_set_spend_cap(%L, %L, %L, %L, 1, %L, 0.99, %L, %L)', f.tenant, 'bot', f.bot, 'month', 'pause_handoff', 'UTC', f.actor),
    '%Warning level%', 'warning level above 95 percent refused');
  PERFORM pg_temp.ai_expect_error_like(format('SELECT crm_ai_set_spend_cap(%L, %L, %L, %L, 1, %L, 0.8, %L, %L)', f.tenant, 'bot', f.bot, 'month', 'pause_handoff', 'Mars/Olympus', f.actor),
    '%time zone%', 'unknown time zone refused');
  PERFORM pg_temp.ai_expect_error_like(format('SELECT crm_ai_set_spend_cap(%L, %L, %L, %L, 1, %L, 0.8, %L, %L)', gen_random_uuid(), 'bot', f.bot, 'month', 'pause_handoff', 'UTC', f.actor),
    '%Bot not found%', 'bot limit from another tenant refused');

  -- Hard limit: the reservation that would pass $1.00 is blocked.
  r := crm_ai_reserve_spend(res1, f.tenant, f.bot, NULL, 0.85);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'reservation under the limit allowed');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM jsonb_array_elements(r->'warnings') w WHERE (w->>'cap_id')::uuid = v_cap AND w->>'kind' = 'warning'), '80 percent warning');
  PERFORM pg_temp.ai_assert(crm_ai_note_spend_alert(v_cap, 'warning'), 'warning alert recorded');
  PERFORM pg_temp.ai_assert(NOT crm_ai_note_spend_alert(v_cap, 'warning'), 'warning alert recorded once per period');
  r := crm_ai_reserve_spend(res2, f.tenant, f.bot, NULL, 0.2);
  PERFORM pg_temp.ai_assert(NOT (r->>'ok')::boolean AND (r->>'cap_id')::uuid = v_cap, 'call over the bot limit blocked');
  PERFORM pg_temp.ai_assert(crm_ai_note_spend_alert(v_cap, 'blocked'), 'blocked alert recorded');
  PERFORM pg_temp.ai_assert((SELECT spent_usd = 0.85 AND bot_id = f.bot AND period_start IS NOT NULL
    FROM crm_ai_spend_alerts WHERE cap_id = v_cap AND kind = 'blocked'), 'alert carries the spend so far');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_note_spend_alert(%L, %L)', v_cap, 'nope'), 'unknown alert kind');

  -- Overview: the bot's limit with in-flight spend, plus the account's limits.
  r := crm_ai_spend_overview(f.tenant, f.bot);
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM jsonb_array_elements(r) c WHERE (c->>'id')::uuid = v_cap
    AND (c->>'reserved_usd')::numeric = 0.85 AND (c->>'limit_usd')::numeric = 1), 'overview shows the bot limit and reserved spend');
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r) c WHERE c->>'scope' = 'eval_run'), 'overview leaves out check limits');
  PERFORM crm_ai_settle_spend(res1, 0.05);

  -- Changing the limit mid-period: the new limit warns and blocks (and alerts) again.
  PERFORM crm_ai_set_spend_cap(f.tenant, 'bot', f.bot, 'day', 0.06, 'pause_handoff', 0.8, 'America/Chicago', f.actor);
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM crm_ai_spend_counters WHERE cap_id = v_cap AND warned_at IS NOT NULL), 'new limit clears the warning flag');
  r := crm_ai_reserve_spend(gen_random_uuid(), f.tenant, f.bot, NULL, 0.005);
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM jsonb_array_elements(r->'warnings') w WHERE (w->>'cap_id')::uuid = v_cap AND w->>'kind' = 'warning'), 'warning again under the new limit');
  PERFORM pg_temp.ai_assert(crm_ai_note_spend_alert(v_cap, 'warning'), 'warning alert for the new limit recorded');
  r := crm_ai_reserve_spend(gen_random_uuid(), f.tenant, f.bot, NULL, 0.01);
  PERFORM pg_temp.ai_assert(NOT (r->>'ok')::boolean AND (r->>'resume_at') IS NOT NULL, 'blocked under the new limit, with a resume time');
  PERFORM pg_temp.ai_assert(crm_ai_note_spend_alert(v_cap, 'blocked'), 'blocked alert for the new limit recorded');
  PERFORM pg_temp.ai_assert(NOT crm_ai_note_spend_alert(v_cap, 'blocked'), 'still once per limit and period');
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_spend_alerts WHERE cap_id = v_cap AND kind = 'blocked') = 2, 'one blocked alert per limit amount');
  PERFORM crm_ai_set_spend_cap(f.tenant, 'bot', f.bot, 'day', 1.00, 'pause_handoff', 0.8, 'America/Chicago', f.actor);

  -- Account limit: upsert (the foundation test made a monthly one), then remove.
  r := crm_ai_set_spend_cap(f.tenant, 'tenant', NULL, 'month', 500, 'pause_handoff', 0.8, 'America/Chicago', f.actor);
  v_month := (r->>'cap_id')::uuid;
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_spend_caps WHERE tenant_id = f.tenant AND scope = 'tenant' AND period = 'month') = 1, 'one account monthly limit');
  r := crm_ai_set_spend_cap(f.tenant, 'tenant', NULL, 'month', NULL, 'pause_handoff', 0.8, NULL, f.actor);
  PERFORM pg_temp.ai_assert(NOT (r->>'active')::boolean AND (SELECT NOT active FROM crm_ai_spend_caps WHERE id = v_month), 'account limit removed');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM crm_ai_audit WHERE action = 'spend_cap.remove' AND detail->>'cap_id' = v_month::text), 'removal audited');
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(crm_ai_spend_overview(f.tenant, f.bot)) c WHERE (c->>'id')::uuid = v_month), 'removed limit not in the overview');
  r := crm_ai_set_spend_cap(f.tenant, 'tenant', NULL, 'day', NULL, 'pause_handoff', 0.8, NULL, f.actor);
  PERFORM pg_temp.ai_assert(r->>'cap_id' IS NULL, 'removing a limit that does not exist is a no-op');
END;
$$;

-- 3. Nothing is granted to app roles.
DO $$
BEGIN
  PERFORM pg_temp.ai_assert(NOT has_table_privilege('authenticated', 'public.crm_ai_route_decisions', 'SELECT'), 'route log closed to authenticated');
  PERFORM pg_temp.ai_assert(NOT has_table_privilege('anon', 'public.crm_ai_spend_alerts', 'SELECT'), 'spend alerts closed to anon');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_set_spend_cap(uuid, text, uuid, text, numeric, text, numeric, text, uuid)', 'EXECUTE'), 'limits not settable by authenticated');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_record_route(uuid, text, text, text[], boolean, jsonb)', 'EXECUTE'), 'routing not writable by authenticated');
  PERFORM pg_temp.ai_assert(has_function_privilege('service_role', 'public.crm_ai_spend_overview(uuid, uuid)', 'EXECUTE'), 'server can read the overview');
END;
$$;
