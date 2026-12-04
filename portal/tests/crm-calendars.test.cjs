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
});
test('staging calendar and legacy suite contrast overrides stay explicitly scoped', () => {
  const calendars = fs.readFileSync('portal/components/crm/crm-lead-calendars.css', 'utf8');
  const suite = fs.readFileSync('portal/components/crm/suite.css', 'utf8');
  assert.match(calendars, /\.clubhouse-crm\.crm-integrated \.clc \.clc-field \{ background:var\(--ui-surface-1\);color:var\(--ui-text\)/);
  assert.match(suite, /\.clubhouse-crm\.crm-integrated \.clubhouse-suite \{/);
  assert.match(suite, /--suite-cream:var\(--ui-text\)/);
});
