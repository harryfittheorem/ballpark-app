// Refund list, open-checkout closing and notice draft for a cancelled camp. The database and Stripe are recorders.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);
const { campRefunds, campNotice, closeOpenCheckouts } = require('../lib/camps/cancellation.ts');

function database(tables) {
  return { from: table => {
    const filters = []; let patch;
    const run = () => {
      if (!tables[table]) return { data: null, error: { code: '42P01' } };
      const found = tables[table].filter(row => filters.every(f => f(row)));
      if (patch) found.forEach(row => Object.assign(row, patch));
      return { data: found, error: null };
    };
    const api = {
      select: () => api, update: values => { patch = values; return api; },
      eq: (k, v) => { filters.push(r => r[k] === v); return api; }, in: (k, v) => { filters.push(r => v.includes(r[k])); return api; },
      is: (k, v) => { filters.push(r => (r[k] ?? null) === v); return api; }, then: (ok, bad) => Promise.resolve().then(run).then(ok, bad),
    };
    return api;
  } };
}
async function withStripe(intents, fn) {
  const real = global.fetch, key = process.env.STRIPE_SECRET_KEY, calls = [];
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
  global.fetch = async (url, init) => {
    const [, id, action] = /payment_intents\/([^/?]+)(\/cancel)?/.exec(url);
    calls.push(`${init.method} ${id}${action ?? ''}`);
    const intent = intents[id];
    if (!intent || (action && intent.status === 'succeeded')) return { ok: false, status: 400 };
    return { ok: true, status: 200, json: async () => action ? { status: 'canceled' } : intent };
  };
  try { return await fn(calls); } finally { global.fetch = real; if (key === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = key; }
}

const T = 'tenant', E = 'event';
const family = n => ({ id: `f${n}`, tenant_id: T, parent_first_name: 'Parent', parent_last_name: String(n), parent_email: `p${n}@example.test`, parent_phone: null });
const kid = n => ({ id: `k${n}`, family_id: `f${n}`, first_name: 'Kid', last_name: String(n) });
const checkout = (n, more = {}) => ({ id: `c${n}`, tenant_id: T, event_id: E, family_id: `f${n}`, kid_id: `k${n}`, amount_cents: 5000, stripe_payment_intent_id: `pi_${n}`, stripe_account_id: 'acct', status: 'pending', confirmation_id: null, ...more });
const purchase = n => ({ tenant_id: T, event_id: E, kid_id: `k${n}`, external_reference: `pi_${n}`, status: 'confirmed' });
const paid = amount => ({ status: 'succeeded', amount_received: amount, latest_charge: { amount_refunded: 0 } });
const world = () => ({
  families: [1, 2, 3, 4, 5, 6].map(family), kids: [1, 2, 3, 4, 5, 6].map(kid),
  // 1 paid, 2 refunded in the portal, 3 refunded in the Stripe dashboard, 4 paid but never enrolled, 5 abandoned, 6 enrolled with no online payment.
  camp_checkout_intents: [1, 2, 3, 4, 5].map(n => checkout(n)),
  camp_purchase_confirmations: [1, 2, 3].map(purchase),
  camp_enrollments: [1, 2, 3, 6].map(n => ({ tenant_id: T, event_id: E, kid_id: `k${n}` })),
  payment_events: [1, 2, 3].map(n => ({ id: `pay${n}`, tenant_id: T, amount_cents: 5000, status: n === 2 ? 'refunded' : 'paid', stripe_payment_intent_id: `pi_${n}` })),
  billing_adjustments: [],
});
const stripeIntents = { pi_1: paid(5000), pi_2: paid(5000), pi_3: { ...paid(5000), latest_charge: { amount_refunded: 2000 } }, pi_4: paid(5000), pi_5: { status: 'requires_payment_method' } };
const summary = list => list.map(f => [f.familyId, f.paidCents, f.refundedCents, f.unconfirmedCents, f.checkedWithStripe]);

test('lists who paid and what was refunded, including money taken without an enrollment', async () => {
  const list = await withStripe(stripeIntents, () => campRefunds(database(world()), T, E));
  assert.deepEqual(summary(list), [['f1', 5000, 0, 0, true], ['f2', 5000, 5000, 0, true], ['f3', 5000, 2000, 0, true], ['f4', 5000, 0, 0, true], ['f6', 0, 0, 0, true]]);
  assert.deepEqual(list.map(f => f.players), [['Kid 1'], ['Kid 2'], ['Kid 3'], [], ['Kid 6']]);
});

test('says so when Stripe cannot be asked instead of claiming nothing was paid or refunded', async () => {
  const list = await withStripe({}, () => campRefunds(database(world()), T, E));
  assert.deepEqual(summary(list), [['f1', 5000, 0, 0, false], ['f2', 5000, 5000, 0, true], ['f3', 5000, 0, 0, false], ['f4', 0, 0, 5000, true], ['f5', 0, 0, 5000, true], ['f6', 0, 0, 0, true]]);
});

test('closes unfinished checkouts only; a payment that succeeded stays for the refund list', async () => {
  const tables = world();
  tables.camp_checkout_intents = [checkout(4), checkout(5)];
  await withStripe(stripeIntents, async calls => {
    await closeOpenCheckouts(database(tables), E);
    assert.deepEqual(calls, ['POST pi_4/cancel', 'POST pi_5/cancel']);
  });
  assert.deepEqual(tables.camp_checkout_intents.map(c => c.status), ['pending', 'cancelled']);
});

test('the notice is a draft addressed only to the affected families, with no refund promise', () => {
  const notice = campNotice('Winter camp', '2027-01-04T15:00:00Z', [{ familyId: 'f1' }]);
  assert.deepEqual(notice.contactIds, ['family:f1']);
  assert.match(notice.body, /Winter camp at \{\{location\.name\}\}, which was due to start January 4, has been cancelled/);
  assert.doesNotMatch(notice.body, /has been refunded|will be refunded/);
});
