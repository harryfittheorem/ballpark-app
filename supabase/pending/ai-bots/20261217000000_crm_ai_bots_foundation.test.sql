-- Rehearsal assertions for 20261217000000_crm_ai_bots_foundation.sql.
-- Run only through scripts/ai-bots-sql-rehearsal.mjs, which applies the
-- foundation file, this file and the rollback file in one transaction and
-- always rolls back. Fixture rows reference an existing crm_locations row and
-- vanish with the rollback. Failures raise 'REHEARSAL_FAIL: ...'.

CREATE FUNCTION pg_temp.ai_expect_error(p_sql text, p_label text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    RETURN; -- expected
  END;
  RAISE EXCEPTION 'REHEARSAL_FAIL: % did not fail', p_label;
END;
$$;

CREATE FUNCTION pg_temp.ai_assert(p_ok boolean, p_label text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'REHEARSAL_FAIL: %', p_label;
  END IF;
END;
$$;

CREATE TEMP TABLE ai_fx (k text PRIMARY KEY, v uuid) ON COMMIT DROP;

DO $$
DECLARE
  v_loc uuid;
  v_tenant uuid;
  v_other_loc uuid;
BEGIN
  SELECT location_id, tenant_id INTO v_loc, v_tenant FROM crm_locations ORDER BY location_id LIMIT 1;
  IF v_loc IS NULL THEN
    RAISE EXCEPTION 'REHEARSAL_FAIL: no crm_locations row to rehearse against';
  END IF;
  SELECT location_id INTO v_other_loc FROM crm_locations WHERE tenant_id <> v_tenant LIMIT 1;
  INSERT INTO ai_fx VALUES ('loc', v_loc), ('tenant', v_tenant), ('actor', gen_random_uuid()),
    ('other_loc', v_other_loc), ('bot', gen_random_uuid()), ('bot2', gen_random_uuid()),
    ('v1', gen_random_uuid()), ('v2', gen_random_uuid()), ('v_other', gen_random_uuid()), ('cal', gen_random_uuid());
END;
$$;

-- 1. Catalog seeded and well formed.
DO $$
BEGIN
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_models WHERE active) = 2, 'catalog has two active models');
  PERFORM pg_temp.ai_assert((SELECT capabilities->>'thinking_off' FROM crm_ai_models WHERE model_id = 'claude-sonnet-5-5') = 'between_tools', 'sonnet thinking-off mode');
  PERFORM pg_temp.ai_assert((SELECT capabilities->>'thinking_off' FROM crm_ai_models WHERE model_id = 'claude-haiku-5-5') = 'disabled', 'haiku thinking-off mode');
  PERFORM pg_temp.ai_assert((SELECT (prices->'base'->>'cache_read')::numeric FROM crm_ai_models WHERE model_id = 'claude-haiku-5-5') = 0.01, 'haiku cache read price');
  PERFORM pg_temp.ai_assert((SELECT NOT active FROM crm_ai_models WHERE model_id = 'claude-sonnet-4-6'), 'sonnet 4.6 seeded inactive');
  PERFORM pg_temp.ai_assert((SELECT (prices->'base'->>'input')::numeric FROM crm_ai_models WHERE model_id = 'claude-sonnet-4-6') = 3, 'sonnet 4.6 input price');
  PERFORM pg_temp.ai_expect_error($q$INSERT INTO crm_ai_models (model_id, display_name, capabilities, prices) VALUES ('gpt-4o', 'x', '{}', '{}')$q$, 'non-Claude model id');
END;
$$;

-- 2. Bots, versions and the publish gate.
DO $$
DECLARE
  f record;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor, (SELECT v FROM ai_fx WHERE k = 'bot') AS bot,
         (SELECT v FROM ai_fx WHERE k = 'bot2') AS bot2, (SELECT v FROM ai_fx WHERE k = 'v1') AS v1,
         (SELECT v FROM ai_fx WHERE k = 'cal') AS cal, (SELECT v FROM ai_fx WHERE k = 'v2') AS v2, (SELECT v FROM ai_fx WHERE k = 'v_other') AS v_other
    INTO f;

  INSERT INTO crm_ai_bots (id, tenant_id, location_id, name, created_by) VALUES (f.bot, f.tenant, f.loc, 'Rehearsal bot', f.actor);
  INSERT INTO crm_ai_bots (id, tenant_id, location_id, name, created_by) VALUES (f.bot2, f.tenant, f.loc, 'Rehearsal bot two', f.actor);
  PERFORM pg_temp.ai_expect_error(format('INSERT INTO crm_ai_bots (tenant_id, location_id, name, created_by) VALUES (%L, %L, %L, %L)',
    f.tenant, f.loc, ' rehearsal BOT ', f.actor), 'duplicate bot name in a location');
  PERFORM pg_temp.ai_expect_error(format('INSERT INTO crm_ai_bots (tenant_id, location_id, name, created_by) VALUES (gen_random_uuid(), %L, %L, %L)',
    f.loc, 'Wrong tenant', f.actor), 'bot with a location from another tenant');
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_bots SET status = %L WHERE id = %L', 'active', f.bot), 'active bot without a live version');

  INSERT INTO crm_ai_bot_versions (id, tenant_id, bot_id, version, settings, created_by)
    VALUES (f.v1, f.tenant, f.bot, 1, '{"persona":"draft"}', f.actor);
  INSERT INTO crm_ai_bot_versions (id, tenant_id, bot_id, version, settings, created_by)
    VALUES (f.v_other, f.tenant, f.bot2, 1, '{"persona":"other"}', f.actor);
  -- An active bot must watch a calendar (Phase 5 file), so version 1 gets a synthetic one.
  INSERT INTO crm_lead_calendars (id, tenant_id, location_id, slug, data)
    VALUES (f.cal, f.tenant, f.loc, 'ai-bots-rehearsal-' || f.cal, '{"name":"Rehearsal calendar","active":false}');
  UPDATE crm_ai_bot_versions SET settings = jsonb_build_object('persona', 'edited draft',
    'stop_on_booking', jsonb_build_object('calendar_ids', jsonb_build_array(f.cal))) WHERE id = f.v1;
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_bot_versions SET version = 9 WHERE id = %L', f.v1), 'renumbering a version');

  PERFORM pg_temp.ai_expect_error(format(
    'UPDATE crm_ai_bot_versions SET status = %L, published_at = now(), published_by = %L, content_hash = repeat(%L, 64) WHERE id = %L',
    'published', f.actor, 'a', f.v1), 'publish without eval run or override');
  UPDATE crm_ai_bot_versions SET status = 'published', published_at = now(), published_by = f.actor,
    content_hash = repeat('a', 64), publish_override_reason = 'Rehearsal override' WHERE id = f.v1;

  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_bot_versions SET settings = %L WHERE id = %L', '{"persona":"x"}', f.v1), 'editing a published version');
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_bot_versions SET status = %L WHERE id = %L', 'draft', f.v1), 'unpublishing a version');
  PERFORM pg_temp.ai_expect_error(format('DELETE FROM crm_ai_bot_versions WHERE id = %L', f.v1), 'deleting a published version');

  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_bots SET live_version_id = %L WHERE id = %L', f.v_other, f.bot), 'live version from another bot');
  -- An active bot needs its own daily or monthly limit (Phase 6 sms file). A
  -- large alert-only monthly limit never affects the spend checks below.
  INSERT INTO crm_ai_spend_caps (tenant_id, scope, bot_id, period, limit_usd, on_cap)
    VALUES (f.tenant, 'bot', f.bot, 'month', 1000, 'alert_only');
  UPDATE crm_ai_bots SET live_version_id = f.v1, status = 'active' WHERE id = f.bot;

  INSERT INTO crm_ai_bot_versions (id, tenant_id, bot_id, version, settings, created_by)
    VALUES (f.v2, f.tenant, f.bot, 2, '{"persona":"v2 draft"}', f.actor);
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_bots SET live_version_id = %L WHERE id = %L', f.v2, f.bot), 'draft version made live');
  DELETE FROM crm_ai_bot_versions WHERE id = f.v2; -- drafts may be deleted
END;
$$;

-- 3. Conversations are pinned to a version of their own bot.
DO $$
DECLARE
  f record;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor, (SELECT v FROM ai_fx WHERE k = 'bot') AS bot,
         (SELECT v FROM ai_fx WHERE k = 'v1') AS v1, (SELECT v FROM ai_fx WHERE k = 'v_other') AS v_other
    INTO f;
  INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel, test_actor_id)
    VALUES (f.tenant, f.loc, f.bot, f.v1, 'test', f.actor);
  PERFORM pg_temp.ai_expect_error(format(
    'INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel, test_actor_id) VALUES (%L, %L, %L, %L, %L, %L)',
    f.tenant, f.loc, f.bot, f.v_other, 'test', f.actor), 'conversation pinned to another bot''s version');
  PERFORM pg_temp.ai_expect_error(format(
    'INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel) VALUES (%L, %L, %L, %L, %L)',
    f.tenant, f.loc, f.bot, f.v1, 'sms'), 'sms conversation without a thread');
  PERFORM pg_temp.ai_expect_error(format(
    'INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel) VALUES (%L, %L, %L, %L, %L)',
    f.tenant, f.loc, f.bot, f.v1, 'test'), 'test conversation without a staff actor');
END;
$$;

-- 4. Spend caps: hard cap, warning, replay, settle, expiry.
DO $$
DECLARE
  f record;
  r jsonb;
  v_cap uuid;
  res1 uuid := gen_random_uuid();
  res2 uuid := gen_random_uuid();
  res3 uuid := gen_random_uuid();
  res4 uuid := gen_random_uuid();
  run_id uuid := gen_random_uuid();
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant, (SELECT v FROM ai_fx WHERE k = 'bot') AS bot INTO f;

  INSERT INTO crm_ai_spend_caps (tenant_id, scope, bot_id, period, limit_usd, on_cap)
    VALUES (f.tenant, 'bot', f.bot, 'day', 1.00, 'pause_handoff') RETURNING id INTO v_cap;
  -- An alert-only tenant cap far below the amounts must never block.
  INSERT INTO crm_ai_spend_caps (tenant_id, scope, period, limit_usd, on_cap)
    VALUES (f.tenant, 'tenant', 'month', 0.01, 'alert_only');

  r := crm_ai_reserve_spend(res1, f.tenant, f.bot, NULL, 0.5);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'first reservation allowed');
  r := crm_ai_reserve_spend(res2, f.tenant, f.bot, NULL, 0.4);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'second reservation allowed at 90 percent');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM jsonb_array_elements(r->'warnings') w WHERE w->>'kind' = 'warning' AND (w->>'cap_id')::uuid = v_cap), '80 percent warning raised');
  r := crm_ai_reserve_spend(res3, f.tenant, f.bot, NULL, 0.2);
  PERFORM pg_temp.ai_assert(NOT (r->>'ok')::boolean AND r->>'reason' = 'spend_cap', 'reservation over the hard cap blocked');
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM crm_ai_spend_reservations WHERE id = res3), 'blocked reservation not stored');
  PERFORM pg_temp.ai_assert((r->>'resume_at')::timestamptz = (SELECT (((now() AT TIME ZONE c.timezone)::date + 1)::timestamp AT TIME ZONE c.timezone)
    FROM crm_ai_spend_caps c WHERE c.id = v_cap), 'blocked by a daily cap: resumes at the next local midnight');

  r := crm_ai_reserve_spend(res1, f.tenant, f.bot, NULL, 0.5);
  PERFORM pg_temp.ai_assert((r->>'replayed')::boolean, 'reserve replay is idempotent');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_reserve_spend(%L, %L, %L, NULL, 0.7)', res1, f.tenant, f.bot), 'reservation id reused with another amount');

  PERFORM crm_ai_settle_spend(res1, 0.1);
  PERFORM crm_ai_settle_spend(res1, 0.1); -- second settle is a no-op
  PERFORM pg_temp.ai_assert((SELECT spent_usd FROM crm_ai_spend_counters c WHERE c.cap_id = v_cap) = 0.1, 'settle charged once');
  PERFORM pg_temp.ai_assert((SELECT reserved_usd FROM crm_ai_spend_counters c WHERE c.cap_id = v_cap) = 0.4, 'settle released the reservation');

  r := crm_ai_reserve_spend(res3, f.tenant, f.bot, NULL, 0.2);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'room after settle (0.1 spent + 0.4 + 0.2 reserved)');

  -- An unsettled reservation that expires is charged at its full amount.
  UPDATE crm_ai_spend_reservations SET expires_at = now() - interval '1 minute' WHERE id = res2;
  PERFORM pg_temp.ai_assert(crm_ai_expire_spend_reservations() >= 1, 'expiry processed');
  PERFORM pg_temp.ai_assert((SELECT status FROM crm_ai_spend_reservations WHERE id = res2) = 'expired', 'expired status');
  PERFORM pg_temp.ai_assert((SELECT spent_usd FROM crm_ai_spend_counters c WHERE c.cap_id = v_cap) = 0.5, 'expired reservation charged at worst case');

  -- Eval-run cap ($2 per run).
  INSERT INTO crm_ai_spend_caps (tenant_id, scope, eval_run_id, period, limit_usd)
    VALUES (f.tenant, 'eval_run', run_id, 'total', 2.00);
  r := crm_ai_reserve_spend(res4, f.tenant, NULL, run_id, 2.01);
  PERFORM pg_temp.ai_assert(NOT (r->>'ok')::boolean, 'eval run cap blocks over $2');
  PERFORM pg_temp.ai_assert(r ? 'resume_at' AND r->'resume_at' = 'null'::jsonb, 'a total cap never resumes on its own');

  -- A check run counts toward its own cap and the tenant's, never the bot's:
  -- 0.9 would pass the bot's $1 day cap (0.5 already spent), yet it is allowed.
  r := crm_ai_reserve_spend(gen_random_uuid(), f.tenant, f.bot, run_id, 0.9);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'check spend is not blocked by the bot cap');
  PERFORM pg_temp.ai_assert((SELECT reserved_usd FROM crm_ai_spend_counters c WHERE c.cap_id = v_cap) = 0.2, 'bot counter untouched by check spend');
  PERFORM pg_temp.ai_assert((SELECT c.reserved_usd FROM crm_ai_spend_counters c JOIN crm_ai_spend_caps k ON k.id = c.cap_id
    WHERE k.tenant_id = f.tenant AND k.scope = 'tenant' AND k.period = 'month' AND k.limit_usd = 0.01) >= 0.9, 'tenant counter includes check spend');
END;
$$;

-- 5. Ledger and audit are append-only; nothing is granted to app roles.
DO $$
DECLARE
  f record;
  usage_id uuid;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant, (SELECT v FROM ai_fx WHERE k = 'loc') AS loc,
         (SELECT v FROM ai_fx WHERE k = 'bot') AS bot INTO f;
  INSERT INTO crm_ai_usage (tenant_id, location_id, bot_id, purpose, model_id, attempt, input_tokens, output_tokens,
    price_tier, rates, cost_usd, latency_ms)
  VALUES (f.tenant, f.loc, f.bot, 'smoke', 'claude-haiku-5-5', 1, 10, 5, 'base', '{"input":0.1}', 0.0000035, 12)
  RETURNING id INTO usage_id;
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_usage SET cost_usd = 0 WHERE id = %L', usage_id), 'editing a ledger row');
  PERFORM pg_temp.ai_expect_error(format('DELETE FROM crm_ai_usage WHERE id = %L', usage_id), 'deleting a ledger row');
  PERFORM pg_temp.ai_expect_error(format(
    'INSERT INTO crm_ai_usage (tenant_id, purpose, model_id, attempt, input_tokens, output_tokens, price_tier, rates, cost_usd, latency_ms) VALUES (%L, %L, %L, 1, 1, 1, %L, %L, 0, 1)',
    f.tenant, 'smoke', 'gpt-4o', 'base', '{}'), 'ledger row for a model outside the catalog');

  INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, action, detail) VALUES (f.tenant, f.loc, f.bot, 'bot.created', '{}');
  PERFORM pg_temp.ai_expect_error(format('DELETE FROM crm_ai_audit WHERE bot_id = %L', f.bot), 'deleting an audit row');

  PERFORM pg_temp.ai_assert(NOT has_table_privilege('authenticated', 'public.crm_ai_bots', 'SELECT'), 'authenticated cannot read bots');
  PERFORM pg_temp.ai_assert(NOT has_table_privilege('anon', 'public.crm_ai_usage', 'SELECT'), 'anon cannot read the ledger');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_reserve_spend(uuid, uuid, uuid, uuid, numeric, integer)', 'EXECUTE'), 'authenticated cannot reserve spend');
  PERFORM pg_temp.ai_assert((SELECT bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'crm\_ai\_%' AND c.relkind = 'r'), 'RLS enabled on every crm_ai_ table');
END;
$$;
