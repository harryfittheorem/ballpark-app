// Shared owner figures: one cancelled rule, one at-risk rule, MRR vs collected
// revenue, dated revenue months, the per-location Stripe banner and the
// delegated session reuse behind the intermittent report_retention failure.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
function load(file, mocks = {}) {
  const filename = path.join(root, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      if (id.startsWith('@/')) return load(id.slice(2) + '.ts', mocks);
      if (id.startsWith('.')) return load(path.relative(root, path.resolve(path.dirname(filename), id)) + '.ts', mocks);
      return require(id);
    }, mod, mod.exports);
  return mod.exports;
}

/**
 * Minimal PostgREST-style fake: supports the filters these queries use.
 * Embedded `!inner` joins are modelled by `_kid` / `_family` presence flags.
 */
function fakeSupabase(tables) {
  return {
    from(table) {
      let rows = [...(tables[table] ?? [])];
      let selectText = '';
      let range = null;
      const builder = {
        select(text) { selectText = text ?? ''; return builder; },
        eq(col, value) { if (!col.includes('.')) rows = rows.filter(r => r[col] === value); return builder; },
        neq(col, value) { rows = rows.filter(r => r[col] !== value); return builder; },
        in(col, values) { rows = rows.filter(r => values.includes(r[col])); return builder; },
        gte(col, value) { rows = rows.filter(r => r[col] != null && r[col] >= value); return builder; },
        gt(col, value) { rows = rows.filter(r => r[col] != null && r[col] > value); return builder; },
        lte(col, value) { rows = rows.filter(r => r[col] != null && r[col] <= value); return builder; },
        lt(col, value) { rows = rows.filter(r => r[col] != null && r[col] < value); return builder; },
        not() { return builder; },
        order() { return builder; },
        limit() { return builder; },
        range(from, to) { range = [from, to]; return builder; },
        then(resolve, reject) {
          let out = rows;
          if (selectText.includes('kids!inner')) out = out.filter(r => r._kid !== false);
          if (selectText.includes('families!inner')) out = out.filter(r => r._family !== false);
          if (range) out = out.slice(range[0], range[1] + 1);
          return Promise.resolve({ data: out, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

const q = load('lib/supabase/ownerQueries.ts');
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

test('one at-risk rule: active or paused only; never cancelled or pending', () => {
  const base = { hasRecentSession: false, hasRecentFailedPayment: false };
  assert.equal(q.isAtRiskMembership({ ...base, status: 'active' }), true);
  assert.equal(q.isAtRiskMembership({ ...base, status: 'paused' }), true);
  assert.equal(q.isAtRiskMembership({ ...base, status: 'cancelled' }), false);
  assert.equal(q.isAtRiskMembership({ ...base, status: 'pending_enrollment' }), false);
  assert.equal(q.isAtRiskMembership({ status: 'active', hasRecentSession: true, hasRecentFailedPayment: false }), false);
  assert.equal(q.isAtRiskMembership({ status: 'active', hasRecentSession: true, hasRecentFailedPayment: true }), true);
  assert.equal(q.isAtRiskMembership({ status: 'cancelled', hasRecentSession: false, hasRecentFailedPayment: true }), false);
});

test('at-risk grace: a new plan with no sessions waits 21 days; long inactivity and failed payments flag', () => {
  const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
  const none = { status: 'active', hasRecentSession: false, hasRecentFailedPayment: false };
  assert.equal(q.isAtRiskMembership({ ...none, startedAt: daysAgo(3) }), false);
  assert.equal(q.isAtRiskMembership({ ...none, startedAt: daysAgo(20) }), false);
  assert.equal(q.isAtRiskMembership({ ...none, startedAt: daysAgo(22) }), true);
  assert.equal(q.isAtRiskMembership({ ...none, startedAt: daysAgo(200) }), true);
  assert.equal(q.isAtRiskMembership({ ...none, hasRecentFailedPayment: true, startedAt: daysAgo(1) }), true);
});

test('at-risk signals use the 21-day session and 30-day failed-payment windows', async () => {
  const supabase = fakeSupabase({
    bookings: [
      { tenant_id: 't1', kid_id: 'k-recent', status: 'completed', scheduled_start: iso(5) },
      { tenant_id: 't1', kid_id: 'k-old', status: 'completed', scheduled_start: iso(30) },
      { tenant_id: 't1', kid_id: 'k-future', status: 'completed', scheduled_start: iso(-2) },
    ],
    payment_events: [
      { tenant_id: 't1', membership_id: 'm-failed', status: 'failed', created_at: iso(10) },
      { tenant_id: 't1', membership_id: 'm-old-failed', status: 'failed', created_at: iso(45) },
    ],
  });
  const signals = await q.loadAtRiskSignals(supabase, 't1');
  assert.equal(signals.error, false);
  assert.deepEqual([...signals.recentSessionKids], ['k-recent']);
  assert.deepEqual([...signals.failedMembershipIds], ['m-failed']);
});

test('LTV cancelled count uses the cancellations-list rule, even without end dates', async () => {
  const supabase = fakeSupabase({
    memberships: [
      { id: 'a1', tenant_id: 't1', status: 'active', amount_cents: 20000 },
      // Matches the acceptance run: two cancelled rows, neither with cancel_effective_at.
      { id: 'c1', tenant_id: 't1', status: 'cancelled', started_at: iso(200), cancel_effective_at: null, cancelled_at: iso(20) },
      { id: 'c2', tenant_id: 't1', status: 'cancelled', started_at: null, cancel_effective_at: null, cancelled_at: iso(10) },
      // A row whose athlete was removed is not on the cancellations list either.
      { id: 'c3', tenant_id: 't1', status: 'cancelled', started_at: iso(100), cancel_effective_at: iso(5), cancelled_at: iso(5), _kid: false },
    ],
    payment_events: [],
  });
  const ltv = await q.getLTVData(supabase, 't1');
  assert.equal(ltv.cancelledMemberCount, 2);
  assert.equal(ltv.cancelledMemberCountScope, 'all-time');
  // c1 has a start and a cancelled_at date, so it feeds the tenure average; c2 does not.
  assert.equal(ltv.tenureSampleCount, 1);
  assert.equal(q.CANCELLED_MEMBERSHIP_STATUS, 'cancelled');
});

test('LTV throws instead of reporting unavailable data as zero', async () => {
  const failing = { from() { const b = { select: () => b, eq: () => b, order: () => b, range: () => b, then: (r) => Promise.resolve({ data: null, error: { message: 'timeout' } }).then(r) }; return b; } };
  await assert.rejects(() => q.getLTVData(failing, 't1'), /unavailable/);
});

test('OTC plans report collected revenue separately and carry no MRR', async () => {
  const supabase = fakeSupabase({
    memberships: [
      { id: 'cage', tenant_id: 't1', status: 'active', plan_name: 'Cage Rental', plan_type: 'otc', amount_cents: 4500 },
      { id: 'cage-old', tenant_id: 't1', status: 'expired', plan_name: 'Cage Rental', plan_type: 'otc', amount_cents: 4500 },
      { id: 'u1', tenant_id: 't1', status: 'active', plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 28000 },
    ],
    payment_events: [
      { tenant_id: 't1', membership_id: 'cage', status: 'paid', amount_cents: 90000 },
      { tenant_id: 't1', membership_id: 'cage-old', status: 'paid', amount_cents: 81000 },
      { tenant_id: 't1', membership_id: 'u1', status: 'paid', amount_cents: 28000 },
    ],
  });
  const packages = await q.getMembershipPackages(supabase, 't1');
  const cage = packages.find(p => p.name === 'Cage Rental');
  assert.ok(cage, JSON.stringify(packages));
  assert.equal(cage.activeCount, 1);
  assert.equal(cage.mrr, 0);
  assert.equal(cage.collected, 1710);
  const unlimited = packages.find(p => p.name === 'Unlimited');
  assert.equal(unlimited.mrr, 280);
  assert.equal(unlimited.collected, 280);
});

test('monthly revenue rows carry their year and a YYYY-MM key', async () => {
  const supabase = fakeSupabase({
    payment_events: [
      { tenant_id: 't1', status: 'paid', amount_cents: 1000, created_at: iso(1), memberships: { plan_type: 'eft' } },
      { tenant_id: 't1', status: 'paid', amount_cents: 500, created_at: iso(40), memberships: null },
    ],
  });
  const months = await q.getMonthlyRevenue(supabase, 't1');
  assert.ok(months.length >= 1);
  for (const m of months) {
    assert.match(m.key, /^\d{4}-\d{2}$/);
    assert.equal(m.key.slice(0, 4), String(m.year));
    assert.equal(m.label, `${m.month} ${m.year}`);
  }
  const keys = months.map(m => m.key);
  assert.deepEqual(keys, [...keys].sort());
});

test('failed-payment figures name their window', () => {
  const source = fs.readFileSync(path.join(root, 'lib/supabase/ownerQueries.ts'), 'utf8');
  assert.match(source, /failedPaymentsWindow: `last \$\{FAILED_PAYMENT_WINDOW_DAYS\} days`/);
  assert.match(source, /countsScope: `recurring EFT attempts, last \$\{FAILED_PAYMENT_WINDOW_DAYS\} days`/);
  const assistant = fs.readFileSync(path.join(root, 'lib/assistant/tools.ts'), 'utf8');
  assert.match(assistant, /failedAttemptsWindow: 'all-time'/);
  const dashboard = fs.readFileSync(path.join(root, 'app/owner/DashboardContent.tsx'), 'utf8');
  assert.match(dashboard, /Failed Payments · 30d/);
});

test('getBillingData scopes autoCollectAttempts, paidCount, and failedCount to 30-day recurring EFT attempts while keeping recentTransactions intact', async () => {
  const eftMem = {
    id: 'mem-eft',
    kid_id: 'kid-1',
    tenant_id: 't1',
    plan_name: 'Unlimited Monthly',
    plan_type: 'eft',
    kids: { first_name: 'Lucas', last_name: 'EFT', families: { card_brand: 'visa', card_last4: '4242', parent_email: 'p@example.com' } },
  };
  const otcMem = {
    id: 'mem-otc',
    kid_id: 'kid-2',
    tenant_id: 't1',
    plan_name: '8-Pack Lessons',
    plan_type: 'otc',
    kids: { first_name: 'Owen', last_name: 'OTC', families: { card_brand: 'visa', card_last4: '1111', parent_email: 'o@example.com' } },
  };
  const supabase = fakeSupabase({
    memberships: [
      { id: 'mem-eft', tenant_id: 't1', status: 'active', plan_name: 'Unlimited Monthly', plan_type: 'eft', amount_cents: 28000, kid_id: 'kid-1', billing_anchor_day: 1 },
      { id: 'mem-otc', tenant_id: 't1', status: 'active', plan_name: '8-Pack Lessons', plan_type: 'otc', amount_cents: 32000, kid_id: 'kid-2', billing_anchor_day: null },
    ],
    payment_events: [
      // Included: recurring EFT within 30 days (paid + failed)
      { id: 'pe-eft-paid', tenant_id: 't1', membership_id: 'mem-eft', status: 'paid', amount_cents: 28000, payment_method: 'card', created_at: iso(3), revenue_category: 'membership', memberships: eftMem },
      { id: 'pe-eft-failed', tenant_id: 't1', membership_id: 'mem-eft', status: 'failed', amount_cents: 28000, payment_method: 'card', created_at: iso(5), revenue_category: 'membership', memberships: eftMem },
      // Excluded: recurring EFT older than 30 days
      { id: 'pe-eft-old', tenant_id: 't1', membership_id: 'mem-eft', status: 'failed', amount_cents: 28000, payment_method: 'card', created_at: iso(45), revenue_category: 'membership', memberships: eftMem },
      // Excluded: OTC membership within 30 days
      { id: 'pe-otc-paid', tenant_id: 't1', membership_id: 'mem-otc', status: 'paid', amount_cents: 32000, payment_method: 'card', created_at: iso(2), revenue_category: 'membership', memberships: otcMem },
      // Excluded: retail POS sale within 30 days
      { id: 'pe-retail-paid', tenant_id: 't1', membership_id: null, pos_order_id: 'pos-1', status: 'paid', amount_cents: 2500, payment_method: 'card', created_at: iso(1), revenue_category: 'retail', description: 'IH T-Shirt', memberships: null },
      // Excluded: refunded recurring EFT within 30 days
      { id: 'pe-eft-refunded', tenant_id: 't1', membership_id: 'mem-eft', status: 'refunded', amount_cents: 28000, payment_method: 'card', created_at: iso(4), revenue_category: 'membership', memberships: eftMem },
    ],
    payment_adjustments: [],
    bookings: [],
    locations: [],
  });

  const data = await q.getBillingData(supabase, 't1');
  assert.equal(data.countsScope, 'recurring EFT attempts, last 30 days');
  assert.equal(data.paidCount, 1);
  assert.equal(data.failedCount, 1);
  assert.deepEqual(
    data.autoCollectAttempts.map(tx => tx.id).sort(),
    ['pe-eft-failed', 'pe-eft-paid'],
  );
  // Transaction History retains all payment events (EFT, OTC, retail, old, refunded)
  assert.equal(data.recentTransactions.length, 6);
});

test('owner overview, follow-up list and dashboard share the at-risk flag', () => {
  const source = fs.readFileSync(path.join(root, 'lib/supabase/ownerQueries.ts'), 'utf8');
  const atRiskFn = source.slice(source.indexOf('export async function getAtRiskMembers'), source.indexOf('// ─── Missing in Action'));
  assert.match(atRiskFn, /m\.atRisk === true/);
  const kpi = source.slice(source.indexOf('export async function getOwnerKPIs'), source.indexOf('export async function getOwnerKPIs') + 6000);
  assert.match(kpi, /isAtRiskMembership\(/);
  for (const file of ['app/owner/DashboardContent.tsx', 'app/owner/at-risk/AtRiskContent.tsx']) {
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /m\.atRisk === true/, file);
  }
});

test('report_retention reads cancellations with the same client as the Cancellations page', () => {
  const tools = fs.readFileSync(path.join(root, 'lib/agent/tools.ts'), 'utf8');
  assert.match(tools, /getCancelledMemberships\(client, tenant,/);
  assert.doesNotMatch(tools, /getCancelledMemberships\(d\.ctx\.userClient/);
});

test('Stripe banner reports every location instead of the first by name', () => {
  const { buildStripeBanner } = load('lib/stripeLocationBanner.ts');
  const locations = [
    { id: 'l-dallas', name: 'Dallas N.', stripe_onboarding_status: 'restricted' },
    { id: 'l-frisco', name: 'Frisco Academy', stripe_onboarding_status: 'connected' },
  ];
  const banner = buildStripeBanner(locations, 'l-frisco');
  assert.deepEqual(banner.connected, ['Frisco Academy']);
  assert.deepEqual(banner.notReady, [{ name: 'Dallas N.', status: 'restricted' }]);
  assert.deepEqual(banner.selected, { name: 'Frisco Academy', connected: true });
  assert.match(banner.title, /enabled at Frisco Academy but not at Dallas N\./);
  assert.doesNotMatch(banner.title, /not yet enabled\.$/);
  assert.equal(buildStripeBanner([locations[1]], null), null);
  assert.equal(buildStripeBanner([], null), null);
  assert.match(buildStripeBanner([locations[0]], null).title, /not yet enabled at Dallas N\./);
  const page = fs.readFileSync(path.join(root, 'app/owner/page.tsx'), 'utf8');
  assert.match(page, /getLocationsStripeStatus/);
  assert.doesNotMatch(page, /getLocationStripeStatus\(/);
});

test('parallel agent requests share one delegated session and do not sign it out mid-flight', async () => {
  let mints = 0;
  let signOuts = 0;
  const admin = {
    auth: {
      admin: {
        getUserById: async (id) => ({ data: { user: { id, email: 'owner@example.test' } }, error: null }),
        generateLink: async () => { mints++; await new Promise(r => setTimeout(r, 5)); return { data: { properties: { hashed_token: `h${mints}` } }, error: null }; },
        signOut: async () => { signOuts++; },
      },
    },
  };
  const mocks = {
    '@/lib/supabase/serviceClient': { createServiceClient: () => admin },
    '@supabase/supabase-js': {
      createClient: () => ({ auth: { verifyOtp: async ({ token_hash }) => ({ data: { session: { access_token: `at-${token_hash}`, refresh_token: 'rt', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1' } } }, error: null }) } }),
    },
    '@supabase/ssr': { createServerClient: () => ({ auth: { setSession: async () => ({ error: null }) } }) },
  };
  const delegated = load('lib/agent/delegatedSession.ts', mocks);
  const results = await Promise.all([1, 2, 3, 4].map(() => delegated.delegatedStoreFor('grant-1', 'u1')));
  assert.equal(mints, 1);
  assert.ok(results.every(r => r.accessToken === results[0].accessToken));
  assert.equal(signOuts, 0);
  await delegated.forgetDelegatedSession('grant-1');
});

test('an unexpected auth failure becomes a 503 delegation error, not an HTTP 500', async () => {
  const admin = { auth: { admin: { getUserById: async () => { throw new Error('socket hang up'); }, signOut: async () => {} } } };
  const delegated = load('lib/agent/delegatedSession.ts', {
    '@/lib/supabase/serviceClient': { createServiceClient: () => admin },
    '@supabase/supabase-js': { createClient: () => ({}) },
    '@supabase/ssr': { createServerClient: () => ({}) },
  });
  await assert.rejects(() => delegated.delegatedStoreFor('grant-2', 'u1'), (error) => error instanceof delegated.DelegationError && error.status === 503);
});

test('at-risk MRR counts active at-risk members (status at-risk) and excludes paused ones', async () => {
  const supabase = fakeSupabase({
    memberships: [
      { id: 'm-active', tenant_id: 't1', kid_id: 'k1', family_id: 'f1', status: 'active', plan_type: 'eft', plan_name: 'Unlimited', amount_cents: 28000, started_at: iso(100), kids: { first_name: 'A' }, families: { parent_first_name: 'P' } },
      { id: 'm-paused', tenant_id: 't1', kid_id: 'k2', family_id: 'f2', status: 'paused', plan_type: 'eft', plan_name: 'Unlimited', amount_cents: 28000, started_at: iso(100), kids: { first_name: 'B' }, families: { parent_first_name: 'Q' } },
      { id: 'm-cancel', tenant_id: 't1', kid_id: 'k3', family_id: 'f3', status: 'cancelled', plan_type: 'eft', plan_name: 'Unlimited', amount_cents: 28000, started_at: iso(100), kids: { first_name: 'C' }, families: { parent_first_name: 'R' } },
    ],
    bookings: [], payment_events: [], coaching_measurements: [], kid_review_tracking: [],
  });
  const members = await q.getOwnerMembers(supabase, 't1');
  const atRisk = members.filter(m => m.atRisk === true);
  assert.deepEqual(atRisk.map(m => m.id).sort(), ['m-active', 'm-paused']);
  assert.equal(atRisk.find(m => m.id === 'm-active').status, 'at-risk');
  // Same reduction the dashboard and At-Risk page use.
  assert.equal(atRisk.reduce((s, m) => s + m.mrr, 0), 280);
  for (const file of ['app/owner/DashboardContent.tsx', 'app/owner/at-risk/AtRiskContent.tsx']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /atRisk\.filter\(m => m\.status === 'active'\)/, file);
  }
});

test('overview MRR is recurring only, matching the package breakdown', () => {
  const source = fs.readFileSync(path.join(root, 'lib/supabase/ownerQueries.ts'), 'utf8');
  assert.match(source, /active\.filter\(m => m\.plan_type !== 'otc'\)/);
});

test('overview and retention count distinct active athletes on one snapshot, even beyond a page',async()=>{
  const memberships=Array.from({length:1002},(_,i)=>({id:String(i),tenant_id:'t1',kid_id:String(i%1001),status:'active',amount_cents:100}));
  memberships.push({tenant_id:'t1',kid_id:'paused',status:'paused'},{tenant_id:'t2',kid_id:'elsewhere',status:'active'});
  const db=fakeSupabase({memberships});
  const [overview,ltv]=await Promise.all([q.getOwnerKPIs(db,'t1',true),q.getLTVData(db,'t1')]);
  assert.equal(overview.activeMembers,1001);assert.equal(ltv.activeMemberCount,overview.activeMembers);
});

test('POS revenue uses linked order snapshots without a membership join',async()=>{
  const db=fakeSupabase({payment_events:[{id:'tx',tenant_id:'t1',created_at:'2026-12-17T12:00:00Z',amount_cents:100,status:'paid',pos_order_id:'order',revenue_category:'misc',pos_orders:{tenant_id:'t1',customer_email:'demo@example.test',card_brand:'visa',card_last4:'4242',pos_order_items:[{category:'other'}]}}]});
  const [tx]=await q.getRevenueTransactions(db,'t1','2026-12-17','2026-12-17');
  assert.deepEqual([tx.parentEmail,tx.cardBrand,tx.cardLast4,tx.planType],['demo@example.test','visa','4242','OTHER']);
});
