// Staff card replacement: the real route and logic, with sign-in stubbed, an
// in-memory database and a stand-in for Stripe. No network.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');

const root = path.resolve(__dirname, '..');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/')) {
    const base = path.join(root, request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return resolve.call(this, request, ...rest);
};
function stub(request, exports) {
  const file = Module._resolveFilename(request, module);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
for (const [id, exports] of Object.entries(ownerScope)) stub(id, exports);

let db, stripe, safety, merchant;
stub('@/lib/supabase/serviceClient', { createServiceClient: () => db });
stub('@/lib/stripe/billingSafety', {
  billingSafetyEnabled: () => safety,
  familyMerchantIfSchemaReady: async () => { if (merchant instanceof Error) throw merchant; return merchant; },
});
process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_fixture';

const { execution } = require('../lib/agent/requestScope.ts');
const route = require('../app/api/owner/memberships/[id]/card/route.ts');

function fakeDb(tables) {
  const failing = new Set();
  return {
    tables,
    failing,
    from(table) {
      const filters = [];
      let op = 'select', values;
      const run = () => {
        if (failing.has(`${op}:${table}`)) return { data: null, error: { message: 'boom' } };
        if (op === 'insert') { tables[table].push(...values); return { data: values, error: null }; }
        const rows = tables[table].filter((row) => filters.every((f) => f(row)));
        if (op === 'update') rows.forEach((row) => Object.assign(row, values));
        return { data: rows, error: null };
      };
      const api = {
        select: () => api,
        limit: () => api,
        eq: (key, value) => { filters.push((row) => row[key] === value); return api; },
        update: (next) => { op = 'update'; values = next; return api; },
        insert: (next) => { op = 'insert'; values = next; return api; },
        maybeSingle: async () => { const r = run(); return { ...r, data: r.data?.[0] ?? null }; },
        then: (ok, bad) => Promise.resolve(run()).then(ok, bad),
      };
      return api;
    },
  };
}

/** Objects are keyed by account ('' is the platform), as they are in Stripe. */
function fakeStripe() {
  const s = { accounts: {}, posts: [], fail: null };
  s.account = (id = '') => (s.accounts[id] ??= { customers: {}, subscriptions: {}, setup_intents: {}, payment_methods: {} });
  return s;
}
const json = (body, status = 200) => Response.json(body, { status });
global.fetch = async (url, init = {}) => {
  const { pathname, searchParams, host } = new URL(url);
  assert.equal(host, 'api.stripe.com');
  const account = init.headers['Stripe-Account'] ?? '';
  const [, , resource, id] = pathname.split('/');
  const at = stripe.account(account);
  const body = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : null;
  const call = `${init.method} ${resource}${id ? `/${id}` : ''}`;
  if (body) stripe.posts.push({ call, account, body });
  assert.doesNotMatch(resource, /payment_intents|charges|invoices/, 'saving a card must never charge');
  if (stripe.fail && call.startsWith(stripe.fail)) return json({ error: { message: 'stripe said no' } }, 500);
  if (!id && !body) {
    const customer = searchParams.get('customer');
    return json({ data: Object.values(at[resource]).filter((row) => row.customer === customer), has_more: false });
  }
  if (!id) {
    if (resource === 'customers') { at.customers.cus_new = { id: 'cus_new', metadata: { family_id: body['metadata[family_id]'] } }; return json(at.customers.cus_new); }
    const intent = { id: 'seti_1', client_secret: 'seti_1_secret', customer: body.customer, status: 'requires_payment_method', created: Math.floor(Date.now() / 1000), metadata: { family_id: body['metadata[family_id]'], tenant_id: body['metadata[tenant_id]'], purpose: body['metadata[purpose]'] } };
    at.setup_intents[intent.id] = intent;
    return json(intent);
  }
  const object = at[resource][id];
  if (!object) return json({ error: { code: 'resource_missing', message: 'No such object' } }, 404);
  if (body) {
    if (resource === 'customers') object.invoice_settings = { default_payment_method: body['invoice_settings[default_payment_method]'] };
    else { object.default_payment_method = body.default_payment_method || null; object.default_source = body.default_source || null; }
  }
  return json(object);
};

const jwt = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const staff = (role, tenant = 't1') => ({ access_token: jwt({ app_role: role, tenant_id: tenant }), user: { id: 'u1', email: 'staff@example.test' } });
const context = { params: Promise.resolve({ id: 'm1' }) };
const request = (method, body) => new Request('https://club.example/api/owner/memberships/m1/card', {
  method, headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
});
const run = async (method, body, session = staff('owner')) => {
  const res = await route[method](request(method, body), context, async () => session);
  return { status: res.status, ...(await res.json()) };
};
const start = (session) => run('POST', undefined, session);
/** Stripe's form succeeding in the browser with a new card. */
function confirmInBrowser(account = '') {
  const at = stripe.account(account);
  const intent = at.setup_intents.seti_1;
  intent.status = 'succeeded';
  intent.payment_method = 'pm_new';
  at.payment_methods.pm_new = { id: 'pm_new', customer: intent.customer, card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2031 } };
}
const confirm = (session) => run('PUT', { setup_intent_id: 'seti_1' }, session);
const family = () => db.tables.families[0];

/** Two siblings, each with a subscription that has the old card as its own default. */
function billedOn(account) {
  const at = stripe.account(account);
  at.customers.cus_1 = { id: 'cus_1', invoice_settings: { default_payment_method: 'pm_old' } };
  for (const id of ['sub_1', 'sub_2']) at.subscriptions[id] = { id, customer: 'cus_1', status: 'active', default_payment_method: 'pm_old' };
  db.tables.memberships[0].stripe_subscription_id = 'sub_1';
  db.tables.memberships[1].stripe_subscription_id = 'sub_2';
}
function assertNewCardEverywhere(account) {
  const at = stripe.account(account);
  assert.equal(at.customers.cus_1.invoice_settings.default_payment_method, 'pm_new');
  for (const sub of Object.values(at.subscriptions)) assert.equal(sub.default_payment_method, null);
  assert.deepEqual([family().card_brand, family().card_last4, family().card_exp_month, family().card_exp_year], ['Visa', '4242', 4, 2031]);
}
function assertNothingChanged() {
  assert.equal(family().card_last4, '1111');
  assert.equal(db.tables.membership_admin_events.length, 0);
  assert.equal(stripe.posts.filter((p) => /customers\/|subscriptions\//.test(p.call)).length, 0);
}

beforeEach(() => {
  safety = false;
  merchant = null;
  stripe = fakeStripe();
  db = fakeDb({
    families: [{ id: 'f1', tenant_id: 't1', primary_location_id: 'l1', stripe_customer_id: 'cus_1', stripe_connected_customer_id: null, card_last4: '1111', card_brand: 'Visa' }],
    memberships: [{ id: 'm1', family_id: 'f1', tenant_id: 't1', status: 'active' }, { id: 'm2', family_id: 'f1', tenant_id: 't1', status: 'active' }],
    locations: [{ id: 'l1', tenant_id: 't1', stripe_account_id: 'acct_1' }],
    scheduled_charges: [],
    membership_admin_events: [],
  });
});

test('only a signed-in owner or admin of the same tenant can enter a card', async () => {
  billedOn('');
  for (const role of ['coach', 'parent', 'super_admin']) {
    assert.equal((await start(staff(role))).status, 403, role);
    assert.equal((await confirm(staff(role))).status, 403, role);
  }
  assert.equal((await start(null)).status, 401);
  assert.equal((await start(staff('owner', 'other'))).status, 404);
  const agent = await execution.run({ ctx: { role: 'owner' }, name: 'x', source: 'mcp' }, () => start());
  assert.equal(agent.status, 403);
  assert.equal(stripe.posts.length, 0);
  assert.equal((await start(staff('admin'))).status, 200);
});

test('platform billing: the new card replaces the old one for every sibling subscription', async () => {
  billedOn('');
  const started = await start();
  assert.deepEqual([started.status, started.client_secret, started.stripe_account], [200, 'seti_1_secret', null]);
  assertNothingChanged();
  confirmInBrowser('');
  assert.equal((await confirm()).status, 200);
  assertNewCardEverywhere('');
  assert.deepEqual(db.tables.membership_admin_events.map((e) => [e.membership_id, e.event_type, e.created_by]),
    [['m1', 'card_updated', 'staff@example.test'], ['m2', 'card_updated', 'staff@example.test']]);
  assert.match(db.tables.membership_admin_events[0].note, /Visa ···· 4242, expires 04\/2031/);
});

test('connected-account billing: the card is saved on the location account', async () => {
  billedOn('acct_1');
  family().stripe_customer_id = null;
  family().stripe_connected_customer_id = 'cus_1';
  assert.equal((await start()).stripe_account, 'acct_1');
  confirmInBrowser('acct_1');
  assert.equal((await confirm()).status, 200);
  assertNewCardEverywhere('acct_1');
  assert.equal(family().stripe_customer_id, null);
  assert.ok(stripe.posts.every((p) => p.account === 'acct_1'));
});

test('billing safety: the verified merchant account is used, and an unverified one is refused', async () => {
  safety = true;
  billedOn('acct_2');
  db.tables.locations[0].stripe_account_id = 'acct_2';
  family().stripe_customer_id = null;
  merchant = { stripe_account_id: 'acct_2', stripe_customer_id: 'cus_1' };
  assert.equal((await start()).stripe_account, 'acct_2');
  confirmInBrowser('acct_2');
  assert.equal((await confirm()).status, 200);
  assertNewCardEverywhere('acct_2');
  assert.equal(family().stripe_customer_id, null);

  merchant = new Error('Multiple merchants');
  const refused = await start();
  assert.equal(refused.status, 409);
  assert.match(refused.error, /could not tell which Stripe account/i);
});

test('a family with no card or customer gets one, recorded only once a card is saved', async () => {
  Object.assign(family(), { stripe_customer_id: null, card_last4: null });
  assert.equal((await start()).status, 200);
  assert.equal(family().stripe_customer_id, null);
  confirmInBrowser('');
  assert.equal((await confirm()).status, 200);
  assert.deepEqual([family().stripe_customer_id, family().card_last4], ['cus_new', '4242']);
});

test('two forms opened at once share the customer instead of failing', async () => {
  Object.assign(family(), { stripe_customer_id: null, card_last4: null });
  const real = global.fetch;
  let busy = true;
  global.fetch = async (url, init) => {
    if (busy && String(url).endsWith('/v1/customers')) { busy = false; return json({ error: { code: 'idempotency_key_in_use' } }, 409); }
    return real(url, init);
  };
  try { assert.equal((await start()).status, 200); } finally { global.fetch = real; }
});

test('billing split across accounts, or a subscription that cannot be found, is refused', async () => {
  billedOn('');
  stripe.account('acct_1').subscriptions.sub_2 = { ...stripe.account('').subscriptions.sub_2, customer: 'cus_legacy' };
  delete stripe.account('').subscriptions.sub_2;
  let refused = await start();
  assert.deepEqual([refused.status, /two separate Stripe accounts/.test(refused.error)], [409, true]);

  delete stripe.account('acct_1').subscriptions.sub_2;
  refused = await start();
  assert.deepEqual([refused.status, /could not tell which/i.test(refused.error)], [409, true]);
  assertNothingChanged();
});

test('connected billing with a second card on the platform account is refused', async () => {
  billedOn('acct_1');
  stripe.account('').customers.cus_app = { id: 'cus_app' };
  stripe.account('').payment_methods.pm_app = { id: 'pm_app', customer: 'cus_app' };
  family().stripe_customer_id = 'cus_app';
  assert.equal((await start()).status, 409);
});

test('an unfinished, declined or unrelated confirmation keeps the old card', async () => {
  billedOn('');
  await start();
  assert.equal((await confirm()).status, 422); // Declined or cancelled: Stripe never succeeded.
  confirmInBrowser('');
  const at = stripe.account('');
  for (const [target, key, value] of [
    [at.setup_intents.seti_1.metadata, 'family_id', 'someone-else'],
    [at.setup_intents.seti_1, 'customer', 'cus_other'],
    [at.payment_methods.pm_new, 'customer', 'cus_other'],
    [at.setup_intents.seti_1, 'created', 1000],
  ]) {
    const before = target[key];
    target[key] = value;
    assert.equal((await confirm()).status, 422, `${key}=${value}`);
    target[key] = before;
  }
  assert.equal((await run('PUT', {})).status, 422);
  assertNothingChanged();
});

test('a partial failure never reports success and finishes on retry', async () => {
  billedOn('');
  await start();
  confirmInBrowser('');
  const failures = [
    () => { stripe.fail = 'POST customers/'; },
    () => { stripe.fail = 'POST subscriptions/sub_2'; },
    () => { db.failing.add('update:families'); },
    () => { db.failing.add('insert:membership_admin_events'); },
  ];
  for (const arrange of failures) {
    arrange();
    const result = await confirm();
    assert.equal(result.ok, false);
    assert.ok(result.status >= 500);
    assert.equal(db.tables.membership_admin_events.length, 0);
    stripe.fail = null;
    db.failing.clear();
  }
  assert.equal((await confirm()).status, 200);
  assertNewCardEverywhere('');
});

test('a Stripe outage while looking up billing changes nothing', async () => {
  billedOn('');
  stripe.fail = 'GET subscriptions/';
  assert.equal((await start()).status, 502);
  assertNothingChanged();
});
