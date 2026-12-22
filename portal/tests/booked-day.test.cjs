const test = require('node:test');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const React = require('react');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');

function load(file, mocks) {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  function local(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (ownerScope[id]) return ownerScope[id];
    if (id.endsWith('.css')) return {};
    if (!id.startsWith('@/') && !id.startsWith('.')) return require(id);
    const base = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(file), id);
    return load(fs.existsSync(base + '.ts') ? base + '.ts' : base + '.tsx', mocks);
  }
  new Function('require', 'exports', 'module', source)(local, mod.exports, mod);
  return mod.exports;
}

test('open and refresh the exact saved member day from a filtered week across time zones', async t => {
  const oldTZ = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo';
  const dom = new JSDOM('<main></main>', { url: 'https://fixture/owner/calendar?view=calendar&date=2026-12-07&staff=Alex&cals=leads' });
  global.window = dom.window;
  global.navigator ??= window.navigator;
  global.document = window.document;
  global.Event = window.Event;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const app = require('react-dom/client').createRoot(document.querySelector('main'));
  t.after(async () => {
    await React.act(async () => app.unmount());
    dom.window.close();
    if (oldTZ) process.env.TZ = oldTZ; else delete process.env.TZ;
  });
  let scrolled, selected = 'other', permitted = true;
  window.HTMLElement.prototype.scrollIntoView = function () { scrolled = this; };
  const location = { id: 'plano', name: 'Plano Training Center', timezone: 'America/Chicago', tenant_id: 'test' };
  const bookings = [['a','2026-12-21T21:22Z','2026-12-21T21:52Z'], ['b','2027-01-01T05:45Z','2027-01-01T06:15Z']].map(([id,scheduled_start,scheduled_end]) => ({
    id, scheduled_start, scheduled_end, location_id: location.id, tenant_id: 'test', status: 'confirmed', kids: { first_name: 'MCP', last_name: 'Test' },
  }));
  const ranges = [];
  const client = {
    rpc: async () => ({ data: permitted }),
    from(table) {
      let data = table === 'locations' ? [location] : table === 'bookings' ? bookings : [];
      return {
        select() { return this; }, order() { return this; },
        eq(k,v) { data = data.filter(r => r[k] === v); return this; },
        in(k,v) { data = data.filter(r => v.includes(r[k])); return this; },
        gte(k,v) { if (table === 'bookings') ranges.push(v); data = data.filter(r => Date.parse(r[k]) >= Date.parse(v)); return this; },
        lte(k,v) { data = data.filter(r => Date.parse(r[k]) <= Date.parse(v)); return this; },
        then(resolve) { resolve({ data }); }, maybeSingle() { return { data: data[0] }; },
      };
    },
  };
  const actor = async () => ({ client, tenantId: 'test', role: 'owner' });
  const mocks = {
    'next/navigation': { usePathname: () => '/owner/calendar', useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({}) },
    '@/lib/scheduling': { schedulingActor: actor, requireSchedulingLocation: async () => { if (!permitted) throw Error('Denied'); return actor(); } },
    '@/lib/portalLocations': { listPortalLocations: async () => [location], readPortalLocation: async () => selected },
    '@/app/location/actions': { setPortalLocation: async id => { selected = id; } },
    '@/app/admin/check-in/actions': { fetchCheckInInstructors: async () => [] },
    './AppointmentPanel': {}, './UpcomingPanel': {}, '@/components/crm/CRMLeadCalendars': {}, '@/components/crm/CRMCalendarConnections': {},
  };
  global.fetch = async () => ({ ok: true, json: async () => ({ snapshot: {} }) });
  const { CalendarHub } = load(path.join(root, 'components/calendar/CalendarHub.tsx'), mocks);
  const { bookingReceipt } = load(path.join(root, 'lib/assistant/bookingReceipt.ts'), mocks);
  const open = async row => {
    const receipt = await bookingReceipt({ role: 'owner', userClient: client, tenantId: 'test' }, { result: { response: { ok: true, booking: row } } });
    await React.act(async () => {
      window.history.pushState(null, '', receipt.href + '&staff=Alex&cals=leads');
      window.dispatchEvent(new Event('portal-navigation'));
    });
  };
  await React.act(async () => app.render(React.createElement(CalendarHub, { tenantId: 'test', roleBase: '/owner', locationId: 'plano', initialBookings: [] })));
  assert.match(document.body.textContent, /Dec 7/);
  await open(bookings[0]);
  assert.match(document.body.textContent, /Switch to Plano Training Center/);
  assert.doesNotMatch(document.body.textContent, /MCP Test/);
  selected = 'plano';
  await open(bookings[0]);
  assert.equal(ranges.at(-1), '2026-12-21T06:00:00.000Z');
  assert.equal(scrolled, document.activeElement);
  assert.match(scrolled.textContent, /MCP Test.*Confirmed.*Dec 21, 2026, 3:22 PM CST – 3:52 PM CST.*No instructor assigned/);
  await open(bookings[1]);
  assert.equal(ranges.at(-1), '2026-12-31T06:00:00.000Z');
  assert.match(scrolled.textContent, /Dec 31, 2026, 11:45 PM CST – Jan 1, 2027, 12:15 AM CST/);
  const removed = bookings.pop();
  await open(removed);
  assert.match(document.body.textContent, /Booking unavailable/);
  permitted = false;
  await React.act(async () => window.dispatchEvent(new Event('portal-navigation')));
  assert.match(document.body.textContent, /Check your location access/);
  assert.doesNotMatch(document.body.textContent, /Switch to|MCP Test/);
});
