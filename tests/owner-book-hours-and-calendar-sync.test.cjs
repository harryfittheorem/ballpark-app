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
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (id.startsWith('./')) return loadSrc(path.join(path.dirname(file), `${id}.ts`), requireMap);
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const avail = loadSrc('src/owner/bookingAvailability.ts');

/** A tiny query builder that really applies the filters it is given. */
function fakeSupabase(tables) {
  return {
    from(table) {
      let rows = tables[table] ?? [];
      const query = {
        select: () => query,
        eq: (column, value) => { rows = rows.filter((row) => row[column] === value); return query; },
        in: (column, values) => { rows = rows.filter((row) => values.includes(row[column])); return query; },
        then: (resolve) => resolve({ data: rows, error: null }),
      };
      return query;
    },
  };
}

const hours = (coach_id, location_id, day_of_week, start_time = '09:00:00', end_time = '11:00:00') =>
  ({ coach_id, location_id, day_of_week, start_time, end_time, effective_from: null, effective_until: null });
const privateLesson = { id: 'st', name: 'Private Lesson', duration_minutes: 60, type_category: 'private' };
const builtIn = (extra = {}) => avail.buildCalendarOptionsFromSnapshot({
  snapshot: null, sessionTypes: [privateLesson], fallbackTimezone: 'America/Chicago', ...extra,
})[0];
const now = new Date('2026-12-23T12:00:00.000Z'); // Wednesday morning
const sunday = '2026-12-27';

test('GM and parent booking read only the hours saved for the selected location', async () => {
  const supabase = fakeSupabase({
    coach_locations: [{ coach_id: 'alex', location_id: 'frisco' }, { coach_id: 'alex', location_id: 'plano' }],
    coach_availability: [hours('alex', 'frisco', 1), hours('alex', 'plano', 0)],
  });
  const api = loadSrc('src/api/bookings.ts', {
    '@/lib/supabase': { supabase }, '@/owner/dayBounds': {}, '@/utils/uuid': {},
  });
  const frisco = await api.listCoachAvailability('frisco');
  assert.deepEqual(frisco.map((row) => row.day_of_week), [1]);
  assert.deepEqual((await api.listCoachAvailability('plano')).map((row) => row.day_of_week), [0]);
  // The parent Book tab uses the same loader with the family's location.
  const hook = fs.readFileSync(path.join(repo, 'src/screens/Book/hooks/useCoachAvailability.ts'), 'utf8');
  assert.match(hook, /listCoachAvailability\(locationId\)/);
});

test('Sunday is closed without hours and open with them, and the open count follows bookings', () => {
  const calendar = builtIn();
  const days = (coachAvailability, extra = {}) =>
    avail.computeBookableDays({ calendar, coachAvailability, now, ...extra });
  assert.ok(!days([hours('alex', 'frisco', 1)]).some((d) => d.day === sunday));
  const open = days([hours('alex', 'frisco', 0)]);
  assert.equal(open[0].day, sunday);
  assert.equal(open[0].slotCount, 2);
  // 9:00 to 11:00 Chicago is fully booked, so that Sunday is no longer offered.
  const booked = { coach_id: 'alex', status: 'confirmed',
    scheduled_start: '2026-12-27T15:00:00.000Z', scheduled_end: '2026-12-27T17:00:00.000Z' };
  const after = days([hours('alex', 'frisco', 0)], { dayBookings: [booked] });
  assert.equal(after.length, open.length - 1);
  assert.ok(!after.some((d) => d.day === sunday));
});

const weekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, windows: [{ start: '09:00', end: '12:00' }] }));
const webCalendar = (extra = {}) => ({
  id: 'web', slug: 'zz-test', name: 'ZZ Test', kind: 'Custom', mode: 'Personal', active: true,
  duration: 45, before: 10, after: 5, notice: 3, horizon: 9, timezone: 'America/Chicago',
  hosts: ['alex'], service_id: 'svc', cage: 'A', weekly,
  exceptions: [{ date: sunday, host_id: null, windows: [] }], ...extra,
});
const service = { id: 'svc', name: 'Appointment · 45 min', duration_minutes: 45, type_category: 'private' };

/** What a GM sees: the portal answers with the web snapshot, mobile builds its list. */
async function gmList(calendars, extra = {}, locationId = 'frisco') {
  let asked;
  const api = loadSrc('src/api/ownerCalendars.ts', {
    '@/lib/supabase': { supabase: {} },
    '@/owner/live': {},
    '@/utils/uuid': { uuidv4: () => 'key' },
    '@/owner/moneyLive': { portalSend: async (_method, url) => {
      asked = url;
      return { ok: true, json: { snapshot: { timezone: 'America/Chicago', calendars,
        hosts: [{ id: 'alex', name: 'Alex' }], resources: [{ cage: 'A' }], ...extra } } };
    } },
  });
  const snapshot = await api.fetchOwnerCalendarSnapshot(locationId);
  assert.equal(asked, `/api/crm/calendars?location_id=${locationId}`);
  return avail.buildCalendarOptionsFromSnapshot({
    snapshot, sessionTypes: [service], fallbackTimezone: 'America/Chicago',
  }).filter((option) => option.source === 'calendar');
}

test('an active web calendar appears for a GM with its settings, and disappears when deactivated', async () => {
  const [shown] = await gmList([webCalendar()]);
  assert.deepEqual(
    [shown.name, shown.durationMinutes, shown.beforeMinutes, shown.afterMinutes, shown.noticeHours,
      shown.horizonDays, shown.hosts, shown.weekly, shown.exceptions.length, shown.unbookableReason],
    ['ZZ Test', 45, 10, 5, 3, 9, ['alex'], weekly, 1, null],
  );
  const days = avail.computeBookableDays({ calendar: shown, coachAvailability: [], now }).map((d) => d.day);
  assert.ok(!days.includes(sunday), 'closed date exception');
  assert.equal(days.at(-1), '2027-01-01', 'nine day horizon');
  assert.deepEqual(await gmList([webCalendar({ active: false })]), []);
});

test('a web calendar that cannot be booked is listed with its reason', async () => {
  const [gone] = await gmList([webCalendar({ hosts: ['left'] })]);
  assert.match(gone.unbookableReason, /coaches/);
  const [noCage] = await gmList([webCalendar({ cage: 'Z' })]);
  assert.match(noCage.unbookableReason, /cage or room/);
});

test('cage rental is refused when rentals are off or there are no cages', () => {
  const cage = { id: 'c', name: 'Cage Rental', duration_minutes: 60, type_category: 'cage' };
  const reason = (enabled, cageCount) => avail.buildCalendarOptionsFromSnapshot({
    snapshot: null, sessionTypes: [cage], fallbackTimezone: 'UTC', cageRental: { enabled, cageCount },
  })[0].unbookableReason;
  assert.match(reason(false, 0), /turned off and no rental cages/);
  assert.match(reason(false, 2), /turned off/);
  assert.match(reason(true, 0), /No rental cages/);
  assert.equal(reason(true, 2), null);
});

test('web calendar hosts follow their saved hours, on the location clock', async () => {
  const [calendar] = await gmList([webCalendar({ before: 0, after: 0, notice: 0, duration: 60,
    exceptions: [], timezone: 'America/New_York' })]);
  const labels = (coachAvailability) => avail.computeCalendarSlotsForDay({
    calendar, day: sunday, coachAvailability, coachTimezone: 'America/Chicago', now,
  }).map((slot) => slot.label);
  // No saved hours here: the calendar's own hours apply, as on the website.
  assert.deepEqual(labels([]), ['9:00 AM', '10:00 AM', '11:00 AM']);
  // Saved hours on another weekday only: closed.
  assert.deepEqual(labels([hours('alex', 'frisco', 1)]), []);
  // 9-11 Chicago is 10-12 New York.
  assert.deepEqual(labels([hours('alex', 'frisco', 0)]), ['10:00 AM', '11:00 AM']);
});

test('open days use the website answer, and say when it could not be checked', async () => {
  const load = (fail) => loadSrc('src/api/ownerCalendars.ts', {
    '@/lib/supabase': { supabase: {} },
    '@/owner/live': {},
    '@/utils/uuid': { uuidv4: () => 'key' },
    '@/owner/moneyLive': { portalSend: async (_m, url) => {
      if (fail) return { ok: false, json: null };
      const day = url.split('date=')[1];
      // The website only offers 9 AM Chicago, and nothing on the Sunday.
      return { ok: true, json: { calendar: { slots: day === sunday ? [] : [{ starts_at: `${day}T15:00:00Z` }] } } };
    } },
  });
  const calendar = builtIn();
  const coachAvailability = [0, 1].map((day) => hours('alex', 'frisco', day));
  const local = avail.computeBookableDays({ calendar, coachAvailability, now });
  const keys = local.map((d) => d.day);
  const server = await load(false).fetchOwnerCalendarOpenDays('frisco', 'zz-test', keys);
  assert.equal(server.complete, true);
  const confirmed = avail.computeBookableDays({ calendar, coachAvailability, now, serverSlots: server.slotsByDay });
  assert.equal(confirmed.length, local.length - 1);
  assert.ok(confirmed.every((d) => d.day !== sunday && d.slotCount === 1));
  const offline = await load(true).fetchOwnerCalendarOpenDays('frisco', 'zz-test', keys);
  assert.equal(offline.complete, false);
});

test('the sheet labels sources and offers a retry when web calendars fail', () => {
  const sheet = fs.readFileSync(path.join(repo, 'src/screens/Owner/BookSessionSheet.tsx'), 'utf8');
  assert.match(sheet, /testID="book-calendar-retry"/);
  assert.match(sheet, /Web calendars could not load/);
  assert.match(sheet, /Times come from coach hours saved for this location/);
  assert.match(sheet, /setCalendars\(\[\]\)/);
});

test('a web calendar is booked through the web route, keyed so a retry cannot book twice', async () => {
  const sent = [];
  let reply = { ok: false, message: 'Slot no longer available', json: null };
  let n = 0;
  const api = loadSrc('src/api/ownerCalendars.ts', {
    '@/lib/supabase': { supabase: {} },
    '@/owner/live': {},
    '@/utils/uuid': { uuidv4: () => `key-${++n}` },
    '@/owner/moneyLive': { portalSend: async (method, url, body) => { sent.push({ method, url, body }); return reply; } },
  });
  const input = { locationId: 'frisco', slug: 'zz-test', startIso: '2026-12-28T15:00:00Z',
    guest: { adultName: 'Pat', athleteName: 'Sam', age: 11, phone: '+15125550100', email: 'a@b.co' } };
  await assert.rejects(api.bookOwnerCalendarSlot(input), /no longer available/);
  reply = { ok: false, message: 'Booking key reused', json: null };
  await assert.rejects(api.bookOwnerCalendarSlot(input), /already saved/);
  reply = { ok: true, message: '', json: { appointment: { id: 'a1', host: 'Alex' } } };
  assert.deepEqual(await api.bookOwnerCalendarSlot(input), { appointmentId: 'a1', host: 'Alex' });
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].url, '/api/crm/calendars?location_id=frisco');
  assert.deepEqual(sent.map((call) => call.body.command.key), ['key-1', 'key-1', 'key-1']);
  assert.equal(sent[0].body.command.kind, 'book');
});

test('contact details are checked before a web calendar booking is sent', () => {
  const guest = { adultName: 'Pat', athleteName: 'Sam', age: '11', phone: '(512) 555-0100', email: 'a@b.co' };
  assert.equal(avail.guestProblem(guest), null);
  assert.equal(avail.toE164(guest.phone), '+15125550100');
  assert.equal(avail.toE164('+91 98765 43210'), '+919876543210');
  assert.equal(avail.toE164('555'), null);
  assert.match(avail.guestProblem({ ...guest, age: '' }), /age/);
  assert.match(avail.guestProblem(avail.EMPTY_GUEST), /parent/);
});
