-- Rehearsal assertions for 20261219000000_crm_ai_bots_manager.sql. Runs after
-- the foundation and engine test files (reuses pg_temp helpers and ai_fx),
-- inside the rehearsal transaction that always rolls back.

-- Like ai_expect_error, but the error must be the expected one.
CREATE FUNCTION pg_temp.ai_expect_error_like(p_sql text, p_pattern text, p_label text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE p_pattern THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'REHEARSAL_FAIL: % failed for another reason: %', p_label, SQLERRM;
  END;
  RAISE EXCEPTION 'REHEARSAL_FAIL: % did not fail', p_label;
END;
$$;

DO $$
DECLARE
  f record;
  r jsonb;
  v_bot uuid;
  v1 uuid;
  v2 uuid;
  v1_updated timestamptz;
  v2_updated timestamptz;
  v_run uuid;
  v_key uuid := gen_random_uuid();
  v_conv uuid;
  hash_a text := repeat('a', 64);
  hash_b text := repeat('b', 64);
  arms jsonb := '[{"label":"As configured","model":"claude-haiku-5-5","effort":"low","thinking":"adaptive","gate":true}]';
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor
  INTO f;

  -- Create: bot plus version 1 draft, audited.
  r := crm_ai_create_bot(f.tenant, f.loc, ' Manager rehearsal bot ', 'Phase 3', '{"persona":"v1"}', f.actor);
  v_bot := (r->>'bot_id')::uuid;
  v1 := (r->>'version_id')::uuid;
  PERFORM pg_temp.ai_assert((SELECT name FROM crm_ai_bots WHERE id = v_bot) = 'Manager rehearsal bot', 'bot name trimmed');
  PERFORM pg_temp.ai_assert((SELECT version = 1 AND status = 'draft' FROM crm_ai_bot_versions WHERE id = v1), 'version 1 is a draft');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM crm_ai_audit WHERE bot_id = v_bot AND action = 'bot.create'), 'create audited');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_create_bot(%L, %L, %L, NULL, %L, %L)', f.tenant, f.loc, 'manager REHEARSAL bot', '{}', f.actor), 'duplicate bot name');
  PERFORM pg_temp.ai_expect_error(format('INSERT INTO crm_ai_bot_versions (tenant_id, bot_id, version, settings, created_by) VALUES (%L, %L, 2, %L, %L)', f.tenant, v_bot, '{}', f.actor), 'second draft for one bot');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_create_draft(%L, %L, NULL, %L)', v_bot, f.tenant, f.actor), 'draft from a bot with nothing published');

  -- Real channels never use a draft (needs an existing thread at the location).
  IF EXISTS (SELECT 1 FROM crm_threads WHERE location_id = f.loc AND tenant_id = f.tenant) THEN
    PERFORM pg_temp.ai_expect_error_like(format(
      'INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel, thread_id) SELECT %L, %L, %L, %L, %L, id FROM crm_threads WHERE location_id = %L AND tenant_id = %L LIMIT 1',
      f.tenant, f.loc, v_bot, v1, 'sms', f.loc, f.tenant), '%published bot version%', 'sms conversation on a draft');
  ELSE
    RAISE NOTICE 'skipped: no crm_threads row at the rehearsal location for the draft/sms check';
  END IF;

  -- Publish gate: nothing, a stale draft, a failed or mismatched run are all refused.
  SELECT updated_at INTO v1_updated FROM crm_ai_bot_versions WHERE id = v1;
  r := crm_ai_publish_version(v_bot, f.tenant, v1, v1_updated, hash_a, NULL, NULL, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'gate_required', 'publish without a run or override refused');
  r := crm_ai_publish_version(v_bot, f.tenant, v1, v1_updated - interval '1 second', hash_a, NULL, 'Rehearsal', f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'conflict', 'publish of changed settings refused');

  -- Eval runs: idempotent start with a $2 cap; over-cap and concurrent starts refused.
  r := crm_ai_start_eval_run(v_key, f.tenant, v_bot, v1, hash_a, arms, ARRAY['faq'], 0.05, f.actor);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean AND (r->>'created')::boolean, 'eval run started');
  v_run := (r->>'run_id')::uuid;
  r := crm_ai_start_eval_run(v_key, f.tenant, v_bot, v1, hash_a, arms, ARRAY['faq'], 0.05, f.actor);
  PERFORM pg_temp.ai_assert((r->>'run_id')::uuid = v_run AND NOT (r->>'created')::boolean, 'same request key returns the same run');
  PERFORM pg_temp.ai_assert((SELECT limit_usd = 2 AND period = 'total' AND on_cap = 'pause_handoff' FROM crm_ai_spend_caps WHERE eval_run_id = v_run), 'run has a hard $2 cap');
  r := crm_ai_start_eval_run(gen_random_uuid(), f.tenant, v_bot, v1, hash_a, arms, ARRAY['faq'], 2.5, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'over_cap', 'run estimated over $2 refused');
  r := crm_ai_start_eval_run(gen_random_uuid(), f.tenant, v_bot, v1, hash_a, arms, ARRAY['faq'], 0.05, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'busy', 'one active run per bot');
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_eval_runs SET cap_usd = 5 WHERE id = %L', v_run), 'raising a run cap above $2');
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_eval_runs SET cap_usd = 1.5 WHERE id = %L', v_run), '%cannot change what it tested%', 'changing a run cap');
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_eval_runs SET status = %L WHERE id = %L', 'passed', v_run), 'passed without gate result');

  -- The cap holds in the spend function: $1.50 + $0.60 > $2.
  r := crm_ai_reserve_spend(gen_random_uuid(), f.tenant, v_bot, v_run, 1.5, 60);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'eval spend within the cap');
  r := crm_ai_reserve_spend(gen_random_uuid(), f.tenant, v_bot, v_run, 0.6, 60);
  PERFORM pg_temp.ai_assert(NOT (r->>'ok')::boolean AND r->>'scope' = 'eval_run', 'eval spend over $2 blocked');

  UPDATE crm_ai_eval_runs SET status = 'failed', gate_passed = false, finished_at = now() WHERE id = v_run;
  PERFORM pg_temp.ai_expect_error(format('UPDATE crm_ai_eval_runs SET status = %L WHERE id = %L', 'passed', v_run), 'changing a finished run');
  r := crm_ai_publish_version(v_bot, f.tenant, v1, v1_updated, hash_a, v_run, NULL, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'gate_not_passed', 'failed run does not open the gate');
  PERFORM pg_temp.ai_expect_error_like(format(
    'UPDATE crm_ai_bot_versions SET status = %L, published_at = now(), published_by = %L, content_hash = %L, eval_run_id = %L WHERE id = %L',
    'published', f.actor, hash_a, v_run, v1), '%did not pass%', 'direct publish with a failed run');

  r := crm_ai_start_eval_run(gen_random_uuid(), f.tenant, v_bot, v1, hash_a, arms, ARRAY['faq'], 0.05, f.actor);
  v_run := (r->>'run_id')::uuid;
  UPDATE crm_ai_eval_runs SET status = 'passed', gate_passed = true, finished_at = now() WHERE id = v_run;
  r := crm_ai_publish_version(v_bot, f.tenant, v1, v1_updated, hash_b, v_run, NULL, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'gate_not_passed', 'passing run of other content does not open the gate');
  r := crm_ai_publish_version(v_bot, f.tenant, v1, v1_updated, hash_a, v_run, NULL, f.actor);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'publish v1 with a passing run');
  PERFORM pg_temp.ai_assert((SELECT live_version_id = v1 FROM crm_ai_bots WHERE id = v_bot), 'v1 is live');
  PERFORM pg_temp.ai_assert((SELECT knowledge_snapshot = '[]'::jsonb AND eval_run_id = v_run FROM crm_ai_bot_versions WHERE id = v1), 'publish records the run');

  -- Edit: a new draft copied from the live version, published with a logged override.
  r := crm_ai_create_draft(v_bot, f.tenant, NULL, f.actor);
  v2 := (r->>'version_id')::uuid;
  PERFORM pg_temp.ai_assert((r->>'version')::int = 2 AND (r->>'created')::boolean, 'draft v2 created');
  PERFORM pg_temp.ai_assert((crm_ai_create_draft(v_bot, f.tenant, NULL, f.actor)->>'version_id')::uuid = v2, 'create draft is idempotent');
  PERFORM pg_temp.ai_assert((SELECT settings = '{"persona":"v1"}'::jsonb FROM crm_ai_bot_versions WHERE id = v2), 'draft copies the live settings');
  UPDATE crm_ai_bot_versions SET settings = '{"persona":"v2","knowledge":[{"title":"Hours","body":"3-7pm"}]}' WHERE id = v2;
  SELECT updated_at INTO v2_updated FROM crm_ai_bot_versions WHERE id = v2;
  r := crm_ai_publish_version(v_bot, f.tenant, v2, v2_updated, hash_b, NULL, '   ', f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'gate_required', 'blank override reason refused');
  r := crm_ai_publish_version(v_bot, f.tenant, v2, v2_updated, hash_b, NULL, 'Urgent hours fix, checked by hand', f.actor);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean, 'publish v2 with an override');
  PERFORM pg_temp.ai_assert((SELECT publish_override_reason IS NOT NULL AND jsonb_array_length(knowledge_snapshot) = 1 FROM crm_ai_bot_versions WHERE id = v2), 'override and knowledge recorded');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM crm_ai_audit WHERE bot_id = v_bot AND action = 'version.publish' AND (detail->>'override')::boolean), 'override audited');

  -- Open conversation pinned to v1, then rollback and move.
  INSERT INTO crm_ai_conversations (tenant_id, location_id, bot_id, bot_version_id, channel, test_actor_id)
  VALUES (f.tenant, f.loc, v_bot, v1, 'test', f.actor) RETURNING id INTO v_conv;
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_set_live_version(%L, %L, %L, %L, %L)', v_bot, f.tenant, v1, '', f.actor), 'rollback without a reason');
  r := crm_ai_set_live_version(v_bot, f.tenant, v1, 'v2 answers were worse', f.actor);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean AND (r->>'from_version')::int = 2, 'rolled back to v1');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM crm_ai_audit WHERE bot_id = v_bot AND action = 'version.rollback'), 'rollback audited');
  PERFORM pg_temp.ai_assert((crm_ai_set_live_version(v_bot, f.tenant, v1, 'again', f.actor)->>'unchanged')::boolean, 'setting the live version again is a no-op');
  r := crm_ai_set_live_version(v_bot, f.tenant, v2, 'roll forward', f.actor);
  PERFORM pg_temp.ai_assert(crm_ai_move_open_conversations(v_bot, f.tenant, f.actor) = 1, 'one open conversation moved');
  PERFORM pg_temp.ai_assert((SELECT bot_version_id = v2 FROM crm_ai_conversations WHERE id = v_conv), 'conversation now on the live version');

  -- Ledger carries event and eval-run ids.
  INSERT INTO crm_ai_usage (tenant_id, bot_id, eval_run_id, purpose, model_id, attempt, input_tokens, output_tokens,
    price_tier, rates, cost_usd, latency_ms)
  VALUES (f.tenant, v_bot, v_run, 'eval', 'claude-haiku-5-5', 1, 10, 5, 'base', '{}', 0.000001, 5);

  -- Tenant checks.
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_create_draft(%L, gen_random_uuid(), NULL, %L)', v_bot, f.actor), 'draft for another tenant');
  PERFORM pg_temp.ai_expect_error(format('SELECT crm_ai_set_live_version(%L, gen_random_uuid(), %L, %L, %L)', v_bot, v1, 'x', f.actor), 'rollback for another tenant');
END;
$$;

-- Service role only.
DO $$
BEGIN
  PERFORM pg_temp.ai_assert(NOT has_table_privilege('authenticated', 'public.crm_ai_eval_runs', 'SELECT'), 'eval runs hidden from signed-in users');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_publish_version(uuid, uuid, uuid, timestamptz, text, uuid, text, uuid)', 'EXECUTE'), 'publish not callable by signed-in users');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('anon', 'public.crm_ai_start_eval_run(uuid, uuid, uuid, uuid, text, jsonb, text[], numeric, uuid)', 'EXECUTE'), 'eval start not callable anonymously');
  PERFORM pg_temp.ai_assert(has_function_privilege('service_role', 'public.crm_ai_set_live_version(uuid, uuid, uuid, text, uuid)', 'EXECUTE'), 'server can roll back');
END;
$$;
