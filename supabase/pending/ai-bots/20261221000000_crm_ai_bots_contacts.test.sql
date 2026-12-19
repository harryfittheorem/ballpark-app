-- Rehearsal assertions for 20261221000000_crm_ai_bots_contacts.sql. Runs after
-- the other test files (reuses pg_temp helpers and ai_fx), inside the
-- rehearsal transaction that always rolls back. Uses an existing thread at the
-- rehearsal location; nothing here creates contacts, bookings or messages.

DO $$
DECLARE
  f record;
  v_thread uuid;
  v_hold text;
  r jsonb;
  g jsonb;
  v_first timestamptz;
  v_appt record;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor
  INTO f;

  -- Access: service role only.
  PERFORM pg_temp.ai_assert((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.crm_ai_contact_controls'::regclass), 'contact controls have RLS on');
  PERFORM pg_temp.ai_assert(NOT has_table_privilege('authenticated', 'public.crm_ai_contact_controls', 'SELECT'), 'signed-in users cannot read contact controls');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('authenticated', 'public.crm_ai_set_contact_bot(uuid, uuid, boolean, uuid)', 'EXECUTE'), 'signed-in users cannot press Enable directly');
  PERFORM pg_temp.ai_assert(NOT has_function_privilege('anon', 'public.crm_ai_contact_gate(uuid, uuid[])', 'EXECUTE'), 'anon cannot read the gate');

  -- Unknown thread: not found, and the gate treats it as DND.
  r := crm_ai_set_contact_bot(f.tenant, gen_random_uuid(), true, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'not_found', 'unknown thread is refused');
  g := crm_ai_contact_gate(gen_random_uuid(), NULL);
  PERFORM pg_temp.ai_assert((g->>'dnd')::boolean AND NOT (g->>'enabled')::boolean, 'missing thread is never enabled and counts as DND');

  SELECT id, data->>'hold' INTO v_thread, v_hold FROM crm_threads
  WHERE location_id = f.loc AND tenant_id = f.tenant AND id NOT IN (SELECT thread_id FROM crm_ai_contact_controls)
  ORDER BY id LIMIT 1;
  IF v_thread IS NULL THEN
    RAISE NOTICE 'skipped: no crm_threads row at the rehearsal location for the Enable/Disable checks';
    RETURN;
  END IF;

  -- New contacts are Disabled.
  g := crm_ai_contact_gate(v_thread, '{}');
  PERFORM pg_temp.ai_assert(NOT (g->>'enabled')::boolean AND g->'enabled_at' = 'null'::jsonb, 'new contact is disabled');
  PERFORM pg_temp.ai_assert(jsonb_array_length(g->'bookings') = 0, 'no watched calendars, no bookings');

  -- Another tenant cannot press the button.
  r := crm_ai_set_contact_bot(gen_random_uuid(), v_thread, true, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'not_found', 'other tenant is refused');

  -- DND refuses Enable (the thread's hold is set inside this rolled-back transaction).
  UPDATE crm_threads SET data = jsonb_set(data, '{hold}', '"STOP"') WHERE id = v_thread;
  r := crm_ai_set_contact_bot(f.tenant, v_thread, true, f.actor);
  PERFORM pg_temp.ai_assert(r->>'reason' = 'dnd', 'Enable is refused while the contact is on DND');
  PERFORM pg_temp.ai_assert(NOT EXISTS (SELECT 1 FROM crm_ai_contact_controls WHERE thread_id = v_thread), 'refused Enable writes nothing');
  UPDATE crm_threads SET data = CASE WHEN v_hold IS NULL THEN data - 'hold' ELSE jsonb_set(data, '{hold}', to_jsonb(v_hold)) END WHERE id = v_thread;
  IF v_hold = 'STOP' THEN
    RAISE NOTICE 'skipped: the rehearsal thread is on DND, Enable checks need one that is not';
    RETURN;
  END IF;

  -- Enable records who and when, and is audited.
  r := crm_ai_set_contact_bot(f.tenant, v_thread, true, f.actor);
  PERFORM pg_temp.ai_assert((r->>'ok')::boolean AND (r->>'enabled')::boolean AND (r->>'enabled_by')::uuid = f.actor, 'Enable stored with who');
  v_first := (r->>'enabled_at')::timestamptz;
  PERFORM pg_temp.ai_assert((SELECT tenant_id = f.tenant AND location_id = f.loc FROM crm_ai_contact_controls WHERE thread_id = v_thread), 'scope copied from the thread');
  PERFORM pg_temp.ai_assert(EXISTS (SELECT 1 FROM crm_ai_audit WHERE action = 'contact.enable' AND detail->>'thread_id' = v_thread::text), 'Enable audited');
  g := crm_ai_contact_gate(v_thread, '{}');
  PERFORM pg_temp.ai_assert((g->>'enabled')::boolean AND NOT (g->>'dnd')::boolean, 'gate sees the contact enabled');

  PERFORM pg_temp.ai_assert((SELECT count(*) = 1 AND bool_and(actor = f.actor AND evidence->>'summary' = 'AI bot enabled for this contact')
    FROM crm_activity WHERE thread_id = v_thread AND kind = 'ai bot enabled'), 'Enable shown in the contact timeline');

  -- Enable again moves enabled_at (this is what overrides a booking stop).
  r := crm_ai_set_contact_bot(f.tenant, v_thread, true, f.actor);
  PERFORM pg_temp.ai_assert((r->>'enabled_at')::timestamptz > v_first, 'second Enable sets a newer enabled_at');

  -- Disable records who and when; a second Disable changes nothing.
  r := crm_ai_set_contact_bot(f.tenant, v_thread, false, f.actor);
  PERFORM pg_temp.ai_assert((r->>'changed')::boolean AND NOT (r->>'enabled')::boolean AND r->>'disabled_at' IS NOT NULL, 'Disable stored');
  r := crm_ai_set_contact_bot(f.tenant, v_thread, false, f.actor);
  PERFORM pg_temp.ai_assert(NOT (r->>'changed')::boolean, 'second Disable is a no-op');
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_ai_audit WHERE action = 'contact.disable' AND detail->>'thread_id' = v_thread::text) = 1, 'one Disable audited');
  PERFORM pg_temp.ai_assert((SELECT count(*) FROM crm_activity WHERE thread_id = v_thread AND kind = 'ai bot disabled') = 1, 'one Disable in the timeline');

  -- Direct writes cannot move a control to another thread's scope.
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_contact_controls SET location_id = %L WHERE thread_id = %L', gen_random_uuid(), v_thread),
    '%does not match its thread%', 'control scope follows the thread');
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_contact_controls SET enabled = true, enabled_at = NULL WHERE thread_id = %L', v_thread),
    '%enabled_check%', 'enabled needs enabled_at');

  -- Bookings on watched calendars (only if the rehearsal data has one).
  SELECT a.thread_id, a.calendar_id, b.status INTO v_appt
  FROM crm_lead_appointments a JOIN bookings b ON b.id = a.booking_id LIMIT 1;
  IF v_appt.thread_id IS NULL THEN
    RAISE NOTICE 'skipped: no crm_lead_appointments row for the booking checks';
  ELSE
    g := crm_ai_contact_gate(v_appt.thread_id, ARRAY[v_appt.calendar_id]);
    PERFORM pg_temp.ai_assert(jsonb_array_length(g->'bookings') >= 1, 'booking on a watched calendar is listed');
    PERFORM pg_temp.ai_assert(g->'bookings'->0->>'status' IS NOT NULL AND g->'bookings'->0->>'created_at' IS NOT NULL, 'booking has status and created_at');
    g := crm_ai_contact_gate(v_appt.thread_id, ARRAY[gen_random_uuid()]);
    PERFORM pg_temp.ai_assert(jsonb_array_length(g->'bookings') = 0, 'unwatched calendars are ignored');
  END IF;
END;
$$;

-- Going live: a watched calendar is required, and one active bot per location.
DO $$
DECLARE
  f record;
  r jsonb;
  v_bot uuid;
  v_version uuid;
BEGIN
  SELECT (SELECT v FROM ai_fx WHERE k = 'loc') AS loc, (SELECT v FROM ai_fx WHERE k = 'tenant') AS tenant,
         (SELECT v FROM ai_fx WHERE k = 'actor') AS actor, (SELECT v FROM ai_fx WHERE k = 'bot') AS bot,
         (SELECT v FROM ai_fx WHERE k = 'cal') AS cal
  INTO f;
  UPDATE crm_ai_bots SET status = 'paused' WHERE id = f.bot;

  -- No calendar, or a calendar that does not exist here: the bot cannot be turned on.
  r := crm_ai_create_bot(f.tenant, f.loc, 'Go-live rehearsal bot', NULL, '{"persona":"no calendar"}', f.actor);
  v_bot := (r->>'bot_id')::uuid;
  v_version := (r->>'version_id')::uuid;
  UPDATE crm_ai_bot_versions SET status = 'published', published_at = now(), published_by = f.actor,
    content_hash = repeat('c', 64), publish_override_reason = 'Rehearsal override' WHERE id = v_version;
  UPDATE crm_ai_bots SET live_version_id = v_version WHERE id = v_bot;
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_bots SET status = %L WHERE id = %L', 'active', v_bot),
    '%needs a watched calendar%', 'turning on without a watched calendar');

  -- The rehearsal bot watches a calendar, so it can be turned on again.
  UPDATE crm_ai_bots SET status = 'active' WHERE id = f.bot;

  r := crm_ai_create_draft(v_bot, f.tenant, v_version, f.actor);
  v_version := (r->>'version_id')::uuid;
  UPDATE crm_ai_bot_versions SET settings = jsonb_build_object('stop_on_booking', jsonb_build_object('calendar_ids', jsonb_build_array(f.cal)))
    WHERE id = v_version;
  UPDATE crm_ai_bot_versions SET status = 'published', published_at = now(), published_by = f.actor,
    content_hash = repeat('d', 64), publish_override_reason = 'Rehearsal override' WHERE id = v_version;
  UPDATE crm_ai_bots SET live_version_id = v_version WHERE id = v_bot;
  INSERT INTO crm_ai_spend_caps (tenant_id, scope, bot_id, period, limit_usd, on_cap)
    VALUES (f.tenant, 'bot', v_bot, 'month', 1000, 'alert_only');
  PERFORM pg_temp.ai_expect_error_like(format('UPDATE crm_ai_bots SET status = %L WHERE id = %L', 'active', v_bot),
    '%crm_ai_bots_one_active%', 'second active bot at a location');
END;
$$;
