const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ts = require('typescript');
const sandbox = createRequire(path.resolve(__dirname, '../../artifacts/mockup-sandbox/package.json'));
const React = sandbox('react');
const { act, create } = sandbox('react-test-renderer');
const root = path.resolve(__dirname, '..');

function load(file, mocks = {}, cache = new Map()) {
  const filename = path.join(root, file);
  if (cache.has(filename)) return cache.get(filename).exports;
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  cache.set(filename, mod);
  const scopedRequire = id => {
    if (Object.hasOwn(mocks, id) && mocks[id] !== undefined) return mocks[id];
    if (id.endsWith('.css')) return {};
    if (id === 'react' || id.startsWith('react/') || id === 'lucide-react') return sandbox(id);
    // react-test-renderer has no DOM host, so react-dom's useFormStatus() returns null; report "not pending".
    if (id === 'react-dom') return { ...sandbox(id), useFormStatus: () => ({ pending: false, data: null, method: null, action: null }) };
    if (id.startsWith('@/') || id.startsWith('.')) {
      const target = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(filename), id);
      const found = [target, `${target}.ts`, `${target}.tsx`].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (found) return load(path.relative(root, found), mocks, cache);
    }
    return require(id);
  };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(scopedRequire, mod, mod.exports);
  return mod.exports;
}
const location = '11111111-1111-4111-8111-111111111111';
const state = {
  location: { id: location, name: 'Authorized location', timezone: 'America/Chicago', sender: '', connection: 'disconnected', simulated: false },
  workflow: { version: 1, enabled: false, delay_minutes: 30, wording: '', authority: 'draft', knowledge: '', history: [] },
  slots: [], threads: [],
};
const component = name => Object.assign(() => React.createElement('div', null, name), { displayName: name });
const Inbox = component('ApprovedInbox'), Suite = component('ApprovedSuite'), Calendars = component('StagingCalendars'), Panel = component('SettingsPanel');
const memory = new Map();
let query, requests;
beforeEach(() => {
  query = '?view=inbox'; requests = []; memory.clear();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.sessionStorage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
  globalThis.window = {
    location: { href: 'https://portal.example.test/owner/crm?view=inbox' },
    history: {
      pushState(_state, _unused, url) { const next = new URL(url, 'https://portal.example.test'); query = next.search; window.location.href = next.href; },
      replaceState(_state, _unused, url) { this.pushState(_state, _unused, url); },
    },
    dispatchEvent() {},
  };
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    assert.notEqual(options.method, 'POST', 'Opening the interface must not mutate records or send messages');
    const pathname = new URL(url, 'https://portal.example.test').pathname;
    if (pathname === '/api/crm/suite') return { ok: true, json: async () => ({ suite: { capabilities: { manage: true } } }) };
    assert.equal(pathname, '/api/crm');
    return { ok: true, json: async () => ({ state, locations: [{ id: location, name: 'Authorized location' }], actor_id: 'operator' }) };
  };
});
function workspace(overrides = {}) {
  return load('components/crm/CRMWorkspace.tsx', {
    '@/components/navigation/useNavigationSearch': { useNavigationSearch: () => query },
    './CRMInboxExperience': { __esModule: true, default: Inbox },
    './CRMSuitePanel': { __esModule: true, default: Suite },
    './CRMLeadCalendars': { __esModule: true, default: Calendars },
    './CRMPilotPanel': { __esModule: true, default: Panel },
    './CRMGmailPanel': { __esModule: true, default: Panel },
    './CRMCustomerConnection': { __esModule: true, default: Panel },
    './CRMCustomerGmail': { __esModule: true, default: Panel },
    ...overrides,
  }).default;
}
async function perform(fn) { await act(async () => { await fn(); await new Promise(resolve => setTimeout(resolve, 0)); }); }
async function mount(view, preview = false, portal = false) {
  query = `?view=${view}`;
  const Workspace = workspace();
  let renderer;
  await perform(() => { renderer = create(React.createElement(Workspace, { preview, portal, initialLocation: location, initialActor: 'operator' })); });
  return renderer;
}

test('regular CRM opens the approved inbox while all requests and child props remain live', async () => {
  const renderer = await mount('inbox');
  try {
    assert.equal(renderer.root.findByType(Inbox).props.preview, false);
    assert.ok(requests.length > 0);
    assert.ok(requests.every(({ url }) => !new URL(url, 'https://portal.example.test').searchParams.has('preview')));
    assert.equal(renderer.root.findAllByType(Panel).length, 0, 'Channel setup stays out of daily conversations');
    await perform(() => renderer.root.findByType(Inbox).props.onTools());
    assert.match(query, /view=conversation-tools/);
    assert.equal(renderer.root.findByType(Inbox).props.active, false, "Inbox remains mounted to preserve drafts");
    assert.ok(renderer.root.findAllByType('button').some(button => button.children.includes('Back to conversation')));
  } finally { await perform(() => renderer.unmount()); }
});
for (const width of [1280, 390]) test(`exact conversations remain scoped through facility switches, refresh and browser history at ${width}px`, async () => {
  const B = '22222222-2222-4222-8222-222222222222';
  const A1 = '33333333-3333-4333-8333-333333333331', A2 = '33333333-3333-4333-8333-333333333332';
  const B1 = '44444444-4444-4444-8444-444444444441', B2 = '44444444-4444-4444-8444-444444444442';
  const C = '99999999-9999-4999-8999-999999999999';
  const record = (id, parent) => ({ id, parent, athlete: '', phone: '+15005550001', stage: 'New inquiry', revision: 0,
    hold: null, consent: false, verified: false, owner: null, sms_draft: '', note_draft: '', selection: null,
    booking: null, callback: null, events: [], offered: [], nurture: { status: 'paused' } });
  const states = {
    [location]: { ...state, threads: [record(A1, 'Facility A first'), record(A2, 'Facility A exact')] },
    [B]: { ...state, location: { ...state.location, id: B, name: 'Facility B' }, threads: [record(B1, 'Facility B first'), record(B2, 'Facility B exact')] },
  };
  const routes = [`/owner/crm?view=inbox&location_id=${location}`]; let cursor = 0, blockA = false, releaseA;
  const setURL = url => { const next = new URL(url, 'https://portal.example.test'); query = next.search; window.location.href = next.href; };
  window.innerWidth = width; setURL(routes[0]);
  window.history.pushState = (_data, _unused, url) => { routes.splice(cursor + 1); routes.push(String(url)); cursor++; setURL(url); };
  window.history.replaceState = (_data, _unused, url) => { routes[cursor] = String(url); setURL(url); };
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    assert.notEqual(options.method, 'POST', 'Navigation cannot perform outreach or mutations');
    const parsed = new URL(url, 'https://portal.example.test');
    if (parsed.pathname === '/api/crm') {
      const scope = parsed.searchParams.get('location_id') || location;
      assert.ok(states[scope], 'Only a granted facility may be requested');
      if (scope === location && blockA) { blockA = false; await new Promise(resolve => { releaseA = resolve; }); }
      return Response.json({ state: states[scope], location_id: scope, actor_id: 'operator',
        locations: [{ id: location, name: 'Facility A' }, { id: B, name: 'Facility B' }] });
    }
    if (parsed.pathname === '/api/crm/suite') return Response.json({ suite: { records: [], capabilities: { manage: true } } });
    if (parsed.pathname === '/api/crm/messages') return Response.json({ messages: [], contacts: [] });
    if (parsed.pathname === '/api/crm/pilot') return Response.json({ pilot: { configured: false } });
    return Response.json({ error: 'Not enabled in navigation regression' }, { status: 409 });
  };
  // Use the actual Inbox so its mobile list/thread transitions are exercised.
  const W = workspace({
    './CRMInboxExperience': undefined,
    './CRMContactCalling': { __esModule: true, default: ({ children }) => children, CRMContactCalling: () => null },
    './CRMNormalConversation': { __esModule: true, default: Panel },
  });
  let renderer;
  const element = () => React.createElement(W, { initialLocation: location, initialActor: 'operator' });
  const inbox = () => renderer.root.find(node => typeof node.type === 'function' && node.type.name === 'CRMInboxExperience');
  const mobile = mode => assert.ok(renderer.root.findAll(node => node.props.className === `cx-inbox cx-mobile-${mode}`).length);
  const check = (scope, id) => { assert.equal(inbox().props.state.location.id, scope); assert.equal(inbox().props.selectedId, id);
    assert.ok(!id || inbox().props.state.threads.some(thread => thread.id === id)); };
  const browse = async index => { cursor = index; setURL(routes[cursor]); await perform(() => renderer.update(element())); };
  try {
    await perform(() => { renderer = create(element()); });
    check(location, A1);
    await perform(() => inbox().props.onSelect(A2));
    check(location, A2); mobile('thread');
    assert.equal(new URL(window.location.href).searchParams.get('thread'), A2);
    await perform(() => inbox().props.onDraft('note', 'Facility A unsent draft'));
    const staleRefresh = inbox().props.onRefresh;
    const staleOpen = inbox().props.onSelect;
    blockA = true;
    await perform(() => { void staleRefresh(); });
    await perform(() => renderer.root.findAllByType('select').find(node => node.props['aria-label'] === 'Select facility').props.onChange({ target: { value: B } }));
    assert.equal(new URL(window.location.href).searchParams.get('location_id'), B);
    assert.equal(new URL(window.location.href).searchParams.has('thread'), false);
    check(B, B1); mobile('list');
    await perform(() => releaseA());
    check(B, B1);
    const count = requests.length;
    await perform(() => staleRefresh());
    await perform(() => staleOpen(A2));
    assert.equal(requests.length, count, 'A stale facility-A timer cannot even start another request');
    assert.equal(new URL(window.location.href).searchParams.get('location_id'), B);
    assert.equal(new URL(window.location.href).searchParams.has('thread'), false);
    await perform(() => inbox().props.onRefresh());
    check(B, B1); mobile('list');
    await perform(() => inbox().props.onSelect(B2));
    await perform(() => inbox().props.onDraft('note', 'Facility B unsent draft'));
    check(B, B2); mobile('thread');
    await browse(2); check(B, B2); mobile('list');
    await browse(1); check(location, A2); mobile('thread');
    assert.equal(inbox().props.noteDraft, 'Facility A unsent draft');
    await browse(2); check(B, B1); mobile('list');
    await browse(3); check(B, B2); mobile('thread');
    assert.equal(inbox().props.noteDraft, 'Facility B unsent draft');
    // A full reload must restore the granted URL scope, not initialLocation A.
    await perform(() => renderer.unmount());
    await perform(() => { renderer = create(element()); });
    check(B, B2); mobile('thread');
    setURL(`/owner/crm?view=inbox&location_id=${B}&thread=${A2}`);
    await perform(() => renderer.update(element()));
    check(B, ''); mobile('list');
    assert.match(JSON.stringify(renderer.toJSON()), /exact conversation is unavailable/);
    setURL(`/owner/crm?view=inbox&location_id=${C}&thread=${A2}`);
    await perform(() => renderer.update(element()));
    check(B, ''); mobile('list');
    assert.match(JSON.stringify(renderer.toJSON()), /facility link is not available/);
    assert.ok(requests.every(request => !request.url.includes(C)));
  } finally { if (renderer) await perform(() => renderer.unmount()); }
});
for (const view of ['contacts', 'pipeline', 'workflows']) test(`regular ${view} selects the approved screen without staging mode`, async () => {
  const renderer = await mount(view);
  try {
    const props = renderer.root.findAllByType(Suite).find(node => node.props.experience === view).props;
    assert.equal(props.experience, view);
    assert.equal(props.preview, false);
    assert.ok(requests.every(({ url }) => !url.includes('preview=1')));
  } finally { await perform(() => renderer.unmount()); }
});
test('regular calendars mount the live calendar client without a separate staff login', async () => {
  const renderer = await mount('calendars');
  try {
    assert.equal(renderer.root.findByType(Calendars).props.live, true);
    assert.equal(renderer.root.findAllByProps({ href: '/crm-staging?view=calendars' }).length, 0);
    assert.ok(requests.every(({ url }) => !url.includes('preview=1')));
  } finally { await perform(() => renderer.unmount()); }
});
test('staging keeps its own transport and data mode after presentation is separated', async () => {
  const renderer = await mount('inbox', true);
  try {
    assert.equal(renderer.root.findByType(Inbox).props.preview, true);
    assert.ok(requests.every(({ url }) => new URL(url, 'https://portal.example.test').searchParams.get('preview') === '1'));
  } finally { await perform(() => renderer.unmount()); }
});
test('regular channel settings use live mode rather than silently enabling a staff rehearsal', async () => {
  const renderer = await mount('settings');
  try {
    const cards=renderer.root.findAllByType(Panel);
    assert.equal(cards.length,2);
    assert.ok(cards.every(card=>card.props.preview===false));
    assert.ok(!JSON.stringify(renderer.toJSON()).includes('Test connection & delivery'));
    assert.match(JSON.stringify(renderer.toJSON()),/Communication Channels/);
  }
  finally { await perform(() => renderer.unmount()); }
});

test('an uncertain Gmail reply retains the draft and reuses the existing attempt key', async () => {
  const Thread=load('components/crm/CRMEmailThread.tsx').default;
  const threadId='22222222-2222-4222-8222-222222222222',keys=[];
  let resultStatus='unknown';
  const inbound={id:'incoming',thread_id:threadId,direction:'inbound',from:'staff@fixture.test',subject:'Fixture',text:'Fixture inbound',status:'received'};
  globalThis.fetch=async(url,options={})=>{
    assert.ok(String(url).includes(`conversation_id=${threadId}`));
    if(options.method==='POST')keys.push(JSON.parse(options.body).key);
    return Response.json({state:'connected',mailbox:'mailbox@fixture.test',links:[{thread_id:threadId,email:'staff@fixture.test'}],
      messages:[...(options.method==='POST'?[{...inbound,id:'outgoing',direction:'outbound',status:resultStatus}]:[]),inbound],attempts:[],threads:[]});
  };
  let renderer;
  await perform(()=>{renderer=create(React.createElement(Thread,{locationId:location,threadId,actorId:'operator',preview:true,onSettings:()=>{}}));});
  try {
    await perform(()=>renderer.root.findByType('textarea').props.onChange({target:{value:'Retain this reviewed draft'}}));
    const send=()=>renderer.root.findAllByType('button').find(button=>button.children.includes('Send email')).props.onClick();
    await perform(send);
    assert.equal(renderer.root.findByType('textarea').props.value,'Retain this reviewed draft');
    assert.match(JSON.stringify(renderer.toJSON()),/Do not resend/);
    resultStatus='accepted';await perform(send);
    assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
    assert.equal(renderer.root.findByType('textarea').props.value,'');
  }finally{await perform(()=>renderer.unmount());}
});

for (const view of ['overview', 'inbox', 'contacts', 'pipeline', 'workflows', 'calendars', 'journeys', 'audiences', 'reports', 'recovery', 'rollout', 'settings', 'conversation-tools']) {
  test(`portal ${view} removes duplicate navigation and branding but retains facility context`, async () => {
    const renderer = await mount(view, false, true);
    try {
      assert.equal(renderer.root.findAll(node => node.type === 'nav' && node.props['aria-label'] === 'CRM sections').length, 0);
      assert.equal(renderer.root.findAll(node => node.props.className === 'crm-brand').length, 0);
      assert.equal(renderer.root.findAll(node => node.props['aria-label'] === 'CRM facility and channel status').length, 1);
      assert.ok(requests.every(({ url }) => !url.includes('preview=1')));
      if (view === 'reports') assert.equal(renderer.root.findAllByType(Suite).find(node => node.props.view === 'reports').props.portal, true);
    } finally { await perform(() => renderer.unmount()); }
  });
}

function contactsAPI({ error = null, locations = [{ id: location }], authenticated = true } = {}) {
  const calls = [];
  const { contactsHandlers } = load('lib/crm/contacts-http.ts', {
    './local': {
      assertUUID(value) { assert.match(value, /^[a-f0-9-]{36}$/); return value; },
      literal() { throw new Error('Live requests must never construct isolated SQL'); },
      localSQL() { throw new Error('Live requests must never use isolated storage'); },
    },
  });
  return {
    calls,
    ...contactsHandlers(async () => ({
      preview: false, userId: 'operator', tenantId: 'tenant', role: 'owner', locations,
      client: authenticated ? { async rpc(name, args) {
        calls.push({ name, args });
        return { error, data: { generated_at: '2026-11-30T12:00:00Z', contacts: [], lists: [] } };
      } } : undefined,
    })),
  };
}
const request = command => new Request(`https://portal.example.test/api/crm/contacts?location_id=${location}`, command ? {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ location_id: location, command }),
} : {});
test('live Contacts reads through the authenticated caller RPC and never substitutes staging data', async () => {
  const api = contactsAPI();
  const response = await api.GET(request());
  assert.equal(response.status, 200);
  assert.deepEqual(api.calls, [{ name: 'crm_contacts_snapshot', args: { p_location: location } }]);
});
test('live tags and Smart Lists retain the existing authorized Contacts RPC', async () => {
  for (const kind of ['list_save', 'list_delete', 'contact_create', 'tag_define', 'tag_update', 'filter_preview']) {
    const api = contactsAPI();
    const command = { kind, key: 'explicit-user-action', filters: {} };
    assert.equal((await api.POST(request(command))).status, 200, kind);
    assert.deepEqual(api.calls, [{ name: 'crm_contacts_execute', args: { p_location: location, p_command: command } }]);
  }
});
test('legacy display-only contact saves cannot bypass recipient validation', async () => {
  const api = contactsAPI();
  assert.equal((await api.POST(request({ kind: 'contact_save' }))).status, 409);
  assert.deepEqual(api.calls, []);
});
test('Contacts denies locations and unsupported actions before invoking any RPC', async () => {
  const denied = contactsAPI({ locations: [] });
  assert.equal((await denied.GET(request())).status, 403);
  assert.deepEqual(denied.calls, []);
  const api = contactsAPI();
  assert.equal((await api.POST(request({ kind: 'send_sms' }))).status, 400);
  assert.deepEqual(api.calls, []);
});
test('Contacts missing release setup is an explicit error, never a successful empty view or staging fallback', async () => {
  const api = contactsAPI({ error: { code: 'PGRST202', message: 'missing function' } });
  const response = await api.GET(request());
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /release setup.*No staging data was substituted/);
  const anonymous = contactsAPI({ authenticated: false });
  assert.equal((await anonymous.GET(request())).status, 403);
});
