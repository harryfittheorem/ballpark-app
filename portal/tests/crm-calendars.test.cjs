const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');
process.env.CRM_REHEARSAL_PROFILE = 'calendar-check';
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file);
const { localSQL, literal } = require('../lib/crm/local.ts');
const { calendarHandlers, publicCalendar } = require('../lib/crm/calendars.ts');
const { randomUUID, createHash } = require('node:crypto');
const L = '20000000-0000-0000-0000-000000000001', T = '10000000-0000-0000-0000-000000000001';
const H = '50000000-0000-0000-0000-000000000001', H2 = '50000000-0000-0000-0000-000000000002';
const gm = { preview: true, userId: '90000000-0000-0000-0000-000000000010', role: 'admin', tenantId: T, locations: [{ id: L }] };
const staff = { ...gm, role: 'coach', userId: '90000000-0000-0000-0000-000000000011' };
const cfg = {
  id: '', slug: 'synthetic-assessment', name: 'Synthetic assessment', kind: 'Assessment', mode: 'Shared pool',
  active: true, description: 'Synthetic only', timezone: 'America/Chicago', duration: 60,
  before: 10, after: 10, notice: 0, horizon: 10000, hosts: [H, H2],
  service_id: '60000000-0000-0000-0000-000000000004', cage: 'Evaluation cage',
  weekly: Array.from({ length: 7 }, (_, day) => ({ day, windows: [{ start: '00:00', end: '23:59' }] })), exceptions: [],
};
const sql = (s, actor) => localSQL(s, actor);
const save = async (c, actor = gm) => {
  if (c.id) {
    const snapshot = await sql(`SELECT crm_calendar_snapshot('${L}');`, gm);
    c = { ...c, revision: snapshot.calendars.find(v => v.id === c.id)?.revision };
  }
  return sql(`SELECT crm_calendar_save('${L}',${literal(c)});`, actor);
};
const payload = (start, name = 'One') => ({
  kind: 'book', key: randomUUID(), starts_at: start, adult_name: `Synthetic ${name}`, athlete_name: `Athlete ${name}`,
  phone: '+15005550777', age: 10, email: 'synthetic@example.test',
});
const hash = token => createHash('sha256').update(token).digest('hex');
const execute = (cmd, token = 'synthetic-management-only', slug = cfg.slug) =>
  sql(`SELECT crm_lead_execute(${literal(slug)}#>>'{}',${literal(cmd)},'${hash(token)}');`);
before(() => execFileSync('python', ['scripts/crm-preview.py', 'reset'], { stdio: 'pipe', env: process.env }));
test('persisted lead calendar scheduling contract', async t => {
  let calendar, appointment;
  await t.test('configuration permissions, validation and refresh persistence', async () => {
    await sql(`INSERT INTO coach_availability(coach_id,tenant_id,location_id,day_of_week,start_time,end_time)
      SELECT h::uuid,'${T}','${L}',d,'00:00','23:59' FROM unnest(ARRAY['${H}','${H2}']) h CROSS JOIN generate_series(0,6) d; SELECT true;`);
    await assert.rejects(() => save(cfg, staff), /Manager permission/);
    await assert.rejects(() => save({ ...cfg, timezone: 'Not/AZone' }), /timezone/);
    await assert.rejects(() => save({ ...cfg, hosts: [] }), /host/);
    await assert.rejects(() => save({ ...cfg, cage: 'invented' }), /resource/);
    await assert.rejects(() => save({ ...cfg, before: null }), /Explicit/);
    await assert.rejects(() => save({ ...cfg, weekly: [] }), /weekly/);
    await assert.rejects(() => save({ ...cfg, weekly: cfg.weekly.map(d => ({ ...d, windows: [{ start: '18:00', end: '17:00' }] })) }), /Window end/);
    const snapshot = await save(cfg); calendar = snapshot.calendars.find(c => c.slug === cfg.slug);
    assert.ok(calendar.id); assert.equal(snapshot.manage, true);
    assert.equal((await sql(`SELECT crm_calendar_snapshot('${L}');`, staff)).manage, false);
    await assert.rejects(() => sql(`SELECT crm_calendar_snapshot('20000000-0000-0000-0000-000000000002');`, staff), /authorized/);
    await assert.rejects(() => sql(`SELECT * FROM crm_lead_appointments;`, staff), /permission denied/);
  });
  await t.test('anonymous booking persists canonical reservation, CRM contact and opportunity without consent or identity claims', async () => {
    const cmd = payload('2030-02-04T18:00:00Z');
    appointment = await execute(cmd);
    assert.equal(appointment.duration, 60);
    assert.equal(appointment.status, 'confirmed'); assert.ok(appointment.id);
    assert.deepEqual(await execute(cmd), appointment);
    await assert.rejects(() => execute({ ...cmd, adult_name: 'Changed' }), /reused/);
    const rows = await sql(`SELECT jsonb_build_object('kid',t.kid_id,'family',t.family_id,'data',t.data,
      'opportunity',EXISTS(SELECT 1 FROM crm_suite_records r WHERE r.kind='opportunity' AND r.external_key=t.id::text),
      'messages',(SELECT count(*) FROM crm_outbox WHERE thread_id=t.id))
      FROM crm_lead_appointments a JOIN crm_threads t ON t.id=a.thread_id WHERE a.id='${appointment.id}';`);
    assert.equal(rows.kid, null); assert.equal(rows.family, null); assert.equal(rows.data.verified, false);
    assert.equal(rows.data.consent, false); assert.equal(rows.messages, 0); assert.equal(rows.opportunity, true);
    assert.equal(rows.data.stage, 'Evaluation booked');
  });
  await t.test('member writes cannot overlap lead host or cage, including buffer-only overlaps', async () => {
    await assert.rejects(() => sql(`INSERT INTO bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,status)
      VALUES('${T}','${L}','40000000-0000-0000-0000-000000000001','${H}',
      '60000000-0000-0000-0000-000000000001','2030-02-04T19:05Z','2030-02-04T20:05Z','confirmed');`), /conflict/);
    await assert.rejects(() => execute(payload('2030-02-04T18:00Z', 'Duplicate')), /available/);
    const contacts = await sql(`SELECT count(*) FROM crm_threads WHERE phone='+15005550777';`);
    assert.equal(contacts, 1, 'Failed booking must roll back the contact too');
  });
  await t.test('shared pool chooses one other host when first is busy; shared phones remain separate', async () => {
    // Deliberately synthetic capacity for this two-host scenario, not a live policy.
    await sql(`UPDATE scheduling_location_rules SET lesson_capacity=2 WHERE location_id='${L}'; SELECT true;`);
    await sql(`INSERT INTO bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,status)
      VALUES('${T}','${L}','40000000-0000-0000-0000-000000000001','${H}',
      '60000000-0000-0000-0000-000000000001','2030-02-05T18:00Z','2030-02-05T19:00Z','confirmed'); SELECT true;`);
    const second = await execute(payload('2030-02-05T18:00Z', 'Two'), 'second-token');
    assert.equal(second.host, 'Second Coach');
    const contact = await sql(`SELECT t.data FROM crm_lead_appointments a JOIN crm_threads t ON t.id=a.thread_id WHERE a.id='${second.id}';`);
    assert.equal(contact.hold, 'identity review'); assert.equal(contact.verified, false);
    await sql(`UPDATE scheduling_location_rules SET lesson_capacity=1 WHERE location_id='${L}'; SELECT true;`);
  });
  await t.test('simultaneous last-slot requests commit one reservation and one contact', async () => {
    const results = await Promise.allSettled([
      execute(payload('2030-02-06T18:00Z', 'Race A'), 'race-a'),
      execute(payload('2030-02-06T18:00Z', 'Race B'), 'race-b'),
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter(r => r.status === 'rejected').length, 1);
  });
  await t.test('rescheduling is atomic, idempotent, rejects bad tokens and cancels durably', async () => {
    const busy = { kind: 'reschedule', key: randomUUID(), starts_at: '2030-02-05T18:00Z' };
    await assert.rejects(() => execute(busy), /available/);
    assert.equal((await execute({ kind: 'manage' })).starts_at, appointment.starts_at);
    await assert.rejects(() => execute({ kind: 'manage' }, 'wrong-token'), /invalid/);
    const cmd = { kind: 'reschedule', key: randomUUID(), starts_at: '2030-02-07T18:00Z' };
    const moved = await execute(cmd); assert.notEqual(moved.starts_at, appointment.starts_at);
    assert.deepEqual(await execute(cmd), moved);
    const cancel = { kind: 'cancel', key: randomUUID() };
    assert.equal((await execute(cancel)).status, 'cancelled');
    assert.equal((await execute(cancel)).status, 'cancelled');
    assert.equal((await execute({ kind: 'manage' })).status, 'cancelled');
    await assert.rejects(() => execute({ ...cmd, key: randomUUID() }), /upcoming/);
  });
  await t.test('dated closures, host-specific exceptions, notice and deactivation fail closed', async () => {
    await save({ ...calendar, exceptions: [{ date: '2030-03-04', windows: [] }] });
    await assert.rejects(() => execute(payload('2030-03-04T18:00Z')), /available/);
    await save({ ...calendar, exceptions: [{ date: '2030-03-04', host_id: H, windows: [] }] });
    const other = await execute(payload('2030-03-04T18:00Z'), 'host-exception');
    assert.equal(other.host, 'Second Coach');
    await save({ ...calendar, active: false });
    await assert.rejects(() => execute(payload('2030-03-05T18:00Z')), /available/);
    await assert.rejects(() => sql(`SELECT crm_calendar_public('${cfg.slug}','2030-03-05');`), /unavailable/);
    await save(calendar);
    await assert.rejects(() => execute(payload('2020-03-04T18:00Z')), /available/);
    await assert.rejects(() => execute(payload('2100-03-04T18:00Z')), /available/);
  });
  await t.test('DST slots use real instants, omit spring gaps and distinguish repeated fall hours', async () => {
    const foldCfg = { ...calendar, slug: 'dst-synthetic', id: '', before: 0, after: 0, duration: 60,
      weekly: cfg.weekly.map(d => ({ ...d, windows: [{ start: '00:00', end: '04:00' }] })) };
    await save(foldCfg);
    const spring = await sql(`SELECT crm_calendar_public('dst-synthetic','2030-03-10');`);
    const autumn = await sql(`SELECT crm_calendar_public('dst-synthetic','2030-11-03');`);
    const hours = slots => slots.map(s => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', hour: '2-digit' }).format(new Date(s.starts_at)));
    assert.ok(!hours(spring.slots).includes('02'));
    assert.equal(hours(autumn.slots).filter(h => h === '01').length, 1,
      'Only repeated-hour intervals with matching wall duration are bookable');
    assert.equal(new Set(autumn.slots.map(s => s.starts_at)).size, autumn.slots.length);
  });
  await t.test('staff HTTP rejects unauthorized location; public endpoint retry returns same management capability', async () => {
    const handlers = calendarHandlers(async () => staff);
    assert.equal((await handlers.GET(new Request('http://fixture/api/crm/calendars?location_id=20000000-0000-0000-0000-000000000002'))).status, 403);
    const cmd = { ...payload('2030-04-01T18:00Z'), slug: cfg.slug };
    const request = () => new Request('http://fixture/api/crm/lead-booking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
    const first = await publicCalendar(request()); assert.equal(first.status, 200);
    const a = await first.json(), b = await (await publicCalendar(request())).json();
    assert.equal(a.token, b.token); assert.equal(a.appointment.id, b.appointment.id);
    assert.ok(!JSON.stringify(a.appointment).includes(cmd.email));
  });
  await t.test('staff reschedule uses the same conflict contract and location grants without exposing a token', async () => {
    const original = await execute(payload('2030-05-01T18:00Z'), 'staff-change');
    const key = randomUUID();
    const result = await sql(`SELECT crm_calendar_reschedule('${L}','${original.id}','2030-05-02T18:00Z','${key}');`, staff);
    assert.equal(new Date(result.appointments.find(a => a.id === original.id).starts_at).toISOString(), '2030-05-02T18:00:00.000Z');
    assert.ok(!JSON.stringify(result).includes(hash('staff-change')));
    await assert.rejects(() => sql(`SELECT crm_calendar_reschedule('20000000-0000-0000-0000-000000000002','${original.id}','2030-05-03T18:00Z','${randomUUID()}');`, staff), /authorized/);
    await assert.rejects(() => sql(`SELECT crm_calendar_outcome('${L}','${original.id}','completed');`, staff), /state/);
    const cancelled = await sql(`SELECT crm_calendar_outcome('${L}','${original.id}','cancelled');`, staff);
    assert.equal(cancelled.appointments.find(a => a.id === original.id).status, 'cancelled');
  });
  await t.test('reschedule times ignore the appointment being moved, unlike the public lookup', async () => {
    const original = await execute(payload('2030-07-10T18:00Z', 'Mover'), 'self-exclusion');
    const handlers = calendarHandlers(async () => staff);
    const get = query => handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&${query}`));
    const times = list => list.map(slot => new Date(slot.starts_at).toISOString());
    const open = await (await publicCalendar(new Request(`http://fixture/api/crm/lead-booking?preview=1&slug=${cfg.slug}&date=2030-07-10`))).json();
    // One hour later overlaps only this appointment's own buffer.
    const nextHour = '2030-07-10T19:00:00.000Z';
    assert.ok(!times(open.calendar.slots).includes(nextHour));
    const body = await (await get(`reschedule_id=${original.id}&date=2030-07-10`)).json();
    assert.equal(body.error, undefined);
    const { reschedule } = body;
    assert.equal(reschedule.timezone, cfg.timezone);
    assert.ok(times(reschedule.slots).includes(nextHour));
    assert.ok(!times(reschedule.slots).includes('2030-07-10T18:00:00.000Z'), 'The current time is not a move');
    const saved = await sql(`SELECT crm_calendar_reschedule('${L}','${original.id}','${nextHour}','${randomUUID()}');`, staff);
    assert.equal(new Date(saved.appointments.find(a => a.id === original.id).starts_at).toISOString(), nextHour);
    const foreign = await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=20000000-0000-0000-0000-000000000002&reschedule_id=${original.id}`));
    assert.equal(foreign.status, 403);
  });
  await t.test('configuration create retry and stale edits preserve the accepted configuration', async () => {
    const created = await save({ ...cfg, slug: 'config-retry' });
    const id = created.calendars.find(c => c.slug === 'config-retry').id;
    const replay = await save({ ...cfg, slug: 'config-retry' });
    assert.equal(replay.calendars.find(c => c.slug === 'config-retry').id, id);
    const record = replay.calendars.find(c => c.id === id);
    await save({ ...record, name: 'Reviewed name' });
    await assert.rejects(() => sql(`SELECT crm_calendar_save('${L}',${literal({ ...record, name: 'Stale overwrite' })});`, gm), /changed/);
  });
  await t.test('authenticated member inserts still work with the private prospect guard', async () => {
    await sql(`INSERT INTO bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,status)
      VALUES('${T}','${L}','40000000-0000-0000-0000-000000000001','${H}',
      '60000000-0000-0000-0000-000000000001','2030-06-01T18:00Z','2030-06-01T19:00Z','confirmed'); SELECT true;`, gm);
    await assert.rejects(() => execute(payload('2030-06-01T18:00Z'), 'member-first'), /available/);
  });
  await t.test('a booking waiting on configuration changes stores the newly committed buffer rules', async () => {
    const editing = localSQL(`BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('booking:${T}',0));
      UPDATE crm_lead_calendars SET data=jsonb_set(data,'{before}','30') WHERE slug='${cfg.slug}';
      SELECT pg_sleep(0.6); COMMIT;`);
    await new Promise(resolve => setTimeout(resolve, 200));
    const [_, appointment] = await Promise.all([editing, execute(payload('2030-07-01T18:00Z'), 'config-race')]);
    assert.equal(await localSQL(`SELECT before_minutes FROM crm_lead_appointments WHERE id='${appointment.id}';`), 30);
  });
  await t.test('booking detail lookup returns calendar metadata, direct booking fallback, and enforces location boundaries', async () => {
    const handlers = calendarHandlers(async () => staff);
    const booked = await execute(payload('2030-08-01T18:00Z', 'Detail'), 'detail-token');
    const bookingId = await localSQL(`SELECT to_json(booking_id) FROM crm_lead_appointments WHERE id='${booked.id}';`);

    // Lead-calendar appointment detail lookup
    const leadRes = await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&booking_id=${bookingId}`));
    assert.equal(leadRes.status, 200);
    const leadJson = await leadRes.json();
    assert.equal(leadJson.appointment.booking_id, bookingId);
    assert.equal(leadJson.appointment.appointment_id, booked.id);
    assert.equal(leadJson.appointment.calendar_name, cfg.name);
    assert.equal(leadJson.appointment.calendar_kind, 'Assessment');
    assert.equal(leadJson.appointment.duration_minutes, 60);
    assert.equal(leadJson.appointment.cage, 'Evaluation cage');
    assert.ok(leadJson.appointment.host_name);
    assert.ok(leadJson.appointment.location_name);
    assert.equal(leadJson.appointment.status, 'confirmed');

    // Direct booking without a lead calendar falls back to service & booking metadata
    const directId = randomUUID();
    await sql(`INSERT INTO bookings(id,tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,status,notes)
      VALUES('${directId}','${T}','${L}','40000000-0000-0000-0000-000000000001','${H}',
      '60000000-0000-0000-0000-000000000001','2030-08-02T18:00Z','2030-08-02T19:00Z','confirmed','Direct note'); SELECT true;`);
    const directRes = await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&booking_id=${directId}`));
    assert.equal(directRes.status, 200);
    const directJson = await directRes.json();
    assert.equal(directJson.appointment.booking_id, directId);
    assert.equal(directJson.appointment.appointment_id, null);
    assert.equal(directJson.appointment.calendar_name, null);
    assert.equal(directJson.appointment.calendar_kind, null);
    assert.ok(directJson.appointment.service_name);
    assert.ok(directJson.appointment.host_name);
    assert.equal(directJson.appointment.duration_minutes, 60);
    assert.equal(directJson.note, 'Direct note');

    // Unauthorized location booking is never returned
    const otherLoc = '20000000-0000-0000-0000-000000000002';
    const otherHandlers = calendarHandlers(async () => ({ ...staff, locations: [{ id: otherLoc }] }));
    const unauthBookingRes = await otherHandlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${otherLoc}&booking_id=${directId}`));
    assert.equal(unauthBookingRes.status, 200);
    assert.equal((await unauthBookingRes.json()).appointment, null);
    const unauthStatusRes = await otherHandlers.POST(new Request(`http://fixture/api/crm/calendars?location_id=${otherLoc}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: { kind: 'booking_outcome', booking_id: directId, status: 'cancelled' } }),
    }));
    assert.equal(unauthStatusRes.status, 409);

    // Status updates by booking_id: future lead appointment rejects completed, allows cancelled
    const post = (command) => handlers.POST(new Request(`http://fixture/api/crm/calendars?location_id=${L}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ command }),
    }));
    const badFuture = await post({ kind: 'booking_outcome', booking_id: bookingId, status: 'completed' });
    assert.equal(badFuture.status, 409);
    const cancelLead = await post({ kind: 'booking_outcome', booking_id: bookingId, status: 'cancelled' });
    assert.equal(cancelLead.status, 200);
    const afterLeadCancel = await (await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&booking_id=${bookingId}`))).json();
    assert.equal(afterLeadCancel.appointment.status, 'cancelled');

    // Status updates for direct booking: Showed (completed) and No-show
    const directShowed = await post({ kind: 'booking_outcome', booking_id: directId, status: 'completed' });
    assert.equal(directShowed.status, 200);
    const afterDirect = await (await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&booking_id=${directId}`))).json();
    assert.equal(afterDirect.appointment.status, 'completed');

    const directNoShowId = randomUUID();
    await sql(`INSERT INTO bookings(id,tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,status)
      VALUES('${directNoShowId}','${T}','${L}','40000000-0000-0000-0000-000000000001','${H}',
      '60000000-0000-0000-0000-000000000001','2030-08-04T18:00Z','2030-08-04T19:00Z','confirmed'); SELECT true;`);
    const directNoShow = await post({ kind: 'booking_outcome', booking_id: directNoShowId, status: 'no_show' });
    assert.equal(directNoShow.status, 200);
    const afterNoShow = await (await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&booking_id=${directNoShowId}`))).json();
    assert.equal(afterNoShow.appointment.status, 'no_show');
  });
  await t.test('staff booking with thread_id attaches to the open contact even when a newer contact shares the same email', async () => {
    const { execFileSync: runPsql } = require('node:child_process');
    const migrationSql = fs.readFileSync('supabase/migrations/20261224210001_crm_lead_booking_thread_id.sql', 'utf8');
    // The isolated calendar-check profile only loads the 4-arg crm_suite_emit; bridge the 5-arg signature used in production migrations.
    await sql(`
      DO $$ BEGIN
        IF to_regprocedure('public.crm_suite_emit(uuid,text,uuid,text,jsonb)') IS NULL THEN
          CREATE FUNCTION public.crm_suite_emit(p_location uuid, p_event text, p_thread uuid, p_key text, p_meta jsonb)
          RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
          BEGIN
            PERFORM public.crm_suite_emit(p_location, p_event, p_thread, p_key);
          END; $fn$;
        END IF;
      END $$;
      SELECT true;
    `);
    runPsql('psql', ['-XqAt', '-h', '/tmp/crm-calendar-check-pg', '-p', '15439', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
      input: migrationSql,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const sharedEmail = 'shared-family@example.test';
    const olderThreadId = randomUUID();
    const newerThreadId = randomUUID();
    const otherLoc = '20000000-0000-0000-0000-000000000002';
    const foreignThreadId = randomUUID();
    await sql(`
      INSERT INTO crm_threads(id, tenant_id, location_id, phone, created_at, data)
      VALUES
        ('${olderThreadId}', '${T}', '${L}', '+15005550901', '2026-01-01T10:00:00Z',
          '{"parent":"Older Contact","athlete":"Older Kid","email":"${sharedEmail}","stage":"New inquiry"}'::jsonb),
        ('${newerThreadId}', '${T}', '${L}', '+15005550902', '2026-06-01T10:00:00Z',
          '{"parent":"Newer Contact","athlete":"Newer Kid","email":"${sharedEmail}","stage":"New inquiry"}'::jsonb),
        ('${foreignThreadId}', '${T}', '${otherLoc}', '+15005550903', '2026-06-02T10:00:00Z',
          '{"parent":"Foreign Contact","athlete":"Foreign Kid","email":"foreign@example.test","stage":"New inquiry"}'::jsonb);
      SELECT true;
    `);

    const handlers = calendarHandlers(async () => staff);
    const post = (command) => handlers.POST(new Request(`http://fixture/api/crm/calendars?location_id=${L}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ command }),
    }));

    // Invalid thread_id is rejected before reaching SQL.
    const badThread = await post({
      kind: 'book', slug: cfg.slug, key: randomUUID(), starts_at: '2030-09-01T18:00:00Z',
      thread_id: 'not-a-uuid', adult_name: 'Older Contact', athlete_name: 'Older Kid',
      age: 12, phone: '+15005550901', email: sharedEmail,
    });
    assert.equal(badThread.status, 409);

    // Staff booking with olderThreadId attaches to olderThreadId despite newerThreadId sharing the same email.
    const bookedRes = await post({
      kind: 'book', slug: cfg.slug, key: randomUUID(), starts_at: '2030-09-02T18:00:00Z',
      thread_id: olderThreadId, adult_name: 'Older Contact', athlete_name: 'Older Kid',
      age: 12, phone: '+15005550999', email: sharedEmail,
    });
    assert.equal(bookedRes.status, 200);
    const { appointment: bookedAppt } = await bookedRes.json();
    assert.ok(bookedAppt?.id);

    const linkage = await sql(`
      SELECT jsonb_build_object('appt_thread', a.thread_id, 'booking_prospect', b.crm_prospect_id)
      FROM crm_lead_appointments a
      JOIN bookings b ON b.id = a.booking_id
      WHERE a.id = '${bookedAppt.id}';
    `);
    assert.equal(linkage.appt_thread, olderThreadId);
    assert.equal(linkage.booking_prospect, olderThreadId);

    // ContactAppointmentsPanel lookup immediately returns the appointment for olderThreadId and not newerThreadId.
    const olderList = await (await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&thread_ids=${olderThreadId}`))).json();
    assert.equal(olderList.appointments.length, 1);
    assert.equal(olderList.appointments[0].appointment_id, bookedAppt.id);

    const newerList = await (await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}&thread_ids=${newerThreadId}`))).json();
    assert.equal(newerList.appointments.length, 0);

    // A thread_id from another location must never be attached to a booking in location L.
    const foreignRes = await post({
      kind: 'book', slug: cfg.slug, key: randomUUID(), starts_at: '2030-09-03T18:00:00Z',
      thread_id: foreignThreadId, adult_name: 'Cross Loc', athlete_name: 'Cross Kid',
      age: 12, phone: '+15005550998', email: sharedEmail,
    });
    assert.equal(foreignRes.status, 200);
    const { appointment: foreignAppt } = await foreignRes.json();
    const foreignLink = await sql(`SELECT to_json(thread_id) FROM crm_lead_appointments WHERE id = '${foreignAppt.id}';`);
    assert.notEqual(foreignLink, foreignThreadId);
    assert.equal(foreignLink, newerThreadId);
  });
});
test('staging calendar and legacy suite contrast overrides stay explicitly scoped', () => {
  const calendars = fs.readFileSync('portal/components/crm/crm-lead-calendars.css', 'utf8');
  const suite = fs.readFileSync('portal/components/crm/suite.css', 'utf8');
  const reschedule = fs.readFileSync('portal/components/crm/CRMAppointmentReschedule.tsx', 'utf8');
  assert.match(calendars, /\.clubhouse-crm\.crm-integrated \.clc \.clc-field \{ background:var\(--ui-surface-1\);color:var\(--ui-text\)/);
  assert.match(suite, /\.clubhouse-crm\.crm-integrated \.clubhouse-suite \{/);
  assert.match(suite, /--suite-cream:var\(--ui-text\)/);
  assert.doesNotMatch(reschedule, /className="crm-btn"/);
  assert.match(reschedule, /ui-btn ui-btn--secondary/);
  assert.match(reschedule, /ui-btn ui-btn--primary/);
  assert.match(reschedule, /className="ui-input"/);
});
