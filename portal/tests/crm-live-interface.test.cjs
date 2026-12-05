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
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.endsWith('.css')) return {};
    if (id === 'react' || id.startsWith('react/') || id === 'lucide-react') return sandbox(id);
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
    history: { pushState(_state, _unused, url) { query = new URL(url, 'https://portal.example.test').search; } },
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
function workspace() {
  return load('components/crm/CRMWorkspace.tsx', {
    '@/components/navigation/useNavigationSearch': { useNavigationSearch: () => query },
    './CRMInboxExperience': { __esModule: true, default: Inbox },
    './CRMSuitePanel': { __esModule: true, default: Suite },
    './CRMLeadCalendars': { __esModule: true, default: Calendars },
    './CRMPilotPanel': { __esModule: true, default: Panel },
    './CRMGmailPanel': { __esModule: true, default: Panel },
    './CRMCustomerConnection': { __esModule: true, default: Panel },
    './CRMCustomerGmail': { __esModule: true, default: Panel },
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
    assert.equal(renderer.root.findAllByType(Inbox).length, 0);
    assert.ok(renderer.root.findAllByType('button').some(button => button.children.includes('Back to conversation')));
  } finally { await perform(() => renderer.unmount()); }
});
for (const view of ['contacts', 'pipeline', 'workflows']) test(`regular ${view} selects the approved screen without staging mode`, async () => {
  const renderer = await mount(view);
  try {
    const props = renderer.root.findByType(Suite).props;
    assert.equal(props.experience, view);
    assert.equal(props.preview, false);
    assert.ok(requests.every(({ url }) => !url.includes('preview=1')));
  } finally { await perform(() => renderer.unmount()); }
});
test('regular calendars show an explicit availability boundary without mounting the staging calendar client', async () => {
  const renderer = await mount('calendars');
  try {
    assert.equal(renderer.root.findAllByType(Calendars).length, 0);
    assert.equal(renderer.root.findByProps({ 'aria-label': 'Lead calendar availability' }).type, 'section');
    assert.equal(renderer.root.findByProps({ href: '/crm-staging?view=calendars' }).type, 'a');
    assert.ok(requests.every(({ url }) => !url.includes('/calendars')));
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
      if (view === 'reports') assert.equal(renderer.root.findByType(Suite).props.portal, true);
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
test('live tag, profile and Smart List actions use the existing authorized Contacts RPC', async () => {
  for (const kind of ['list_save', 'list_delete', 'contact_save', 'contact_create', 'tag_define', 'tag_update', 'filter_preview']) {
    const api = contactsAPI();
    const command = { kind, key: 'explicit-user-action', filters: {} };
    assert.equal((await api.POST(request(command))).status, 200, kind);
    assert.deepEqual(api.calls, [{ name: 'crm_contacts_execute', args: { p_location: location, p_command: command } }]);
  }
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
