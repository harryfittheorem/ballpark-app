const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function loadSrc(file, requireMap = {}) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (id.startsWith('./') || id.startsWith('../')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        return loadSrc(path.relative(repo, withTs), requireMap);
      }
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const dayBounds = loadSrc('src/owner/dayBounds.ts');
const format = loadSrc('src/owner/format.ts');
const avail = loadSrc('src/owner/bookingAvailability.ts', {
  './dayBounds': dayBounds,
  './format': format,
});
const logic = loadSrc('src/owner/logic.ts');

test('formatFullOrdinalDate formats weekdays, months, years, and ordinal suffixes accurately', () => {
  assert.equal(avail.formatFullOrdinalDate('2026-12-21'), 'Monday, December 21st, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-01'), 'Tuesday, December 1st, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-02'), 'Wednesday, December 2nd, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-03'), 'Thursday, December 3rd, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-04'), 'Friday, December 4th, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-11'), 'Friday, December 11th, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-12'), 'Saturday, December 12th, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-13'), 'Sunday, December 13th, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-22'), 'Tuesday, December 22nd, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-23'), 'Wednesday, December 23rd, 2026');
  assert.equal(avail.formatFullOrdinalDate('2026-12-31'), 'Thursday, December 31st, 2026');
});

test('closed days and closed date exceptions produce zero slots and are excluded from bookable days (never 09:00-17:00 fallback)', () => {
  // Monday 2026-12-21 08:00 AM America/Chicago (14:00Z)
  const now = new Date('2026-12-21T14:00:00.000Z');
  const calendar = {
    id: 'cal-weekdays',
    source: 'calendar',
    name: 'Weekday Evaluation',
    slug: 'weekday-eval',
    kind: 'Assessment',
    mode: 'Calendar only',
    sessionTypeId: 'st-eval',
    typeCategory: 'private',
    durationMinutes: 60,
    beforeMinutes: 0,
    afterMinutes: 0,
    noticeHours: 0,
    horizonDays: 10,
    timezone: 'America/Chicago',
    hosts: [],
    cage: '1',
    // Open Mon-Fri 15:00-18:00, closed Sat (6) & Sun (0)
    weekly: [
      { day: 0, windows: [] },
      { day: 1, windows: [{ start: '15:00', end: '18:00' }] },
      { day: 2, windows: [{ start: '15:00', end: '18:00' }] },
      { day: 3, windows: [{ start: '15:00', end: '18:00' }] },
      { day: 4, windows: [{ start: '15:00', end: '18:00' }] },
      { day: 5, windows: [{ start: '15:00', end: '18:00' }] },
      { day: 6, windows: [] },
    ],
    // Christmas Eve closed exception, Saturday Dec 26 special open exception
    exceptions: [
      { date: '2026-12-24', windows: [] },
      { date: '2026-12-26', windows: [{ start: '10:00', end: '12:00' }] },
    ],
  };

  // Sunday Dec 27 is closed -> 0 slots
  const sundaySlots = avail.computeCalendarSlotsForDay({
    calendar,
    day: '2026-12-27',
    now,
  });
  assert.equal(sundaySlots.length, 0);

  // Thursday Dec 24 has a closed date exception -> 0 slots
  const dec24Slots = avail.computeCalendarSlotsForDay({
    calendar,
    day: '2026-12-24',
    now,
  });
  assert.equal(dec24Slots.length, 0);

  // Saturday Dec 26 has a special open exception (10:00-12:00) -> 2 slots (10 AM, 11 AM)
  const dec26Slots = avail.computeCalendarSlotsForDay({
    calendar,
    day: '2026-12-26',
    now,
  });
  assert.deepEqual(
    dec26Slots.map((s) => s.label),
    ['10:00 AM', '11:00 AM'],
  );

  // computeBookableDays excludes closed Sunday & closed Dec 24, includes open weekdays + Dec 26
  const bookable = avail.computeBookableDays({ calendar, now });
  const dayKeys = bookable.map((d) => d.day);
  assert.ok(dayKeys.includes('2026-12-21'));
  assert.ok(!dayKeys.includes('2026-12-24'), 'closed exception date must be excluded');
  assert.ok(dayKeys.includes('2026-12-26'), 'open exception date must be included');
  assert.ok(!dayKeys.includes('2026-12-27'), 'closed Sunday must be excluded');
  assert.equal(bookable[0].label, 'Monday, December 21st, 2026');
});

test('two calendars with different schedules yield distinct open days and time windows', () => {
  const now = new Date('2026-12-17T22:02:00.000Z'); // Thu Dec 17 4:02 PM Chicago
  const [calA, calB] = avail.createPreviewBookingCalendars('America/Chicago');

  const daysA = avail.computeBookableDays({ calendar: calA, now });
  const daysB = avail.computeBookableDays({ calendar: calB, now });

  // Calendar A (Mon-Fri 4-7 PM) excludes Sat Dec 19 and Sun Dec 20
  assert.ok(!daysA.some((d) => d.day === '2026-12-19'));
  assert.ok(!daysA.some((d) => d.day === '2026-12-20'));
  assert.ok(daysA.some((d) => d.day === '2026-12-21')); // Monday

  // Calendar B (Tue/Thu/Sat 9 AM-12 PM) includes Sat Dec 19, excludes Sun Dec 20 & Mon Dec 21
  assert.ok(daysB.some((d) => d.day === '2026-12-19'));
  assert.ok(!daysB.some((d) => d.day === '2026-12-20'));
  assert.ok(!daysB.some((d) => d.day === '2026-12-21'));

  // Distinct time windows
  const slotsA = avail.computeCalendarSlotsForDay({ calendar: calA, day: '2026-12-21', now });
  const slotsB = avail.computeCalendarSlotsForDay({ calendar: calB, day: '2026-12-19', now });
  assert.deepEqual(slotsA.map((s) => s.label), ['4:00 PM', '5:00 PM', '6:00 PM']);
  assert.deepEqual(slotsB.map((s) => s.label), ['9:00 AM', '9:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM']);
});

test('notice hours, horizon days, coach availability, and booking buffers are enforced', () => {
  const now = new Date('2026-12-21T15:00:00.000Z'); // Mon Dec 21 9:00 AM Chicago
  const calendar = {
    id: 'cal-personal',
    source: 'calendar',
    name: 'Personal Assessment',
    slug: 'personal-eval',
    kind: 'Assessment',
    mode: 'Personal',
    sessionTypeId: 'st-1',
    typeCategory: 'private',
    durationMinutes: 60,
    beforeMinutes: 15,
    afterMinutes: 15,
    noticeHours: 2, // Earliest slot on Mon Dec 21 is 11:00 AM Chicago (17:00Z)
    horizonDays: 3,
    timezone: 'America/Chicago',
    hosts: ['coach-1'],
    cage: '1',
    weekly: [
      { day: 0, windows: [] },
      { day: 1, windows: [{ start: '09:00', end: '16:00' }] },
      { day: 2, windows: [{ start: '09:00', end: '16:00' }] },
      { day: 3, windows: [{ start: '09:00', end: '16:00' }] },
      { day: 4, windows: [{ start: '09:00', end: '16:00' }] },
      { day: 5, windows: [{ start: '09:00', end: '16:00' }] },
      { day: 6, windows: [] },
    ],
    exceptions: [],
  };

  const coachAvailability = [
    { coach_id: 'coach-1', day_of_week: 1, start_time: '10:00:00', end_time: '15:00:00' },
  ];

  // Existing booking 12:00 PM - 1:00 PM Chicago (18:00Z - 19:00Z)
  // With 15m before/after buffer, 11:00-12:00 (ends at 12:00, +15m = 12:15 > 12:00) and 1:00-2:00 (starts at 1:00, -15m = 12:45 < 1:00) both conflict!
  const dayBookings = [
    {
      coach_id: 'coach-1',
      cage_number: '1',
      scheduled_start: '2026-12-21T18:00:00.000Z',
      scheduled_end: '2026-12-21T19:00:00.000Z',
      status: 'confirmed',
    },
  ];

  const mondaySlots = avail.computeCalendarSlotsForDay({
    calendar,
    day: '2026-12-21',
    coachAvailability,
    dayBookings,
    now,
  });
  // Only 2:00 PM (14:00-15:00) fits coach window (10-15), notice (>=11:00), and 15m buffers around 12-1
  assert.deepEqual(mondaySlots.map((s) => s.label), ['2:00 PM']);

  // Beyond horizon (Dec 25 > Dec 21 + 3) returns 0 slots
  const beyondHorizon = avail.computeCalendarSlotsForDay({
    calendar,
    day: '2026-12-25',
    coachAvailability,
    now,
  });
  assert.equal(beyondHorizon.length, 0);
});

test('session_type fallback never fabricates 09:00-17:00 hours when no coach availability exists', () => {
  const now = new Date('2026-12-21T14:00:00.000Z');
  const options = avail.buildCalendarOptionsFromSnapshot({
    snapshot: null,
    sessionTypes: [
      { id: 'st-private', name: 'Private Lesson', duration_minutes: 60, type_category: 'private' },
      { id: 'st-camp', name: 'Summer Camp', duration_minutes: 180, type_category: 'group' },
    ],
    fallbackTimezone: 'America/Chicago',
  });
  assert.equal(options.length, 1);
  assert.equal(options[0].id, 'st-private');

  const noAvailSlots = avail.computeCalendarSlotsForDay({
    calendar: options[0],
    day: '2026-12-21',
    coachAvailability: [],
    now,
  });
  assert.equal(noAvailSlots.length, 0);
});

test('contact search filters real members by athlete name, parent name, phone, and email while excluding leads and other locations', () => {
  const filterSource = loadSrc('src/screens/Owner/BookContactSearchSheet.tsx', {
    react: { useEffect: () => {}, useMemo: (fn) => fn(), useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] },
    'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s) => s, hairlineWidth: 1 }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    'lucide-react-native': { Search: 'Search', X: 'X' },
    '@/api/ownerCalendars': {},
    '@/owner/ids': { isUuid: () => false },
    '@/owner/logic': logic,
    '@/owner/workspace': { useOwner: () => ({}) },
    '@/theme/ownerBright': { ownerHit: { min: 44, row: 52 } },
    '@/theme/ownerTheme': { useOwnerPalette: () => ({}) },
    '@/theme': { fontFamilies: {} },
    './chrome': { Avatar: 'Avatar', Sheet: 'Sheet' },
    '@/components/ui/Skeleton': {},
  });

  const members = [
    { id: '1', kidId: 'k1', name: 'Maya Chen', parentName: 'David Chen', phone: '(512) 555-0148', email: 'david.chen@example.com', locationId: 'loc-1', contactKind: 'member', status: 'active' },
    { id: '2', kidId: 'k2', name: 'Carlos Mendez', parentName: 'Elena Mendez', phone: '5125550177', email: 'elena@mendez.org', locationId: 'loc-1', contactKind: 'member', status: 'payment_overdue' },
    { id: '3', kidId: 'k3', name: 'North Kid', parentName: 'North Parent', phone: '5125559999', email: 'north@example.com', locationId: 'loc-2', contactKind: 'member', status: 'active' },
    { id: '4', kidId: 'k4', name: 'Jordan Lead', parentName: 'Jordan Lead', phone: '5125550192', email: 'lead@example.com', locationId: 'loc-1', contactKind: 'lead', status: 'active' },
  ];

  assert.equal(filterSource.filterBookingContacts(members, 'loc-1', '').length, 2);
  assert.deepEqual(filterSource.filterBookingContacts(members, 'loc-1', 'maya').map((m) => m.id), ['1']);
  assert.deepEqual(filterSource.filterBookingContacts(members, 'loc-1', 'Elena').map((m) => m.id), ['2']);
  assert.deepEqual(filterSource.filterBookingContacts(members, 'loc-1', '555-0148').map((m) => m.id), ['1']);
  assert.deepEqual(filterSource.filterBookingContacts(members, 'loc-1', '@mendez.org').map((m) => m.id), ['2']);
  assert.deepEqual(filterSource.filterBookingContacts(members, 'loc-1', 'mendez.org').map((m) => m.id), []);
  assert.deepEqual(filterSource.filterBookingContacts(members, 'loc-1', 'North').map((m) => m.id), []);
  assert.deepEqual(filterSource.filterBookingContacts(members, 'loc-1', 'Jordan').map((m) => m.id), []);
});

test('buildBookingConfirmationDetails formats member, calendar, day, start-end time, and optional coach/cage', () => {
  const bookSheet = loadSrc('src/screens/Owner/BookSessionSheet.tsx', {
    react: { useEffect: () => {}, useMemo: (fn) => fn(), useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] },
    'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s) => s, hairlineWidth: 1 }, Text: 'Text', View: 'View' },
    'lucide-react-native': { Calendar: 'Calendar', Check: 'Check', ChevronDown: 'ChevronDown', ChevronUp: 'ChevronUp', Clock: 'Clock' },
    '@/api/bookings': {},
    '@/api/ownerCalendars': {},
    '@/owner/bookingAvailability': avail,
    '@/owner/dayBounds': dayBounds,
    '@/owner/format': format,
    '@/owner/ids': { isUuid: () => false },
    '@/owner/workspace': { useOwner: () => ({}) },
    '@/theme/ownerBright': { ownerHit: { min: 44, row: 52, primary: 52 } },
    '@/theme/ownerTheme': { useOwnerPalette: () => ({}) },
    '@/theme': { fontFamilies: {} },
    '@/utils/error': { errorMessage: (e) => String(e) },
    '@/components/ui/Skeleton': {},
    './chrome': { Pill: 'Pill', Sheet: 'Sheet' },
    './SuccessConfirmationModal': { SuccessConfirmationModal: 'SuccessConfirmationModal' },
  });

  const rows = bookSheet.buildBookingConfirmationDetails({
    bookingId: 'b-1',
    memberName: 'Maya Chen',
    calendarId: 'cal-1',
    calendarName: 'Youth Strength & Speed',
    sessionTypeId: 'st-1',
    day: '2026-12-21',
    dayLabel: 'Monday, December 21st, 2026',
    startIso: '2026-12-21T22:00:00.000Z',
    endIso: '2026-12-21T23:00:00.000Z',
    timeRangeLabel: '4:00 PM – 5:00 PM',
    coachId: 'c-1',
    coachName: 'Marcus Rivera',
    cageNumber: '1',
    wasEdited: false,
  });

  assert.deepEqual(
    rows.map((r) => [r.label, r.value]),
    [
      ['Member', 'Maya Chen'],
      ['Calendar', 'Youth Strength & Speed'],
      ['Day', 'Monday, December 21st, 2026'],
      ['Time', '4:00 PM – 5:00 PM'],
      ['Coach', 'Marcus Rivera'],
      ['Space', 'Cage 1'],
    ],
  );
});

const st = (id, name, minutes, type_category = 'private', capacity = 1) =>
  ({ id, name, duration_minutes: minutes, type_category, capacity });
const weekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, windows: [{ start: '09:00', end: '12:00' }] }));
const record = (id, extra) => ({ id, slug: id, name: id, mode: 'Calendar only', duration: 60, horizon: 3,
  timezone: 'UTC', hosts: [], weekly, exceptions: [], ...extra });

function loadCalendarsApi(portalJson, rpc) {
  return loadSrc('src/api/ownerCalendars.ts', {
    '@/lib/supabase': { supabase: { rpc } },
    '@/owner/live': { mapMembershipStatus: (v) => v },
    '@/owner/moneyLive': { portalSend: async () => ({ ok: true, json: portalJson }) },
    '@/utils/uuid': { uuidv4: () => 'key' },
  });
}

test('live calendars load from the portal wrapper and from the database shape', async () => {
  const snapshot = { timezone: 'UTC', calendars: [record('cal-a', {})] };
  const wrapped = await loadCalendarsApi({ snapshot }, async () => ({ error: {} })).fetchOwnerCalendarSnapshot('loc');
  assert.deepEqual(wrapped.calendars.map((c) => c.id), ['cal-a']);
  // An unrecognised portal reply falls back to the database instead of showing nothing.
  const fallback = await loadCalendarsApi({ ok: true }, async () => ({ data: snapshot, error: null }))
    .fetchOwnerCalendarSnapshot('loc');
  assert.equal(fallback.calendars.length, 1);
  assert.equal(await loadCalendarsApi(null, async () => ({ error: {} })).fetchOwnerCalendarSnapshot('loc'), null);
});

test('calendars the database would refuse are flagged, and auto lengths are not listed twice', () => {
  const options = avail.buildCalendarOptionsFromSnapshot({
    snapshot: { timezone: 'UTC', calendars: [
      record('ok', { service_id: 's60' }),
      record('none', { service_id: '' }),
      record('mismatch', { service_id: 's60', duration: 45 }),
    ] },
    sessionTypes: [st('s60', 'Appointment · 60 min', 60)],
    fallbackTimezone: 'UTC',
  });
  assert.deepEqual(options.map((o) => [o.id, !!o.unbookableReason]), [['ok', false], ['none', true], ['mismatch', true]]);
});

test('cage and coach conflicts match the database rules', () => {
  const now = new Date('2026-12-20T00:00:00.000Z');
  const day = '2026-12-21';
  const booking = (extra) => ({ scheduled_start: `${day}T09:00:00.000Z`, scheduled_end: `${day}T10:00:00.000Z`,
    status: 'confirmed', ...extra });
  const [group] = avail.buildCalendarOptionsFromSnapshot({
    snapshot: { timezone: 'UTC', calendars: [record('g', { service_id: 'g1', mode: 'Shared pool', hosts: ['c1'], cage: 'A' })] },
    sessionTypes: [st('g1', 'Small Group', 60, 'group', 2)],
    fallbackTimezone: 'UTC',
  });
  const labels = (calendar, dayBookings, extra = {}) =>
    avail.computeCalendarSlotsForDay({ calendar, day, now, dayBookings, locationId: 'here', ...extra }).map((s) => s.label);
  // Same cage number at another location does not block.
  assert.equal(labels(group, [booking({ cage_number: 'A', location_id: 'there' })])[0], '9:00 AM');
  assert.equal(labels(group, [booking({ cage_number: 'A', location_id: 'here' })])[0], '10:00 AM');
  // A group class can be joined until it is full.
  const same = booking({ coach_id: 'c1', session_type_id: 'g1' });
  assert.equal(labels(group, [same])[0], '9:00 AM');
  assert.equal(labels(group, [same, same])[0], '10:00 AM');
  // A rental time disappears only when every rental cage is taken.
  const [rental] = avail.buildCalendarOptionsFromSnapshot({
    snapshot: null, sessionTypes: [st('r', 'Cage Rental', 60, 'cage')], fallbackTimezone: 'UTC' });
  const hours = { coachAvailability: [{ coach_id: 'c1', day_of_week: 1, start_time: '09:00', end_time: '11:00' }],
    cageChoices: ['1', '2'] };
  assert.equal(labels(rental, [booking({ cage_number: '1', location_id: 'here' })], hours)[0], '9:00 AM');
  assert.deepEqual(labels(rental, ['1', '2'].map((n) => booking({ cage_number: n, location_id: 'here' })), hours), ['10:00 AM']);
  // The server list only narrows the local one, so the free coach is kept.
  const local = avail.computeCalendarSlotsForDay({ calendar: group, day, now });
  const kept = avail.filterSlotsByServer(local, [{ starts_at: `${day}T10:00:00+00:00` }]);
  assert.deepEqual(kept.map((s) => [s.label, s.coachId]), [['10:00 AM', 'c1']]);
});

test('editing saves through the checked database function and explains when it is missing', async () => {
  let call;
  let error = null;
  const liveSource = fs.readFileSync(path.join(repo, 'src/owner/live.ts'), 'utf8');
  const fn = liveSource.slice(liveSource.indexOf('export function formatStaffBookingError'));
  const block = (name) => {
    const start = fn.indexOf(name);
    return fn.slice(start, fn.indexOf('\n}\n', start) + 3);
  };
  const js = ts.transpileModule(block('export function formatStaffBookingError') + block('export async function liveUpdateBooking'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function('exports', 'supabase', js)(exports, { rpc: async (name, args) => { call = { name, args }; return { error }; } });
  const input = { bookingId: 'b', locationId: 'l', sessionTypeId: 's', startIso: 'a', endIso: 'z', coachId: null };
  await exports.liveUpdateBooking(input);
  assert.equal(call.name, 'update_staff_booking');
  assert.equal(call.args.p_booking_id, 'b');
  error = { code: 'PGRST202', message: 'Could not find the function' };
  await assert.rejects(exports.liveUpdateBooking(input), /database update still needs to be applied/);
  error = { message: 'resource_not_available' };
  await assert.rejects(exports.liveUpdateBooking(input), /already taken/);
});

test('Manage Session offers location coaches with the reason each is or is not free', () => {
  const liveLogic = loadSrc('src/owner/logic.ts');
  const session = (id, coachId, roster = [{ status: 'expected' }]) => ({ id, title: id, coachId, roster,
    startIso: '2026-12-21T16:00:00.000Z', endIso: '2026-12-21T17:00:00.000Z' });
  const mine = session('Lesson', 'a');
  const rows = liveLogic.sessionCoaches({
    session: mine,
    sessions: [mine, session('Camp', 'b')],
    coaches: ['a', 'b', 'c', 'd'].map((id) => ({ id, first_name: id, last_name: '' })),
    availability: [{ coach_id: 'c', day_of_week: 1, start_time: '09:00:00', end_time: '12:00:00' }],
    timezone: 'America/Chicago',
  });
  assert.deepEqual(rows.map((r) => r.detail), ['Currently assigned', 'Busy with Camp at this time',
    'Open at this time', 'No hours set for this time']);
});
