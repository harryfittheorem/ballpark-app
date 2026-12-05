const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { execFileSync } = require('node:child_process');
process.env.CRM_REHEARSAL_PROFILE = 'contact-experience-acceptance';
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const { localSQL, localExecute, localSnapshot, literal, fixtureLocation: L, fixtureTenant: T } = require('../lib/crm/local.ts');
const { pilotRPC } = require('../lib/crm/pilot.ts');
const actor = { userId: '90000000-0000-0000-0000-000000000001', role: 'owner', tenantId: T };
const thread = '70000000-0000-0000-0000-000000000001';
let seq = 0;
const run = async (kind, extra = {}, who = actor) => {
  const state = await localSnapshot(L, who);
  return localExecute(L, { kind, key: `contact:${++seq}`, thread_id: thread,
    revision: state.threads.find(t => t.id === thread).revision, ...extra }, who);
};
const prepare = () => localSQL(`SELECT crm_pilot_prepare('${L}',NULL,true);`);
const row = key => localSQL(`SELECT to_jsonb(o) FROM crm_outbox o WHERE logical_key=${literal(key)}#>>'{}';`);
before(async () => {
  execFileSync('python', ['scripts/crm-preview.py', 'reset'], { cwd: require('node:path').resolve(__dirname, '../..'), env: process.env, stdio: 'pipe' });
  await localSQL(`UPDATE crm_threads SET family_id=NULL,kid_id=NULL,data=data||
    '{"verified":false,"consent":false,"voice_consent":false,"contact_reviewed":false,"recipient_timezone":null,"booking":null,"hold":null,"events":[]}' WHERE id='${thread}';
    SELECT true;`);
  const current = await localSnapshot(L, actor);
  const phone = current.threads.find(t => t.id === thread).phone;
  await pilotRPC({...actor,preview:true},'crm_pilot_manage',{p_location:L,p_action:'configure',p_payload:{
    operator_id: actor.userId, staff_handset: '+15005550115',
    approved_numbers: [current.location.sender, phone, '+15005550115'],
    approval: 'Synthetic contact experience acceptance; no provider calls',
  }});
  await localSQL(`UPDATE crm_locations SET dispatch_policy='{"start_hour":0,"end_hour":24,"daily_cap":100,"approval":"Synthetic fixture only"}' WHERE location_id='${L}'; SELECT true;`);
  await pilotRPC({...actor,preview:true},'crm_pilot_manage',{p_location:L,p_action:'start',p_payload:{confirm:'STAFF ONLY'}});
});
test('reviewed contact replies retain consent, guardian, timing and no-duplicate protections', async t => {
  await t.test('initial reply is retained, not attempted, without contact review', async () => {
    await run('send', { key: 'initial-held', text: 'Synthetic staff reviewed reply' });
    assert.deepEqual(await prepare(), []);
    assert.equal((await row('initial-held')).status, 'held');
  });
  await t.test('contact review needs a valid timezone and cannot infer guardian or consent', async () => {
    await assert.rejects(() => run('contact_review', { contact_name: 'Staff tester', text: 'Staff handset checked', recipient_timezone: 'Not/AZone' }), /timezone/);
    const result = await run('contact_review', { contact_name: 'Staff tester', text: 'Approved synthetic staff handset reviewed',
      recipient_timezone: 'America/Chicago', staff_test: true });
    const contact = result.threads.find(t => t.id === thread);
    assert.equal(contact.contact_reviewed, true);
    assert.equal(contact.contact_kind, 'staff_test');
    assert.equal(contact.verified, false);
    assert.equal(contact.consent, false);
    assert.equal(contact.family_id, null);
    assert.equal((await row('initial-held')).status, 'held');
    await assert.rejects(() => run('release_message', { message_id: undefined }), /invalid input|Only unattempted/);
  });
  await t.test('agent cannot review a contact; contact review cannot book an athlete', async () => {
    await assert.rejects(() => run('contact_review', { source: 'agent', contact_name: 'Synthetic', text: 'Not authorized', recipient_timezone: 'America/Chicago' }), /Explicit staff/);
    await assert.rejects(() => run('book', { slot_id: '00000000-0000-0000-0000-000000000001' }), /guardian|verified|selection|slot/i);
    const other = { ...actor, tenantId: '10000000-0000-0000-0000-000000000002', userId: '90000000-0000-0000-0000-000000000002', role: 'coach' };
    await assert.rejects(() => localExecute(L, { kind: 'contact_review', key: 'cross-location', thread_id: thread,
      revision: 0, contact_name: 'Forbidden', text: 'Forbidden', recipient_timezone: 'America/Chicago' }, other), /authorized/);
  });
  await t.test('explicit permission and re-review release the original held reply once', async () => {
    await run('consent', { channel: 'sms', text: 'Synthetic staff-only SMS approval' });
    const held = await row('initial-held');
    const state = await localSnapshot(L, actor);
    const command = { kind: 'release_message', key: 'review-held-once', thread_id: thread,
      revision: state.threads.find(t => t.id === thread).revision, message_id: held.id };
    await localExecute(L, command, actor);
    await localExecute(L, command, actor);
    assert.equal((await row('review-held-once')).status, 'queued');
    assert.equal(await localSQL(`SELECT count(*) FROM crm_outbox WHERE id='${held.id}';`), 1);
    const prepared = await prepare();
    assert.equal(prepared.length, 1);
    await run('cancel_message', { message_id: held.id });
    assert.equal(await localSQL(`SELECT crm_pilot_begin('${prepared[0]}');`), null);
  });
  await t.test('future scheduled sends are not prepared, are idempotent and can be cancelled', async () => {
    const state = await localSnapshot(L, actor);
    const command = { kind: 'send_later', key: 'schedule-once', thread_id: thread,
      revision: state.threads.find(t => t.id === thread).revision, text: 'Synthetic scheduled reply',
      scheduled_at: new Date(Date.now() + 3600000).toISOString() };
    await localExecute(L, command, actor);
    await localExecute(L, command, actor);
    const scheduled = await row('schedule-once');
    assert.ok(scheduled.scheduled_at);
    assert.deepEqual(await prepare(), []);
    assert.equal(scheduled.attempted_at, null);
    await run('cancel_message', { message_id: scheduled.id });
    assert.equal((await row('schedule-once')).status, 'suppressed');
  });
  await t.test('STOP still blocks reviewed contacts and uncertain messages cannot be released', async () => {
    await run('send', { key: 'uncertain', text: 'Synthetic unknown outcome' });
    const uncertain = await row('uncertain');
    await localSQL(`UPDATE crm_outbox SET status='unknown',attempted_at=now() WHERE id='${uncertain.id}'; SELECT true;`);
    await assert.rejects(() => run('release_message', { message_id: uncertain.id }), /uncertain outcomes/);
    await run('send', { key: 'stop-pending', text: 'Never send after STOP' });
    await localSQL(`UPDATE crm_threads SET data=data||'{"hold":"STOP"}' WHERE id='${thread}'; SELECT true;`);
    assert.deepEqual(await prepare(), []);
    assert.match((await row('stop-pending')).reason, /STOP/);
    assert.equal(await localSQL(`SELECT count(*) FROM crm_pilot_attempts WHERE phase='attempting';`), 0);
  });
});
