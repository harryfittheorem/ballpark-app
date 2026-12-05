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
const { blankCalendar } = require('../lib/crm/calendar-form.ts');
const { portalDestinations } = require('../components/navigation/portalNavigation.ts');

const L = '20000000-0000-0000-0000-000000000001';

test('staff calendar adapter calls Supabase and public booking fails closed without its key', async () => {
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
  const owner = portalDestinations('owner');
  const admin = portalDestinations('admin');
  const parked = portalDestinations('admin', { hub: false });
  assert.deepEqual(owner.filter(item => item.section === 'Front Desk' && !item.secondary).map(item => item.label), ['Today', 'Conversations', 'Calendar', 'Contacts', 'Pipeline']);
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

test('the Calendars tab renders inside the CRM wrapper without a second page shell', () => {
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
  const labels = { presetName: 'Standard', staff: 'Staff', room: 'Room', rooms: 'Rooms', consultation: 'Visit', followUpsDue: 'Follow-ups' };
  const props = {
    roleBase: '/owner', tenantId: '10000000-0000-0000-0000-000000000001', labels,
    memberBookingPath: '/book/example', followUpsAllowed: true, initialBookings: [],
  };
  const mocks = search => ({
    'next/navigation': navigation(search),
    'next/link': { __esModule: true, default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children) },
    '@/app/owner/schedule/ScheduleContent': { ScheduleContent: () => React.createElement('div', null, 'Schedule grid') },
    '@/app/owner/schedule/actions': { getSchedulingOptions: async () => ({ locations: [] }) },
    '@/components/crm/CRMLeadCalendars': { __esModule: true, default: () => React.createElement('section', { className: 'clc' }, 'Lead calendars') },
    './UpcomingPanel': { UpcomingPanel: () => React.createElement('div', null, 'Upcoming list') },
  });
  const calendars = renderToStaticMarkup(React.createElement(load('components/calendar/CalendarHub.tsx', mocks('view=calendars&location=20000000-0000-0000-0000-000000000001')).CalendarHub, props));
  const open = calendars.indexOf('class="clubhouse-crm crm-integrated calendar-hub-calendars"');
  const lead = calendars.indexOf('class="clc"');
  assert.ok(open !== -1 && lead > open, calendars);
  assert.equal(calendars.slice(open, lead).includes('crm-shell'), false);
  assert.doesNotMatch(calendars, /crm-nav|crm-top|crm-brand/);
  const schedule = renderToStaticMarkup(React.createElement(load('components/calendar/CalendarHub.tsx', mocks('view=calendar')).CalendarHub, props));
  assert.equal(schedule.includes('clubhouse-crm'), false);
  assert.match(schedule, /Schedule grid/);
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
  assert.equal(blankCalendar('America/Chicago').active, false);
});
