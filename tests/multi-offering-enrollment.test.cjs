// Comprehensive offline integration & UI contract tests for Task #839:
// Multi-Offering Enroll New Member Flow (20 scenarios).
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
const campEventId = '77777777-7777-4777-8777-777777777777';

const baseColumns = {
  families: new Set(
    ('id tenant_id primary_location_id parent_user_id parent_first_name parent_last_name parent_phone parent_email '
      + 'stripe_customer_id role created_at updated_at card_last4 card_brand card_exp_month card_exp_year stripe_connected_customer_id').split(' '),
  ),
  kids: new Set(
    ('id family_id first_name last_name date_of_birth birthday sport_type age_group primary_position jersey_number avatar_url '
      + 'points_balance current_streak_days created_at updated_at').split(' '),
  ),
  family_waivers: new Set('id family_id waiver_id signed_at app_version ip_address signature_image_path'.split(' ')),
  memberships: new Set(
    ('id tenant_id family_id kid_id plan_name plan_type status amount_cents billing_anchor_day stripe_subscription_id '
      + 'started_at cancelled_at created_at updated_at pause_start pause_end paused_at cancel_requested_at cancel_effective_at '
      + 'sessions_total sessions_remaining next_billing_at contract_url sessions_per_week weekly_sessions_used weekly_period_start '
      + 'payment_failed_at stripe_price_id cancel_at payment_failure_count payment_pause_scheduled_at payment_paused_reason expires_at '
      + 'staff_enrollment_request_id offering_type offering_id billing_type').split(' '),
  ),
  payment_events: new Set(
    'id tenant_id family_id membership_id amount_cents status payment_method stripe_payment_intent_id error_code revenue_category created_at'.split(' '),
  ),
};

class NextResponse extends Response {
  static json(body, init) {
    return new NextResponse(JSON.stringify(body), {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    });
  }
}
class NextRequest extends Request {
  get nextUrl() {
    return new URL(this.url);
  }
}

let db, users, intents, customers, subscriptions, stripeCalls, schemaMode, cookieSession, modules;

const token = (role = 'owner', tenantId = tenant, userId = staffId) =>
  `verified.${Buffer.from(JSON.stringify({ app_role: role, tenant_id: tenantId, sub: userId })).toString('base64url')}.signature`;
const makeSession = (access_token = token()) => ({ access_token, user: { id: staffId, email: 'staff@ballpark.test' } });

function activeColumns(table) {
  if (schemaMode === 'pre_migration' && table === 'memberships') {
    const s = new Set(baseColumns.memberships);
    s.delete('offering_type');
    s.delete('offering_id');
    s.delete('billing_type');
    return s;
  }
  if (schemaMode === 'pre_migration' && table === 'payment_events') {
    const s = new Set(baseColumns.payment_events);
    s.delete('revenue_category');
    return s;
  }
  return baseColumns[table] ?? null;
}

function hydrateRelations(row, table, selection) {
  const result = { ...row };
  if (table === 'families' && selection.includes('kids(')) {
    result.kids = (db.kids ?? []).filter((k) => k.family_id === row.id);
  }
  if (table === 'memberships' && selection.includes('families')) {
    result.families = (db.families ?? []).find((f) => f.id === row.family_id) ?? null;
  }
  if (table === 'camp_events' && selection.includes('camp_event_days')) {
    result.camp_event_days = (db.camp_event_days ?? []).filter((d) => d.event_id === row.id);
  }
  return result;
}

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.mode = 'read';
    this.selection = '*';
    this.one = false;
  }
  select(selection = '*') {
    this.selection = selection;
    return this;
  }
  eq(k, v) {
    this.filters.push((r) => r[k] === v);
    return this;
  }
  neq(k, v) {
    this.filters.push((r) => r[k] !== v);
    return this;
  }
  order() {
    return this;
  }
  limit(n) {
    this.max = n;
    return this;
  }
  insert(value) {
    this.mode = 'insert';
    this.value = value;
    return this;
  }
  update(value) {
    this.mode = 'update';
    this.value = value;
    return this;
  }
  single() {
    this.one = true;
    return this.run();
  }
  maybeSingle() {
    this.one = true;
    return this.run();
  }
  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }
  async run() {
    const allowed = activeColumns(this.table);
    if (this.mode !== 'read' && allowed) {
      const bad = Object.keys(this.value).find((col) => !allowed.has(col));
      if (bad) {
        return {
          data: null,
          error: {
            code: 'PGRST204',
            message: `Could not find the '${bad}' column of '${this.table}' in the schema cache`,
          },
        };
      }
    }
    if (this.mode === 'read' && schemaMode === 'pre_migration' && this.table === 'memberships' && this.selection.includes('offering_type')) {
      return {
        data: null,
        error: { code: '42703', message: 'column memberships.offering_type does not exist' },
      };
    }

    const rowsRef = db[this.table] ?? (db[this.table] = []);
    let rows = rowsRef.filter((r) => this.filters.every((f) => f(r)));
    if (this.mode === 'insert') {
      const inserted = { id: randomUUID(), ...this.value };
      rowsRef.push(inserted);
      rows = [inserted];
    } else if (this.mode === 'update') {
      rows.forEach((r) => Object.assign(r, this.value));
    }
    if (this.table === 'tenant_settings' && this.mode !== 'read') rows.forEach(r => r.updated_at = randomUUID());
    if (this.max) rows = rows.slice(0, this.max);
    const hydrated = rows.map((r) => hydrateRelations(r, this.table, this.selection));
    return { data: this.one ? (hydrated[0] ?? null) : hydrated, error: null };
  }
}

const serviceClient = {
  from: (table) => new Query(table),
  auth: {
    admin: {
      getUserById: async (id) => ({ data: { user: users.find((u) => u.id === id) ?? null } }),
    },
  },
};

function loadPortalTs(relPath) {
  const full = path.join(process.cwd(), 'portal', relPath);
  if (modules[full]) return modules[full];
  const source = fs.readFileSync(full, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  modules[full] = mod.exports;
  const req = (spec) => {
    if (ownerScope[spec]) return ownerScope[spec];
    if (spec === 'next/cache') return { revalidatePath: () => {} };
    if (spec === '@/lib/supabase/requestAuth') return {
      getRequestAuth: async () => ({ user: cookieSession?.user, session: cookieSession }),
    };
    if (spec === 'next/server') return { NextRequest, NextResponse };
    if (spec === '@/lib/supabase/serviceClient') return { createServiceClient: () => serviceClient };
    if (spec === '@/lib/supabase/server') {
      return {
        createClient: async () => ({
          from: (t) => new Query(t),
          auth: {
            getSession: async () => ({ data: { session: cookieSession } }),
            getUser: async () => ({ data: { user: cookieSession?.user ?? null }, error: null }),
          },
        }),
      };
    }
    if (spec === '@/lib/stripe/billingSafety') {
      return {
        billingSafetyEnabled: () => false,
        agreement: async () => { throw new Error('unused'); },
        checked: async () => { throw new Error('unused'); },
        provider: () => { throw new Error('unused'); },
        ready: async () => { throw new Error('unused'); },
        durableCreate: async () => { throw new Error('unused'); },
        ensureCustomer: async () => { throw new Error('unused'); },
        recordCollection: async () => { throw new Error('unused'); },
      };
    }
    if (spec === '@/lib/email') {
      return {
        buildEmailSender: () => ({ from: 'noreply@ballpark.test' }),
        sendResendEmail: async () => ({ ok: true }),
        resolveEmailBranding: async (_sb, opts = {}) => ({
          theme: 'light',
          businessName: opts.businessNameOverride || opts.fallbackBusinessName || 'Clubhouse',
          logoUrl: null,
          locationName: null,
          replyToEmail: opts.replyToEmailOverride || null,
        }),
        renderEmailLayout: (opts = {}) => `<html><body><h1>${opts.heading || ''}</h1>${opts.cta ? `<a href="${opts.cta.url}">${opts.cta.label}</a>` : ''}</body></html>`,
        escapeEmailHtml: (s) => String(s),
        getEmailPalette: () => ({ accent: '#8a5f14', text: '#181614', textMuted: '#524e4a', textSubtle: '#57534e', border: '#ddd9ce' }),
      };
    }
    if (spec.startsWith('@/')) {
      const target = spec.slice(2);
      const candidates = [`${target}.ts`, `${target}/route.ts`, `${target}/index.ts`];
      for (const c of candidates) {
        if (fs.existsSync(path.join(process.cwd(), 'portal', c))) return loadPortalTs(c);
      }
    }
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const resolved = path.relative(path.join(process.cwd(), 'portal'), path.resolve(path.dirname(full), spec));
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        if (fs.existsSync(path.join(process.cwd(), 'portal', resolved + ext))) return loadPortalTs(resolved + ext);
      }
    }
    return require(spec);
  };
  new Function('require', 'module', 'exports', 'process', 'crypto', transpiled)(
    req,
    mod,
    mod.exports,
    process,
    webcrypto,
  );
  modules[full] = mod.exports;
  return mod.exports;
}

const PNG_SIG =
  'data:image/png;base64,' +
  Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(120, 7)]).toString('base64');

function fakeFetch(url, init = {}) {
  const u = new URL(String(url));
  const method = (init.method ?? 'GET').toUpperCase();

  // Supabase Auth Admin
  if (u.pathname === '/auth/v1/admin/users' && method === 'GET') {
    const filter = (u.searchParams.get('filter') ?? '').toLowerCase();
    return Promise.resolve(
      NextResponse.json({
        users: users.filter((usr) => !filter || usr.email.toLowerCase().includes(filter)),
      }),
    );
  }
  if (u.pathname === '/auth/v1/admin/users' && method === 'POST') {
    const body = JSON.parse(String(init.body));
    const usr = { id: body.id ?? randomUUID(), email: body.email, user_metadata: body.user_metadata };
    users.push(usr);
    // Simulate handle_new_user trigger creating the family row
    db.families.push({
      id: randomUUID(),
      tenant_id: tenant,
      parent_user_id: usr.id,
      parent_email: body.email,
      parent_first_name: body.user_metadata?.first_name ?? '',
      parent_last_name: body.user_metadata?.last_name ?? '',
      parent_phone: null,
      primary_location_id: null,
      stripe_connected_customer_id: null,
    });
    return Promise.resolve(NextResponse.json(usr, { status: 200 }));
  }
  if (u.pathname.startsWith('/auth/v1/admin/users/') && method === 'DELETE') {
    const id = u.pathname.split('/').pop();
    users = users.filter((usr) => usr.id !== id);
    return Promise.resolve(NextResponse.json({ ok: true }));
  }
  if (u.pathname === '/auth/v1/admin/generate_link') {
    return Promise.resolve(NextResponse.json({ action_link: 'https://ballpark.test/reset' }));
  }
  if (u.pathname.startsWith('/storage/v1/object/waiver-signatures/')) {
    return Promise.resolve(NextResponse.json({ Key: u.pathname }));
  }

  // Supabase Edge Function: stripe-create-subscription
  if (u.pathname === '/functions/v1/stripe-create-subscription') {
    const body = JSON.parse(String(init.body));
    stripeCalls.push({ kind: 'create_subscription', body });
    const subId = `sub_${subscriptions.length + 1}`;
    subscriptions.push({
      id: subId,
      membership_id: body.membership_id,
      first_charge_date: body.first_charge_date ?? null,
    });
    return Promise.resolve(
      NextResponse.json({
        subscription_id: subId,
        next_billing_at: body.first_charge_date ?? '2027-01-17',
        status: body.first_charge_date ? 'trialing' : 'active',
      }),
    );
  }

  // Stripe REST API
  if (u.hostname === 'api.stripe.com') {
    stripeCalls.push({ kind: `${method} ${u.pathname}`, body: String(init.body ?? '') });
    const form = new URLSearchParams(String(init.body ?? ''));
    if (u.pathname === '/v1/setup_intents' && method === 'POST') {
      const id = `seti_${intents.length + 1}`;
      const intent = {
        id,
        client_secret: `${id}_secret`,
        status: 'succeeded',
        metadata: {
          membership_id: form.get('metadata[membership_id]'),
          first_charge_date: form.get('metadata[first_charge_date]'),
        },
        payment_method: { id: `pm_${intents.length + 1}`, card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2029 } },
      };
      intents.push(intent);
      return Promise.resolve(NextResponse.json(intent));
    }
    if (u.pathname === '/v1/payment_intents' && method === 'POST') {
      const id = `pi_${intents.length + 1}`;
      const intent = {
        id,
        client_secret: `${id}_secret`,
        status: 'succeeded',
        amount: Number(form.get('amount')),
        metadata: { membership_id: form.get('metadata[membership_id]') },
        payment_method: { id: `pm_${intents.length + 1}`, card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2029 } },
      };
      intents.push(intent);
      return Promise.resolve(NextResponse.json(intent));
    }
    if (u.pathname.startsWith('/v1/setup_intents/') && method === 'GET') {
      const id = u.pathname.split('/').pop();
      const found = intents.find((i) => i.id === id);
      return Promise.resolve(NextResponse.json(found ?? { error: { message: 'Not found' } }, { status: found ? 200 : 404 }));
    }
    if (u.pathname.startsWith('/v1/payment_intents/') && method === 'GET') {
      const id = u.pathname.split('/').pop();
      const found = intents.find((i) => i.id === id);
      return Promise.resolve(NextResponse.json(found ?? { error: { message: 'Not found' } }, { status: found ? 200 : 404 }));
    }
    if (u.pathname === '/v1/customers' && method === 'POST') {
      const id = `cus_${customers.length + 1}`;
      customers.push({ id });
      return Promise.resolve(NextResponse.json({ id }));
    }
    if (u.pathname.startsWith('/v1/payment_methods/') || u.pathname.startsWith('/v1/customers/')) {
      return Promise.resolve(NextResponse.json({ id: 'ok' }));
    }
  }

  return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
}

const origFetch = global.fetch;

beforeEach(() => {
  global.fetch = fakeFetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  process.env.STRIPE_SECRET_KEY = 'sk_test_123';
  process.env.RESEND_API_KEY = 're_test_123';
  schemaMode = 'post_migration';
  modules = {};
  users = [];
  intents = [];
  customers = [];
  subscriptions = [];
  stripeCalls = [];
  cookieSession = makeSession();
  db = {
    tenants: [{ id: tenant, slug: 'infinite-hitting', name: 'Infinite Hitting' }],
    locations: [
      { id: locationId, tenant_id: tenant, name: 'Clearwater', stripe_account_id: 'acct_123', stripe_onboarding_status: 'connected', email: 'cw@ih.test' },
    ],
    waivers: [
      { id: waiverId, tenant_id: tenant, is_active: true, version: 1, effective_date: '2026-01-01', body_text: 'Liability waiver text' },
    ],
    membership_plans: [
      { id: planId, tenant_id: tenant, name: 'Legacy Pro Hitter', plan_type: 'eft', amount_cents: 29900, is_active: true, sort_order: 1, description: 'Legacy', sessions_per_week: 2 },
    ],
    camp_events: [
      { id: campEventId, tenant_id: tenant, location_id: locationId, name: 'Summer Sluggers Camp', offering_category: 'camp', price_cents: 25000, status: 'published' },
    ],
    camp_event_days: [
      { id: randomUUID(), event_id: campEventId, day_number: 1, starts_at: '2027-06-15T09:00:00Z', ends_at: '2027-06-15T15:00:00Z' },
    ],
    families: [],
    kids: [],
    family_waivers: [],
    memberships: [],
    payment_events: [],
    membership_admin_events: [],
  };
});

function postJson(url, body) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'sb-session=1' },
    body: JSON.stringify(body),
  });
}

// ── Scenario 1: Exact 5 Offering Types & Catalog API ───────────────────────
test('Scenario 1: Catalog exposes exact 5 Offering Types in order and tenant camp sessions', async () => {
  const { GET } = loadPortalTs('app/api/owner/enroll/catalog/route.ts');
  const res = await GET(new NextRequest('https://portal.test/api/owner/enroll/catalog'));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(
    data.offeringTypes.map((t) => t.label),
    ['Membership', 'Cage Rental', 'Camps & Clinics', 'Individual Membership', 'Package'],
  );
  assert.equal(data.campSessions.length, 1);
  assert.equal(data.campSessions[0].name, 'Summer Sluggers Camp');
});

// ── Scenario 2: All 7 Membership plans + recurring SetupIntent/Subscription ─
test('Scenario 2: Membership has all 7 recurring monthly plans with exact prices and completes via SetupIntent + Subscription', async () => {
  const catalog = loadPortalTs('lib/enrollmentCatalog.ts');
  const plans = catalog.getOfferingsByType('membership');
  assert.deepEqual(
    plans.map((p) => [p.name, p.amountCents, p.billingType]),
    [
      ['2 Lessons', 20000, 'recurring'],
      ['4 Lessons', 35000, 'recurring'],
      ['6 Lessons', 45000, 'recurring'],
      ['8 Lessons', 50000, 'recurring'],
      ['Unlimited', 60000, 'recurring'],
      ['Cage Rental Membership', 9900, 'recurring'],
      ['Travel Team Special', 9900, 'recurring'],
    ],
  );

  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const enrollRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Carlos',
      parent_last_name: 'Martinez',
      parent_email: 'carlos@example.com',
      kid_first_name: 'Jake',
      offering_type: 'membership',
      offering_id: 'membership_4_lessons',
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  assert.equal(enrollRes.status, 200);
  const enrolled = await enrollRes.json();
  assert.equal(db.memberships[0].plan_name, '4 Lessons');
  assert.equal(db.memberships[0].amount_cents, 35000);
  assert.equal(db.memberships[0].offering_type, 'membership');
  assert.equal(db.memberships[0].offering_id, 'membership_4_lessons');
  assert.equal(db.memberships[0].billing_type, 'recurring');
  assert.equal(db.memberships[0].status, 'pending_enrollment');

  const siRes = await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', {
      membership_id: enrolled.membership_id,
    }),
  );
  const si = await siRes.json();
  assert.equal(si.intent_type, 'setup');

  const attachRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'setup',
    }),
  );
  assert.equal(attachRes.status, 200);
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(subscriptions.length, 1);
});

// ── Scenario 3: Membership future-dated first payment ──────────────────────
test('Scenario 3: Recurring Membership preserves optional future-dated first payment', async () => {
  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const futureDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const enrollRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Maria',
      parent_last_name: 'Lopez',
      parent_email: 'maria@example.com',
      kid_first_name: 'Leo',
      offering_type: 'membership',
      offering_id: 'membership_unlimited',
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  const enrolled = await enrollRes.json();

  const siRes = await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', {
      membership_id: enrolled.membership_id,
      first_charge_date: futureDate,
    }),
  );
  const si = await siRes.json();
  assert.equal(si.intent_type, 'setup');
  assert.equal(si.first_charge_date, futureDate);

  const attachRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'setup',
      first_charge_date: futureDate,
    }),
  );
  assert.equal(attachRes.status, 200);
  assert.equal(subscriptions[0].first_charge_date, futureDate);
  assert.equal(db.memberships[0].status, 'active');
});

// ── Scenario 4: Cage Rental pricing & one-time PaymentIntent only ──────────
test('Scenario 4: Cage Rental maps Individual/Team x 30/60 min to exact prices and uses PaymentIntent only', async () => {
  const catalog = loadPortalTs('lib/enrollmentCatalog.ts');
  assert.equal(catalog.getCageRentalOffering('individual', 30).amountCents, 3000);
  assert.equal(catalog.getCageRentalOffering('individual', 60).amountCents, 5000);
  assert.equal(catalog.getCageRentalOffering('team', 30).amountCents, 5000);
  assert.equal(catalog.getCageRentalOffering('team', 60).amountCents, 8000);

  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const enrollRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Coach',
      parent_last_name: 'Taylor',
      parent_email: 'coach.taylor@example.com',
      kid_first_name: 'Vipers 14U',
      offering_type: 'cage_rental',
      offering_id: 'cage_rental_team_60',
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  const enrolled = await enrollRes.json();

  const siRes = await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', {
      membership_id: enrolled.membership_id,
    }),
  );
  const si = await siRes.json();
  assert.equal(si.intent_type, 'payment');
  assert.equal(intents[0].amount, 8000);

  const attachRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'payment',
    }),
  );
  assert.equal(attachRes.status, 200);
  assert.equal(subscriptions.length, 0);
  assert.equal(db.payment_events.length, 1);
  assert.equal(db.payment_events[0].amount_cents, 8000);
  assert.equal(db.payment_events[0].revenue_category, 'drop_in');
});

// ── Scenario 5: Camps & Clinics + existing camp session reuse ──────────────
test('Scenario 5: Camps & Clinics supports Full-Week ($250), Deposit ($25), Single-Day ($60) and optional camp session', async () => {
  const catalog = loadPortalTs('lib/enrollmentCatalog.ts');
  assert.deepEqual(
    catalog.getOfferingsByType('camps_clinics').map((c) => [c.name, c.amountCents, c.billingType]),
    [
      ['Full-Week Camp', 25000, 'one_time'],
      ['Camp Deposit', 2500, 'one_time'],
      ['Single-Day Camp', 6000, 'one_time'],
    ],
  );

  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const enrollRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Ana',
      parent_last_name: 'Gomez',
      parent_email: 'ana@example.com',
      kid_first_name: 'Mateo',
      offering_type: 'camps_clinics',
      offering_id: 'camp_full_week',
      camp_session_id: campEventId,
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  const enrolled = await enrollRes.json();
  assert.equal(db.memberships[0].plan_name, 'Full-Week Camp — Summer Sluggers Camp');

  const siRes = await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', {
      membership_id: enrolled.membership_id,
    }),
  );
  assert.equal((await siRes.json()).intent_type, 'payment');

  const attachRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'payment',
    }),
  );
  assert.equal(attachRes.status, 200);
  assert.equal(db.payment_events[0].revenue_category, 'camp');
  assert.equal(db.payment_events[0].amount_cents, 25000);
  assert.equal(subscriptions.length, 0);
});

// ── Scenario 6: Individual Membership unconfigured guard ───────────────────
test('Scenario 6: Individual Membership shows exact unconfigured message and is blocked in UI and API', async () => {
  const catalog = loadPortalTs('lib/enrollmentCatalog.ts');
  assert.equal(
    catalog.INDIVIDUAL_MEMBERSHIP_UNCONFIGURED_MESSAGE,
    'Individual Membership plans are not currently configured.',
  );
  assert.equal(catalog.getOfferingsByType('individual_membership').length, 0);

  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const res = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Sam',
      parent_last_name: 'Lee',
      parent_email: 'sam@example.com',
      kid_first_name: 'Sam',
      offering_type: 'individual_membership',
      offering_id: 'individual_1',
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
    }),
  );
  assert.equal(res.status, 422);
  const body = await res.json();
  assert.equal(body.error, 'Individual Membership plans are not currently configured.');
});

// ── Scenario 7: All 9 Lesson Packages + paid package credits & payment_events
test('Scenario 7: Package has all 9 exact options; paid package assigns lesson credits and uses PaymentIntent only', async () => {
  const catalog = loadPortalTs('lib/enrollmentCatalog.ts');
  assert.deepEqual(
    catalog.getOfferingsByType('package').map((p) => [p.name, p.amountCents, p.lessonCount, p.billingType]),
    [
      ['Presale Deposit – 2 Lessons', 9900, 2, 'one_time'],
      ['2 Lessons', 20000, 2, 'one_time'],
      ['4 Lessons', 50000, 4, 'one_time'],
      ['8 Lessons', 72000, 8, 'one_time'],
      ['12 Lessons', 96000, 12, 'one_time'],
      ['24 Lessons', 168000, 24, 'one_time'],
      ['52 Lessons', 320000, 52, 'one_time'],
      ['Complimentary Lesson', 0, 1, 'free'],
      ['Referral Lesson', 0, 1, 'free'],
    ],
  );

  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const enrollRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Derek',
      parent_last_name: 'Jeter',
      parent_email: 'derek@example.com',
      kid_first_name: 'DJ',
      offering_type: 'package',
      offering_id: 'package_12_lessons',
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  const enrolled = await enrollRes.json();
  assert.equal(db.memberships[0].sessions_total, 12);
  assert.equal(db.memberships[0].sessions_remaining, 12);

  const siRes = await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', { membership_id: enrolled.membership_id }),
  );
  assert.equal((await siRes.json()).intent_type, 'payment');
  assert.equal(intents[0].amount, 96000);

  const attachRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'payment',
    }),
  );
  assert.equal(attachRes.status, 200);
  assert.equal(db.payment_events[0].revenue_category, 'pack');
  assert.equal(db.payment_events[0].amount_cents, 96000);
});

// ── Scenario 8 & 9: $0.00 Complimentary & Referral Lessons (no Stripe/card) ─
test('Scenarios 8 & 9: $0.00 Complimentary and Referral packages complete without Stripe; paid offerings cannot bypass via free_completion', async () => {
  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  for (const [offeringId, email] of [
    ['package_complimentary_lesson', 'comp@example.com'],
    ['package_referral_lesson', 'ref@example.com'],
  ]) {
    const eRes = await enroll(
      postJson('https://portal.test/api/owner/enroll', {
        parent_first_name: 'Free',
        parent_last_name: 'Family',
        parent_email: email,
        kid_first_name: 'Kid',
        offering_type: 'package',
        offering_id: offeringId,
        waiver_id: waiverId,
        signature_image_data: PNG_SIG,
        location_id: locationId,
      }),
    );
    const enrolled = await eRes.json();

    // setup-intent returns free_completion without calling Stripe
    const siRes = await setupIntent(
      postJson('https://portal.test/api/owner/enroll/setup-intent', { membership_id: enrolled.membership_id }),
    );
    const si = await siRes.json();
    assert.equal(si.intent_type, 'none');
    assert.equal(si.free_completion, true);
    assert.equal(stripeCalls.length, 0);

    // attach-payment activates with free_completion: true and zero Stripe calls
    const aRes = await attachPayment(
      postJson('https://portal.test/api/owner/enroll/attach-payment', {
        family_id: enrolled.family_id,
        membership_id: enrolled.membership_id,
        free_completion: true,
      }),
    );
    assert.equal(aRes.status, 200);
    assert.equal(stripeCalls.length, 0);
    const mem = db.memberships.find((m) => m.id === enrolled.membership_id);
    assert.equal(mem.status, 'active');
    assert.equal(mem.sessions_remaining, 1);
  }

  // Tamper guard: paid offering cannot use free_completion
  const paidRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Paid',
      parent_last_name: 'Family',
      parent_email: 'paid@example.com',
      kid_first_name: 'Kid',
      offering_type: 'package',
      offering_id: 'package_2_lessons',
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  const paid = await paidRes.json();
  const bypassRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: paid.family_id,
      membership_id: paid.membership_id,
      free_completion: true,
    }),
  );
  assert.equal(bypassRes.status, 422);
});

// ── Scenario 12 & 13: Customer & athlete reuse + duplicate prevention ──────
test('Scenarios 12 & 13: Reuses existing tenant family & athlete without duplicates, and prevents duplicate active recurring memberships', async () => {
  const existingFamId = randomUUID();
  const existingKidId = randomUUID();
  db.families.push({
    id: existingFamId,
    tenant_id: tenant,
    parent_user_id: randomUUID(),
    parent_first_name: 'Existing',
    parent_last_name: 'Parent',
    parent_email: 'existing@example.com',
    parent_phone: '555-1234',
    primary_location_id: locationId,
  });
  db.kids.push({
    id: existingKidId,
    family_id: existingFamId,
    first_name: 'Alex',
    last_name: 'Parent',
    age_group: '12U',
    birthday: null,
    sport_type: 'baseball',
  });

  const { POST: checkEmail } = loadPortalTs('app/api/owner/enroll/check-email/route.ts');
  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');

  // check-email with allow_existing returns existing family + kids
  const checkRes = await checkEmail(
    postJson('https://portal.test/api/owner/enroll/check-email', {
      email: 'EXISTING@example.com',
      allow_existing: true,
    }),
  );
  assert.equal(checkRes.status, 200);
  const checkData = await checkRes.json();
  assert.equal(checkData.available, true);
  assert.equal(checkData.existing_family.id, existingFamId);
  assert.equal(checkData.existing_family.kids.length, 1);

  // Enroll reuses family & kid without creating duplicates
  const e1 = await (
    await enroll(
      postJson('https://portal.test/api/owner/enroll', {
        parent_first_name: 'Existing',
        parent_last_name: 'Parent',
        parent_email: 'existing@example.com',
        kid_first_name: 'Alex',
        kid_last_name: 'Parent',
        offering_type: 'membership',
        offering_id: 'membership_2_lessons',
        reuse_existing_customer: true,
        waiver_id: waiverId,
        signature_image_data: PNG_SIG,
        location_id: locationId,
      }),
    )
  ).json();

  assert.equal(e1.family_id, existingFamId);
  assert.equal(e1.kid_id, existingKidId);
  assert.equal(e1.reused_family, true);
  assert.equal(e1.reused_kid, true);
  assert.equal(db.families.length, 1);
  assert.equal(db.kids.length, 1);
  assert.equal(users.length, 0);

  // Submitting identical pending enrollment again reuses the pending row instead of duplicating
  const e2 = await (
    await enroll(
      postJson('https://portal.test/api/owner/enroll', {
        parent_first_name: 'Existing',
        parent_last_name: 'Parent',
        parent_email: 'existing@example.com',
        kid_first_name: 'Alex',
        kid_last_name: 'Parent',
        offering_type: 'membership',
        offering_id: 'membership_2_lessons',
        reuse_existing_customer: true,
        waiver_id: waiverId,
        signature_image_data: PNG_SIG,
        location_id: locationId,
      }),
    )
  ).json();
  assert.equal(e2.membership_id, e1.membership_id);
  assert.equal(e2.reused_pending, true);
  assert.equal(db.memberships.length, 1);

  // Once active, duplicate recurring membership for same athlete + plan is rejected with 409
  db.memberships[0].status = 'active';
  const dupRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Existing',
      parent_last_name: 'Parent',
      parent_email: 'existing@example.com',
      kid_first_name: 'Alex',
      kid_last_name: 'Parent',
      offering_type: 'membership',
      offering_id: 'membership_2_lessons',
      reuse_existing_customer: true,
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  assert.equal(dupRes.status, 409);
});

// ── Scenario 15 & 16: Intent mismatch guard + payment retry ────────────────
test('Scenarios 15 & 16: Rejects mismatched intent prefix and allows clean payment retry after failed PaymentIntent', async () => {
  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const enrolled = await (
    await enroll(
      postJson('https://portal.test/api/owner/enroll', {
        parent_first_name: 'Retry',
        parent_last_name: 'User',
        parent_email: 'retry@example.com',
        kid_first_name: 'Kid',
        offering_type: 'cage_rental',
        offering_id: 'cage_rental_individual_30',
        waiver_id: waiverId,
        signature_image_data: PNG_SIG,
        location_id: locationId,
      }),
    )
  ).json();

  await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', { membership_id: enrolled.membership_id }),
  );

  // Wrong prefix (seti_ for one-time offering) rejected
  const wrongPrefix = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: 'seti_fake',
      intent_type: 'setup',
    }),
  );
  assert.equal(wrongPrefix.status, 422);

  // Failed PaymentIntent does not activate
  intents[0].status = 'requires_payment_method';
  const failedAttempt = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'payment',
    }),
  );
  assert.equal(failedAttempt.status, 422);
  assert.equal(db.memberships[0].status, 'pending_enrollment');

  // Retrying after payment succeeds activates once and writes one payment_event
  intents[0].status = 'succeeded';
  const retryOk = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'payment',
    }),
  );
  assert.equal(retryOk.status, 200);
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.payment_events.length, 1);
});

// ── Scenario 17: Additive schema pre-migration fallback ────────────────────
test('Scenario 17: Enrollment and payment gracefully fall back when additive columns are not yet pushed', async () => {
  schemaMode = 'pre_migration';
  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const enrollRes = await enroll(
    postJson('https://portal.test/api/owner/enroll', {
      parent_first_name: 'Fallback',
      parent_last_name: 'Parent',
      parent_email: 'fallback@example.com',
      kid_first_name: 'Kid',
      offering_type: 'package',
      offering_id: 'package_presale_deposit_2',
      waiver_id: waiverId,
      signature_image_data: PNG_SIG,
      location_id: locationId,
    }),
  );
  assert.equal(enrollRes.status, 200);
  const enrolled = await enrollRes.json();

  await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', { membership_id: enrolled.membership_id }),
  );
  const attachRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: enrolled.family_id,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'payment',
    }),
  );
  assert.equal(attachRes.status, 200);
  assert.equal(db.memberships[0].status, 'active');
  assert.equal(db.payment_events.length, 1);
});

// ── Scenarios 10, 11, 14, 18, 19, 20: UI Wizard & Accessibility Contract ───
test('Scenarios 10, 11, 14, 18, 19, 20: Five-step kiosk UI preserves state, resets on offering change, handles missing waiver, adapts labels, and meets a11y basics', () => {
  const enrollUi = fs.readFileSync(
    path.join(process.cwd(), 'portal/app/(kiosk)/owner/enroll/EnrollContent.tsx'),
    'utf8',
  );
  const paymentUi = fs.readFileSync(
    path.join(process.cwd(), 'portal/app/(kiosk)/owner/enroll/KioskStripePayment.tsx'),
    'utf8',
  );
  const css = fs.readFileSync(path.join(process.cwd(), 'portal/app/glass-owner.css'), 'utf8');

  // 5-step bar with exact step names
  assert.match(enrollUi, /label:\s*'Select Offering'/);
  assert.match(enrollUi, /label:\s*'Family & Athlete'/);
  assert.match(enrollUi, /label:\s*'Review Selection'/);
  assert.match(enrollUi, /label:\s*'Agreement'/);
  assert.match(enrollUi, /label:\s*'Payment'/);

  // Dependent-field reset on offering change
  assert.match(enrollUi, /handleOfferingTypeChange/);
  assert.match(enrollUi, /offeringId:\s*''/);
  assert.match(enrollUi, /cageRentalType:\s*''/);
  assert.match(enrollUi, /cageDuration:\s*''/);
  assert.match(enrollUi, /campSessionId:\s*''/);

  // Context-aware labels
  assert.match(enrollUi, /Contact \/ Coach/);
  assert.match(enrollUi, /Athlete \/ Team Contact/);
  assert.match(enrollUi, /Primary Contact/);
  assert.match(enrollUi, /Athlete \/ Renter/);

  // Missing waiver alert naming offering type (no unrelated membership contract)
  assert.match(enrollUi, /No active agreement or liability waiver is configured for/);

  // One-time payment UI uses explicit no-recurring-charges copy
  assert.match(paymentUi, /One-time payment — no recurring charges/);

  // WCAG 2.2 AA basics & responsive CSS
  assert.match(enrollUi, /aria-label="Enrollment progress"/);
  assert.match(enrollUi, /aria-current=\{active \? 'step' : undefined\}/);
  assert.match(enrollUi, /role="radiogroup"/);
  assert.match(enrollUi, /role="radio"/);
  assert.match(enrollUi, /aria-checked=\{selected\}/);
  assert.match(css, /\[role="radio"\]:focus-visible/);
  assert.match(css, /@media \(max-width: 767px\)/);
});

// ── Regression: Existing member one-time purchase preserves Stripe customer & saved card ─
test('Regression: Existing member one-time purchase reuses Stripe customer and preserves saved recurring card; cancelled $0.00 cannot be reactivated', async () => {
  const existingFamId = randomUUID();
  const existingKidId = randomUUID();
  db.families.push({
    id: existingFamId,
    tenant_id: tenant,
    parent_user_id: randomUUID(),
    parent_first_name: 'Recurring',
    parent_last_name: 'Member',
    parent_email: 'recurring@example.com',
    parent_phone: '555-9999',
    primary_location_id: locationId,
    stripe_connected_customer_id: 'cus_existing_member',
    card_last4: '1111',
    card_brand: 'mastercard',
    card_exp_month: 8,
    card_exp_year: 2028,
  });
  db.kids.push({
    id: existingKidId,
    family_id: existingFamId,
    first_name: 'Jordan',
    last_name: 'Member',
    age_group: '14U',
    birthday: null,
    sport_type: 'baseball',
  });

  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  const enrolled = await (
    await enroll(
      postJson('https://portal.test/api/owner/enroll', {
        parent_first_name: 'Recurring',
        parent_last_name: 'Member',
        parent_email: 'recurring@example.com',
        kid_first_name: 'Jordan',
        kid_last_name: 'Member',
        offering_type: 'cage_rental',
        offering_id: 'cage_rental_individual_60',
        reuse_existing_customer: true,
        waiver_id: waiverId,
        signature_image_data: PNG_SIG,
        location_id: locationId,
      }),
    )
  ).json();

  await setupIntent(
    postJson('https://portal.test/api/owner/enroll/setup-intent', { membership_id: enrolled.membership_id }),
  );
  const attachRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: existingFamId,
      membership_id: enrolled.membership_id,
      stripe_intent_id: intents[0].id,
      intent_type: 'payment',
    }),
  );
  assert.equal(attachRes.status, 200);

  // Zero duplicate Stripe customers created; existing customer & saved card preserved
  assert.equal(customers.length, 0);
  assert.equal(stripeCalls.filter((c) => c.kind === 'POST /v1/customers').length, 0);
  const fam = db.families.find((f) => f.id === existingFamId);
  assert.equal(fam.stripe_connected_customer_id, 'cus_existing_member');
  assert.equal(fam.card_last4, '1111');
  assert.equal(fam.card_brand, 'mastercard');
  assert.equal(db.payment_events.length, 1);
  assert.equal(db.payment_events[0].revenue_category, 'drop_in');

  // Cancelled $0.00 membership cannot be reactivated by replaying free_completion
  const cancelledId = randomUUID();
  db.memberships.push({
    id: cancelledId,
    tenant_id: tenant,
    family_id: existingFamId,
    kid_id: existingKidId,
    plan_name: 'Complimentary Lesson',
    plan_type: 'otc',
    status: 'cancelled',
    amount_cents: 0,
    offering_type: 'package',
    offering_id: 'package_complimentary_lesson',
    billing_type: 'free',
  });
  const replayRes = await attachPayment(
    postJson('https://portal.test/api/owner/enroll/attach-payment', {
      family_id: existingFamId,
      membership_id: cancelledId,
      free_completion: true,
    }),
  );
  assert.equal(replayRes.status, 409);
  assert.equal(db.memberships.find((m) => m.id === cancelledId).status, 'cancelled');
});

test.after(() => {
  global.fetch = origFetch;
});

// Settings → Membership Plans uses the same tenant catalog as both enrollment endpoints.
async function manage(action, revision, fields = {}) {
  const { saveOffering } = loadPortalTs('app/admin/memberships/plans/offeringActions.ts');
  const form = new FormData();
  for (const [key, value] of Object.entries({action,revision,...fields})) form.set(key, String(value));
  return saveOffering(form);
}
async function visibleCatalog() {
  const { GET } = loadPortalTs('app/api/owner/enroll/catalog/route.ts');
  const res = await GET(new NextRequest('https://portal.test/api/owner/enroll/catalog'));
  assert.equal(res.status, 200);
  return res.json();
}
function submitOffering(id,revision,type='membership') {
  const { POST } = loadPortalTs('app/api/owner/enroll/route.ts');
  return POST(postJson('https://portal.test/api/owner/enroll', {
    parent_first_name:'Test',parent_last_name:'Family',parent_email:'enroll@example.test',kid_first_name:'Sample',
    waiver_id:waiverId,signature_image_data:PNG_SIG,location_id:locationId,
    offering_id:id,offering_type:type,catalog_revision:revision,amount_cents:1,
  }));
}

test('owner edits defaults, admin hides, shows and deletes; existing enrollments and other tenants are preserved',async()=>{
  const initial=await visibleCatalog();
  assert.equal(initial.offerings.length,23);
  const id='membership_2_lessons';
  const fields={id,offeringType:'membership',name:'Starter',price:'217.99',lessons:2,description:'Two lessons',benefits:'One\nTwo',sortOrder:1};
  const {catalog}=await manage('edit',initial.revision,fields);
  assert.equal(catalog.plans.length,23);
  const updated=await visibleCatalog();
  assert.equal(updated.offerings[0].amountCents,21799);
  assert.deepEqual(updated.offerings[0].benefits,['One','Two']);
  assert.match((await manage('delete',initial.revision,{id})).error,/Reload/);
  assert.equal((await submitOffering(id,initial.revision)).status,409);
  assert.equal(db.families.length,0);
  assert.equal((await submitOffering(id,updated.revision)).status,200);
  assert.equal(db.memberships[0].amount_cents,21799);
  assert.equal(db.memberships[0].plan_name,'Starter');
  cookieSession=makeSession(token('admin'));
  const hidden=await manage('hide',updated.revision,{id});
  assert.ok(!(await visibleCatalog()).offerings.some(p=>p.id===id));
  assert.equal((await submitOffering(id,hidden.catalog.revision)).status,422);
  const shown=await manage('show',hidden.catalog.revision,{id});
  assert.ok((await visibleCatalog()).offerings.some(p=>p.id===id));
  const deleted=await manage('delete',shown.catalog.revision,{id});
  assert.equal((await visibleCatalog()).offerings.length,22);
  assert.equal((await submitOffering(id,deleted.catalog.revision)).status,422);
  assert.equal(db.memberships[0].amount_cents,21799);
  assert.equal(db.memberships[0].status,'pending_enrollment');
  cookieSession=makeSession(token('owner',otherTenant));
  assert.deepEqual((await visibleCatalog()).offerings,initial.offerings);
});

test('new individual memberships become selectable and use server-side recurring terms',async()=>{
  const {revision}=await visibleCatalog();
  const {catalog}=await manage('create',revision,{name:'Custom monthly',offeringType:'individual_membership',price:123,lessons:3});
  const list=await visibleCatalog();
  const item=list.offerings.find(p=>p.offeringType==='individual_membership');
  assert.equal(list.offeringTypes.find(t=>t.id===item.offeringType).configured,true);
  assert.equal(item.lessonsPerMonth,3);
  assert.equal((await submitOffering(item.id,catalog.revision,item.offeringType)).status,200);
  assert.equal(db.memberships[0].plan_type,'eft');
  assert.equal(db.memberships[0].amount_cents,12300);
});

test('managed packages assign the selected credits; bad prices and ambiguous rental slots cannot save',async()=>{
  const {revision}=await visibleCatalog();
  const fields={name:'Custom pack',offeringType:'package',price:'72.50',lessons:3};
  for(const invalid of [{price:'-1'},{price:'1.009'},{lessons:0},{lessons:1.2},{price:0,offeringType:'membership'},
    {offeringType:'cage_rental',rentalType:'team',duration:30}]){
    assert.ok((await manage('create',revision,{...fields,...invalid})).error);
  }
  const {catalog}=await manage('create',revision,fields);
  const pack=catalog.plans.find(p=>p.name===fields.name);
  assert.equal((await submitOffering(pack.id,catalog.revision,'package')).status,200);
  assert.equal(db.memberships[0].sessions_remaining,3);
  assert.equal(db.memberships[0].amount_cents,7250);
});

test('unauthorized accounts cannot modify plans and an empty or invalid saved catalog never reverts to defaults',async()=>{
  const {revision}=await visibleCatalog();
  for(const role of ['coach','parent','super_admin']){
    cookieSession=makeSession(token(role));
    assert.ok((await manage('delete',revision,{id:'membership_2_lessons'})).error);
  }
  assert.equal(db.tenant_settings.length,0);
  cookieSession=makeSession();
  await manage('delete',revision,{id:'membership_2_lessons'});
  db.tenant_settings[0].value=JSON.stringify({revision:'empty',plans:[]});
  assert.deepEqual((await visibleCatalog()).offerings,[]);
  db.tenant_settings[0].value='invalid';
  assert.equal((await submitOffering('membership_2_lessons',revision)).status,503);
  assert.equal(db.memberships.length,0);
});
