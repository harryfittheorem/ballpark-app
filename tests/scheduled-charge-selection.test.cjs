const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');

const CHARGE_ID = '11111111-1111-4111-8111-111111111111';

function transpile(relative) {
  const file = path.resolve(__dirname, '..', relative);
  return ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
}

function loadSelection() {
  const exports = {};
  const code = transpile('supabase/functions/_shared/scheduled-charge-selection.ts');
  new Function('require', 'exports', code)(require, exports);
  return exports;
}

function loadHandler({ stripeKey = 'sk_test_fixture', safety = 'false', rows = [], runCollection }) {
  const calls = [];
  const fetches = [];
  const safetyCalls = [];
  const env = {
    SUPABASE_URL: 'https://fixture.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'service-fixture',
    STRIPE_SECRET_KEY: stripeKey,
    BILLING_SAFETY_ENABLED: safety,
  };
  const client = {
    from(table) {
      const q = { table, filters: [], op: 'select' };
      const api = {
        select() { return api; },
        eq(k, v) { q.filters.push(['eq', k, v]); return api; },
        lte(k, v) { q.filters.push(['lte', k, v]); return api; },
        in() { return api; },
        update() { q.op = 'update'; return api; },
        insert() { q.op = 'insert'; return api; },
        single() { return api; },
        then(resolve, reject) {
          const recorded = { table, filters: q.filters.map((f) => f.slice()), op: q.op };
          calls.push(recorded);
          try {
            if (table === 'scheduled_charges' && q.op === 'select') {
              let data = rows.slice();
              for (const [op, key, value] of q.filters) {
                if (op === 'eq') data = data.filter((row) => row[key] === value);
                if (op === 'lte') data = data.filter((row) => String(row[key]) <= String(value));
              }
              resolve({ data, error: null });
              return;
            }
            if (table === 'locations') {
              resolve({ data: { stripe_account_id: 'acct_test', stripe_onboarding_status: 'connected' }, error: null });
              return;
            }
            resolve({ data: null, error: null });
          } catch (error) {
            reject(error);
          }
        },
      };
      return api;
    },
    async rpc(name, args) {
      calls.push({ table: 'rpc', filters: [['rpc', name, args]], op: 'rpc' });
      if (name !== 'claim_due_scheduled_charges') {
        return { data: null, error: { message: `unexpected rpc ${name}` } };
      }
      const today = args?.p_today;
      const data = rows.filter((row) => row.status === 'pending' && (!today || String(row.charge_date) <= String(today)));
      return { data, error: null };
    },
  };
  const overrides = {
    'npm:@supabase/supabase-js@2': { createClient: () => client },
    '../_shared/billing-safety.ts': {
      provider: () => () => {},
      runCollection: async () => {
        safetyCalls.push('runCollection');
        return runCollection ?? { processed: 0, errors: 0 };
      },
    },
  };
  const cache = new Map();
  function load(relative) {
    const file = path.resolve(__dirname, '..', relative);
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const mockedRequire = (name) => {
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name.startsWith('.')) {
        return load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(file), name)));
      }
      return require(name);
    };
    let handler;
    const code = transpile(relative);
    new Function('require', 'exports', 'crypto', 'process', 'fetch', 'Deno', code)(
      mockedRequire,
      exports,
      webcrypto,
      { env },
      async (url) => {
        fetches.push(String(url));
        return { json: async () => ({ invoice_settings: {} }) };
      },
      { env: { get: (key) => env[key] }, serve: (fn) => { handler = fn; } },
    );
    exports.__handler = handler;
    return exports;
  }
  const mod = load('supabase/functions/collect-scheduled-charges/index.ts');
  return { handler: mod.__handler, calls, fetches, safetyCalls };
}

function charge(family, id = CHARGE_ID) {
  return {
    id,
    amount_cents: 2500,
    charge_date: '2000-01-01',
    membership_id: '22222222-2222-4222-8222-222222222222',
    family_id: '33333333-3333-4333-8333-333333333333',
    tenant_id: '44444444-4444-4444-8444-444444444444',
    status: 'pending',
    families: family,
    memberships: { plan_name: 'Monthly' },
  };
}

function post(body) {
  return new Request('https://fixture.invalid/collect-scheduled-charges', {
    method: 'POST',
    headers: { Authorization: 'Bearer service-fixture', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const selection = loadSelection();

test('no scheduled_charge_id keeps the daily selection', () => {
  assert.deepEqual(selection.selectionFromBody(undefined), { mode: 'daily' });
  assert.deepEqual(selection.selectionFromBody({}), { mode: 'daily' });
  assert.deepEqual(selection.selectionFromBody({ scheduled_charge_id: '' }), { mode: 'daily' });
  assert.deepEqual(selection.selectionFromBody({ other: true }), { mode: 'daily' });
  assert.equal(selection.selectionFromBody({ scheduled_charge_id: 'not-a-uuid' }).mode, 'invalid');
  assert.deepEqual(selection.selectionFromBody({ scheduled_charge_id: CHARGE_ID }), {
    mode: 'one',
    scheduledChargeId: CHARGE_ID,
  });
});

test('e2e- is the email or parent name prefix, and it is case-sensitive', () => {
  assert.equal(selection.isE2eScheduledChargeFamily({ parent_email: 'e2e-parent@ballpark.test', parent_first_name: 'Pat' }), true);
  assert.equal(selection.isE2eScheduledChargeFamily({ parent_email: 'pat@ballpark.test', parent_first_name: 'e2e-Pat' }), true);
  assert.equal(selection.isE2eScheduledChargeFamily({ parent_email: 'pat@ballpark.test', parent_first_name: 'Pat', parent_last_name: 'e2e-Lee' }), false);
  assert.equal(selection.isE2eScheduledChargeFamily({ parent_email: 'pat@ballpark.test', parent_first_name: 'e2e-Pat', parent_last_name: 'Lee' }), true);
  assert.equal(selection.isE2eScheduledChargeFamily({ parent_email: 'E2E-parent@ballpark.test', parent_first_name: 'Pat' }), false);
  assert.equal(selection.isE2eScheduledChargeFamily({ parent_email: 'not-e2e-parent@ballpark.test', parent_first_name: 'Pat' }), false);
  assert.equal(selection.isE2eScheduledChargeFamily(null), false);
});

test('live Stripe keys are refused and test keys are not', () => {
  assert.match(selection.liveStripeKeyRefusal('sk_live_fixture'), /Live Stripe keys are refused/);
  assert.match(selection.liveStripeKeyRefusal('rk_live_fixture'), /Live Stripe keys are refused/);
  assert.match(selection.liveStripeKeyRefusal('pk_live_fixture'), /Live Stripe keys are refused/);
  assert.equal(selection.liveStripeKeyRefusal('sk_test_fixture'), null);
  assert.equal(selection.liveStripeKeyRefusal('rk_test_fixture'), null);
});

test('an empty body still collects a due non-e2e charge and does not filter by id', async () => {
  const row = charge({
    parent_email: 'parent@ballpark.test',
    parent_first_name: 'Pat',
    parent_last_name: 'Lee',
    stripe_connected_customer_id: 'cus_real',
    primary_location_id: '55555555-5555-4555-8555-555555555555',
  });
  const { handler, calls, fetches, safetyCalls } = loadHandler({ rows: [row] });
  const response = await handler(post({}));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(safetyCalls.length, 0);
  const claimed = calls.filter((call) => call.table === 'rpc' && call.filters.some((f) => f[1] === 'claim_due_scheduled_charges'));
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].filters.some((f) => f[1] === 'id'), false);
  assert.equal(calls.some((call) => call.table === 'scheduled_charges' && call.op === 'select' && call.filters.some((f) => f[1] === 'id')), false);
  assert.equal(fetches.some((url) => url.includes('/customers/cus_real')), true);
});

test('the daily safety path still claims the batch and does not look up one charge', async () => {
  const { handler, calls, safetyCalls } = loadHandler({ safety: 'true', rows: [] });
  const response = await handler(post({}));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, processed: 0, errors: 0 });
  assert.deepEqual(safetyCalls, ['runCollection']);
  assert.equal(calls.some((call) => call.table === 'scheduled_charges'), false);
});

test('a non-e2e id is refused and Stripe is not called', async () => {
  const row = charge({
    parent_email: 'parent@ballpark.test',
    parent_first_name: 'Pat',
    stripe_connected_customer_id: 'cus_real',
    primary_location_id: '55555555-5555-4555-8555-555555555555',
  });
  const { handler, fetches, calls } = loadHandler({ rows: [row] });
  const response = await handler(post({ scheduled_charge_id: CHARGE_ID }));
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /not an e2e- test record/);
  assert.equal(fetches.length, 0);
  assert.equal(calls.some((call) => call.op === 'update' || call.op === 'insert'), false);
});

test('a live Stripe key refuses the single-charge path before any lookup', async () => {
  const row = charge({ parent_email: 'e2e-parent@ballpark.test', parent_first_name: 'Pat' });
  const { handler, calls, fetches } = loadHandler({ stripeKey: 'sk_live_fixture', rows: [row] });
  const response = await handler(post({ scheduled_charge_id: CHARGE_ID }));
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /Live Stripe keys are refused/);
  assert.equal(calls.length, 0);
  assert.equal(fetches.length, 0);
});

test('an e2e- email is the only charge collected when an id is passed', async () => {
  const other = charge({
    parent_email: 'parent@ballpark.test',
    parent_first_name: 'Pat',
    stripe_connected_customer_id: 'cus_other',
    primary_location_id: '55555555-5555-4555-8555-555555555555',
  }, '99999999-9999-4999-8999-999999999999');
  const e2e = charge({
    parent_email: 'e2e-parent@ballpark.test',
    parent_first_name: 'Pat',
    stripe_connected_customer_id: 'cus_e2e',
    primary_location_id: '55555555-5555-4555-8555-555555555555',
  });
  const { handler, calls, fetches } = loadHandler({ rows: [other, e2e] });
  const response = await handler(post({ scheduled_charge_id: CHARGE_ID }));
  assert.equal(response.status, 200);
  const due = calls.filter((call) => call.table === 'scheduled_charges' && call.op === 'select' && call.filters.some((f) => f[1] === 'id'));
  assert.equal(due.length, 1);
  assert.equal(due[0].filters.some((f) => f[0] === 'lte'), false);
  assert.deepEqual(fetches.map((url) => url.includes('cus_e2e')), [true]);
  assert.equal(fetches.some((url) => url.includes('cus_other')), false);
  assert.equal((await response.json()).ok, true);
});

test('a bad scheduled_charge_id does not run the daily collection', async () => {
  const { handler, calls, fetches } = loadHandler({ rows: [] });
  const response = await handler(post({ scheduled_charge_id: 'everyone' }));
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
  assert.equal(fetches.length, 0);
});
