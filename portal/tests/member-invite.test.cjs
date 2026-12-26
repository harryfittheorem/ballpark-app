const { test, beforeEach } = require('node:test');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

// Run the real form and route without a live session, database or outbound mail.
const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.org/owner/members' });
global.window = dom.window;
global.navigator ??= window.navigator;
global.document = window.document;
window.matchMedia = () => ({ matches: true });
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
let auth, provider, deliveries;
const load = Module._load;
Module._load = function (id, ...args) {
  if (ownerScope[id]) return ownerScope[id];
  if (id === '@/lib/supabase/requestAuth') return { getRequestAuth: async () => auth };
  if (id === 'next/navigation') return { useRouter: () => ({}), useSearchParams: () => new URLSearchParams() };
  if (id.startsWith('@/')) id = path.resolve(__dirname, '..', id.slice(2));
  return load.call(this, id, ...args);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (mod, file) => {
  const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true };
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions, fileName: file }).outputText, file);
};
const { POST } = require('../app/api/owner/members/invite/route.ts');
const { MembersContent } = require('../app/owner/members/MembersContent.tsx');
const invite = { parentName: 'Pat', kidName: 'Alex <B>', parentEmail: 'Pat@example.org', program: 'Team Training', planType: 'eft' };
function session(role = 'owner', tenant = 'club') {
  const claims = JSON.stringify({ app_role: role, tenant_id: tenant });
  return { user: { id: 'u' }, access_token: `a.${Buffer.from(claims).toString('base64url')}.b` };
}
function post(body = invite, key = crypto.randomUUID()) {
  return POST(new Request('https://example.org/api/owner/members/invite', {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(body),
  }));
}
beforeEach(() => {
  process.env.RESEND_API_KEY = 'fixture';
  deliveries = [];
  provider = () => Response.json({ id: 'accepted' });
  global.fetch = async (url, opts) => {
    assert.equal(url, 'https://api.resend.com/emails');
    deliveries.push({ ...JSON.parse(opts.body), key: opts.headers['Idempotency-Key'] });
    return provider();
  };
  auth = { user: { id: 'u' }, session: session(), client: {
    from(table) {
      assert.ok(['tenants', 'locations'].includes(table));
      return { select: () => ({ eq(column, value) {
        assert.equal(value, 'club');
        assert.equal(column, table === 'tenants' ? 'id' : 'tenant_id');
        return {
          single: () => ({ data: { name: 'Our Club' } }),
          limit: () => ({ data: [{ email: 'desk@example.org' }] }),
        };
      } }) };
    },
  } };
});

test('denies unverified, unscoped and non-enrollment roles before sending', async () => {
  for (const s of [null, session('parent'), session('coach'), session('super_admin'), session('owner', null)]) {
    auth.session = s;
    assert.equal((await post()).status, s ? 403 : 401);
  }
  auth.session = session();
  auth.user = null;
  assert.equal((await post()).status, 401);
  assert.equal(deliveries.length, 0);
});

test('invalid fields and missing email configuration cannot return success', async () => {
  for (const fields of [{ parentEmail: 'a@b.com,c@d.com' }, { kidName: ' ' }, { program: 'unknown' }, { planType: 'invalid' }]) {
    assert.equal((await post({ ...invite, ...fields })).status, 422);
  }
  delete process.env.RESEND_API_KEY;
  assert.equal((await post()).status, 503);
  assert.equal(deliveries.length, 0);
});

test('admin sends one tenant-branded invitation; replay never repeats delivery', async () => {
  auth.session = session('admin');
  const body = { ...invite, tenantId: 'other', from: 'other@example.org' };
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await post(body, 'same')).json(), { ok: true, emailSent: true, parentEmail: 'pat@example.org' });
  }
  assert.equal(deliveries.length, 1);
  const mail = deliveries[0];
  assert.equal(mail.to, 'pat@example.org');
  assert.match(mail.from, /^Our Club </);
  assert.equal(mail.reply_to, 'desk@example.org');
  assert.match(mail.html, /Alex &lt;B&gt;.*Team Training/);
  assert.match(mail.text, /Create an account/);
});

test('provider rejection and lost connection release the same attempt for retry', async () => {
  provider = () => Response.json({ message: 'rejected' }, { status: 400 });
  assert.equal((await post(invite, 'retry')).status, 502);
  provider = () => { throw new Error('offline'); };
  assert.equal((await post(invite, 'retry')).status, 502);
  provider = () => Response.json({ id: 'success' });
  assert.equal((await post(invite, 'retry')).status, 200);
  assert.equal(deliveries.length, 3);
  assert.ok(deliveries[0].key && deliveries.every(mail => mail.key === deliveries[0].key));
});

test('form stays locked while sending, preserves fields on failure and closes only after confirmed retry', async t => {
  const root = createRoot(document.querySelector('#root'));
  t.after(() => act(() => root.unmount()));
  await act(() => root.render(React.createElement(MembersContent, { members: [] })));
  const open = () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Invite Member').click();
  await act(open);
  const form = document.querySelector('form');
  const inputs = form.querySelectorAll('input');
  await act(() => {
    [invite.parentName, invite.parentEmail, invite.kidName].forEach((value, i) => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(inputs[i], value);
      inputs[i].dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  });
  let finish;
  const requests = [];
  global.fetch = (url, opts) => new Promise(resolve => { requests.push({ url, ...opts }); finish = resolve; });
  const submit = () => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await act(() => { submit(); submit(); });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/owner/members/invite');
  assert.equal(form.querySelector('[type=submit]').disabled, true);
  assert.doesNotMatch(document.body.textContent, /Invitation sent/);
  await act(() => finish(Response.json({ ok: true, emailSent: false })));
  assert.match(form.querySelector('[role=alert]').textContent, /retry/);
  assert.equal(inputs[1].value, invite.parentEmail);
  assert.doesNotMatch(document.body.textContent, /Invitation sent/);
  await act(() => { submit(); });
  assert.equal(requests[0].headers['Idempotency-Key'], requests[1].headers['Idempotency-Key']);
  await act(() => finish(Response.json({ ok: true, emailSent: true, parentEmail: 'pat@example.org' })));
  assert.equal(document.querySelector('form'), null);
  assert.match(document.body.textContent, /Invitation sent to pat@example.org/);
  await act(open);
  assert.equal(document.querySelector('form input').value, '');
});
