// Offline integration tests: run the real portal/mobile handlers and billing
// function, replacing only Supabase/Stripe/Resend I/O. No live data or payments.
const { test, beforeEach } = require('node:test');
const ownerScope = require('../portal/tests/helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { randomUUID, webcrypto } = require('node:crypto');

const tenant = '11111111-1111-4111-8111-111111111111';
const otherTenant = '22222222-2222-4222-8222-222222222222';
const planId = '33333333-3333-4333-8333-333333333333';
const locationId = '44444444-4444-4444-8444-444444444444';
const waiverId = '55555555-5555-4555-8555-555555555555';
const staffId = '66666666-6666-4666-8666-666666666666';
// Match the database contract, rather than silently accepting invented columns.
// Location belongs to families; kids inherit it through their family_id.
const enrollmentWriteColumns = {
  families: new Set(('id tenant_id primary_location_id parent_user_id parent_first_name parent_last_name parent_phone parent_email '
    + 'stripe_customer_id role created_at updated_at card_last4 card_brand card_exp_month card_exp_year stripe_connected_customer_id').split(' ')),
  kids: new Set(('id family_id first_name last_name date_of_birth birthday sport_type age_group primary_position jersey_number avatar_url '
    + 'points_balance current_streak_days created_at updated_at').split(' ')),
  family_waivers: new Set('id family_id waiver_id signed_at app_version ip_address signature_image_path'.split(' ')),
  memberships: new Set(('id tenant_id family_id kid_id plan_name plan_type status amount_cents billing_anchor_day stripe_subscription_id '
    + 'started_at cancelled_at created_at updated_at pause_start pause_end paused_at cancel_requested_at cancel_effective_at '
    + 'sessions_total sessions_remaining next_billing_at contract_url sessions_per_week weekly_sessions_used weekly_period_start '
    + 'payment_failed_at stripe_price_id cancel_at payment_failure_count payment_pause_scheduled_at payment_paused_reason expires_at '
    + 'staff_enrollment_request_id').split(' ')),
};
class NextResponse extends Response {
  static json(body, init) { return new NextResponse(JSON.stringify(body), { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } }); }
}
class NextRequest extends Request {
  get nextUrl() { return new URL(this.url); }
}
let db, users, intents, customers, subscriptions, prices, idempotency, env, calls, failures, modules, edgeHandler, cookieSession, otpUser;
const token = (role = 'owner', tenantId = tenant, userId = staffId) =>
  `verified.${Buffer.from(JSON.stringify({ app_role: role, tenant_id: tenantId, sub: userId })).toString('base64url')}.signature`;
const session = (access_token = token()) => ({ access_token, user: { id: staffId } });
const json = (body, status = 200) => NextResponse.json(body, { status });

function relation(row, table, selection) {
  const result = { ...row };
  if (table === 'memberships' && selection.includes('families')) {
    result.families = db.families.find(f => f.id === row.family_id);
    if (selection.includes('kids(') || selection.includes('kids!inner(')) result.kids = db.kids.find(k => k.id === row.kid_id);
  }
  return result;
}
class Query {
  constructor(table, access = 'service') { this.table = table; this.access = access; this.filters = []; this.mode = 'read'; this.selection = ''; this.one = false; }
  select(selection = '*') { this.selection = selection; return this; }
  eq(k, v) { this.filters.push(r => k === 'families.primary_location_id'
    ? db.families.find(f => f.id === r.family_id)?.primary_location_id === v : r[k] === v); return this; }
  neq(k, v) { this.filters.push(r => r[k] !== v); return this; }
  not(k, _op, v) { this.filters.push(r => r[k] != v); return this; }
  or() { this.filters.push(r => !r.locked_until || new Date(r.locked_until) < new Date()); return this; }
  order() { return this; }
  limit(n) { this.max = n; return this; }
  insert(value) { this.mode = 'insert'; this.value = value; return this; }
  update(value) { this.mode = 'update'; this.value = value; return this; }
  single() { this.one = true; return this.run(); }
  maybeSingle() { this.one = true; return this.run(); }
  then(resolve, reject) { return this.run().then(resolve, reject); }
  async run() {
    if (this.access === 'authenticated' && this.mode !== 'read' && ['memberships', 'payment_events'].includes(this.table)) {
      calls.deniedBillingWrites = (calls.deniedBillingWrites ?? 0) + 1;
      return { data: null, error: { code: '42501', message: `permission denied for table ${this.table}` } };
    }
    if (this.mode !== 'read' && enrollmentWriteColumns[this.table]) {
      const unknownColumn = Object.keys(this.value).find(column => !enrollmentWriteColumns[this.table].has(column));
      if (unknownColumn) return { data: null, error: {
        code: 'PGRST204', message: `Could not find the '${unknownColumn}' column of '${this.table}' in the schema cache`,
      } };
    }
    const failure = failures.find(f => f.table === this.table && f.mode === this.mode && f.remaining > 0 &&
      (!f.field || Object.hasOwn(this.value ?? {}, f.field)));
    if (failure) { failure.remaining--; return { data: null, error: { code: failure.code ?? 'test_error', message: failure.message ?? 'Simulated database interruption' } }; }
    const table = db[this.table] ?? (db[this.table] = []);
    let rows = table.filter(r => this.filters.every(f => f(r)));
    if (this.mode === 'insert') {
      const value = { id: randomUUID(), ...this.value };
      if (this.table === 'staff_enrollment_requests') {
        if (table.some(r => r.id === value.id)) return { data: null, error: { code: '23505' } };
        Object.assign(value, { parent_user_id: randomUUID(), completed: false, intent: null, billing_intent: null, operation_lock: null, locked_until: null });
      }
      table.push(value);
      rows = [value];
    }
    if (this.mode === 'update') rows.forEach(r => Object.assign(r, this.value));
    if (this.max) rows = rows.slice(0, this.max);
    const values = rows.map(r => relation(r, this.table, this.selection));
    return { data: this.one ? values[0] ?? null : values, error: null };
  }
}
const service = {
  from: table => new Query(table),
  auth: { admin: { getUserById: async id => ({ data: { user: users.find(u => u.id === id) } }) } },
};
function callerClient(_url, key, options) {
  if (key === 'service-fixture') return service;
  const headerToken = options?.global?.headers?.Authorization?.replace('Bearer ', '');
  return {
    from: table => new Query(table, 'authenticated'),
    auth: {
      getUser: async supplied => {
        const accessToken = supplied ?? headerToken;
        if (!accessToken?.startsWith('verified.')) return { data: { user: null }, error: new Error('Invalid token') };
        const claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString());
        return { data: { user: { id: claims.sub, user_metadata: { app_role: calls.userMetadataRole ?? 'parent' }, app_metadata: {} } }, error: null };
      },
      getSession: async () => ({ data: { session: cookieSession } }),
      refreshSession: async () => {
        calls.sessionRefreshes = (calls.sessionRefreshes ?? 0) + 1;
        if (calls.sessionRefreshFails) return { data: { session: cookieSession }, error: new Error('Network failure') };
        if (calls.refreshedAccessToken) cookieSession = session(calls.refreshedAccessToken);
        return { data: { session: cookieSession }, error: null };
      },
      verifyOtp: async ({ token_hash, type }) => {
        if (token_hash !== 'a'.repeat(64) || type !== 'recovery' || !users.length) return { data: {}, error: new Error('Expired') };
        otpUser = users[0];
        return { data: { user: otpUser } };
      },
      updateUser: async ({ password }) => { otpUser.password = password; return { error: null }; },
      signOut: async () => ({ error: null }),
    },
  };
}

function load(relative) {
  const file = path.resolve(__dirname, '..', relative);
  if (modules.has(file)) return modules.get(file);
  const exports = {};
  modules.set(file, exports);
  const mockedRequire = name => {
    if (ownerScope[name]) return ownerScope[name];
    if (name === 'next/server') return { NextRequest, NextResponse };
    if (name === '@supabase/supabase-js' || name === 'npm:@supabase/supabase-js@2') return { createClient: callerClient };
    if (name === '@/lib/supabase/serviceClient') return { createServiceClient: () => service };
    if (name === '@/lib/supabase/server') return { createClient: async () => callerClient() };
    if (name === '@/lib/supabase') return { supabase: callerClient() };
    if (name === '@/lib/email' && !calls.realEmail) return {
      buildEmailSender: () => ({}),
      sendResendEmail: async args => { calls.emails.push(args); return { ok: true }; },
      resolveEmailBranding: async (_sb, opts = {}) => ({
        theme: 'light',
        businessName: opts.businessNameOverride || opts.fallbackBusinessName || 'Clubhouse',
        logoUrl: null,
        locationName: null,
        replyToEmail: opts.replyToEmailOverride || null,
      }),
      renderEmailLayout: (opts = {}) =>
        `<html><body><h1>${opts.heading || ''}</h1>${opts.cta ? `<a href="${opts.cta.url}">${opts.cta.label}</a>` : ''}${opts.afterCtaHtml || ''}</body></html>`,
      escapeEmailHtml: (s) => String(s),
      getEmailPalette: () => ({ accent: '#8a5f14', text: '#181614', textMuted: '#524e4a', textSubtle: '#57534e', border: '#ddd9ce' }),
    };
    if (name.startsWith('@/')) return load(`portal/${name.slice(2)}.ts`);
    if (name.startsWith('.')) {
      const resolved = path.resolve(path.dirname(file), name.endsWith('.ts') ? name : `${name}.ts`);
      return load(path.relative(path.resolve(__dirname, '..'), resolved));
    }
    return require(name);
  };
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'exports', 'process', 'fetch', 'crypto', 'Deno', compiled)(
    mockedRequire, exports, { env }, fakeFetch, webcrypto,
    { env: { get: name => env[name] }, serve: handler => { edgeHandler = handler; } },
  );
  return exports;
}
async function fakeFetch(url, init = {}) {
  url = String(url);
  const method = init.method ?? 'GET';
  calls.http.push({ url, method, headers: init.headers, body: init.body });
  if (url === 'https://api.resend.com/emails') {
    calls.emails.push({ ...JSON.parse(init.body), idempotencyKey: init.headers['Idempotency-Key'] });
    return calls.resendFails ? json({ message: 'domain not verified' }, 403) : json({ id: 'email_fixture' });
  }
  if (url.startsWith('https://portal.fixture/api/mobile/enroll')) {
    const suffix = new URL(url).pathname.replace('/api/mobile/enroll', '');
    const handler = load(`portal/app/api/mobile/enroll${suffix}/route.ts`);
    return handler[method](new NextRequest(url, init));
  }
  if (url.includes('/functions/v1/stripe-create-subscription')) {
    load('supabase/functions/stripe-create-subscription/index.ts');
    return edgeHandler(new Request(url, init));
  }
  if (url.includes('/auth/v1/admin/generate_link')) return json({ hashed_token: 'a'.repeat(64), action_link: 'https://incorrect-site.example' });
  if (url.includes('/auth/v1/admin/users')) {
    if (method === 'GET') return json({ users: calls.hideListedUsers ? [] : users });
    if (method === 'DELETE') {
      if (calls.failAuthDelete) return json({ error: 'Simulated cleanup interruption' }, 503);
      const id = url.split('/').pop();
      users = users.filter(user => user.id !== id);
      db.families = db.families.filter(f => f.parent_user_id !== id);
      return json({});
    }
    const body = JSON.parse(init.body);
    if (users.some(u => u.email === body.email)) return json({ msg: 'User already registered' }, 422);
    const user = { id: randomUUID(), ...body };
    users.push(user);
    db.families.push({ id: randomUUID(), parent_user_id: user.id, tenant_id: tenant });
    if (calls.failAuthAfterCreation) {
      calls.failAuthAfterCreation = false;
      throw new Error('Simulated lost Auth success response');
    }
    return json(user);
  }
  if (url.includes('/storage/v1/object/')) return json({ ok: true });
  if (!url.startsWith('https://api.stripe.com/v1/')) throw new Error(`Unexpected HTTP ${url}`);
  const route = new URL(url).pathname.replace('/v1/', '');
  const headers = new Headers(init.headers);
  if (calls.expectedStripeAccount && route.endsWith('/confirm')) {
    assert.equal(headers.get('Stripe-Account'), calls.expectedStripeAccount, 'confirm must forward Stripe-Account when connected_account_id is set');
  } else if (calls.expectedStripeAccount && method === 'GET' && /^(setup_intents|payment_intents)\/[^/]+$/.test(route)) {
    // setup-intent status check also sends Stripe-Account when connected_account_id is set
  } else {
    assert.equal(headers.get('Stripe-Account'), null, 'Destination Charges must run on the platform account');
  }
  const key = headers.get('Idempotency-Key');
  if (key && idempotency.has(key)) return json(idempotency.get(key));
  const form = new URLSearchParams(init.body);
  if ((route === 'payment_intents' || route === 'subscriptions') && method === 'POST') {
    assert.equal(form.get('on_behalf_of'), 'acct_fixture', 'payment must route to selected location via on_behalf_of');
    assert.equal(form.get('transfer_data[destination]'), 'acct_fixture', 'payment must route to selected location via transfer_data[destination]');
  }
  let result;
  if (['setup_intents', 'payment_intents'].includes(route) && method === 'POST') {
    const id = `${route === 'setup_intents' ? 'seti' : 'pi'}_${randomUUID().replaceAll('-', '')}`;
    result = { id, client_secret: `${id}_secret_fixture`, status: 'requires_payment_method',
      metadata: { membership_id: form.get('metadata[membership_id]') },
      amount: Number(form.get('amount')), payment_method: { id: 'pm_fixture', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } } };
    intents.set(id, result);
  } else if (/^(setup_intents|payment_intents)\/([^/]+)\/confirm$/.test(route) && method === 'POST') {
    const id = route.split('/')[1];
    const intent = intents.get(id);
    if (!intent) return json({ error: { message: 'Intent missing' } }, 404);
    if (form.get('off_session') === 'true' && intent.setup_future_usage) {
      return json({
        error: {
          type: 'invalid_request_error',
          code: 'parameter_invalid_empty',
          message: 'You cannot confirm this PaymentIntent with `off_session=true` because `setup_future_usage` is already set.',
        },
      }, 400);
    }
    const pm = form.get('payment_method');
    calls.confirmedIntents = [...(calls.confirmedIntents ?? []), { id, pm, offSession: form.get('off_session'), stripeAccount: headers.get('Stripe-Account') }];
    if (pm === 'pm_card_chargeDeclined') {
      return json({ error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } }, 402);
    }
    intent.status = 'succeeded';
    intent.payment_method = { id: pm || 'pm_card_visa', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } };
    for (const sub of subscriptions.values()) {
      if (sub.latest_invoice?.payment_intent?.id === id) {
        sub.status = 'active';
        sub.latest_invoice.status = 'paid';
      }
    }
    result = intent;
  } else if (/^(setup_intents|payment_intents)\/[^/]+$/.test(route)) {
    result = intents.get(route.split('/')[1]);
    if (!result) return json({ error: { message: 'Intent missing' } }, 404);
    if (method === 'POST' && form.has('setup_future_usage')) result.setup_future_usage = form.get('setup_future_usage');
  } else if (route === 'customers' && method === 'POST') {
    result = { id: `cus_${customers.size + 1}` }; customers.set(result.id, result);
  } else if (/^customers\/[^/]+\/payment_methods$/.test(route)) result = { data: [{ id: 'pm_fixture' }] };
  else if (/^customers\//.test(route) || route.startsWith('payment_methods/')) result = { id: route.split('/')[1] };
  else if (route === 'prices' && method === 'POST') {
    result = { id: `price_${prices.size + 1}`, active: true }; prices.set(result.id, result);
  } else if (route.startsWith('prices/')) result = prices.get(route.split('/')[1]);
  else if (route === 'subscriptions' && method === 'GET') result = { data: [...subscriptions.values()] };
  else if (route === 'subscriptions' && method === 'POST') {
    assert.equal(form.get('payment_settings[payment_method_types][0]'), 'card', 'subscriptions must restrict invoice payment methods to card');
    const invoiceIntentId = `pi_invoice_${subscriptions.size + 1}`;
    const invoiceStatus = calls.invoiceStatus ?? 'succeeded';
    const invoiceIntent = {
      id: invoiceIntentId, client_secret: `${invoiceIntentId}_secret_fixture`,
      status: invoiceStatus,
      ...(form.get('payment_settings[save_default_payment_method]') === 'on_subscription'
        ? { setup_future_usage: 'off_session' }
        : {}),
      payment_method: { id: 'pm_fixture', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } },
    };
    intents.set(invoiceIntentId, invoiceIntent);
    result = { id: `sub_${subscriptions.size + 1}`, status: calls.subscriptionStatus ?? 'active',
      current_period_end: Math.floor(Date.now() / 1000) + 86400 * 30,
      metadata: { membership_id: form.get('metadata[membership_id]') },
      latest_invoice: {
        id: `in_fixture_${subscriptions.size + 1}`,
        status: invoiceStatus === 'succeeded' ? 'paid' : 'open',
        amount_paid: invoiceStatus === 'succeeded' ? 12000 : 0,
        hosted_invoice_url: `https://invoice.stripe.com/i/acct_fixture/test_${subscriptions.size + 1}`,
        payment_intent: invoiceIntent,
      } };
    subscriptions.set(result.id, result);
  } else if (route.startsWith('subscriptions/')) result = subscriptions.get(route.split('/')[1]);
  else throw new Error(`Unexpected Stripe route ${route}`);
  if (key) idempotency.set(key, structuredClone(result));
  return json(result);
}

beforeEach(() => {
  db = {
    tenants: [{ id: tenant, slug: 'academy', name: 'Academy', royalty_config: {} }],
    membership_plans: [{ id: planId, tenant_id: tenant, is_active: true, name: 'Training', plan_type: 'otc', amount_cents: 12000 }],
    locations: [{ id: locationId, tenant_id: tenant, name: 'Home', stripe_account_id: 'acct_fixture', stripe_onboarding_status: 'connected' }],
    waivers: [{ id: waiverId, tenant_id: tenant, is_active: true, version: 2, body_text: 'Current waiver' }],
    families: [], kids: [], memberships: [], family_waivers: [], staff_enrollment_requests: [], payment_events: [],
  };
  users = []; intents = new Map(); customers = new Map(); subscriptions = new Map(); prices = new Map(); idempotency = new Map();
  calls = { http: [], emails: [] }; failures = []; modules = new Map(); cookieSession = session(); otpUser = null;
  env = {
    NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.fixture', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-fixture',
    SUPABASE_URL: 'https://supabase.fixture', SUPABASE_ANON_KEY: 'anon-fixture',
    SUPABASE_SERVICE_ROLE_KEY: 'service-fixture', STRIPE_SECRET_KEY: 'stripe-fixture',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_fixture', RESEND_API_KEY: 'resend-fixture',
    EXPO_PUBLIC_PORTAL_URL: 'https://portal.fixture',
  };
});
const payload = () => ({
  request_id: randomUUID(), parent_first_name: 'New', parent_last_name: 'Parent',
  parent_email: 'new.parent@example.test', parent_phone: '5550100',
  kid_first_name: 'Athlete', kid_last_name: 'Parent', age_group: '12U',
  location_id: locationId, plan_id: planId, waiver_id: waiverId,
  signature_image_data: `data:image/png;base64,${Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(150, 4)]).toString('base64')}`,
});
async function mobile(suffix = '', body, accessToken = token()) {
  const handler = load(`portal/app/api/mobile/enroll${suffix}/route.ts`);
  const req = new NextRequest(`https://portal.fixture/api/mobile/enroll${suffix}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (body === undefined ? handler.GET : handler.POST)(req);
}
async function created() {
  const response = await mobile('', payload());
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}
async function prepared() {
  const family = await created();
  const response = await mobile('/setup-intent', { membership_id: family.membership_id });
  assert.equal(response.status, 200, await response.clone().text());
  const intent = await response.json();
  return { family, intent, complete: { family_id: family.family_id, membership_id: family.membership_id, stripe_intent_id: intent.client_secret.split('_secret_')[0] } };
}

test('owner and admin can load only their tenant options; parent, coach, super-admin, forged and missing tokens are rejected', async () => {
  assert.equal((await mobile()).status, 200);
  assert.equal((await mobile('', undefined, token('admin'))).status, 200);
  for (const role of ['parent', 'coach', 'super_admin']) {
    assert.equal((await mobile('', undefined, token(role))).status, 403);
    assert.equal((await mobile('', payload(), token(role))).status, 403);
    assert.equal((await mobile('/setup-intent', {}, token(role))).status, 403);
    assert.equal((await mobile('/attach-payment', {}, token(role))).status, 403);
  }
  assert.equal((await mobile('', undefined, token('owner', null))).status, 403);
  assert.equal((await mobile('', undefined, 'forged.token.signature')).status, 401);
  assert.equal((await mobile('', undefined, null)).status, 401);
  assert.equal(db.families.length, 0);
});

test('creation links parent, athlete, active waiver and pending membership; replay returns same records', async () => {
  const body = payload();
  const first = await mobile('', body);
  assert.equal(first.status, 200, await first.clone().text());
  const result = await first.json();
  assert.deepEqual(await (await mobile('', body)).json(), result);
  assert.equal(users.length, 1);
  assert.equal(users[0].email_confirm, true);
  assert.equal(users[0].user_metadata.app_role, 'parent');
  assert.equal(db.families[0].primary_location_id, locationId);
  assert.equal(db.kids[0].family_id, result.family_id);
  assert.equal(Object.hasOwn(db.kids[0], 'primary_location_id'), false);
  assert.equal(db.family_waivers[0].waiver_id, waiverId);
  assert.equal(db.family_waivers[0].app_version, 'mobile-staff');
  assert.equal(db.memberships[0].status, 'pending_enrollment');
  assert.equal(db.memberships[0].kid_id, result.kid_id);
  assert.equal(db.memberships[0].staff_enrollment_request_id, body.request_id);
  assert.equal((await mobile('', { ...body, parent_first_name: 'Changed' })).status, 409);
});

test('database doubles reject nonexistent columns instead of masking schema mismatches', async () => {
  for (const table of Object.keys(enrollmentWriteColumns)) {
    const column = table === 'kids' ? 'primary_location_id' : 'nonexistent_column';
    const { error } = await service.from(table).insert({ [column]: locationId });
    assert.equal(error.code, 'PGRST204');
    assert.match(error.message, new RegExp(column));
    assert.equal(db[table].length, 0);
  }
});

test('retry after the athlete schema error resumes the same request and reserved account without duplicates', async () => {
  const body = payload();
  failures.push({ table: 'kids', mode: 'insert', remaining: 1, code: 'PGRST204',
    message: "Could not find the 'primary_location_id' column of 'kids' in the schema cache" });
  const failed = await mobile('', body);
  assert.equal(failed.status, 500);
  assert.match((await failed.json()).error, /primary_location_id/);
  const reservedParent = db.staff_enrollment_requests[0].parent_user_id;
  assert.equal(db.staff_enrollment_requests.length, 1);
  assert.equal(users.length, 0, 'failed create cleans up the first Auth account');
  assert.equal(db.kids.length, 0);
  assert.equal(db.memberships.length, 0);
  assert.equal(intents.size, 0, 'payment has not started');
  const retried = await mobile('', body);
  assert.equal(retried.status, 200, await retried.clone().text());
  const result = await retried.json();
  assert.equal(users[0].id, reservedParent);
  assert.equal(db.families[0].primary_location_id, body.location_id);
  assert.equal(db.kids[0].family_id, result.family_id);
  assert.equal(Object.hasOwn(db.kids[0], 'primary_location_id'), false);
  assert.deepEqual(await (await mobile('', body)).json(), result);
  assert.equal(users.length, 1);
  assert.equal(db.families.length, 1);
  assert.equal(db.kids.length, 1);
  assert.equal(db.family_waivers.length, 1);
  assert.equal(db.memberships.length, 1);
  assert.equal(db.staff_enrollment_requests.length, 1);
});

test('UUID validation accepts canonical database identifiers without assuming their generation version', () => {
  const { isUuid } = load('portal/lib/mobileEnrollment.ts');
  for (const id of [
    '71500000-0000-0000-0000-000000000000',
    '71500000-0000-0000-0000-000000000001',
    '019b1b20-0000-7000-8000-000000000001',
    'aaaaaaaa-bbbb-8ccc-9ddd-eeeeeeeeeeee',
    planId,
  ]) assert.equal(isUuid(id), true, id);
  for (const id of ['', 'not-a-plan', `${planId}extra`, planId.replace('-', ''), null, {}, 123]) {
    assert.equal(isUuid(id), false);
  }
});

for (const planType of ['eft', 'otc']) {
  test(`existing seeded plan IDs can complete ${planType} enrollment without changing database IDs`, async () => {
    const plan = '71500000-0000-0000-0000-000000000000';
    const location = '71600000-0000-0000-0000-000000000001';
    const waiver = '71700000-0000-0000-0000-000000000001';
    db.membership_plans[0].id = plan;
    db.membership_plans[0].plan_type = planType;
    db.locations[0].id = location;
    db.waivers[0].id = waiver;
    const options = await (await mobile()).json();
    assert.equal(options.plans[0].id, plan);
    const body = { ...payload(), plan_id: plan, location_id: location, waiver_id: waiver,
      request_id: '019b1b20-0000-7000-8000-000000000001' };
    const createdResponse = await mobile('', body);
    assert.equal(createdResponse.status, 200, await createdResponse.clone().text());
    const result = await createdResponse.json();
    assert.equal(users.length, 1);
    assert.equal(db.families[0].primary_location_id, location);
    assert.equal(db.kids[0].family_id, result.family_id);
    assert.equal(Object.hasOwn(db.kids[0], 'primary_location_id'), false);
    const setup = await mobile('/setup-intent', { membership_id: result.membership_id });
    assert.equal(setup.status, 200);
    const intent = await setup.json();
    const intentId = intent.client_secret.split('_secret_')[0];
    intents.get(intentId).status = 'succeeded';
    const complete = { family_id: result.family_id, membership_id: result.membership_id, stripe_intent_id: intentId };
    assert.equal((await mobile('/attach-payment', complete)).status, 200);
    assert.equal(db.memberships[0].status, 'active');
    assert.equal(db.family_waivers[0].waiver_id, waiver);
    assert.deepEqual(await (await mobile('', body)).json(), result);
    assert.equal((await mobile('/attach-payment', complete)).status, 200);
    assert.equal(users.length, 1);
    assert.equal(db.memberships.length, 1);
  });
}

test('duplicate email and invalid/inactive/foreign plan, waiver or location cannot create families', async () => {
  users.push({ id: randomUUID(), email: payload().parent_email });
  assert.equal((await mobile('', payload())).status, 409);
  users = [];
  for (const table of ['membership_plans', 'waivers', 'locations']) {
    const original = structuredClone(db[table][0]);
    db[table][0].tenant_id = otherTenant;
    assert.ok((await mobile('', payload())).status >= 400, table);
    db[table][0] = original;
  }
  db.waivers[0].is_active = false;
  assert.equal((await mobile('', payload())).status, 404);
  db.waivers[0].is_active = true;
  db.locations[0].stripe_onboarding_status = 'pending';
  assert.equal((await mobile('', payload())).status, 422);
  assert.equal(users.length, 0);
  assert.equal(db.memberships.length, 0);
  assert.equal((await mobile('', { ...payload(), signature_image_data: 'data:image/png;base64,YmFk' })).status, 422);
});

test('optional athlete age and contact fields are stored as null, not invalid empty strings', async () => {
  const response = await mobile('', { ...payload(), age_group: '', kid_last_name: '', parent_phone: '' });
  assert.equal(response.status, 200);
  assert.equal(db.kids[0].age_group, null, 'empty age would violate the database age-group check');
  assert.equal(db.kids[0].last_name, null);
  assert.equal(db.families[0].parent_phone, null);
});

test('OTC payment failure is not completion; successful full payment activates exactly once and can recover after lost sheet callback', async () => {
  const { family, intent, complete } = await prepared();
  assert.equal(intent.intent_type, 'payment');
  assert.equal((await mobile('/attach-payment', complete)).status, 422);
  assert.equal(db.memberships[0].status, 'pending_enrollment');
  assert.equal(calls.emails.length, 0);
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  const status = await (await mobile('/setup-intent', { membership_id: family.membership_id })).json();
  assert.equal(status.payment_confirmed, true);
  assert.equal((await mobile('/attach-payment', complete)).status, 200);
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.payment_events.length, 1);
  assert.equal(db.payment_events[0].amount_cents, 12000);
  assert.equal(calls.emails.length, 2);
  assert.match(calls.emails[0].html, /auth\/enrollment-password\?token_hash=/);
  assert.equal((await mobile('/attach-payment', complete)).status, 200);
  assert.equal(db.payment_events.length, 1);
  assert.equal(calls.emails.length, 2);
  assert.equal(db.memberships[0].family_id, family.family_id, 'portal reads the same membership row');
});

test('EFT uses existing billing function, signed role claims and one subscription across retries', async () => {
  db.membership_plans[0].plan_type = 'eft';
  const { intent, complete } = await prepared();
  assert.equal(intent.intent_type, 'setup');
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  assert.equal((await mobile('/attach-payment', complete)).status, 200);
  assert.equal(subscriptions.size, 1);
  assert.equal(db.memberships[0].status, 'active');
  assert.ok(db.memberships[0].stripe_subscription_id);
  assert.equal((await mobile('/attach-payment', complete)).status, 200);
  assert.equal(subscriptions.size, 1);
  assert.equal(customers.size, 1);
});

test('declined first EFT billing stays recoverable on the original invoice without sending a welcome email', async () => {
  db.membership_plans[0].plan_type = 'eft';
  calls.subscriptionStatus = 'incomplete';
  calls.invoiceStatus = 'requires_payment_method';
  const { complete } = await prepared();
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  assert.equal((await mobile('/attach-payment', complete)).status, 402);
  assert.equal(db.memberships[0].status, 'payment_overdue');
  assert.equal(db.staff_enrollment_requests[0].completed, false);
  assert.equal(calls.emails.length, 0);
  assert.equal((await mobile('/attach-payment', complete)).status, 402);
  assert.equal(subscriptions.size, 1, 'decline retry must not start a second subscription');
});

test('cross-tenant/staff payment, mismatched family and intent substitution are rejected', async () => {
  const { complete } = await prepared();
  assert.equal((await mobile('/attach-payment', complete, token('owner', otherTenant))).status, 404);
  assert.equal((await mobile('/attach-payment', complete, token('owner', tenant, randomUUID()))).status, 404);
  assert.equal((await mobile('/attach-payment', { ...complete, family_id: randomUUID() })).status, 403);
  assert.equal((await mobile('/attach-payment', { ...complete, stripe_intent_id: 'pi_other' })).status, 422);
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  intents.get(complete.stripe_intent_id).metadata.membership_id = randomUUID();
  assert.equal((await mobile('/attach-payment', complete)).status, 422);
  assert.equal((await mobile('/setup-intent', { membership_id: complete.membership_id, deferred: true })).status, 422);
  assert.equal((await mobile('/attach-payment', { ...complete, split_deposit_cents: 100 })).status, 422);
});

test('transient payment activation failure can be retried without a new payment or family', async () => {
  const { complete } = await prepared();
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  failures.push({ table: 'memberships', mode: 'update', remaining: 1 });
  assert.equal((await mobile('/attach-payment', complete)).status, 500);
  assert.equal(db.memberships[0].status, 'pending_enrollment');
  assert.equal((await mobile('/attach-payment', complete)).status, 200);
  assert.equal(users.length, 1);
  assert.equal(intents.size, 1);
  assert.equal(db.payment_events.length, 1);
});

test('request lock prevents concurrent enrollment and payment operations', async () => {
  const body = payload();
  const response = await mobile('', body);
  const family = await response.json();
  db.staff_enrollment_requests[0].locked_until = new Date(Date.now() + 60_000).toISOString();
  assert.equal((await mobile('', body)).status, 409);
  assert.equal((await mobile('/setup-intent', { membership_id: family.membership_id })).status, 409);
  assert.equal(db.memberships.length, 1);
});

test('cookie-based portal enrollment still creates the same linked records', async () => {
  const handler = load('portal/app/api/owner/enroll/route.ts');
  const response = await handler.POST(new NextRequest('https://portal.fixture/api/owner/enroll', {
    method: 'POST', body: JSON.stringify(payload()),
  }));
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(db.memberships[0].status, 'pending_enrollment', 'portal enrollments remain pending_enrollment until payment completes');
  assert.equal(db.family_waivers[0].app_version, 'portal-kiosk');
  assert.equal(db.memberships[0].staff_enrollment_request_id, undefined);
});

test('parent password proof sets a usable password without replacing staff session', async () => {
  await created();
  const handler = load('portal/app/api/auth/enrollment-password/route.ts');
  const req = body => new NextRequest('https://portal.fixture/api/auth/enrollment-password', { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await handler.POST(req({ token_hash: 'b'.repeat(64), password: 'strong-parent-password' }))).status, 422);
  assert.equal((await handler.POST(req({ token_hash: 'a'.repeat(64), password: 'strong-parent-password' }))).status, 200);
  assert.equal(users[0].password, 'strong-parent-password');
  assert.equal(cookieSession.user.id, staffId);
});

test('native API sends the staff access token, retains the request ID and exposes retryable status', async () => {
  const api = load('src/api/staffEnrollment.ts');
  assert.equal(api.canEnrollStaff(token()), true);
  // HQ super admins have network-wide access and may enroll (intentional change on main).
  assert.equal(api.canEnrollStaff(token('super_admin')), true);
  assert.equal(api.canEnrollStaff(token('coach')), false);
  const body = payload();
  const requestId = body.request_id;
  delete body.request_id;
  const first = await api.createStaffEnrollment(body, requestId);
  assert.deepEqual(await api.createStaffEnrollment(body, requestId), first);
  assert.equal(users.length, 1);
  await assert.rejects(() => api.createStaffEnrollment(body, randomUUID()),
    error => error instanceof api.EnrollmentApiError && error.status === 409);
  cookieSession = session(token('parent'));
  await assert.rejects(() => api.getEnrollmentOptions(), /Owner or admin access/);
});

test('an owner can discover enrollment with stale tenant claims but cannot use it before access refresh', async () => {
  const api = load('src/api/staffEnrollment.ts');
  cookieSession = session(token('owner', null));
  assert.equal(api.hasStaffEnrollmentRole(cookieSession.access_token), true);
  assert.equal(api.canEnrollStaff(cookieSession.access_token), false);
  await assert.rejects(() => api.getEnrollmentOptions(), /Owner or admin access/);
  calls.refreshedAccessToken = token('owner');
  await api.refreshStaffEnrollmentAccess();
  assert.equal(calls.sessionRefreshes, 1);
  assert.equal(api.canEnrollStaff(cookieSession.access_token), true);
  assert.equal((await api.getEnrollmentOptions()).plans.length, 1);
});

test('refreshing enrollment access never elevates coaches or parents', async () => {
  const api = load('src/api/staffEnrollment.ts');
  for (const role of ['coach', 'parent']) {
    cookieSession = session(token(role));
    assert.equal(api.hasStaffEnrollmentRole(cookieSession.access_token), false);
    await assert.rejects(() => api.refreshStaffEnrollmentAccess(), /requires a location owner or tenant admin/);
    await assert.rejects(() => api.getEnrollmentOptions(), /Owner or admin access/);
  }
  cookieSession = session(token('admin', null));
  await assert.rejects(() => api.refreshStaffEnrollmentAccess(), /missing business access/);
  assert.equal(api.canEnrollStaff(cookieSession.access_token), false);
});

test('failed enrollment access refresh is recoverable without discarding the saved login', async () => {
  const api = load('src/api/staffEnrollment.ts');
  const saved = cookieSession;
  calls.sessionRefreshFails = true;
  await assert.rejects(() => api.refreshStaffEnrollmentAccess(), /Check your connection/);
  assert.equal(cookieSession, saved);
  calls.sessionRefreshFails = false;
  await api.refreshStaffEnrollmentAccess();
  cookieSession = null;
  await assert.rejects(() => api.refreshStaffEnrollmentAccess(), /session has expired/);
});

test('the actual auth subscriber releases the session lock before push registration reads the session', async () => {
  const file = path.resolve(__dirname, '../src/hooks/useAuth.tsx');
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let subscriber;
  const visit = node => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'supabase.auth.onAuthStateChange') subscriber = node.arguments[0];
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(subscriber, 'useAuth must subscribe to session changes');
  const compiled = ts.transpileModule(`exports.callback = ${subscriber.getText(source)};`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const timers = [];
  let lockHeld = true;
  let registered = 0;
  let currentSession;
  new Function('exports', 'setSession', 'registerForPushNotifications', 'mounted', 'setTimeout', 'console', compiled)(
    exports, value => { currentSession = value; },
    async () => { assert.equal(lockHeld, false, 'nested session lookup would deadlock Auth'); registered++; },
    true, callback => { timers.push(callback); }, { warn: () => assert.fail('Unexpected push registration error') },
  );
  const staffSession = session();
  assert.equal(exports.callback('SIGNED_IN', staffSession), undefined, 'Auth must not await registration');
  assert.equal(currentSession, staffSession);
  assert.equal(registered, 0);
  lockHeld = false;
  timers.shift()();
  assert.equal(registered, 1);
  exports.callback('TOKEN_REFRESHED', staffSession);
  assert.equal(timers.length, 0, 'refreshing enrollment claims must not queue another push registration');
});

test('lost intent-save response reuses the same Stripe intent on retry', async () => {
  const family = await created();
  failures.push({ table: 'staff_enrollment_requests', mode: 'update', field: 'intent', remaining: 1 });
  assert.equal((await mobile('/setup-intent', { membership_id: family.membership_id })).status, 500);
  assert.equal(intents.size, 1);
  assert.equal((await mobile('/setup-intent', { membership_id: family.membership_id })).status, 200);
  assert.equal(intents.size, 1);
});

test('Auth account created before a lost response is resumed by reserved ID, not rejected as a duplicate', async () => {
  const body = payload();
  calls.failAuthAfterCreation = true;
  assert.equal((await mobile('', body)).status, 500);
  assert.equal(users.length, 1);
  assert.equal(db.families.length, 1);
  assert.equal(db.memberships.length, 0);
  const reservedId = db.staff_enrollment_requests[0].parent_user_id;
  assert.equal(users[0].id, reservedId);
  assert.equal(users[0].app_metadata.staff_enrollment_request_id, body.request_id);
  const retried = await mobile('', body);
  assert.equal(retried.status, 200, await retried.clone().text());
  assert.equal(users.length, 1);
  assert.equal(db.families.length, 1);
  assert.equal(db.kids.length, 1);
  assert.equal(db.family_waivers.length, 1);
  assert.equal(db.memberships.length, 1);
});

test('Auth duplicate-email rejection remains clear when the listing omits that account', async () => {
  users.push({ id: randomUUID(), email: payload().parent_email });
  calls.hideListedUsers = true;
  assert.equal((await mobile('', payload())).status, 409);
  assert.equal(users.length, 1);
  assert.equal(db.memberships.length, 0);
});

test('partial athlete and waiver writes can resume when rollback cannot reach Auth', async () => {
  calls.failAuthDelete = true;
  failures.push({ table: 'memberships', mode: 'insert', remaining: 1 });
  const body = payload();
  assert.equal((await mobile('', body)).status, 500);
  assert.equal(users.length, 1);
  assert.equal(db.kids.length, 1);
  assert.equal(db.family_waivers.length, 1);
  assert.equal((await mobile('', body)).status, 200);
  assert.equal(users.length, 1);
  assert.equal(db.kids.length, 1);
  assert.equal(db.family_waivers.length, 1);
  assert.equal(db.memberships.length, 1);
});

for (const invoiceStatus of ['requires_payment_method', 'requires_action']) {
  test(`EFT ${invoiceStatus} recovers via the same invoice with a replacement/authenticated card`, async () => {
    db.membership_plans[0].plan_type = 'eft';
    calls.subscriptionStatus = 'incomplete';
    calls.invoiceStatus = invoiceStatus;
    const { family, complete } = await prepared();
    intents.get(complete.stripe_intent_id).status = 'succeeded';
    const blocked = await mobile('/attach-payment', complete);
    assert.equal(blocked.status, 402);
    const recovery = (await blocked.json()).recovery_intent;
    assert.equal(recovery.intent_type, 'payment');
    assert.equal(db.staff_enrollment_requests[0].completed, false);
    const restored = await (await mobile('/setup-intent', { membership_id: family.membership_id })).json();
    assert.equal(restored.payment_confirmed, false, 'saved card is not proof that first invoice was paid');
    assert.equal(restored.billing_recovery_intent.client_secret, recovery.client_secret);
    assert.equal(restored.billing_recovery_intent.payment_status, invoiceStatus);
    const invoiceId = recovery.client_secret.split('_secret_')[0];
    const invoice = intents.get(invoiceId);
    if (invoiceStatus === 'requires_payment_method') assert.equal(invoice.setup_future_usage, 'off_session');
    // Native Stripe PaymentSheet supplies a new card or authenticates this PI.
    invoice.status = 'succeeded';
    invoice.payment_method = { id: 'pm_recovered', card: { brand: 'visa', last4: '5556', exp_month: 9, exp_year: 2031 } };
    [...subscriptions.values()][0].status = 'active';
    const paidStatus = await (await mobile('/setup-intent', { membership_id: family.membership_id })).json();
    assert.equal(paidStatus.payment_confirmed, true);
    assert.equal((await mobile('/attach-payment', complete)).status, 200);
    assert.equal(db.memberships[0].status, 'active');
    assert.equal(db.families[0].card_last4, '5556', 'replacement card becomes the saved renewal card');
    assert.equal(db.staff_enrollment_requests[0].completed, true);
    assert.equal(users.length, 1);
    assert.equal(subscriptions.size, 1);
    assert.equal(calls.http.filter(call => call.url === 'https://api.stripe.com/v1/subscriptions' && call.method === 'POST').length, 1);
    assert.equal(calls.emails.length, 2);
  });
}

test('lost EFT subscription database writes recover the same Stripe subscription on retry', async () => {
  db.membership_plans[0].plan_type = 'eft';
  const { complete } = await prepared();
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  failures.push({ table: 'memberships', mode: 'update', field: 'stripe_subscription_id', remaining: 2 });
  assert.equal((await mobile('/attach-payment', complete)).status, 502);
  assert.equal(db.staff_enrollment_requests[0].completed, false);
  assert.equal(db.memberships[0].stripe_subscription_id, undefined);
  assert.equal(subscriptions.size, 1);
  assert.equal((await mobile('/attach-payment', complete)).status, 200);
  assert.equal(subscriptions.size, 1);
  assert.equal(db.memberships[0].stripe_subscription_id, 'sub_1');
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(calls.deniedBillingWrites ?? 0, 0, 'billing persistence uses only the server service client');
});

test('authenticated billing clients are read-only while server activation can persist a confirmed EFT', async () => {
  db.membership_plans[0].plan_type = 'eft';
  const { complete } = await prepared();
  const before = db.memberships[0].status;
  const denied = await callerClient().from('memberships').update({ status: 'active' }).eq('id', complete.membership_id);
  assert.equal(denied.error.code, '42501');
  assert.equal(db.memberships[0].status, before);
  const deniedPayment = await callerClient().from('payment_events').insert({ id: randomUUID() });
  assert.equal(deniedPayment.error.code, '42501');
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  const completed = await mobile('/attach-payment', complete);
  assert.equal(completed.status, 200, await completed.clone().text());
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.memberships[0].stripe_subscription_id, 'sub_1');
  assert.equal(calls.deniedBillingWrites, 2, 'activation itself must not attempt an authenticated write');
  assert.equal(calls.emails.length, 2);
});

test('native API exposes recoverable first-invoice authentication without treating setup as payment', async () => {
  db.membership_plans[0].plan_type = 'eft';
  calls.subscriptionStatus = 'incomplete';
  calls.invoiceStatus = 'requires_action';
  const api = load('src/api/staffEnrollment.ts');
  const { family, intent, complete } = await prepared();
  intents.get(complete.stripe_intent_id).status = 'succeeded';
  await assert.rejects(() => api.completeStaffEnrollment(family, intent), error =>
    error instanceof api.EnrollmentApiError && error.status === 402 &&
    error.recoveryIntent.payment_status === 'requires_action');
  const restored = await api.createEnrollmentIntent(family.membership_id);
  assert.equal(restored.payment_confirmed, false);
  assert.equal(restored.billing_recovery_intent.payment_status, 'requires_action');
  assert.equal(restored.client_secret, intent.client_secret, 'root setup proof is retained separately');
});

test('billing function rejects editable metadata as proof of staff access', async () => {
  calls.userMetadataRole = 'owner';
  load('supabase/functions/stripe-create-subscription/index.ts');
  const response = await edgeHandler(new Request('https://supabase.fixture/functions/v1/stripe-create-subscription', {
    method: 'POST', headers: { Authorization: `Bearer ${token('parent')}` },
    body: JSON.stringify({ membership_id: randomUUID() }),
  }));
  assert.equal(response.status, 403);
});

for (const planType of ['eft', 'otc']) {
  test(`existing cookie-based portal ${planType} setup and payment still complete`, async () => {
    db.membership_plans[0].plan_type = planType;
    const portal = (suffix, body) => load(`portal/app/api/owner/enroll${suffix}/route.ts`).POST(
      new NextRequest(`https://portal.fixture/api/owner/enroll${suffix}`, { method: 'POST', body: JSON.stringify(body) }),
    );
    const family = await (await portal('', payload())).json();
    const result = await portal('/setup-intent', { membership_id: family.membership_id });
    assert.equal(result.status, 200);
    const intent = await result.json();
    const id = intent.client_secret.split('_secret_')[0];
    intents.get(id).status = 'succeeded';
    const completed = await portal('/attach-payment', {
      membership_id: family.membership_id, family_id: family.family_id, stripe_intent_id: id,
    });
    assert.equal(completed.status, 200, await completed.clone().text());
    assert.equal(db.memberships[0].status, 'active');
    assert.equal(calls.emails.length, 1);
  });
}

test('cookie-based front-desk kiosk EFT rejects declined first monthly payment and recovers on same subscription', async () => {
  db.membership_plans[0].plan_type = 'eft';
  calls.subscriptionStatus = 'incomplete';
  calls.invoiceStatus = 'requires_payment_method';
  const portal = (suffix, body) => load(`portal/app/api/owner/enroll${suffix}/route.ts`).POST(
    new NextRequest(`https://portal.fixture/api/owner/enroll${suffix}`, { method: 'POST', body: JSON.stringify(body) }),
  );
  const family = await (await portal('', payload())).json();
  const setupRes = await portal('/setup-intent', { membership_id: family.membership_id });
  assert.equal(setupRes.status, 200);
  const intent = await setupRes.json();
  const setiId = intent.client_secret.split('_secret_')[0];
  intents.get(setiId).status = 'succeeded';

  // First attempt: card declines on first monthly invoice -> must NOT return 200 / activated or send welcome email
  const declined = await portal('/attach-payment', {
    membership_id: family.membership_id, family_id: family.family_id, stripe_intent_id: setiId,
  });
  assert.equal(declined.status, 402);
  const declinedBody = await declined.json();
  assert.equal(declinedBody.activated, undefined);
  assert.ok(declinedBody.recovery_intent?.client_secret);
  assert.equal(db.memberships[0].status, 'payment_overdue');
  assert.equal(calls.emails.length, 0);

  // Recovery: replacement card pays the existing open invoice -> same subscription activates and welcome email sends once
  const invoiceId = declinedBody.recovery_intent.client_secret.split('_secret_')[0];
  const invoice = intents.get(invoiceId);
  assert.equal(invoice.setup_future_usage, 'off_session');
  invoice.status = 'succeeded';
  invoice.payment_method = { id: 'pm_replacement', card: { brand: 'mastercard', last4: '5555', exp_month: 8, exp_year: 2029 } };
  [...subscriptions.values()][0].status = 'active';
  const recovered = await portal('/attach-payment', {
    membership_id: family.membership_id, family_id: family.family_id, stripe_intent_id: setiId,
  });
  assert.equal(recovered.status, 200, await recovered.clone().text());
  const recoveredBody = await recovered.json();
  assert.equal(recoveredBody.activated, true);
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.families[0].card_last4, '5555');
  assert.equal(subscriptions.size, 1);
  assert.equal(calls.emails.length, 1);
});

test('Step 1 check-email endpoint rejects invalid and already-registered parent emails before Plan/Agreement steps', async () => {
  const check = (body, role = 'owner') => load('portal/app/api/owner/enroll/check-email/route.ts').POST(
    new NextRequest('https://portal.fixture/api/owner/enroll/check-email', {
      method: 'POST',
      headers: role === 'owner' ? {} : { Authorization: `Bearer ${token(role)}` },
      body: JSON.stringify(body),
    }),
  );

  // Invalid format -> 422
  const bad = await check({ email: 'not-an-email' });
  assert.equal(bad.status, 422);
  assert.equal((await bad.json()).available, false);

  // Fresh email -> 200 available
  const ok = await check({ email: 'brandnewparent@example.com' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).available, true);

  // Existing Auth user -> 409
  users.push({ id: randomUUID(), email: 'existingparent@example.com' });
  const dup = await check({ email: 'ExistingParent@example.com' });
  assert.equal(dup.status, 409);
  const dupBody = await dup.json();
  assert.equal(dupBody.available, false);
  assert.match(dupBody.error, /already exists/i);
});

for (const planType of ['otc', 'eft']) {
  test(`mobile enroll + charge-test-card completes ${planType.toUpperCase()} with rasterized signature PNG`, async () => {
    env.STRIPE_SECRET_KEY = 'sk_test_fixture';
    db.membership_plans[0].plan_type = planType;
    const { rasterizeSignaturePaths } = load('src/owner/signaturePng.ts');
    const signaturePng = rasterizeSignaturePaths(['M 20 90 Q 95 25 180 85 L 270 55']);
    const body = { ...payload(), signature_image_data: signaturePng };

    const enrollRes = await mobile('', body);
    assert.equal(enrollRes.status, 200, await enrollRes.clone().text());
    const enrolled = await enrollRes.json();
    assert.ok(enrolled.membership_id && enrolled.family_id && enrolled.kid_id);

    const chargeRes = await mobile('/charge-test-card', {
      membership_id: enrolled.membership_id,
      family_id: enrolled.family_id,
      pan: '4242 4242 4242 4242',
      exp: '12 / 30',
      cvc: '123',
    });
    assert.equal(chargeRes.status, 200, await chargeRes.clone().text());
    assert.equal(db.memberships[0].status, 'active');
    assert.equal(db.families[0].card_last4, '4242');
    assert.equal(db.family_waivers.length, 1);
    if (planType === 'otc') {
      assert.equal(db.payment_events.length, 1);
      assert.equal(db.payment_events[0].status, 'paid');
    } else {
      assert.equal(db.memberships[0].stripe_subscription_id, 'sub_1');
    }
    assert.equal(calls.emails.length, 2);
  });
}

test('mobile enroll + charge-test-card retries after a declined card using the same request_id without duplicate-email 409', async () => {
  env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  db.membership_plans[0].plan_type = 'otc';
  const { rasterizeSignaturePaths } = load('src/owner/signaturePng.ts');
  const body = { ...payload(), signature_image_data: rasterizeSignaturePaths(['M 30 70 L 210 70']) };

  const firstEnroll = await mobile('', body);
  assert.equal(firstEnroll.status, 200);
  const enrolled = await firstEnroll.json();

  const declined = await mobile('/charge-test-card', {
    membership_id: enrolled.membership_id,
    family_id: enrolled.family_id,
    pan: '4000 0000 0000 0002',
    exp: '12 / 30',
    cvc: '123',
  });
  assert.equal(declined.status, 402);
  assert.match((await declined.json()).error, /declined/i);
  assert.equal(db.memberships[0].status, 'pending_enrollment');

  // Replaying /api/mobile/enroll with the same request_id returns the existing enrollment instead of 409
  const retryEnroll = await mobile('', body);
  assert.equal(retryEnroll.status, 200);
  assert.deepEqual(await retryEnroll.json(), enrolled);

  const succeeded = await mobile('/charge-test-card', {
    membership_id: enrolled.membership_id,
    family_id: enrolled.family_id,
    pan: '4242 4242 4242 4242',
    exp: '12 / 30',
    cvc: '123',
  });
  assert.equal(succeeded.status, 200, await succeeded.clone().text());
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.families.length, 1);
  assert.equal(users.length, 1);
  assert.equal(db.payment_events.length, 1);
});

test('charge-test-card forwards Stripe-Account header when setup-intent returns connected_account_id', async () => {
  env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  db.membership_plans[0].plan_type = 'otc';
  const body = payload();
  const enrolled = await (await mobile('', body)).json();

  // Seed journal with a connected_account_id intent (as returned when billing safety / direct Connect is active)
  const piId = `pi_connect_${randomUUID().replaceAll('-', '')}`;
  intents.set(piId, {
    id: piId,
    client_secret: `${piId}_secret_fixture`,
    status: 'requires_payment_method',
    metadata: { membership_id: enrolled.membership_id },
    amount: 12000,
    payment_method: { id: 'pm_card_visa', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } },
  });
  db.staff_enrollment_requests[0].intent = {
    client_secret: `${piId}_secret_fixture`,
    intent_type: 'payment',
    connected_account_id: 'acct_connected_123',
  };
  calls.expectedStripeAccount = 'acct_connected_123';

  const res = await mobile('/charge-test-card', {
    membership_id: enrolled.membership_id,
    family_id: enrolled.family_id,
    pan: '4242 4242 4242 4242',
    exp: '12 / 30',
    cvc: '123',
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(calls.confirmedIntents.length, 1);
  assert.equal(calls.confirmedIntents[0].stripeAccount, 'acct_connected_123');
});

test('mobile EFT requires_confirmation with save_default_payment_method confirms without off_session conflict', async () => {
  env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  db.membership_plans[0].plan_type = 'eft';
  calls.subscriptionStatus = 'incomplete';
  calls.invoiceStatus = 'requires_confirmation';

  const enrollRes = await mobile('', payload());
  assert.equal(enrollRes.status, 200, await enrollRes.clone().text());
  const enrolled = await enrollRes.json();

  const chargeRes = await mobile('/charge-test-card', {
    membership_id: enrolled.membership_id,
    family_id: enrolled.family_id,
    pan: '4242 4242 4242 4242',
    exp: '12 / 30',
    cvc: '123',
  });
  assert.equal(chargeRes.status, 200, await chargeRes.clone().text());
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.staff_enrollment_requests[0].completed, true);
  assert.equal(subscriptions.size, 1);
  const sub = [...subscriptions.values()][0];
  assert.equal(sub.status, 'active');
  const invoiceConfirm = calls.confirmedIntents.find(c => c.id.startsWith('pi_invoice_'));
  assert.ok(invoiceConfirm, 'expected initial invoice PaymentIntent confirm call');
  assert.equal(invoiceConfirm.offSession, null, 'must not send off_session=true when setup_future_usage is set');
});

test('mobile EFT charge-test-card recovers a failed initial invoice via billing_recovery_intent without duplicates', async () => {
  env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  db.membership_plans[0].plan_type = 'eft';
  calls.subscriptionStatus = 'incomplete';
  calls.invoiceStatus = 'requires_payment_method';

  const enrollRes = await mobile('', payload());
  assert.equal(enrollRes.status, 200);
  const enrolled = await enrollRes.json();

  // First attempt: SetupIntent succeeds, subscription invoice needs payment -> 402 + billing_intent saved
  const firstAttempt = await mobile('/charge-test-card', {
    membership_id: enrolled.membership_id,
    family_id: enrolled.family_id,
    pan: '4242 4242 4242 4242',
    exp: '12 / 30',
    cvc: '123',
  });
  assert.equal(firstAttempt.status, 402);
  assert.equal(db.memberships[0].status, 'payment_overdue');
  assert.ok(db.staff_enrollment_requests[0].billing_intent?.client_secret);

  // Second attempt: charge-test-card confirms billing_recovery_intent and activates the same subscription
  const recovered = await mobile('/charge-test-card', {
    membership_id: enrolled.membership_id,
    family_id: enrolled.family_id,
    pan: '4242 4242 4242 4242',
    exp: '12 / 30',
    cvc: '123',
  });
  assert.equal(recovered.status, 200, await recovered.clone().text());
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.staff_enrollment_requests[0].completed, true);
  assert.equal(db.families.length, 1);
  assert.equal(subscriptions.size, 1);
});

test('resend-link validates before rate-limiting and allows payment_overdue initial enrollments with hosted invoice link', async () => {
  env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  db.membership_plans[0].plan_type = 'eft';
  calls.subscriptionStatus = 'incomplete';
  calls.invoiceStatus = 'requires_payment_method';

  const { resetActionGuardState } = load('portal/lib/actionGuard.ts');
  resetActionGuardState();
  const resendRoute = load('portal/app/api/owner/enroll/resend-link/route.ts');
  const resend = (membershipId) => resendRoute.POST(new NextRequest('https://portal.fixture/api/owner/enroll/resend-link', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}` },
    body: JSON.stringify({ membership_id: membershipId }),
  }));

  // 1. Missing membership (404) must not burn rate limit
  assert.equal((await resend(randomUUID())).status, 404);

  // 2. Create EFT enrollment whose first invoice failed -> status = payment_overdue
  const enrollRes = await mobile('', payload());
  const enrolled = await enrollRes.json();
  const firstCharge = await mobile('/charge-test-card', {
    membership_id: enrolled.membership_id,
    family_id: enrolled.family_id,
    pan: '4242 4242 4242 4242',
    exp: '12 / 30',
    cvc: '123',
  });
  assert.equal(firstCharge.status, 402);
  assert.equal(db.memberships[0].status, 'payment_overdue');

  // 3. Resend link on payment_overdue initial enrollment succeeds and includes hosted invoice URL
  const sent = await resend(enrolled.membership_id);
  assert.equal(sent.status, 200, await sent.clone().text());
  const sentBody = await sent.json();
  assert.equal(sentBody.ok, true);
  assert.equal(sentBody.emailSent, true);
  assert.equal(sentBody.channel, 'email');
  assert.match(sentBody.paymentLink, /^https:\/\/invoice\.stripe\.com\//);
  assert.equal(calls.emails.length, 1);
  assert.match(calls.emails[0].html, /https:\/\/invoice\.stripe\.com\//);

  // 4. Immediate second send for the same member IS rate-limited (429)
  const limited = await resend(enrolled.membership_id);
  assert.equal(limited.status, 429);

  // 5. A payment_overdue membership with a prior paid payment_events row is rejected (409) without burning rate limit
  resetActionGuardState();
  db.payment_events.push({ id: randomUUID(), membership_id: enrolled.membership_id, status: 'paid', amount_cents: 12000 });
  assert.equal((await resend(enrolled.membership_id)).status, 409);
  // Repeating the 409 still returns 409 (not 429) because validation runs before rate limiting
  assert.equal((await resend(enrolled.membership_id)).status, 409);
});

const charge = (enrolled, pan = '4242 4242 4242 4242') => mobile('/charge-test-card', {
  membership_id: enrolled.membership_id, family_id: enrolled.family_id, pan, exp: '12 / 30', cvc: '123',
});
const receiptEmails = () => calls.emails.filter(email => email.subject.startsWith('Payment receipt'));
function receiptSetup(planType) {
  env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  calls.realEmail = true;
  db.membership_plans[0].plan_type = planType;
  db.locations[0].email = 'desk@academy.example.test';
}

for (const planType of ['otc', 'eft']) {
  test(`${planType.toUpperCase()} card enrollment returns a receipt, records it once and emails it once, including replays`, async () => {
    receiptSetup(planType);
    const enrolled = await created();
    const response = await charge(enrolled);
    assert.equal(response.status, 200, await response.clone().text());
    const { receipt } = await response.json();

    assert.equal(db.payment_events.length, 1);
    const row = db.payment_events[0];
    assert.equal(row.membership_id, enrolled.membership_id);
    assert.equal(row.amount_cents, 12000);
    if (planType === 'eft') {
      assert.equal(row.stripe_invoice_id, 'in_fixture_1');
      const { invoicePaymentEventId } = load('supabase/functions/_shared/invoice-payment-id.ts');
      assert.equal(row.id, await invoicePaymentEventId('in_fixture_1'), 'webhook and enrollment share one primary key');
    }
    assert.equal(receipt.payment_event_id, row.id);
    const { formatShortTxId } = load('portal/lib/transactionsTableUtils.ts');
    assert.equal(receipt.receipt_id, formatShortTxId(row.id, row.stripe_payment_intent_id), 'matches portal billing history');
    const { paymentReference } = load('src/owner/enrollReceipt.ts');
    assert.equal(receipt.receipt_id, paymentReference(row.id, row.stripe_payment_intent_id), 'matches the phone member profile');
    assert.deepEqual(
      [receipt.amount_cents, receipt.tax_cents, receipt.card_brand, receipt.card_last4, receipt.plan_name, receipt.plan_type],
      [12000, 0, 'visa', '4242', 'Training', planType],
    );
    assert.equal(Boolean(receipt.next_billing_at), planType === 'eft');
    assert.deepEqual(receipt.email, { status: 'sent', to: 'new.parent@example.test' });

    assert.equal(receiptEmails().length, 1);
    const [email] = receiptEmails();
    assert.equal(email.to, 'new.parent@example.test');
    assert.equal(email.reply_to, 'desk@academy.example.test');
    assert.equal(email.idempotencyKey, `enrollment-receipt-${enrolled.membership_id}`);
    for (const body of [email.html, email.text]) {
      for (const expected of [receipt.receipt_id, '$120.00', 'VISA ending in 4242', 'Training', 'desk@academy.example.test',
        planType === 'eft' ? 'Renews automatically' : 'does not renew']) {
        assert.ok(body.includes(expected), `receipt email is missing ${expected}`);
      }
    }

    const sent = calls.emails.length;
    const replay = await charge(enrolled);
    assert.equal(replay.status, 200, await replay.clone().text());
    assert.deepEqual((await replay.json()).receipt, receipt);
    assert.equal(calls.emails.length, sent, 'a replay never emails again');
    assert.equal(db.payment_events.length, 1);
  });
}

test('a rejected receipt email still completes the charged enrollment and reports the status on replay', async () => {
  receiptSetup('otc');
  calls.resendFails = true;
  const enrolled = await created();
  const response = await charge(enrolled);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).receipt.email.status, 'failed');
  assert.equal(db.memberships[0].status, 'active');
  assert.equal((await (await charge(enrolled)).json()).receipt.email.status, 'failed');
});

test('receipt reports not_configured when email credentials are absent', async () => {
  receiptSetup('otc');
  delete env.RESEND_API_KEY;
  const response = await charge(await created());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).receipt.email.status, 'not_configured');
});

test('a declined card returns no receipt, ledger row, email or active membership', async () => {
  receiptSetup('otc');
  const enrolled = await created();
  const declined = await charge(enrolled, '4000 0000 0000 0002');
  assert.equal(declined.status, 402);
  const body = await declined.json();
  assert.match(body.error, /declined/i);
  assert.equal(body.receipt, undefined);
  assert.equal(db.memberships[0].status, 'pending_enrollment');
  assert.equal(db.payment_events.length, 0);
  assert.equal(calls.emails.length, 0);
});

test('a failed recurring ledger write is recovered by retrying without a second subscription', async () => {
  receiptSetup('eft');
  const enrolled = await created();
  failures.push({ table: 'payment_events', mode: 'insert', remaining: 1 });
  const failed = await charge(enrolled);
  assert.equal(failed.status, 500);
  assert.match((await failed.json()).error, /Retry confirmation, not payment/);
  assert.equal(receiptEmails().length, 0);
  load('portal/lib/actionGuard.ts').resetActionGuardState(); // server restart or expired replay window
  const retried = await charge(enrolled);
  assert.equal(retried.status, 200, await retried.clone().text());
  assert.equal((await retried.json()).receipt.amount_cents, 12000);
  assert.equal(subscriptions.size, 1);
  assert.equal(db.payment_events.length, 1);
  assert.equal(receiptEmails().length, 1);
});

for (const [locationEmail, expected] of [['desk@home.example.test', 'desk@home.example.test'], [null, 'info@academy.example.test']]) {
  test(`receipt names the enrolled location and uses ${locationEmail ? 'its' : 'the company'} contact email`, async () => {
    receiptSetup('otc');
    db.locations[0].email = locationEmail;
    db.tenants[0].contact_email = 'info@academy.example.test';
    assert.equal((await charge(await created())).status, 200);
    const [email] = receiptEmails();
    assert.equal(email.reply_to, expected);
    assert.ok(email.text.includes(expected));
    assert.ok(email.html.includes('>Home</div>'), 'header shows the enrolled location');
  });
}
