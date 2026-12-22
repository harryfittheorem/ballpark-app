const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.resolve(__dirname, '../lib/pos/savedCard.ts'), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(mod, mod.exports);
const { findSavedCard, platformCustomerId } = mod.exports;

/** Customers keyed "account:id"; "" is the platform account. */
const stripe = (customers, status = 404) => async (route, account = '') => {
  const id = decodeURIComponent(route.split(/[/?=&]/)[1]);
  if (route.startsWith('payment_methods')) return { ok: true, status: 200, data: { data: [] } };
  const found = customers[`${account}:${id}`];
  return found ? { ok: true, status: 200, data: found } : { ok: false, status, data: {} };
};
const card = (pm) => ({ invoice_settings: { default_payment_method: pm } });

test('a card that only exists on the location account is charged there', async () => {
  const got = await findSavedCard(stripe({ 'acct:cus_old': card('pm_old') }), [null, 'cus_old'], 'acct');
  assert.deepEqual(got, { customerId: 'cus_old', paymentMethodId: 'pm_old', scope: 'connected' });
});

test('a platform card wins, and an empty platform customer does not hide the older card', async () => {
  const both = stripe({ ':cus_new': card('pm_new'), 'acct:cus_old': card('pm_old') });
  assert.equal((await findSavedCard(both, ['cus_new', 'cus_old'], 'acct')).scope, 'platform');
  const empty = stripe({ ':cus_new': {}, 'acct:cus_old': card('pm_old') });
  assert.equal((await findSavedCard(empty, ['cus_new', 'cus_old'], 'acct')).customerId, 'cus_old');
});

test('a card at another location is not found, and only platform customers are attached', async () => {
  const get = stripe({ 'other:cus_old': card('pm_old') });
  assert.equal(await findSavedCard(get, [null, 'cus_old'], 'acct'), null);
  assert.equal(await platformCustomerId(get, ['cus_old']), null);
});

test('a Stripe outage is an error, not a missing card', async () => {
  await assert.rejects(() => findSavedCard(stripe({}, 500), ['cus_x'], 'acct'), /Nothing was charged/);
});
