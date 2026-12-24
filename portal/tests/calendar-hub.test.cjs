const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file);

const { calendarHandlers, publicCalendar } = require('../lib/crm/calendars.ts');
const { legacyCalendarTarget } = require('../lib/calendar/redirects.ts');
const { calendarHubEnabled } = require('../lib/calendar/flags.ts');
const { leadContact, memberContact, bookingOutcomeRoute, attendingLine } = require('../lib/calendar/contact.ts');
const { labelsForTenant, labelsForPreset } = require('../lib/labels.ts');
const { calendarKindLabel } = require('../lib/crm/calendar-types.ts');
const { calendarHue, positionOverlaps, bookingToEvent, inUpcomingList, CALENDAR_HUES } = require('../lib/calendar/grid.ts');
const { pickPortalLocation } = require('../lib/portalLocation.ts');
const { blankCalendar } = require('../lib/crm/calendar-form.ts');
const { portalDestinations } = require('../components/navigation/portalNavigation.ts');

const L = '20000000-0000-0000-0000-000000000001';

test('staff calendar adapter calls Supabase and public booking fails closed when disabled', async t => {
  const local = require('../lib/crm/local.ts');
  const booking = require('../lib/crm/public-booking.ts');
  const ready = local.previewReady, enabled = booking.publicBookingEnabled;
  local.previewReady = () => false;
  booking.publicBookingEnabled = () => false;
  t.after(() => { local.previewReady = ready; booking.publicBookingEnabled = enabled; });
  const calls = [];
  const ctx = {
    preview: false,
    userId: '90000000-0000-0000-0000-000000000010',
    role: 'admin',
    tenantId: '10000000-0000-0000-0000-000000000001',
    locations: [{ id: L, name: 'Frisco' }],
    client: { rpc: async (name, args) => { calls.push({ name, args }); return { data: { calendars: [], appointments: [] }, error: null }; } },
  };
  const handlers = calendarHandlers(async () => ctx);
  const ok = await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}`));
  assert.equal(ok.status, 200);
  assert.deepEqual(calls, [{ name: 'crm_calendar_snapshot', args: { p_location: L } }]);
  assert.equal((await ok.json()).snapshot.viewer_id, ctx.userId);

  const saved = await handlers.POST(new Request(`http://fixture/api/crm/calendars?location_id=${L}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ command: { kind: 'save', calendar: { name: 'Front desk', active: false } } }),
  }));
  assert.equal(saved.status, 200);
  assert.equal(calls.at(-1).name, 'crm_calendar_save');
  assert.equal(calls.at(-1).args.p_data.active, false);

  ctx.client.rpc = async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.crm_calendar_snapshot' } });
  const missing = await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}`));
  assert.equal(missing.status, 409);
  assert.match((await missing.json()).error, /not set up yet/);

  const denied = await handlers.GET(new Request('http://fixture/api/crm/calendars?location_id=20000000-0000-0000-0000-000000000002'));
  assert.equal(denied.status, 403);

  const preview = calendarHandlers(async () => ({ ...ctx, preview: true }));
  const staged = await preview.GET(new Request(`http://fixture/api/crm/calendars?location_id=${L}`));
  const stagedBody = await staged.json();
  assert.match(stagedBody.error, /Online booking is not open yet/);
  assert.doesNotMatch(stagedBody.error, /staging/i);

  const pub = await publicCalendar(new Request('http://fixture/api/crm/lead-booking?slug=front-desk&date=2030-01-02'));
  assert.equal(pub.status, 503);
  const pubBody = await pub.json();
  assert.match(pubBody.error, /Online booking is not open yet/);
  assert.doesNotMatch(pubBody.error, /staging/i);
  assert.equal(JSON.stringify(pubBody).includes('SUPABASE'), false);

  ctx.client.rpc = async () => ({ data: null, error: { message: 'ERROR: duplicate key value violates unique constraint "crm_lead_calendars_pkey"\nDETAIL: Key (id) already exists.' } });
  const raw = await handlers.POST(new Request(`http://fixture/api/crm/calendars?location_id=${L}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ command: { kind: 'save', calendar: { name: 'Front desk', active: false } } }),
  }));
  const rawBody = await raw.json();
  assert.equal(rawBody.error, 'Calendar request failed. Please retry.');
  assert.doesNotMatch(rawBody.error, /duplicate key|DETAIL|crm_lead_calendars/);
});

test('legacy calendar redirects keep query strings and do not widen coach or camp routes', () => {
  assert.equal(legacyCalendarTarget('/owner/schedule', { foo: '1' }, 'owner'), '/owner/calendar?foo=1&view=calendar');
  assert.equal(legacyCalendarTarget('/admin/schedule', 'bar=2', 'admin'), '/admin/calendar?bar=2&view=calendar');
  assert.equal(legacyCalendarTarget('/owner/appointments', { type: 'member' }, 'owner'), '/owner/calendar?type=member&view=upcoming');
  assert.equal(legacyCalendarTarget('/owner/evaluations', {}, 'owner'), '/owner/calendar?view=upcoming&list=evals-due');
  assert.equal(legacyCalendarTarget('/admin/check-in', { desk: '1' }, 'admin'), '/admin/calendar?desk=1&view=upcoming&list=today');
  assert.equal(legacyCalendarTarget('/admin/check-in', { list: 'mine' }, 'owner'), '/owner/calendar?list=mine&view=upcoming');
  assert.equal(legacyCalendarTarget('/owner/crm', { view: 'calendars', location: L }, 'owner'), `/owner/calendar?location=${L}&view=calendars`);
  assert.equal(legacyCalendarTarget('/owner/crm', { view: 'inbox' }, 'owner'), null);
  assert.equal(legacyCalendarTarget('/owner/schedule/camps', {}, 'owner'), null);
  assert.equal(legacyCalendarTarget('/coach/schedule', {}, 'owner'), null);
  assert.equal(legacyCalendarTarget('/coach/check-in', {}, 'admin'), null);
  assert.equal(calendarHubEnabled(undefined), true);
  assert.equal(calendarHubEnabled('false'), false);
  assert.equal(calendarHubEnabled('true'), true);
});

test('navigation per role keeps the coach menu off the owner calendar and parks the old links behind the kill switch', () => {
  assert.equal(legacyCalendarTarget('/admin/schedule', 'date=2026-12-31&booking=abc&location=plano', 'admin'),
    '/admin/calendar?date=2026-12-31&booking=abc&location=plano&view=calendar');
  const owner = portalDestinations('owner');
  const admin = portalDestinations('admin');
  const parked = portalDestinations('admin', { hub: false });
  assert.deepEqual(owner.filter(item => item.section === 'Front Desk' && !item.secondary).map(item => item.label), ['Today', 'Conversations', 'Calendar', 'Quick Sale (POS)', 'Contacts', 'Lead Capture', 'Google reviews', 'Pipeline']);
  assert.ok(admin.every(item => !item.href.startsWith('/owner')));
  assert.equal(admin.find(item => item.label === 'Calendar' && !item.secondary).href, '/admin/calendar');
  assert.equal(parked.find(item => item.label === 'Session Schedule').href, '/admin/schedule');
  assert.equal(parked.find(item => item.label === 'Check-In').href, '/admin/check-in');
  for (const label of ['Coaches', 'Waivers', 'Rewards & Redemptions', 'Training Videos', 'Messages']) {
    assert.equal(admin.find(item => item.label === label && !item.secondary).section, 'Operations');
  }
});

test('a booking shows one contact and an attendee line only when the names differ', () => {
  const same = memberContact({ parentFirst: 'Sam', parentLast: 'Lee', kidFirst: 'Sam', kidLast: 'Lee', kidId: '40000000-0000-0000-0000-000000000001', roleBase: '/owner' });
  assert.equal(same.title, 'Sam Lee');
  assert.equal(same.attending, null);
  assert.equal(same.contactHref, '/owner/players/40000000-0000-0000-0000-000000000001');
  const kid = memberContact({ parentFirst: 'Sam', parentLast: 'Lee', kidFirst: 'Mason', kidLast: 'Lee', age: 11, roleBase: '/owner' });
  assert.equal(kid.attending, 'Attending: Mason Lee, 11');
  const lead = leadContact({ parent: '', athlete: 'Mason', age: 11, phone: '+15005550123', threadId: 'thread-1', roleBase: '/admin' });
  assert.equal(lead.title, '+15005550123');
  assert.equal(lead.title.includes('Unknown'), false);
  assert.equal(lead.attending, 'Attending: Mason, 11');
  assert.equal(lead.conversationHref, '/admin/crm?view=inbox&thread=thread-1');
  assert.equal(attendingLine('Sam Lee', 'Sam Lee', 11), null);
  assert.equal(bookingOutcomeRoute({ leadAppointmentId: 'appt' }), 'crm_calendar_outcome');
  assert.equal(bookingOutcomeRoute({ leadAppointmentId: null }), 'record_booking_attendance');
  assert.equal(bookingOutcomeRoute({}), 'record_booking_attendance');
});

test('the Calendar Settings tab renders inside the CRM wrapper without a second page shell', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const root = path.resolve(__dirname, '..');
  function load(file, mocks) {
    const filename = path.join(root, file);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    function scopedRequire(id) {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      if (id.endsWith('.css')) return {};
      if (id.startsWith('@/') || id.startsWith('.')) {
        const target = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(filename), id);
        const found = [target, `${target}.ts`, `${target}.tsx`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
        if (found) return load(path.relative(root, found), mocks);
      }
      return require(id);
    }
    new Function('require', 'exports', 'module', source)(scopedRequire, mod.exports, mod);
    return mod.exports;
  }
  const navigation = search => ({
    usePathname: () => '/owner/calendar',
    useRouter: () => ({ push() {}, refresh() {} }),
    useSearchParams: () => new URLSearchParams(search),
  });
  const labels = { presetName: 'Sports academy', staff: 'Coach', room: 'Cage', rooms: 'Cages', consultation: 'Evaluation', followUpsDue: 'Re-evaluations due' };
  const props = {
    roleBase: '/owner', tenantId: '10000000-0000-0000-0000-000000000001', locationId: L, labels,
    memberBookingPath: '/book/example', followUpsAllowed: true, initialBookings: [],
  };
  const mocks = search => ({
    'next/navigation': navigation(search),
    'next/link': { __esModule: true, default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children) },
    '@/app/owner/schedule/actions': {
      getSchedulingOptions: async () => ({ locations: [], types: [], capacities: [] }),
      fetchScheduleRange: async () => ({ bookings: [], waitlistByHour: {} }),
      searchSchedulingAthletes: async () => [],
    },
    '@/app/admin/check-in/actions': {
      fetchCheckInInstructors: async () => [],
      checkInBookingAction: async () => ({ ok: true }),
      markNoShowAction: async () => ({ ok: true }),
    },
    '@/components/crm/CRMLeadCalendars': { __esModule: true, default: () => React.createElement('section', { className: 'clc' }, 'Lead calendars') },
    './UpcomingPanel': { UpcomingPanel: () => React.createElement('div', null, 'Upcoming list') },
  });
  const calendars = renderToStaticMarkup(React.createElement(load('components/calendar/CalendarHub.tsx', mocks('view=calendars&location=20000000-0000-0000-0000-000000000001')).CalendarHub, props));
  assert.match(calendars, /role="tab"[^>]*aria-selected="true"[^>]*>Calendar Settings<\/button>/);
  assert.doesNotMatch(calendars, /role="tab"[^>]*>Calendars<\/button>/);
  const open = calendars.indexOf('class="clubhouse-crm crm-integrated calendar-hub-calendars"');
  const lead = calendars.indexOf('class="clc"');
  assert.ok(open !== -1 && lead > open, calendars);
  assert.equal(calendars.slice(open, lead).includes('crm-shell'), false);
  assert.doesNotMatch(calendars, /crm-nav|crm-top|crm-brand/);
  const schedule = renderToStaticMarkup(React.createElement(load('components/calendar/CalendarHub.tsx', mocks('view=calendar')).CalendarHub, props));
  assert.equal(schedule.includes('clubhouse-crm'), false);
  assert.match(schedule, /Appointments across your calendars and staff/);
  assert.match(schedule, /\+ New appointment/);
  assert.match(schedule, /Day/);
  assert.match(schedule, /Week/);
  assert.match(schedule, /Month/);
  assert.match(schedule, /All staff/);
  assert.match(schedule, /All calendars/);
  assert.doesNotMatch(schedule, /Sports academy|Cage|Unassigned|Camps & clinics|By Coach|By Cage|Evaluation|Schedule grid|aria-label="Location"/);
  const month = (scope, roleBase = '/owner') => renderToStaticMarkup(React.createElement(
    load('components/calendar/CalendarHub.tsx', mocks(`view=calendar&date=2026-12-18&span=month${scope}`)).CalendarHub,
    { ...props, roleBase, initialBookings: [
      { id: 'one', locationId: 'other', locationName: 'Plano', kidName: 'Member one', scheduledStart: '2026-12-19T22:41:00Z', status: 'confirmed' },
      { id: 'two', locationId: 'other', locationName: 'Plano', kidName: 'Member two', scheduledStart: '2026-12-21T21:22:00Z', status: 'confirmed' },
      { id: 'three', locationId: 'other', kidName: 'Other lead', scheduledStart: '2026-12-21T22:22:00Z', isLead: true },
    ] },
  ));
  const all = month('');
  assert.match(all, /All authorized locations/);
  assert.match(all, /Member one · Plano/);
  assert.match(all, /Member two · Plano/);
  assert.doesNotMatch(all, /Other lead/);
  assert.doesNotMatch(month('&members=current'), /Member one|Member two/);
  assert.doesNotMatch(month('&members=all', '/admin'), /Member one|Member two/);
  const upcomingSource = fs.readFileSync(path.join(root, 'components/calendar/UpcomingPanel.tsx'), 'utf8');
  const hubSource = fs.readFileSync(path.join(root, 'components/calendar/CalendarHub.tsx'), 'utf8');
  assert.doesNotMatch(hubSource, /ScheduleContent/);
  assert.doesNotMatch(upcomingSource, /evals-due|Offer a time|kidName/);
  const upcoming = renderToStaticMarkup(React.createElement(load('components/calendar/UpcomingPanel.tsx', mocks('')).UpcomingPanel, {
    locationId: L, list: 'today', status: 'all', events: [], calendars: [], staff: [], snapshot: null,
    onList() {}, onSaved() {}, onSnapshot() {},
  }));
  assert.match(upcoming, /Today/);
  assert.match(upcoming, /Next 7 days/);
  assert.match(upcoming, /Needs outcome/);
  assert.match(upcoming, /Cancelled/);
  assert.match(upcoming, /Staff/);
  assert.doesNotMatch(upcoming, /evals-due|Re-evaluation|Athlete|Cage/);
  const source = fs.readFileSync(path.join(root, 'components/calendar/CalendarHub.tsx'), 'utf8');
  const crm = fs.readFileSync(path.join(root, 'components/crm/crm.css'), 'utf8');
  const experience = fs.readFileSync(path.join(root, 'components/crm/experience.css'), 'utf8');
  assert.match(source, /import '@\/components\/crm\/crm\.css'/);
  assert.match(source, /import '@\/components\/crm\/experience\.css'/);
  assert.match(crm, /\.crm-btn \{/);
  assert.match(crm, /\.crm-error \{/);
  assert.match(crm, /\.crm-eyebrow \{/);
  assert.match(experience, /\.clubhouse-crm\.crm-integrated\.calendar-hub-calendars \{[^}]*min-height:0;background:transparent/);
  assert.match(experience, /\.crm-integrated :is\(\.crm-field,\.crm-row,\.crm-btn/);
});

test('label presets stay neutral unless the tenant is Infinite Hitting', () => {
  assert.equal(labelsForTenant({ slug: 'infinite-hitting', name: 'Infinite Hitting' }).preset, 'sports-academy');
  assert.equal(labelsForTenant({ name: 'Infinite Hitting Frisco' }).room, 'Cage');
  assert.equal(labelsForTenant({ slug: 'north-gym', name: 'North Gym' }).preset, 'standard');
  assert.equal(labelsForTenant(null).staff, 'Staff');
  assert.deepEqual([labelsForPreset('standard').room, labelsForPreset('sports-academy').staff, labelsForPreset('gym').consultation], ['Room', 'Coach', 'Intro session']);
  assert.equal(labelsForPreset('generic').staff, 'Staff');
  assert.equal(labelsForPreset('generic').appointment, 'Appointment');
  assert.equal(labelsForPreset('generic').consultation, 'Appointment');
  assert.equal(labelsForPreset('sports-academy').room, 'Cage');
  assert.equal(calendarKindLabel('Assessment'), 'Appointment');
  assert.equal(calendarKindLabel('Reassessment'), 'Follow-up');
  assert.equal(blankCalendar('America/Chicago').active, false);
});

test('calendar events share a stable color and overlapping appointments sit side by side', () => {
  assert.equal(calendarHue('members'), calendarHue('members'));
  assert.ok(CALENDAR_HUES.includes(calendarHue('members')));
  const start = '2026-12-07T15:00:00.000Z';
  const placed = positionOverlaps([
    { id: 'a', start, end: '2026-12-07T16:00:00.000Z' },
    { id: 'b', start: '2026-12-07T15:30:00.000Z', end: '2026-12-07T16:30:00.000Z' },
  ]);
  assert.equal(placed.length, 2);
  assert.equal(placed[0].columnCount, 2);
  assert.notEqual(placed[0].column, placed[1].column);
  const event = bookingToEvent({
    id: 'booking-1', kidName: 'Sam Lee', coachName: 'Alex', scheduledStart: start, scheduledEnd: start,
    status: 'confirmed', cage: 'Cage 2', isCampBooking: true, sessionType: 'Camp roster',
  });
  assert.equal(event.title, 'Sam Lee');
  assert.equal(event.calendarName, 'Member sessions');
  assert.equal('cage' in event, false);
  assert.equal(inUpcomingList('cancelled', 'no_show', start), true);
  assert.equal(inUpcomingList('today', 'cancelled', start), false);
  assert.equal(inUpcomingList('needs-outcome', 'confirmed', '2020-01-01T15:00:00.000Z', new Date('2026-12-07T12:00:00.000Z')), true);
  const places = [{ id: 'a', name: 'North' }, { id: 'b', name: 'South' }];
  assert.equal(pickPortalLocation(places, 'b'), 'b');
  assert.equal(pickPortalLocation(places, 'missing'), 'a');
  assert.equal(pickPortalLocation(places, null), 'a');
});

test('calendar times are drawn on the gym clock while saving keeps the real instant', () => {
  const { bookingToEvent, appointmentToEvent, wallDate } = require('../lib/calendar/grid.ts');
  // 15:00Z is 9:00 AM in Chicago in winter, whatever zone this machine is in.
  const event = bookingToEvent({ id: 'b', kidName: 'A', coachName: 'C', status: 'confirmed', timeZone: 'America/Chicago',
    scheduledStart: '2026-12-29T15:00:00Z', scheduledEnd: '2026-12-29T15:30:00Z' });
  assert.equal(new Date(event.start).getHours(), 9);
  assert.equal(new Date(event.end).getMinutes(), 30);
  assert.equal(event.startsAt, '2026-12-29T15:00:00Z');
  const lead = appointmentToEvent({ id: 'a', calendar_id: 'c', calendar_name: 'Eval', thread_id: 't', parent: 'P', athlete: 'K',
    starts_at: '2026-07-01T02:00:00Z', ends_at: '2026-07-01T02:30:00Z', host: '', status: 'confirmed' }, '/admin', 'America/Chicago');
  // Summer time, and the previous day at the gym.
  assert.equal(new Date(lead.start).getDate(), 30);
  assert.equal(new Date(lead.start).getHours(), 21);
  assert.equal(wallDate('not a date', 'America/Chicago').toString(), 'Invalid Date');
  assert.equal(wallDate('2026-12-29T15:00:00Z', 'Not/AZone').getTime(), Date.parse('2026-12-29T15:00:00Z'));
});

test('a server-streamed instructor list, whose then returns nothing, fills the Staff filter or fails quietly', async t => {
  const { JSDOM } = require('jsdom');
  const React = require('react');
  const root = path.resolve(__dirname, '..');
  const dom = new JSDOM('<main></main>', { url: `https://fixture/owner/calendar?view=calendar&span=month&date=2026-12-18&members=current` });
  const previous = { window: global.window, document: global.document, fetch: global.fetch, act: global.IS_REACT_ACT_ENVIRONMENT };
  global.window = dom.window;
  global.navigator ??= window.navigator;
  global.document = window.document;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.fetch = async () => ({ ok: true, json: async () => ({ snapshot: {} }) });
  const apps = [];
  t.after(async () => {
    for (const app of apps) await React.act(async () => app.unmount());
    dom.window.close();
    Object.assign(global, { window: previous.window, document: previous.document, fetch: previous.fetch, IS_REACT_ACT_ENVIRONMENT: previous.act });
  });
  const mocks = {
    'next/navigation': { usePathname: () => '/owner/calendar', useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({}) },
    '@/app/owner/schedule/actions': { fetchScheduleRange: async () => ({ bookings: [
      { id: 'one', locationId: L, kidName: 'Member one', scheduledStart: '2026-12-19T18:00:00Z', status: 'confirmed' },
    ] }) },
    '@/app/admin/check-in/actions': { fetchCheckInInstructors: async () => assert.fail('the streamed list should be used') },
    './AppointmentPanel': {}, './UpcomingPanel': {}, './BookedDay': {},
    '@/components/crm/CRMLeadCalendars': {}, '@/components/crm/CRMCalendarConnections': {},
  };
  function load(file) {
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    function local(id) {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      if (id.endsWith('.css')) return {};
      if (!id.startsWith('@/') && !id.startsWith('.')) return require(id);
      const base = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(file), id);
      return load(fs.existsSync(`${base}.ts`) ? `${base}.ts` : `${base}.tsx`);
    }
    new Function('require', 'exports', 'module', source)(local, mod.exports, mod);
    return mod.exports;
  }
  const { CalendarHub } = load(path.join(root, 'components/calendar/CalendarHub.tsx'));
  const show = async instructors => {
    const app = require('react-dom/client').createRoot(document.querySelector('main'));
    apps.push(app);
    await React.act(async () => app.render(React.createElement(CalendarHub, {
      roleBase: '/owner', tenantId: 'test', locationId: L, initialBookings: [], timeZone: 'America/Chicago', instructors,
    })));
    return () => [...document.querySelector('select[aria-label="Staff"]').options].map(option => option.textContent);
  };

  const filled = await show({ then(resolve) { resolve([{ id: 'coach', first_name: 'Alex', last_name: 'Reed' }]); } });
  assert.deepEqual(filled(), ['All staff', 'Alex Reed']);
  assert.match(document.body.textContent, /Member one/);
  await React.act(async () => apps.pop().unmount());

  const failed = await show({ then(_resolve, reject) { reject(new Error('offline')); } });
  assert.deepEqual(failed(), ['All staff']);
  assert.match(document.body.textContent, /Member one/);
});
