'use strict';

const test = require('node:test');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');

function load(relPath, mocks = {}, globals = {}) {
  const filename = path.join(ROOT, relPath);
  const source = fs.readFileSync(filename, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const dir = path.dirname(filename);
  function scopedRequire(spec) {
    if (spec in mocks) return mocks[spec];
    if (ownerScope[spec]) return ownerScope[spec];
    if (spec.endsWith('.css')) return {};
    if (spec.startsWith('@/')) {
      const target = spec.slice(2);
      for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const candidate = path.join(ROOT, target + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return load(path.relative(ROOT, candidate), mocks, globals);
        }
      }
    }
    if (spec.startsWith('.')) {
      for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const candidate = path.resolve(dir, spec + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return load(path.relative(ROOT, candidate), mocks, globals);
        }
      }
    }
    return require(spec);
  }

  const sandbox = {
    exports: mod.exports,
    require: scopedRequire,
    module: mod,
    __filename: filename,
    __dirname: dir,
    console,
    process,
    Buffer,
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    fetch: globals.fetch ?? global.fetch,
    setTimeout,
    clearTimeout,
    crypto: global.crypto,
    ...globals,
  };

  vm.runInNewContext(transpiled, sandbox, { filename });
  return mod.exports;
}

const TENANT_ID = '44444444-4444-4444-8444-444444444444';
const FAMILY_ID = '33333333-3333-4333-8333-333333333333';
const KID_ID = '11111111-1111-4111-8111-111111111111';
const SIBLING_ID = '66666666-6666-4666-8666-666666666666';
const MEMBERSHIP_ID = '22222222-2222-4222-8222-222222222222';
const LOCATION_ID = '55555555-5555-4555-8555-555555555555';

const nextMocks = {
  'next/navigation': {
    useRouter: () => ({ push() {}, refresh() {} }),
    notFound: () => { throw new Error('not-found'); },
    redirect: (u) => { throw new Error(`redirect:${u}`); },
  },
  'next/link': {
    __esModule: true,
    default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children),
  },
};

function makeReq(url, method, body, headers = {}) {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
}

// ── Step 1: Active-without-Stripe subscription linking ────────────────────────
test('POST /api/memberships/activate links recurring Stripe billing on active EFT memberships lacking stripe_subscription_id', async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.test';
  try {
    let memRow = {
      id: MEMBERSHIP_ID,
      plan_name: 'Unlimited Monthly',
      plan_type: 'eft',
      status: 'active',
      stripe_subscription_id: null,
      family_id: FAMILY_ID,
      tenant_id: TENANT_ID,
      families: { stripe_connected_customer_id: 'cus_123', primary_location_id: LOCATION_ID },
    };
    const dbUpdates = [];
    const mockDb = {
      from(table) {
        return {
          select() { return this; },
          update(patch) { dbUpdates.push({ table, patch }); return this; },
          eq() { return this; },
          single: async () => ({ data: memRow, error: null }),
          maybeSingle: async () => ({ data: memRow, error: null }),
        };
      },
    };
    const edgeCalls = [];
    const activate = load('app/api/memberships/activate/route.ts', {
      '@/lib/enrollmentAuth': {
        enrollmentAuth: async () => ({
          supabase: mockDb,
          session: { access_token: 'tok_test', user: { id: 'user-1' } },
        }),
      },
      '@/lib/auth': {
        readAppRole: () => 'owner',
        readTenantId: () => TENANT_ID,
      },
      '@/lib/supabase/serviceClient': {
        createServiceClient: () => mockDb,
      },
    }, {
      fetch: async (url, init) => {
        edgeCalls.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({
          subscription_id: 'sub_linked_123',
          next_billing_at: '2027-01-20T00:00:00Z',
          status: 'active',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    });

    // 1. Active EFT without stripe_subscription_id succeeds and passes deterministic idempotency_key
    const res = await activate.POST(makeReq('https://portal.test/api/memberships/activate', 'POST', {
      membership_id: MEMBERSHIP_ID,
      link_only: true,
    }));
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.subscription_id, 'sub_linked_123');
    assert.equal(data.linked_existing_active, true);
    assert.equal(edgeCalls.length, 1);
    assert.equal(edgeCalls[0].body.idempotency_key, `link-subscription-${MEMBERSHIP_ID}`);
    assert.equal(dbUpdates.length, 1);
    assert.equal(dbUpdates[0].patch.stripe_subscription_id, 'sub_linked_123');

    // 2. Active EFT WITH stripe_subscription_id still refuses with 422
    memRow = { ...memRow, stripe_subscription_id: 'sub_existing' };
    const resExisting = await activate.POST(makeReq('https://portal.test/api/memberships/activate', 'POST', {
      membership_id: MEMBERSHIP_ID,
    }));
    assert.equal(resExisting.status, 422);

    // 3. Active OTC still refuses with 422
    memRow = { ...memRow, plan_type: 'otc', stripe_subscription_id: null };
    const resOtc = await activate.POST(makeReq('https://portal.test/api/memberships/activate', 'POST', {
      membership_id: MEMBERSHIP_ID,
    }));
    assert.equal(resOtc.status, 422);

    // 4. Cancelled membership still refuses with 422
    memRow = { ...memRow, plan_type: 'eft', status: 'cancelled', stripe_subscription_id: null };
    const resCancelled = await activate.POST(makeReq('https://portal.test/api/memberships/activate', 'POST', {
      membership_id: MEMBERSHIP_ID,
    }));
    assert.equal(resCancelled.status, 422);
  } finally {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
  }
});

// ── Step 2: Message persistence, tenant verification, and HTML escaping ───────
test('POST /api/owner/members/message verifies tenant recipient, escapes HTML, and persists message_email event', async () => {
  const prevResend = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_test_key';
  try {
    const sentEmails = [];
    const insertedEvents = [];

    const serviceDb = {
      from(table) {
        return {
          select() { return this; },
          insert(row) {
            insertedEvents.push({ table, row });
            return {
              select: () => ({
                single: async () => ({ data: { id: 'evt-1' }, error: null }),
              }),
            };
          },
          eq() { return this; },
          ilike() { return this; },
          limit() { return this; },
          maybeSingle: async () => {
            if (table === 'memberships') {
              return {
                data: {
                  id: MEMBERSHIP_ID,
                  family_id: FAMILY_ID,
                  families: { id: FAMILY_ID, tenant_id: TENANT_ID, parent_email: 'jordan@example.com' },
                },
                error: null,
              };
            }
            return { data: null, error: null };
          },
        };
      },
    };

    const emailTheme = load('lib/emailTheme.ts');
    const route = load('app/api/owner/members/message/route.ts', {
      '@/lib/supabase/server': {
        createClient: async () => ({
          auth: { getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'owner@facility.test' } } } }) },
        }),
      },
      '@/lib/supabase/serviceClient': { createServiceClient: () => serviceDb },
      '@/lib/auth': { readAppRole: () => 'owner', readTenantId: () => TENANT_ID },
      '@/lib/supabase/ownerQueries': { getTenantName: async () => 'Acme <Hitting> & Co' },
      '@/lib/email': {
        buildEmailSender: () => ({ from: 'noreply@facility.test' }),
        resolveEmailBranding: async (_db, opts) => ({
          theme: 'light',
          businessName: opts?.businessNameOverride || 'Clubhouse',
          logoUrl: null,
          locationName: null,
          replyToEmail: null,
        }),
        renderEmailLayout: emailTheme.renderEmailLayout,
        sendResendEmail: async (payload) => { sentEmails.push(payload); return { ok: true }; },
      },
    });

    // Rejects mismatched recipient email
    const badRes = await route.POST(makeReq('https://portal.test/api/owner/members/message', 'POST', {
      parentEmail: 'attacker@evil.test',
      parentName: 'Jordan',
      kidName: 'Alex',
      membershipId: MEMBERSHIP_ID,
      subject: 'Hello',
      message: 'Body',
    }));
    assert.equal(badRes.status, 400);
    assert.equal(sentEmails.length, 0);

    // Sends with escaped HTML and persists to membership_admin_events
    const okRes = await route.POST(makeReq('https://portal.test/api/owner/members/message', 'POST', {
      parentEmail: 'jordan@example.com',
      parentName: 'Jordan <script>alert(1)</script>',
      kidName: 'Alex & "Sam"',
      membershipId: MEMBERSHIP_ID,
      subject: 'Progress update',
      message: 'Line 1 & <b>bold</b>',
    }));
    assert.equal(okRes.status, 200);
    const data = await okRes.json();
    assert.equal(data.ok, true);
    assert.equal(data.messageRecord.id, 'admin:evt-1');
    assert.equal(sentEmails.length, 1);
    assert.doesNotMatch(sentEmails[0].html, /<script>/);
    assert.match(sentEmails[0].html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(sentEmails[0].html, /Alex &amp; &quot;Sam&quot;/);
    assert.match(sentEmails[0].html, /Line 1 &amp; &lt;b&gt;bold&lt;\/b&gt;/);
    assert.equal(insertedEvents.length, 1);
    assert.equal(insertedEvents[0].table, 'membership_admin_events');
    assert.equal(insertedEvents[0].row.event_type, 'message_email');
  } finally {
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
  }
});

// ── Step 3: Re-Evaluation logging route validation and km/h conversion ────────
test('POST /api/owner/players/[id]/reeval validates unit/source and converts km/h to mph', async () => {
  const inserted = [];
  const serviceDb = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: { id: KID_ID }, error: null }),
        insert(row) {
          inserted.push({ table, row });
          return {
            select: () => ({
              single: async () => ({
                data: {
                  id: 'sess-1',
                  started_at: row.started_at,
                  avg_exit_velocity_mph: row.avg_exit_velocity_mph,
                  best_exit_velocity_mph: row.best_exit_velocity_mph,
                  max_distance_ft: row.max_distance_ft,
                  capture_source: row.capture_source,
                },
                error: null,
              }),
            }),
          };
        },
      };
    },
  };

  const reeval = load('app/api/owner/players/[id]/reeval/route.ts', {
    '@/lib/supabase/server': {
      createClient: async () => ({
        auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
      }),
    },
    '@/lib/supabase/serviceClient': { createServiceClient: () => serviceDb },
    '@/lib/auth': { readAppRole: () => 'owner', readTenantId: () => TENANT_ID },
  });

  // Invalid unit -> 422
  const badUnit = await reeval.POST(
    makeReq('https://portal.test/api/owner/players/x/reeval', 'POST', {
      recorded_on: '2026-12-19',
      average_ev: 65,
      peak_ev: 72,
      unit: 'knots',
    }),
    { params: Promise.resolve({ id: KID_ID }) },
  );
  assert.equal(badUnit.status, 422);

  // Valid km/h -> converts to mph and stores
  const okRes = await reeval.POST(
    makeReq('https://portal.test/api/owner/players/x/reeval', 'POST', {
      recorded_on: '2026-12-19',
      average_ev: 100,
      peak_ev: 120,
      unit: 'km/h',
      source: 'manual',
    }),
    { params: Promise.resolve({ id: KID_ID }) },
  );
  assert.equal(okRes.status, 200);
  const body = await okRes.json();
  assert.equal(body.ok, true);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].row.avg_exit_velocity_mph, 62.1);
  assert.equal(inserted[0].row.best_exit_velocity_mph, 74.6);
});

// ── Step 5: Athlete name editing (atomic validation before writes) & siblings ─
test('PATCH /api/owner/memberships/[id]/update validates all inputs before writing and updates athlete first/last name', async () => {
  const writes = [];
  const serviceDb = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({
          data: {
            id: MEMBERSHIP_ID,
            family_id: FAMILY_ID,
            kid_id: KID_ID,
            plan_name: 'Unlimited Monthly',
            families: { id: FAMILY_ID, parent_email: 'jordan@example.com', parent_user_id: null },
          },
          error: null,
        }),
        update(patch) {
          writes.push({ table, patch });
          return {
            eq() { return this; },
            then(resolve) { resolve({ error: null }); },
          };
        },
      };
    },
  };

  const updateRoute = load('app/api/owner/memberships/[id]/update/route.ts', {
    '@/lib/supabase/server': {
      createClient: async () => ({
        auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
      }),
    },
    '@/lib/supabase/serviceClient': { createServiceClient: () => serviceDb },
    '@/lib/auth': { readAppRole: () => 'owner', readTenantId: () => TENANT_ID },
    '@/lib/memberEmailValidation': {
      checkMemberEmailAvailability: async ({ email }) => ({ available: true, normalized: String(email).toLowerCase() }),
    },
  });

  // Invalid kid_first_name -> 422 and ZERO writes (families must not be updated either)
  const badRes = await updateRoute.PATCH(
    makeReq('https://portal.test/api/owner/memberships/x/update', 'PATCH', {
      parent_first_name: 'Jordan',
      kid_first_name: '   ',
    }),
    { params: Promise.resolve({ id: MEMBERSHIP_ID }) },
  );
  assert.equal(badRes.status, 422);
  assert.equal(writes.length, 0);

  // Valid update -> updates families and kids.first_name / last_name
  const okRes = await updateRoute.PATCH(
    makeReq('https://portal.test/api/owner/memberships/x/update', 'PATCH', {
      kid_first_name: 'Alexander',
      kid_last_name: 'Rivera-Smith',
      parent_first_name: 'Jordan',
      parent_last_name: 'Rivera',
    }),
    { params: Promise.resolve({ id: MEMBERSHIP_ID }) },
  );
  assert.equal(okRes.status, 200);
  const kidWrite = writes.find(w => w.table === 'kids');
  assert.ok(kidWrite);
  assert.equal(kidWrite.patch.first_name, 'Alexander');
  assert.equal(kidWrite.patch.last_name, 'Rivera-Smith');
});

test('Contact card renders clickable sibling profile links on both MemberDetailContent and ZeroMembershipPlayerView', () => {
  const { MemberDetailContent, ZeroMembershipPlayerView } = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);

  const memberHtml = renderToStaticMarkup(React.createElement(MemberDetailContent, {
    member: {
      id: MEMBERSHIP_ID,
      kidId: KID_ID,
      kidFirstName: 'Alex',
      kidLastName: 'Rivera',
      familyId: FAMILY_ID,
      name: 'Alex Rivera',
      age: '12U',
      parent: 'Jordan Rivera',
      parentFirstName: 'Jordan',
      parentLastName: 'Rivera',
      parentEmail: 'jordan@example.com',
      parentPhone: '555-0100',
      siblings: [{ kidId: SIBLING_ID, name: 'Maya Rivera', ageGroup: '10U' }],
      program: 'Unlimited Monthly',
      planType: 'eft',
      status: 'active',
      engagementScore: 80,
      churnRisk: 'low',
      lastSession: '2d ago',
      nextCharge: 'Jan 1',
      mrr: 199,
      lifetime: 597,
      joinedDate: 'Jan 2026',
      cardLast4: '4242',
      cardBrand: 'visa',
      cardExpMonth: 12,
      cardExpYear: 2028,
      bookingCount: 5,
      hittraxSessionCount: 0,
      pointsBalance: 100,
      timeline: [],
      recentPayments: [],
      stripeSubscriptionId: 'sub_123',
      subscriptionStatus: 'active',
      nextBillingAt: '2027-01-01T00:00:00Z',
      cancelAt: null,
      pauseStart: null,
      pauseEnd: null,
      pausedAt: null,
      sessionsRemaining: null,
      sessionsTotal: null,
      weeklySessionsUsed: null,
      weeklyTotal: null,
      weeklyPeriodStart: null,
      billingAnchorDay: 1,
      scheduledCharges: [],
      reviewAsked: false,
      reviewLeft: false,
      referralAsked: false,
      referralGiven: false,
      adminEvents: [],
      exitInterviewRequested: false,
      waiverAuthorized: false,
      birthday: null,
      sportType: null,
      measurements: [],
      measurementCount: 0,
      daysSinceLastMeasurement: null,
      lastActive: 'Today',
    },
    bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
  }));

  assert.match(memberHtml, /Siblings/);
  assert.match(memberHtml, new RegExp(`href="/owner/players/${SIBLING_ID}"`));
  assert.match(memberHtml, />Maya Rivera</);

  const zeroHtml = renderToStaticMarkup(React.createElement(ZeroMembershipPlayerView, {
    kidId: KID_ID,
    familyId: FAMILY_ID,
    kidFirstName: 'Alex',
    kidLastName: 'Rivera',
    playerName: 'Alex Rivera',
    siblings: [{ kidId: SIBLING_ID, name: 'Maya Rivera', ageGroup: '10U' }],
    ageGroup: '12U',
    birthday: null,
    sportType: null,
    competitionLevel: null,
    parentFirstName: 'Jordan',
    parentLastName: 'Rivera',
    parentEmail: 'jordan@example.com',
    parentPhone: null,
  }));

  assert.match(zeroHtml, /Siblings/);
  assert.match(zeroHtml, new RegExp(`href="/owner/players/${SIBLING_ID}"`));
  assert.match(zeroHtml, />Maya Rivera</);
});

// ── Step 6: Strict validation on quick-mutation API routes ────────────────────
test('Quick-mutation API routes enforce strict UUID, enum, and boolean validation', async () => {
  const ownerAccessMock = {
    '@/lib/ownerAccess': {
      requireOwnerContext: async () => ({ tenantId: TENANT_ID, user: { id: 'u1', email: 'owner@test.com' } }),
    },
    '@/lib/supabase/serviceClient': {
      createServiceClient: () => ({
        from() {
          return {
            select() { return this; },
            update() { return this; },
            eq() { return this; },
            maybeSingle: async () => ({ data: null, error: null }),
          };
        },
      }),
    },
  };

  const engagement = load('app/api/owner/engagement-tracking/route.ts', ownerAccessMock);
  const exitInterview = load('app/api/owner/members/exit-interview/route.ts', ownerAccessMock);
  const compLevel = load('app/api/owner/members/competition-level/route.ts', ownerAccessMock);

  // engagement-tracking: rejects invalid type, mismatched field, non-boolean value, invalid UUID
  assert.equal((await engagement.POST(makeReq('https://t/e', 'POST', { kidId: 'not-a-uuid', type: 'review', field: 'asked', value: true }))).status, 400);
  assert.equal((await engagement.POST(makeReq('https://t/e', 'POST', { kidId: KID_ID, type: 'bogus', field: 'asked', value: true }))).status, 400);
  assert.equal((await engagement.POST(makeReq('https://t/e', 'POST', { kidId: KID_ID, type: 'review', field: 'given', value: true }))).status, 400);
  assert.equal((await engagement.POST(makeReq('https://t/e', 'POST', { kidId: KID_ID, type: 'referral', field: 'left', value: true }))).status, 400);
  assert.equal((await engagement.POST(makeReq('https://t/e', 'POST', { kidId: KID_ID, type: 'review', field: 'asked', value: 'yes' }))).status, 400);

  // exit-interview: rejects invalid UUID, invalid field, non-boolean value, and returns 404 when not found
  assert.equal((await exitInterview.POST(makeReq('https://t/x', 'POST', { membershipId: 'bad', field: 'waiver_authorized', value: true }))).status, 400);
  assert.equal((await exitInterview.POST(makeReq('https://t/x', 'POST', { membershipId: MEMBERSHIP_ID, field: 'other', value: true }))).status, 400);
  assert.equal((await exitInterview.POST(makeReq('https://t/x', 'POST', { membershipId: MEMBERSHIP_ID, field: 'waiver_authorized', value: 1 }))).status, 400);
  assert.equal((await exitInterview.POST(makeReq('https://t/x', 'POST', { membershipId: MEMBERSHIP_ID, field: 'waiver_authorized', value: true }))).status, 404);

  // competition-level: rejects invalid UUID and invalid enum
  assert.equal((await compLevel.POST(makeReq('https://t/c', 'POST', { kidId: 'bad', level: 'Rec' }))).status, 400);
  assert.equal((await compLevel.POST(makeReq('https://t/c', 'POST', { kidId: KID_ID, level: 'Pro' }))).status, 400);
});
