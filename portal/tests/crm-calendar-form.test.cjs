const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file);
const {
  applyCalendarDefaults, blankCalendar, calendarToForm, calendarDetailsErrors, calendarHoursErrors,
  calendarLinkErrors, calendarPayload, calendarDraftKey, calendarTimezoneOptions, readCalendarDraft,
} = require('../lib/crm/calendar-form.ts');
const snapshot = {
  timezone: 'America/New_York', hosts: [{ id: 'coach-a' }, { id: 'coach-b' }],
  services: [{ id: 'assessment', duration: 45 }], resources: [{ cage: 'Cage A' }],
};
const complete = () => ({
  ...blankCalendar(snapshot.timezone), mode: 'Personal', active: true, name: 'Morning assessments', hosts: ['coach-a'],
  service_id: 'assessment', duration: '45', cage: 'Cage A',
  before: '0', after: '0', notice: '0', horizon: '30',
  weekly: Array.from({ length: 7 }, (_, day) => ({ day, windows: day === 1 ? [{ start: '09:00', end: '12:00' }] : [] })),
});
test('new calendar uses the configured timezone but assumes no booking policy', () => {
  const form = blankCalendar(snapshot.timezone);
  assert.equal(form.active, false);
  assert.equal(form.mode, 'Calendar only');
  assert.deepEqual(form.hosts, []);
  assert.equal(form.timezone, snapshot.timezone);
  for (const key of ['before', 'after', 'notice', 'horizon']) assert.equal(form[key], '');
  assert.equal(calendarDetailsErrors(form, snapshot).timezone, undefined);
  assert.ok(calendarHoursErrors(form).horizon);
  assert.ok(calendarDetailsErrors({ ...form, timezone: '' }, snapshot).timezone);
});
test('valid details accept any duration and one or more staff without a resource', () => {
  const form = complete();
  assert.deepEqual(calendarDetailsErrors(form, snapshot), {});
  assert.equal(calendarDetailsErrors({ ...form, duration: '30' }, snapshot).duration, undefined);
  assert.equal(calendarDetailsErrors({ ...form, duration: '30' }, { ...snapshot, services: [] }).duration, undefined);
  assert.equal(calendarDetailsErrors({ ...form, duration: '30' }, snapshot).service_id, undefined);
  assert.match(calendarDetailsErrors({ ...form, hosts: ['coach-a', 'coach-b'] }, snapshot).hosts, /one staff member/);
  assert.equal(calendarDetailsErrors({ ...form, mode: 'Shared pool', hosts: ['coach-a', 'coach-b'] }, snapshot).hosts, undefined);
  assert.equal(calendarDetailsErrors({ ...form, mode: 'Calendar only', hosts: [] }, snapshot).hosts, undefined);
  assert.match(calendarDetailsErrors({ ...form, mode: 'Calendar only', hosts: ['coach-a'] }, snapshot).hosts, /must not assign staff/);
  assert.ok(calendarDetailsErrors({ ...form, hosts: ['other-location'] }, snapshot).hosts);
  assert.equal(calendarDetailsErrors({ ...form, cage: 'unavailable' }, snapshot).cage, undefined);
  assert.equal(calendarDetailsErrors({ ...form, cage: '' }, { ...snapshot, services: [], resources: [] }).cage, undefined);
  const prepared = applyCalendarDefaults({ ...form, service_id: '', cage: 'unavailable', before: '', after: '' }, snapshot);
  assert.equal(prepared.service_id, 'assessment');
  assert.equal(prepared.cage, '');
  assert.equal(prepared.before, '0');
  assert.equal(prepared.after, '0');
  const open = applyCalendarDefaults({ ...form, duration: '30', service_id: '', cage: '' }, { ...snapshot, services: [], resources: [] });
  assert.equal(open.service_id, '');
  assert.equal(open.cage, '');
  assert.equal(open.duration, '30');
});
test('weekly windows reject backwards and overlapping times but allow adjacent windows', () => {
  const form = complete();
  assert.deepEqual(calendarHoursErrors(form), {});
  form.weekly[1].windows.push({ start: '11:00', end: '14:00' });
  assert.match(calendarHoursErrors(form).availability, /overlapping/);
  form.weekly[1].windows[1].start = '12:00';
  assert.deepEqual(calendarHoursErrors(form), {});
  form.weekly[1].windows[1].end = '11:00';
  assert.match(calendarHoursErrors(form).availability, /end time/);
});
test('active calendars need hours while inactive calendars can remain fully closed', () => {
  const form = { ...complete(), active: true }; form.weekly.forEach(d => { d.windows = []; });
  assert.ok(calendarHoursErrors(form).availability);
  assert.equal(calendarHoursErrors({ ...form, active: false }).availability, undefined);
});
test('booking rules require whole nonnegative values and a positive horizon', () => {
  for (const key of ['before', 'after', 'notice', 'horizon']) {
    assert.ok(calendarHoursErrors({ ...complete(), [key]: '' })[key]);
    assert.ok(calendarHoursErrors({ ...complete(), [key]: '-1' })[key]);
    assert.ok(calendarHoursErrors({ ...complete(), [key]: '1.5' })[key]);
  }
  assert.ok(calendarHoursErrors({ ...complete(), horizon: '0' }).horizon);
  assert.deepEqual(calendarHoursErrors({ ...complete(), horizon: '1' }), {});
});
test('special dates validate exact dates, host scope, duplicate entries and multiple windows', () => {
  const form = complete();
  form.exceptions = [{ date: '2026-12-24', host_id: 'coach-a', windows: [{ start: '09:00', end: '11:00' }, { start: '12:00', end: '14:00' }] }];
  assert.deepEqual(calendarHoursErrors(form), {});
  assert.ok(calendarHoursErrors({ ...form, exceptions: [...form.exceptions, form.exceptions[0]] }).exceptions);
  assert.ok(calendarHoursErrors({ ...form, exceptions: [{ ...form.exceptions[0], date: '2026-02-30' }] }).exceptions);
  assert.ok(calendarHoursErrors({ ...form, exceptions: [{ ...form.exceptions[0], host_id: 'coach-b' }] }).exceptions);
  form.exceptions[0].windows[1].start = '10:00';
  assert.match(calendarHoursErrors(form).availability, /overlapping/);
});
test('editing preserves revision, timezone, status and every time window while allowing custom URL slug updates', () => {
  const original = { ...calendarPayload(complete()), id: 'existing', slug: 'immutable-public-link', revision: 7, timezone: 'America/Denver', active: false };
  original.weekly[1].windows.push({ start: '14:00', end: '17:00' });
  original.exceptions = [{ date: '2026-12-25', host_id: 'coach-a', windows: [] }];
  const form = calendarToForm(original);
  assert.deepEqual(calendarPayload(form), original);
  form.weekly[1].windows[0].start = '08:00';
  assert.equal(original.weekly[1].windows[0].start, '09:00');
  assert.deepEqual(calendarLinkErrors(form), {});
  assert.deepEqual(calendarLinkErrors({ ...form, slug: 'custom-eval-link' }), {});
  assert.equal(calendarPayload({ ...form, slug: 'custom-eval-link' }).slug, 'custom-eval-link');
  assert.ok(calendarLinkErrors({ ...form, slug: 'INVALID URL' }).slug);
});
test('calendar editor renders Description, editable Custom URL, and selectable Timezone on Step 1', () => {
  const editorSrc = fs.readFileSync(require('node:path').join(__dirname, '../components/crm/CRMCalendarEditor.tsx'), 'utf8');
  const step1 = editorSrc.slice(editorSrc.indexOf('{step === 1 &&'), editorSrc.indexOf('{step === 2 &&'));
  assert.match(step1, /label="Description"/);
  assert.match(step1, /label="Custom URL"/);
  assert.match(step1, /\/book-lead\//);
  assert.doesNotMatch(step1, /readOnly=\{\!\!form\.id\}/);
  assert.match(step1, /<select id="ccp-timezone"/);
  const nameIdx = step1.indexOf('label="Calendar name"');
  const descIdx = step1.indexOf('label="Description"');
  const slugIdx = step1.indexOf('label="Custom URL"');
  assert.ok(nameIdx !== -1 && descIdx > nameIdx && slugIdx > descIdx);

  const tzOptions = calendarTimezoneOptions('Asia/Kolkata', 'America/Chicago');
  assert.equal(tzOptions.common[0], 'America/Chicago');
  assert.ok(tzOptions.common.includes('Asia/Kolkata'));
  assert.ok(tzOptions.common.includes('America/Los_Angeles'));
  assert.equal(calendarDetailsErrors({ ...complete(), timezone: 'Asia/Kolkata' }, snapshot).timezone, undefined);
  assert.ok(calendarDetailsErrors({ ...complete(), timezone: 'Invalid/Zone' }, snapshot).timezone);
});
test('session drafts stay scoped to user and location and malformed drafts fail explicitly', () => {
  assert.notEqual(calendarDraftKey('a', 'one'), calendarDraftKey('b', 'one'));
  assert.notEqual(calendarDraftKey('a', 'one'), calendarDraftKey('a', 'two'));
  assert.equal(readCalendarDraft(null), null);
  assert.deepEqual(readCalendarDraft(JSON.stringify(blankCalendar(snapshot.timezone))), blankCalendar(snapshot.timezone));
  assert.throws(() => readCalendarDraft('{bad'));
  assert.throws(() => readCalendarDraft(JSON.stringify({ ...complete(), weekly: null })));
  assert.throws(() => readCalendarDraft(JSON.stringify({ ...complete(), exceptions: [{ date: 'x', windows: null }] })));
});
