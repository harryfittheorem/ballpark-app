const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../lib/stripe/receiptUrl.ts'), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(mod, mod.exports);
const { findReceiptUrl } = mod.exports;

const stripe = (answer) => async (url, init) => {
  const [status, body] = answer(url, init.headers['Stripe-Account'] ?? null);
  return { ok: status === 200, status, json: async () => body };
};

test('falls back from the platform to the connected account', async () => {
  const url = await findReceiptUrl(
    { stripe_invoice_id: null, stripe_payment_intent_id: 'pi_1' }, ['acct_1'], 'sk',
    stripe((_u, account) => account
      ? [200, { latest_charge: { paid: true, receipt_url: 'https://r' } }]
      : [404, {}]),
  );
  assert.equal(url, 'https://r');
});

test('never opens an unpaid invoice page', async () => {
  const url = await findReceiptUrl(
    { stripe_invoice_id: 'in_1', stripe_payment_intent_id: null }, [], 'sk',
    stripe(() => [200, { status: 'open', hosted_invoice_url: 'https://pay' }]),
  );
  assert.equal(url, null);
});

test('surfaces Stripe outages instead of reporting no receipt', async () => {
  await assert.rejects(findReceiptUrl(
    { stripe_invoice_id: 'in_1', stripe_payment_intent_id: null }, [], 'sk', stripe(() => [500, {}]),
  ));
});
