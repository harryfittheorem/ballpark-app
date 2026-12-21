/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const MIGRATION = path.join(ROOT, "supabase/migrations/20270110000000_crm_appointment_wait_before.sql");

function hasPostgres() {
  if (spawnSync("psql", ["--version"], { encoding: "utf8" }).status !== 0) return false;
  return spawnSync("psql", ["-XqAt", "-d", "postgres", "-c", "SELECT 1"], { encoding: "utf8" }).status === 0;
}

function sql(db, query) {
  return execFileSync(
    "psql",
    ["-XqAt", "-d", db, "-v", "ON_ERROR_STOP=1", "-c", query],
    { encoding: "utf8" },
  ).trim();
}

test("appointment reminder migration restores wait handling and booking-insert emission", () => {
  const sqlText = fs.readFileSync(MIGRATION, "utf8");
  assert.match(sqlText, /CREATE TRIGGER crm_booking_emit_appointment_status_insert_trg/);
  assert.match(sqlText, /AFTER INSERT ON public.bookings/);
  assert.match(sqlText, /COALESCE\(s->>'wait_mode', 'duration'\) = 'appointment'/);
  assert.match(sqlText, /Appointment cancelled/);
  assert.match(sqlText, /Appointment rescheduled/);
  assert.match(sqlText, /crm_appointment_timezone/);
  const replyTimeout = fs.readFileSync(
    path.join(ROOT, "supabase/migrations/20261230000000_crm_reply_or_timeout_branches.sql"),
    "utf8",
  );
  assert.doesNotMatch(replyTimeout, /wait_mode/);
});

test("isolated postgres covers wait offsets, already-passed, reschedule, cancel, and timezone", { skip: !hasPostgres() }, () => {
  const db = `appt_wait_${process.pid}`;
  execFileSync("psql", ["-Xq", "-d", "postgres", "-c", `DROP DATABASE IF EXISTS ${db};`]);
  execFileSync("psql", ["-Xq", "-d", "postgres", "-c", `CREATE DATABASE ${db};`]);
  try {
    sql(db, `
      DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      CREATE TABLE crm_locations (location_id uuid PRIMARY KEY, timezone text);
      CREATE TABLE crm_lead_calendars (id uuid PRIMARY KEY, data jsonb);
      CREATE TABLE crm_lead_appointments (
        id uuid PRIMARY KEY,
        calendar_id uuid,
        thread_id uuid,
        booking_id uuid
      );
      CREATE TABLE bookings (
        id uuid PRIMARY KEY,
        location_id uuid,
        status text,
        scheduled_start timestamptz,
        lead_appointment_id uuid,
        crm_prospect_id uuid,
        kid_id uuid,
        is_guest boolean DEFAULT false
      );
      CREATE TABLE crm_suite_records (
        id uuid PRIMARY KEY,
        location_id uuid,
        kind text,
        data jsonb,
        updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE emitted (payload jsonb);
      CREATE FUNCTION crm_suite_emit(uuid, text, uuid, text, jsonb) RETURNS void LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO emitted(payload) VALUES ($5 || jsonb_build_object('event', $2, 'key', $4, 'thread', $3));
      END;
      $$;
      CREATE FUNCTION crm_workflow_next_window_start(timestamptz, text, jsonb) RETURNS timestamptz
      LANGUAGE sql AS $$ SELECT NULL::timestamptz $$;
    `);

    const full = fs.readFileSync(MIGRATION, "utf8");
    const helperSql = full.slice(0, full.indexOf("CREATE OR REPLACE FUNCTION public.crm_suite_validate"));
    const migration = helperSql
      .replace(/^BEGIN;$/m, "")
      .replace(/public\./g, "");
    execFileSync("psql", ["-Xq", "-d", db, "-v", "ON_ERROR_STOP=1"], { input: migration, encoding: "utf8" });

    const loc = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const cal = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const thread = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const appt = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const booking = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const run = "ffffffff-ffff-4fff-8fff-ffffffffffff";

    sql(db, `INSERT INTO crm_locations VALUES ('${loc}', 'America/Chicago');`);
    sql(db, `INSERT INTO crm_lead_calendars VALUES ('${cal}', '{"timezone":"America/Chicago","kind":"Normal","name":"Eval"}');`);
    sql(db, `INSERT INTO crm_lead_appointments VALUES ('${appt}', '${cal}', '${thread}', '${booking}');`);
    sql(db, `
      INSERT INTO bookings(id, location_id, status, scheduled_start, lead_appointment_id, crm_prospect_id)
      VALUES ('${booking}', '${loc}', 'confirmed', now() + interval '10 days', '${appt}', '${thread}');
    `);

    assert.equal(sql(db, "SELECT count(*) FROM emitted;"), "1");
    assert.match(sql(db, "SELECT payload->>'event' FROM emitted LIMIT 1;"), /appointment_status/);
    assert.equal(sql(db, `SELECT crm_appointment_timezone('${booking}', '${loc}');`), "America/Chicago");

    const startIso = sql(db, `SELECT scheduled_start FROM bookings WHERE id = '${booking}';`);
    const start = new Date(startIso);

    const dayPlan = JSON.parse(sql(db, `
      SELECT crm_workflow_appointment_wait_plan(
        '${loc}',
        '{"entry_booking_id":"${booking}"}'::jsonb,
        '{"appointment_offset":1,"appointment_offset_unit":"days","appointment_offset_when":"before","appointment_if_passed":"proceed"}'::jsonb
      );
    `));
    assert.equal(dayPlan.action, "wait");
    assert.equal(dayPlan.timezone, "America/Chicago");
    const expectedDay = new Date(sql(db, `
      SELECT ((scheduled_start AT TIME ZONE 'America/Chicago') - interval '1 day') AT TIME ZONE 'America/Chicago'
      FROM bookings WHERE id = '${booking}';
    `));
    assert.equal(new Date(dayPlan.at).toISOString(), expectedDay.toISOString());

    const sixHour = JSON.parse(sql(db, `
      SELECT crm_workflow_appointment_wait_plan(
        '${loc}',
        '{"entry_booking_id":"${booking}"}'::jsonb,
        '{"appointment_offset":6,"appointment_offset_unit":"hours","appointment_offset_when":"before","appointment_if_passed":"proceed"}'::jsonb
      );
    `));
    assert.equal(sixHour.action, "wait");
    assert.equal(new Date(sixHour.at).getTime(), start.getTime() - 6 * 3_600_000);

    const twoHour = JSON.parse(sql(db, `
      SELECT crm_workflow_appointment_wait_plan(
        '${loc}',
        '{"entry_booking_id":"${booking}"}'::jsonb,
        '{"appointment_offset":2,"appointment_offset_unit":"hours","appointment_offset_when":"before","appointment_if_passed":"proceed"}'::jsonb
      );
    `));
    assert.equal(twoHour.action, "wait");
    assert.equal(new Date(twoHour.at).getTime(), start.getTime() - 2 * 3_600_000);

    assert.equal(
      sql(db, `
        SELECT (
          (('2026-03-08 15:00:00+00'::timestamptz AT TIME ZONE 'America/Chicago') - interval '1 day')
          AT TIME ZONE 'America/Chicago'
        ) = '2026-03-07 16:00:00+00'::timestamptz;
      `),
      "t",
    );

    sql(db, `UPDATE bookings SET scheduled_start = now() + interval '30 minutes' WHERE id = '${booking}';`);
    const passed = JSON.parse(sql(db, `
      SELECT crm_workflow_appointment_wait_plan(
        '${loc}',
        '{"entry_booking_id":"${booking}"}'::jsonb,
        '{"appointment_offset":2,"appointment_offset_unit":"hours","appointment_offset_when":"before","appointment_if_passed":"proceed"}'::jsonb
      );
    `));
    assert.equal(passed.action, "proceed");

    sql(db, `
      INSERT INTO crm_suite_records(id, location_id, kind, data) VALUES (
        '${run}',
        '${loc}',
        'run',
        jsonb_build_object(
          'status', 'waiting',
          'entry_booking_id', '${booking}',
          'waiting_step', 'wait-1',
          'snapshot', jsonb_build_object(
            'published_steps', jsonb_build_array(jsonb_build_object(
              'id', 'wait-1',
              'type', 'wait',
              'wait_mode', 'appointment',
              'appointment_offset', 6,
              'appointment_offset_unit', 'hours',
              'appointment_offset_when', 'before',
              'appointment_if_passed', 'proceed'
            ))
          )
        )
      );
    `);

    sql(db, `UPDATE bookings SET scheduled_start = now() + interval '2 days' WHERE id = '${booking}';`);
    const rescheduled = JSON.parse(sql(db, `SELECT data FROM crm_suite_records WHERE id = '${run}';`));
    assert.equal(rescheduled.status, "waiting");
    assert.match(String(rescheduled.reason), /rescheduled/i);
    const expected = new Date(sql(db, `SELECT scheduled_start FROM bookings WHERE id = '${booking}';`));
    expected.setUTCHours(expected.getUTCHours() - 6);
    assert.equal(new Date(rescheduled.next_at).toISOString(), expected.toISOString());

    sql(db, `UPDATE bookings SET status = 'cancelled' WHERE id = '${booking}';`);
    const cancelled = JSON.parse(sql(db, `SELECT data FROM crm_suite_records WHERE id = '${run}';`));
    assert.equal(cancelled.status, "stopped");
    assert.equal(cancelled.reason, "Appointment cancelled");
  } finally {
    execFileSync("psql", ["-Xq", "-d", "postgres", "-c", `DROP DATABASE IF EXISTS ${db};`]);
  }
});
