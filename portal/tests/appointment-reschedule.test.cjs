const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');
const sandbox = require('node:module').createRequire(path.resolve(__dirname, '../../artifacts/mockup-sandbox/package.json'));
const React = sandbox('react'), { act, create } = sandbox('react-test-renderer');
function load(module, file) {
  const original = module.require.bind(module);
  module.require = id => {
    if (id === '@/app/owner/schedule/actions') return {};
    if (id === './outcome' || id === '@/components/calendar/outcome') return { applyAppointmentOutcome: async () => {} };
    if (id === 'lucide-react') return { CheckCircle2: () => null, RotateCcw: () => null, Search: () => null, X: () => null };
    if (id === 'react' || id.startsWith('react/')) return sandbox(id);
    return original(id.startsWith('@/') ? path.resolve(__dirname, '..', id.slice(2)) : id);
  };
  module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, file);
}
require.extensions['.ts'] = load;
require.extensions['.tsx'] = load;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window ??= globalThis;

let service;
const servicePath = require.resolve('../lib/supabase/serviceClient.ts');
require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: { createServiceClient: () => service } };

const { candidateStarts, rescheduleOptions } = require('../lib/crm/reschedule-options.ts');
const Reschedule = require('../components/crm/CRMAppointmentReschedule.tsx').default;
const { UpcomingPanel } = require('../components/calendar/UpcomingPanel.tsx');

const id = '70000000-0000-0000-0000-000000000001';
const calendar = {
  id: 'cal', name: 'Eval', active: true, timezone: 'America/Chicago', duration: 30,
  weekly: [{ day: 5, windows: [{ start: '14:00', end: '15:00' }] }],
  exceptions: [{ date: '2030-12-27', host_id: 'h', windows: [{ start: '16:00', end: '16:45' }] }],
};
const appointment = {
  id, calendar_id: 'cal', parent: 'Parent', status: 'confirmed',
  starts_at: '2030-12-27T20:00:00.000Z', ends_at: '2030-12-27T20:30:00.000Z',
};
const ctx = {
  preview: false,
  client: { rpc: async () => ({ data: { calendars: [calendar], appointments: [appointment] }, error: null }) },
};
const serviceClient = rpc => ({
  from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { booking_id: 'own' }, error: null }) }; return q; },
  rpc,
});

test('candidate times follow weekly and dated windows on the calendar clock', () => {
  assert.deepEqual(candidateStarts(calendar, '2030-12-27'),
    ['2030-12-27T20:00:00.000Z', '2030-12-27T20:30:00.000Z', '2030-12-27T22:00:00.000Z']);
  assert.deepEqual(candidateStarts(calendar, '2030-12-28'), []);
});

test('the live lookup excludes the moving booking and never turns a failed check into no times', async () => {
  const calls = [];
  service = serviceClient(async (name, args) => { calls.push({ name, ...args }); return { data: ['host'], error: null }; });
  const options = await rescheduleOptions(ctx, 'location', id, '2030-12-27');
  assert.ok(calls.length && calls.every(call => call.name === 'crm_calendar_hosts' && call.p_exclude === 'own'));
  assert.deepEqual(options.slots.map(s => s.starts_at), ['2030-12-27T20:30:00.000Z', '2030-12-27T22:00:00.000Z']);
  service = serviceClient(async () => ({ data: null, error: { message: 'down' } }));
  await assert.rejects(() => rescheduleOptions(ctx, 'location', id, '2030-12-27'), /Could not load times/);
  await assert.rejects(() => rescheduleOptions(ctx, 'location', '70000000-0000-0000-0000-000000000009', ''), /not found at this location/);
});

const text = tree => JSON.stringify(tree.toJSON()).replace(/","/g, '');
const reply = (body, ok = true) => ({ ok, json: async () => body });
const found = slots => reply({ reschedule: { timezone: 'America/Chicago', calendar_name: 'Eval', slots } });

test('panel separates loading, failure and empty, and drops out-of-date answers', async t => {
  const pending = [], urls = [];
  const realFetch = global.fetch;
  global.fetch = url => { urls.push(url); return new Promise(resolve => pending.push(resolve)); };
  t.after(() => { global.fetch = realFetch; });
  let tree;
  await act(async () => { tree = create(React.createElement(Reschedule, { appointment, locationId: 'its-location', live: true, onSaved() {} })); });
  const button = label => tree.root.findAllByType('button').find(node => node.children.join('') === label);
  const pick = date => act(async () => { tree.root.findByProps({ 'aria-label': 'Reschedule date' }).props.onChange({ target: { value: date } }); });
  const answer = (index, response) => act(async () => { pending[index](response); });

  await act(async () => { button('Reschedule').props.onClick(); });
  assert.match(urls[0], /location_id=its-location&reschedule_id=/);
  assert.match(text(tree), /Loading calendar details/);
  assert.doesNotMatch(text(tree), /Dates use|No times available/);

  await answer(0, reply({ error: 'This appointment was not found at this location.' }, false));
  assert.match(text(tree), /not found at this location/);
  assert.doesNotMatch(text(tree), /Dates use|No times available/);

  await act(async () => { button('Retry').props.onClick(); });
  await answer(1, found([]));
  assert.match(text(tree), /Dates use America\/Chicago\./);
  assert.doesNotMatch(text(tree), /No times available/, 'Nothing was requested yet');

  await pick('2030-12-27');
  assert.match(text(tree), /Loading times/);
  assert.doesNotMatch(text(tree), /No times available/);
  await pick('2030-12-28');
  await answer(3, found([]));
  assert.match(text(tree), /No times available/);
  await answer(2, found([{ starts_at: '2030-12-27T20:30:00.000Z', ends_at: '2030-12-27T21:00:00.000Z' }]));
  assert.equal(tree.root.findAllByType('option').length, 1, 'The earlier date must not replace the current one');

  await pick('2030-12-29');
  await answer(4, reply({ error: 'Could not load times. Please retry.' }, false));
  assert.match(text(tree), /Could not load times/);
  assert.doesNotMatch(text(tree), /No times available/);
  await act(async () => tree.unmount());
});

test('changing location closes an open appointment panel', async () => {
  let tree;
  const event = {
    id, title: 'Parent', locationId: 'first', status: 'confirmed', staff: '', calendarId: 'cal', calendarName: 'Eval',
    start: new Date().toISOString(), startsAt: new Date().toISOString(), leadAppointmentId: id,
  };
  const render = locationId => React.createElement(UpcomingPanel, {
    locationId, list: 'today', status: 'all', events: [event], calendars: [], staff: [], snapshot: null,
    onList() {}, onSaved() {}, onSnapshot() {},
  });
  await act(async () => { tree = create(render('first')); });
  await act(async () => { tree.root.findAllByType('button').find(node => node.children.join('') === 'Parent').props.onClick(); });
  assert.equal(tree.root.findAllByType('aside').length, 1);
  await act(async () => tree.update(render('second')));
  assert.equal(tree.root.findAllByType('aside').length, 0);
  await act(async () => tree.unmount());
});
