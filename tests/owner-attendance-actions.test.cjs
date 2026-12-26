// The live (not sample data) attendance path with every server call faked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');
const sandbox = require('node:module').createRequire(path.join(repo, 'artifacts/mockup-sandbox/package.json'));
const React = sandbox('react');
const { act, create } = sandbox('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const inert = () => new Proxy(function () {}, {
  get: (_, key) => (key === '__esModule' ? true : key === 'then' ? undefined : inert()),
  apply: () => inert(),
});

function load(file, mocks) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => (id in mocks ? mocks[id] : id === 'react' || id.startsWith('react/') ? sandbox(id) : inert()),
    mod,
    mod.exports,
  );
  return mod.exports;
}

const errors = load('src/utils/error.ts', {});
const messages = load('src/owner/attendanceMessages.ts', { '@/utils/error': errors });
const logic = load('src/owner/logic.ts', {});
const { ownerReducer } = load('src/owner/reducer.ts', {
  './logic': logic,
  './signupPreserve': { preserveSignupOnReplace: (_, next) => next },
});

const LOCATION = '20000000-0000-0000-0000-00000000000a';
const person = (bookingId, extra) => ({
  bookingId, memberId: bookingId, kidId: bookingId, name: bookingId, personKind: 'member', leadAppointmentId: null,
  status: 'expected', checkedInAt: null, credits: 3, ...extra,
});
const board = (roster, coachId = null) => ({
  locationId: LOCATION, checklist: [], attention: [],
  sessions: [{ id: 's', locationId: LOCATION, startIso: new Date().toISOString(), coachId, bookingCategory: 'private', roster, waitlist: [], coaches: [] }],
});

async function workspace(roster, live, coachId) {
  const calls = [];
  const saved = board(roster, coachId);
  const money = { checkout: { note: 'sale in progress' }, signup: {}, drafts: [] };
  const record = (name, run = async () => {}) => (...args) => { calls.push([name, ...args]); return run(...args); };
  const fakes = {
    loadLiveOwner: async () => ({ notices: [], state: { locationId: LOCATION, members: [], threads: [], locations: [{ id: LOCATION, name: 'Gym', timezone: 'America/Chicago' }], todayByLocation: { [LOCATION]: saved }, money } }),
    loadLiveDay: record('reload', async () => ({ today: saved })),
    liveCheckIn: record('checkin', live.checkin),
    liveAssignCoach: record('assign', live.assign),
    liveNoShow: record('noshow', live.noshow),
    liveUndoNoShow: record('undo_noshow', live.undoNoShow),
    liveCancelSpot: record('cancel', live.cancel),
    liveLeadOutcome: record('lead', live.lead),
    liveBook: record('book', live.book),
  };
  const { OwnerWorkspace, useOwner } = load('src/owner/workspace.tsx', {
    './live': new Proxy(fakes, { get: (target, key) => target[key] ?? inert() }),
    './reducer': { ownerReducer },
    './logic': logic,
    './attendanceMessages': messages,
    './cancelSms': load('src/owner/cancelSms.ts', {}),
    './empty': { createEmptyOwnerState: () => ({ locationId: 'none', members: [], locations: [], todayByLocation: {}, money: { signup: {}, drafts: [] } }) },
    './ids': { isUuid: (value) => typeof value === 'string' && value.length === 36 },
    './cache': { readTodayCache: async () => null, writeTodayCache: async () => {} },
    './posStore': { posStore: { read: async () => null, write: async () => {} } },
    './qa': { holdFreshOnLoad: () => false, publishQaBridge: () => {} },
    '@/hooks/useAuth': { useAuth: () => ({ user: { id: 'u' }, rawAppRole: 'owner', tenantId: 't' }) },
    '@/utils/uuid': { uuidv4: () => 'id' },
    '@/utils/error': errors,
  });
  let owner;
  const Probe = () => { owner = useOwner(); return null; };
  await act(async () => { create(React.createElement(OwnerWorkspace, { preview: false }, React.createElement(Probe))); });
  const row = (id) => owner.today.sessions[0].roster.find((item) => item.bookingId === id);
  const run = async (action) => { let result; await act(async () => { result = await action(owner); }); return result; };
  return { calls, row, run, owner: () => owner, names: () => calls.map((call) => call[0]) };
}

test('an unassigned youth lesson asks for the instructor before calling the server', async () => {
  const phone = await workspace([person('kid')], {});
  const first = await phone.run((owner) => owner.checkIn('kid'));
  assert.equal(first.needsInstructor, true);
  assert.deepEqual(phone.calls, []);
  assert.equal((await phone.run((owner) => owner.checkIn('kid', 'coach-1'))).ok, true);
  assert.deepEqual(phone.calls[0], ['checkin', 'kid', 'coach-1']);
  assert.ok(phone.names().includes('reload'));
});

test('an assigned lesson saves in one tap, only once, and the row changes after the save', async () => {
  let finish;
  const phone = await workspace([person('kid')], { checkin: () => new Promise((resolve) => { finish = resolve; }) }, 'coach-9');
  let first;
  await act(async () => { first = phone.owner().checkIn('kid'); });
  assert.equal(phone.row('kid').status, 'expected');
  assert.equal(phone.owner().savingBookings.kid, 'checkin');
  const second = await phone.run((owner) => owner.checkIn('kid'));
  assert.equal(second.ok, false);
  assert.equal(second.message, null);
  await act(async () => { finish(); await first; });
  assert.equal(phone.names().filter((name) => name === 'checkin').length, 1);
  assert.deepEqual(phone.calls[0], ['checkin', 'kid', 'coach-9']);
  assert.deepEqual(phone.owner().savingBookings, {});
});

test('a failed No-show or Cancel leaves the row and shows no code', async () => {
  const fail = (message) => async () => { throw { message, code: 'P0001' }; };
  const phone = await workspace([person('kid')], { noshow: fail('INVALID_STATUS'), cancel: fail('something_internal') });
  for (const result of [
    await phone.run((owner) => owner.markNoShow('kid')),
    await phone.run((owner) => owner.cancelSpot('kid', true)),
  ]) {
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.message, /_|P0001|\[/);
  }
  assert.equal(phone.row('kid').status, 'expected');
});

test('leads record outcomes on their appointment', async () => {
  const phone = await workspace([
    person('a', { leadAppointmentId: 'appt-a', personKind: 'lead', credits: null }),
    person('b', { leadAppointmentId: 'appt-b', personKind: 'lead', credits: null }),
    person('c', { leadAppointmentId: 'appt-c', personKind: 'lead', credits: null }),
  ], {});
  await phone.run((owner) => owner.checkIn('a'));
  await phone.run((owner) => owner.markNoShow('b'));
  const cancelled = await phone.run((owner) => owner.cancelSpot('c', true));
  assert.deepEqual(phone.calls.filter((call) => call[0] !== 'reload'), [
    ['lead', LOCATION, 'appt-a', 'completed'],
    ['lead', LOCATION, 'appt-b', 'no_show'],
    ['lead', LOCATION, 'appt-c', 'cancelled'],
  ]);
  assert.match(cancelled.message, /appointment is cancelled/);
});

test('Cancel says whether a credit came back', async () => {
  for (const [creditRestored, expected] of [[true, /1 session credit was returned/], [false, /No session credit was returned/]]) {
    const phone = await workspace([person('kid')], { cancel: async () => ({ creditRestored, alreadyCancelled: false }) });
    const result = await phone.run((owner) => owner.cancelSpot('kid', true));
    assert.match(result.message, expected);
    assert.deepEqual(phone.calls[0], ['cancel', 'kid', false]);
  }
});

test('who cancelled reaches the server: the gym is marked, and a whole session is always the gym', async () => {
  const live = { cancel: async () => ({ creditRestored: true, alreadyCancelled: false }) };
  const one = await workspace([person('kid')], live);
  await one.run((owner) => owner.cancelSpot('kid', true, true));
  assert.deepEqual(one.calls[0], ['cancel', 'kid', true]);
  const all = await workspace([person('a'), person('b')], live, 'coach-1');
  await all.run((owner) => owner.cancelSession('s', true));
  assert.deepEqual(all.calls.filter((call) => call[0] === 'cancel'), [['cancel', 'a', true], ['cancel', 'b', true]]);
});

test('reloading Today leaves an in-progress sale alone', async () => {
  const phone = await workspace([person('kid')], {});
  const before = phone.owner().state.money;
  assert.equal(await phone.run((owner) => owner.refreshToday()), true);
  assert.equal(phone.owner().state.money.checkout.note, before.checkout.note);
  assert.deepEqual(phone.names(), ['reload']);
});

test('cancelled bookings never decide a session, and a session of only cancelled ones is empty', () => {
  const row = (id, status) => ({
    id, locationId: LOCATION, start: '2026-12-24T15:00:00Z', end: '2026-12-24T15:30:00Z', coachId: 'c', coachName: 'C',
    sessionName: 'Lesson', place: status === 'cancelled' ? 'Cage 1' : 'Floor', kidId: id, kidName: id, memberId: id,
    status, attendedAt: null, nowMs: Date.parse('2026-12-24T16:00:00Z'),
  });
  const [mixed] = logic.groupRoster([row('a', 'cancelled'), row('b', 'confirmed')]);
  assert.equal(mixed.place, 'Floor');
  assert.equal(mixed.phase, 'needs-outcome');
  assert.equal(logic.activeRoster(logic.groupRoster([row('a', 'cancelled')])[0].roster).length, 0);
});

test('Cancel session changes rows only after the server accepts, and reports what failed', async () => {
  const phone = await workspace([person('a'), person('b'), person('done', { status: 'here' })], {
    cancel: async (id) => { if (id === 'b') throw new Error('something_internal'); return { creditRestored: false, alreadyCancelled: false }; },
  }, 'coach-1');
  const result = await phone.run((owner) => owner.cancelSession('s', true));
  assert.equal(result.ok, false);
  assert.match(result.message, /^1 of 2 bookings were cancelled\./);
  assert.doesNotMatch(result.message, /something_internal/);
  assert.deepEqual(phone.calls.filter((call) => call[0] === 'cancel').map((call) => call[1]), ['a', 'b']);
  assert.deepEqual(phone.owner().savingBookings, {});
});

test('a refused coach change keeps the coach and shows no code', async () => {
  const phone = await workspace([person('a')], { assign: async () => { throw new Error('some_database_code'); } }, 'coach-1');
  phone.owner().today.sessions[0].coaches.push({ id: 'coach-2', name: 'Sam' });
  const { nextId, result } = await phone.run((owner) => owner.assignCoach('s', 'coach-2'));
  assert.equal(nextId, null);
  assert.equal(result.message, 'The coach was not changed. Please try again.');
});

test('+ Book saves a search result that was not in the loaded members, then reloads', async () => {
  const phone = await workspace([person('kid')], { book: async () => { throw new Error('Cannot book: membership payment is past due.'); } });
  await phone.run((owner) => owner.bookMember('s', 'sibling', { id: 'sibling', kidId: 'sibling' }));
  assert.equal(phone.calls.find((call) => call[0] === 'book')[1].kidId, 'sibling');
  assert.ok(phone.names().includes('reload'));
  assert.equal(phone.owner().notice, 'Cannot book: membership payment is past due.');
});

test('Undo no-show puts the athlete back to expected only after it saves', async () => {
  const row = person('kid', { status: 'no-show' });
  // The fake server saves the change, so the reload that follows agrees with it.
  const phone = await workspace([row], { undoNoShow: async () => { row.status = 'expected'; } });
  assert.equal((await phone.run((owner) => owner.undoNoShow('kid'))).ok, true);
  assert.equal(phone.calls[0][0], 'undo_noshow');
  assert.equal(phone.row('kid').status, 'expected');

  const refused = await workspace([person('kid', { status: 'no-show' })], { undoNoShow: async () => { throw { message: 'slot_not_available' }; } });
  const result = await refused.run((owner) => owner.undoNoShow('kid'));
  assert.equal(result.message, 'That spot is no longer free, so the no-show stays.');
  assert.equal(refused.row('kid').status, 'no-show');
});

test('Undo no-show is offered until the session day ends at the gym', () => {
  const start = '2026-12-25T01:00:00Z'; // Dec 24, 7pm in Chicago
  const at = (iso) => logic.isNoShowUndoAvailable(start, 'America/Chicago', Date.parse(iso));
  assert.equal(at('2026-12-25T05:59:00Z'), true);
  assert.equal(at('2026-12-25T06:00:00Z'), false);
});
