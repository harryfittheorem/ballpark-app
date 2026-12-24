-- Assertions for 20270108000000_crm_call_dispositions.sql.
-- Run AFTER the migration, in the Supabase SQL editor. Everything happens inside
-- one transaction that always ends in ROLLBACK, so nothing is kept. It creates a
-- throwaway contact and call at the first location it finds, and calls no
-- provider: nothing is dialed or texted. Success = the final notice
-- "CALL_DISPOSITIONS_TEST_OK". Any failure raises an error and shows why.
-- If the database has no location yet, the data checks are skipped with a notice.

BEGIN;

DO $$
DECLARE
  l record;
  v_thread uuid := gen_random_uuid();
  v_other_thread uuid := gen_random_uuid();
  v_call uuid := gen_random_uuid();
  v_undialed uuid := gen_random_uuid();
  v_foreign_call uuid := gen_random_uuid();
  v_actor uuid := gen_random_uuid();
  v_other_loc uuid;
  r jsonb;
  v_msg text;
BEGIN
  -- Access: service role only.
  IF has_function_privilege('authenticated', 'public.crm_call_disposition_set(uuid, uuid, uuid, uuid, text, text, uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.crm_call_history(uuid, uuid, uuid, integer)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.crm_call_dispositions', 'SELECT') THEN
    RAISE EXCEPTION 'signed-in or anonymous users must not reach call outcomes directly';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.crm_call_disposition_set(uuid, uuid, uuid, uuid, text, text, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'the portal server (service role) must be able to save outcomes';
  END IF;

  SELECT location_id, tenant_id INTO l FROM crm_locations ORDER BY location_id LIMIT 1;
  IF l.location_id IS NULL THEN
    RAISE NOTICE 'No location in this database: data checks skipped';
    RETURN;
  END IF;

  INSERT INTO crm_threads (id, tenant_id, location_id, phone, data)
  VALUES (v_thread, l.tenant_id, l.location_id, '+1555' || lpad((floor(random() * 10000000))::int::text, 7, '0'), '{}'::jsonb),
         (v_other_thread, l.tenant_id, l.location_id, '+1555' || lpad((floor(random() * 10000000))::int::text, 7, '0'), '{}'::jsonb);
  INSERT INTO crm_outbox (id, tenant_id, location_id, thread_id, logical_key, revision, author, purpose, body, status, attempted_at)
  VALUES (v_call, l.tenant_id, l.location_id, v_thread, 'cd-test-' || v_call, 1, 'staff', 'call', 'test call', 'accepted', now()),
         (v_undialed, l.tenant_id, l.location_id, v_thread, 'cd-test-' || v_undialed, 1, 'staff', 'call', 'test call', 'queued', NULL),
         (v_foreign_call, l.tenant_id, l.location_id, v_other_thread, 'cd-test-' || v_foreign_call, 1, 'staff', 'call', 'test call', 'accepted', now());

  -- Saves an outcome and returns the row.
  r := crm_call_disposition_set(l.tenant_id, l.location_id, v_thread, v_call, 'no_answer', '  rang out  ', v_actor);
  IF r->>'outcome' <> 'no_answer' OR r->>'note' <> 'rang out' OR (r->>'revision')::int <> 1 THEN
    RAISE EXCEPTION 'first save should store the outcome, trim the note and start at revision 1: %', r;
  END IF;

  -- Changing it replaces the outcome (one per call) and bumps the revision.
  r := crm_call_disposition_set(l.tenant_id, l.location_id, v_thread, v_call, 'voicemail', NULL, v_actor);
  IF r->>'outcome' <> 'voicemail' OR (r->>'revision')::int <> 2 OR r->>'note' IS NOT NULL THEN
    RAISE EXCEPTION 'second save should replace the outcome at revision 2: %', r;
  END IF;
  IF (SELECT count(*) FROM crm_call_dispositions WHERE call_id = v_call) <> 1 THEN
    RAISE EXCEPTION 'there must be one outcome per call';
  END IF;

  -- Follow up marks the callback due; other outcomes leave the contact alone.
  IF (SELECT data->'callback' FROM crm_threads WHERE id = v_thread) IS NOT NULL THEN
    RAISE EXCEPTION 'voicemail must not create a callback';
  END IF;
  PERFORM crm_call_disposition_set(l.tenant_id, l.location_id, v_thread, v_call, 'follow_up', 'call back Friday', v_actor);
  IF (SELECT data->'callback'->>'status' FROM crm_threads WHERE id = v_thread) <> 'due' THEN
    RAISE EXCEPTION 'follow up should mark the callback due';
  END IF;

  -- Refusals.
  BEGIN PERFORM crm_call_disposition_set(l.tenant_id, l.location_id, v_thread, v_call, 'maybe', NULL, v_actor);
    RAISE EXCEPTION 'an unknown outcome was accepted';
  EXCEPTION WHEN SQLSTATE 'CD003' THEN NULL; END;
  BEGIN PERFORM crm_call_disposition_set(l.tenant_id, l.location_id, v_thread, v_call, 'answered', repeat('x', 501), v_actor);
    RAISE EXCEPTION 'a 501-character note was accepted';
  EXCEPTION WHEN SQLSTATE 'CD004' THEN NULL; END;
  BEGIN PERFORM crm_call_disposition_set(l.tenant_id, l.location_id, v_thread, v_undialed, 'answered', NULL, v_actor);
    RAISE EXCEPTION 'an outcome for a call that was never dialed was accepted';
  EXCEPTION WHEN SQLSTATE 'CD006' THEN NULL; END;
  -- A call that belongs to a different contact must not be reachable through this one.
  BEGIN PERFORM crm_call_disposition_set(l.tenant_id, l.location_id, v_thread, v_foreign_call, 'answered', NULL, v_actor);
    RAISE EXCEPTION 'an outcome was saved against another contact''s call';
  EXCEPTION WHEN SQLSTATE 'CD005' THEN NULL; END;
  BEGIN PERFORM crm_call_disposition_set(gen_random_uuid(), l.location_id, v_thread, v_call, 'answered', NULL, v_actor);
    RAISE EXCEPTION 'an outcome was saved under the wrong tenant';
  EXCEPTION WHEN SQLSTATE 'CD005' THEN NULL; END;
  -- The scope trigger also guards direct inserts.
  BEGIN
    INSERT INTO crm_call_dispositions (tenant_id, location_id, thread_id, call_id, outcome, set_by)
    VALUES (l.tenant_id, l.location_id, v_thread, v_foreign_call, 'answered', v_actor);
    RAISE EXCEPTION 'a direct insert for another contact''s call was accepted';
  EXCEPTION WHEN SQLSTATE 'CD002' THEN NULL; END;
  SELECT location_id INTO v_other_loc FROM crm_locations WHERE location_id <> l.location_id LIMIT 1;
  IF v_other_loc IS NOT NULL THEN
    BEGIN
      INSERT INTO crm_call_dispositions (tenant_id, location_id, thread_id, call_id, outcome, set_by)
      VALUES (l.tenant_id, v_other_loc, v_thread, v_call, 'answered', v_actor);
      RAISE EXCEPTION 'a direct insert at the wrong location was accepted';
    EXCEPTION WHEN SQLSTATE 'CD001' OR unique_violation THEN NULL; END;
  END IF;

  -- History lists only dialed calls, with outcomes; never another contact's.
  r := crm_call_history(l.tenant_id, l.location_id, v_thread, 50);
  IF jsonb_array_length(r) <> 1 OR r->0->>'call_id' <> v_call::text OR r->0->>'outcome' <> 'follow_up' THEN
    RAISE EXCEPTION 'history should show the one dialed call with its outcome: %', r;
  END IF;
  IF crm_call_history(gen_random_uuid(), l.location_id, v_thread, 50) <> '[]'::jsonb THEN
    RAISE EXCEPTION 'history must be empty under the wrong tenant';
  END IF;

  RAISE NOTICE 'CALL_DISPOSITIONS_TEST_OK';
END $$;

ROLLBACK;
