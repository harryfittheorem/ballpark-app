const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { renderToStaticMarkup } = require('react-dom/server');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');

function load(file, mocks = {}) {
  const filename = path.join(root, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  function scopedRequire(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.startsWith('@/') || id.startsWith('.')) {
      const target = id.startsWith('@/')
        ? path.join(root, id.slice(2))
        : path.resolve(path.dirname(filename), id);
      const found = [target, `${target}.ts`, `${target}.tsx`, path.join(target, 'index.ts')].find(
        f => fs.existsSync(f) && fs.statSync(f).isFile(),
      );
      if (found) return load(path.relative(root, found), mocks);
    }
    return require(id);
  }
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    scopedRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}

const link = {
  __esModule: true,
  default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children),
};

const uiMocks = {
  'next/navigation': { useRouter: () => ({}), useSearchParams: () => new URLSearchParams() },
  'next/link': link,
  '../../schedule/NewBookingForm': { NewBookingForm: () => null },
};

async function withDom(fn) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/owner/members',
  });
  const keys = [
    'window', 'document', 'HTMLElement', 'HTMLButtonElement', 'Node', 'Event',
    'MouseEvent', 'KeyboardEvent', 'MutationObserver', 'getComputedStyle', 'ResizeObserver',
  ];
  const prior = {};
  for (const k of keys) prior[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const prevActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT;

  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: dom.window.HTMLElement, configurable: true });
  Object.defineProperty(globalThis, 'HTMLButtonElement', { value: dom.window.HTMLButtonElement, configurable: true });
  Object.defineProperty(globalThis, 'Node', { value: dom.window.Node, configurable: true });
  Object.defineProperty(globalThis, 'Event', { value: dom.window.Event, configurable: true });
  Object.defineProperty(globalThis, 'MouseEvent', { value: dom.window.MouseEvent, configurable: true });
  Object.defineProperty(globalThis, 'KeyboardEvent', { value: dom.window.KeyboardEvent, configurable: true });
  Object.defineProperty(globalThis, 'MutationObserver', { value: dom.window.MutationObserver, configurable: true });
  Object.defineProperty(globalThis, 'getComputedStyle', { value: dom.window.getComputedStyle.bind(dom.window), configurable: true });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: class { observe() {} disconnect() {} },
    configurable: true,
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root');
  const clientRoot = createRoot(container);
  try {
    await fn({ dom, container, clientRoot });
  } finally {
    await act(async () => clientRoot.unmount());
    dom.window.close();
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    for (const [k, desc] of Object.entries(prior)) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }
}

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const daysAgoIso = (d) => new Date(NOW - d * 86_400_000).toISOString();

const tenantId = '55555555-5555-4555-8555-555555555555';
const kidA = '11111111-1111-4111-8111-111111111111';
const memA = '22222222-2222-4222-8222-222222222221';
const famA = '33333333-3333-4333-8333-333333333331';

function makeMember(overrides = {}) {
  return {
    id: memA,
    kidId: kidA,
    familyId: famA,
    parentFirstName: 'Test',
    parentLastName: 'Parent',
    name: 'Test Athlete',
    age: '12U',
    parent: 'Test Parent',
    parentEmail: 'parent@example.com',
    parentPhone: null,
    program: 'Unlimited Monthly',
    planType: 'eft',
    status: 'active',
    engagementScore: 90,
    churnRisk: 'low',
    lastSession: '1d ago',
    lastActive: '1d ago',
    nextCharge: 'Jan 1',
    mrr: 250,
    lifetime: 1000,
    joinedDate: 'Jan 2025',
    cardLast4: '4242',
    cardBrand: 'Visa',
    cardExpMonth: 12,
    cardExpYear: 2029,
    competitionLevel: null,
    sportType: null,
    measurements: [],
    measurementCount: 0,
    recentPayments: [],
    adminEvents: [],
    timeline: [],
    scheduledCharges: [],
    subscriptionStatus: 'active',
    bookingCount: 1,
    hittraxSessionCount: 0,
    pointsBalance: 0,
    ...overrides,
  };
}

test('evaluateMemberRisk handles missing sessions, missing re-evaluation, failed payment decline code, paused + high risk, and pending enrollment', () => {
  const { evaluateMemberRisk } = load('lib/owner/riskDetails.ts');

  // 1. No sessions yet & no re-evaluation recorded (must never emit 9999 days)
  const noHistory = evaluateMemberRisk({
    rawStatus: 'active',
    lastSessionAt: null,
    hasFailedPayment: false,
    lastReevalDate: null,
    reviewLeft: true,
    lastActiveAt: daysAgoIso(2),
    now: NOW,
  });
  assert.equal(noHistory.churnRisk, 'high');
  assert.equal(noHistory.memberStatus, 'at-risk');
  assert.equal(noHistory.noReeval, true);
  assert.equal(noHistory.daysSinceReeval, null);
  assert.deepEqual(noHistory.riskReasons, ['No completed sessions yet']);
  assert.doesNotMatch(noHistory.riskReason, /9999/);
  assert.match(noHistory.riskReason, /No completed sessions yet/);

  // 2. Failed payment with decline code on otherwise recent-session member
  const failedPay = evaluateMemberRisk({
    rawStatus: 'active',
    lastSessionAt: daysAgoIso(2),
    hasFailedPayment: true,
    failedPaymentCode: 'insufficient_funds',
    lastReevalDate: daysAgoIso(10),
    reviewLeft: true,
    lastActiveAt: daysAgoIso(1),
    now: NOW,
  });
  assert.equal(failedPay.churnRisk, 'high');
  assert.equal(failedPay.memberStatus, 'at-risk');
  assert.deepEqual(failedPay.riskReasons, ['Last payment failed — Insufficient funds']);
  assert.match(failedPay.riskReason, /Last payment failed — Insufficient funds\. Call within 48 hours\./);

  // 3. Paused + high risk + overdue re-eval + app inactive + no review
  const pausedRisk = evaluateMemberRisk({
    rawStatus: 'paused',
    lastSessionAt: daysAgoIso(18),
    hasFailedPayment: false,
    lastReevalDate: daysAgoIso(45),
    reviewLeft: false,
    lastActiveAt: daysAgoIso(20),
    now: NOW,
  });
  // 18 days without a session is inside the 21-day rule
  assert.equal(pausedRisk.atRisk, false);
  assert.equal(pausedRisk.churnRisk, 'medium');
  assert.equal(pausedRisk.memberStatus, 'paused');
  assert.equal(pausedRisk.daysSinceReeval, 45);
  assert.deepEqual(pausedRisk.riskReasons, [
    'No session in 18 days',
    'Account is paused',
    'No re-evaluation in 45 days',
    'App not opened in 20 days',
    'No Google review left',
  ]);

  // A new member with no sessions gets 21 days before being flagged
  const newMember = evaluateMemberRisk({
    rawStatus: 'active',
    lastSessionAt: null,
    hasFailedPayment: false,
    lastReevalDate: null,
    reviewLeft: false,
    lastActiveAt: null,
    startedAt: daysAgoIso(5),
    now: NOW,
  });
  assert.equal(newMember.atRisk, false);
  assert.equal(newMember.memberStatus, 'active');

  // 4. Pending enrollment is never at risk
  const pending = evaluateMemberRisk({
    rawStatus: 'pending_enrollment',
    lastSessionAt: null,
    hasFailedPayment: true,
    failedPaymentCode: 'card_declined',
    lastReevalDate: null,
    reviewLeft: false,
    lastActiveAt: null,
    now: NOW,
  });
  assert.equal(pending.churnRisk, 'low');
  assert.equal(pending.memberStatus, 'pending_enrollment');
  assert.equal(pending.engagementScore, 0);
  assert.deepEqual(pending.riskReasons, []);
  assert.equal(pending.riskReason, undefined);

  // 5. Healthy active member has no risk reasons
  const healthy = evaluateMemberRisk({
    rawStatus: 'active',
    lastSessionAt: daysAgoIso(2),
    hasFailedPayment: false,
    lastReevalDate: daysAgoIso(10),
    reviewLeft: true,
    lastActiveAt: daysAgoIso(1),
    now: NOW,
  });
  assert.equal(healthy.churnRisk, 'low');
  assert.equal(healthy.memberStatus, 'active');
  assert.deepEqual(healthy.riskReasons, []);
  assert.equal(healthy.riskReason, undefined);
});

test('getRiskDetails formats short preview, full breakdown, and low-engagement fallback', () => {
  const { getRiskDetails } = load('lib/owner/riskDetails.ts');

  // Multi-reason with failed payment collapse
  const multi = getRiskDetails({
    status: 'at-risk',
    churnRisk: 'high',
    engagementScore: 25,
    riskReasons: [
      'Last payment failed — Insufficient funds',
      'No session in 18 days',
      'No re-evaluation recorded',
    ],
  });
  assert.ok(multi);
  assert.equal(multi.shortReason, 'Last payment failed (+2 more)');
  assert.equal(multi.reasons.length, 3);
  assert.equal(multi.recommendation, 'Call within 48 hours.');

  // Fallback when flagged At Risk without a recorded reason: states the rule
  const fallback = getRiskDetails(
    {
      status: 'active',
      churnRisk: 'low',
      engagementScore: 42,
    },
    { isAtRisk: true },
  );
  assert.ok(fallback);
  assert.equal(fallback.shortReason, 'No completed session in 21+ days');
  assert.deepEqual(fallback.reasons, ['No completed session in 21+ days']);
  assert.equal(fallback.recommendation, 'Call within 48 hours.');

  // Legacy/demo riskReason string parsing when riskReasons is omitted
  const legacy = getRiskDetails({
    status: 'at-risk',
    churnRisk: 'high',
    engagementScore: 38,
    riskReason: 'No session in 22 days · Last payment failed. Call within 48 hours.',
  });
  assert.ok(legacy);
  assert.equal(legacy.shortReason, 'No session in 22 days (+1 more)');
  assert.deepEqual(legacy.reasons, ['No session in 22 days', 'Last payment failed']);
  assert.equal(legacy.recommendation, 'Call within 48 hours.');

  // Healthy low-risk member returns null
  assert.equal(getRiskDetails({ status: 'active', churnRisk: 'low', engagementScore: 85 }), null);
  assert.equal(getRiskDetails({ status: 'pending_enrollment', churnRisk: 'high', engagementScore: 0 }, { isAtRisk: true }), null);
});

test('getOwnerMembers and getMemberDetail compute identical risk, engagement, and risk reasons for the same member', async () => {
  const queries = load('lib/supabase/ownerQueries.ts', {
    '@/lib/retention/queries': { getRetentionDataset: async () => ({}) },
    '@/lib/billing/adjustments': {
      getPaymentAdjustments: async () => ({ byPaymentId: new Map(), totals: {} }),
    },
  });

  const failedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const lastActiveAt = new Date(Date.now() - 20 * 86_400_000).toISOString();

  const membershipRow = {
    id: memA,
    plan_name: 'Unlimited Monthly',
    plan_type: 'eft',
    status: 'active',
    amount_cents: 25000,
    billing_anchor_day: 1,
    started_at: '2025-01-01T00:00:00Z',
    kid_id: kidA,
    family_id: famA,
    stripe_subscription_id: 'sub_123',
    next_billing_at: null,
    cancel_at: null,
    cancel_requested_at: null,
    cancel_effective_at: null,
    cancelled_at: null,
    pause_start: null,
    pause_end: null,
    paused_at: null,
    sessions_total: null,
    sessions_remaining: null,
    sessions_per_week: null,
    weekly_sessions_used: null,
    weekly_period_start: null,
    exit_interview_requested: false,
    waiver_authorized: true,
    kids: {
      id: kidA,
      first_name: 'Jordan',
      last_name: 'Lee',
      age_group: '12U',
      points_balance: 50,
      birthday: null,
      sport_type: 'Baseball',
      competition_level: 'Travel',
    },
    families: {
      parent_first_name: 'Alex',
      parent_last_name: 'Lee',
      parent_email: 'alex@example.com',
      parent_phone: '5551234567',
      card_last4: '4242',
      card_brand: 'visa',
      card_exp_month: 12,
      card_exp_year: 2029,
      last_active_at: lastActiveAt,
    },
  };

  function makeDb() {
    return {
      from(table) {
        const filters = {};
        let isSingle = false;
        let isMaybeSingle = false;
        const builder = {
          select() { return builder; },
          eq(col, val) { filters[col] = val; return builder; },
          neq() { return builder; },
          in() { return builder; },
          is() { return builder; },
          or() { return builder; },
          gte() { return builder; },
          gt() { return builder; },
          lte() { return builder; },
          range() { return builder; },
          order() { return builder; },
          limit() { return builder; },
          single() { isSingle = true; return builder; },
          maybeSingle() { isMaybeSingle = true; return builder; },
          then(resolve) {
            if (table === 'memberships') {
              return resolve({ data: isSingle ? membershipRow : [membershipRow], error: null });
            }
            if (table === 'payment_events') {
              if (filters.status === 'paid') {
                return resolve({ data: [{ membership_id: memA, amount_cents: 25000, status: 'paid' }], error: null });
              }
              return resolve({
                data: [{
                  id: 'pay1',
                  membership_id: memA,
                  amount_cents: 25000,
                  payment_method: 'eft',
                  status: 'failed',
                  created_at: failedAt,
                  error_code: 'insufficient_funds',
                }],
                error: null,
              });
            }
            if (table === 'bookings') {
              return resolve({ data: [], count: 0, error: null });
            }
            if (table === 'coaching_measurements') {
              return resolve({ data: [], error: null });
            }
            if (table === 'kid_review_tracking') {
              const row = { kid_id: kidA, review_asked: false, review_left: false };
              return resolve({ data: isMaybeSingle ? row : [row], error: null });
            }
            if (table === 'kid_referral_tracking') {
              return resolve({ data: null, error: null });
            }
            return resolve({ data: [], count: 0, error: null });
          },
        };
        return builder;
      },
    };
  }

  const listMembers = await queries.getOwnerMembers(makeDb(), tenantId);
  const detailMember = await queries.getMemberDetail(makeDb(), tenantId, memA);

  assert.equal(listMembers.length, 1);
  assert.ok(detailMember);
  const listed = listMembers[0];

  assert.equal(detailMember.status, listed.status);
  assert.equal(detailMember.churnRisk, listed.churnRisk);
  assert.equal(detailMember.engagementScore, listed.engagementScore);
  assert.equal(detailMember.riskReason, listed.riskReason);
  assert.deepEqual(detailMember.riskReasons, listed.riskReasons);
  assert.equal(detailMember.noReeval, listed.noReeval);
  assert.equal(detailMember.daysSinceReeval, listed.daysSinceReeval);
  assert.equal(detailMember.atRisk, listed.atRisk);
  assert.deepEqual(detailMember.riskReasons, [
    'Last payment failed — Insufficient funds',
    'No completed sessions yet',
  ]);
});

test('MembersContent shows expandable risk reason preview for AT RISK rows, rule fallback, and preserves scheduled pause', async () => {
  const { MembersContent } = load('app/owner/members/MembersContent.tsx', uiMocks);

  const atRiskWithSignals = makeMember({
    id: memA,
    name: 'At Risk Athlete',
    status: 'at-risk',
    churnRisk: 'high',
    engagementScore: 25,
    mrr: 250,
    pauseStart: '2027-01-01',
    pauseEnd: '2027-02-01',
    riskReasons: [
      'Last payment failed — Insufficient funds',
      'No completed sessions yet',
    ],
    riskReason: 'Last payment failed — Insufficient funds · No completed sessions yet. Call within 48 hours.',
  });

  const atRiskLowEngagementOnly = makeMember({
    id: '22222222-2222-4222-8222-222222222222',
    kidId: '11111111-1111-4111-8111-111111111112',
    name: 'Low Engagement Athlete',
    status: 'at-risk',
    churnRisk: 'high',
    engagementScore: 42,
    mrr: 250,
    riskReason: undefined,
    riskReasons: undefined,
  });

  const pauses = {
    [memA]: {
      scheduled: true,
      reason: 'Travel / Out of town',
      shortReason: 'Travel / Out of town',
      by: 'Owner',
      start: 'January 1, 2027',
      end: 'February 1, 2027',
    },
  };

  await withDom(async ({ container, clientRoot }) => {
    await act(async () => {
      clientRoot.render(React.createElement(MembersContent, {
        members: [atRiskWithSignals, atRiskLowEngagementOnly],
        pauses,
      }));
    });

    const detailsList = [...container.querySelectorAll('details')];
    // 2 disclosures for atRiskWithSignals (At Risk + Pause scheduled) + 1 disclosure for atRiskLowEngagementOnly
    assert.equal(detailsList.length, 3);

    // First row: AT RISK disclosure collapsed shows short reason only
    const riskDetailsEl = detailsList[0];
    assert.equal(riskDetailsEl.open, false);
    const riskSummaryEl = riskDetailsEl.querySelector('summary');
    assert.match(riskSummaryEl.textContent, /At Risk/);
    assert.match(riskSummaryEl.textContent, /Last payment failed \(\+1 more\)/);
    assert.doesNotMatch(riskSummaryEl.textContent, /Insufficient funds/);

    // Expanding reveals full risk summary
    await act(async () => riskSummaryEl.click());
    assert.equal(riskDetailsEl.open, true);
    assert.match(riskDetailsEl.textContent, /Risk reason: Last payment failed — Insufficient funds/);
    assert.match(riskDetailsEl.textContent, /No completed sessions yet/);
    assert.match(riskDetailsEl.textContent, /Call within 48 hours\./);

    // Scheduled pause disclosure is preserved on the same row
    const pauseDetailsEl = detailsList[1];
    assert.match(pauseDetailsEl.querySelector('summary').textContent, /Pause scheduled/);
    assert.match(pauseDetailsEl.querySelector('summary').textContent, /Travel \/ Out of town/);

    // Second row: low-engagement fallback is shown instead of blank text
    const fallbackDetailsEl = detailsList[2];
    assert.match(fallbackDetailsEl.querySelector('summary').textContent, /No completed session in 21\+ days/);
  });
});

test('MemberDetailContent Status card displays risk summary for at-risk, medium/high risk, and paused + high risk members', () => {
  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', uiMocks);
  const render = (overrides) => renderToStaticMarkup(React.createElement(MemberDetailContent, {
    member: makeMember(overrides),
  }));

  // 1. Paused + high risk shows both PauseSummary and RiskSummary in the Status card
  const pausedAndRisk = render({
    status: 'paused',
    subscriptionStatus: 'paused',
    pauseStart: '2026-12-18',
    pauseEnd: '2027-01-18',
    churnRisk: 'high',
    engagementScore: 20,
    riskReasons: ['No session in 18 days', 'Account is paused'],
    riskReason: 'No session in 18 days · Account is paused. Call within 48 hours.',
    adminEvents: [{
      id: 'pause1',
      eventType: 'pause',
      createdBy: 'Owner',
      createdAt: '2026-12-18T12:00:00Z',
      note: 'Paused for 1 month (31 days) from 2026-12-18 to 2027-01-18 (reason: injury)',
    }],
  });
  assert.match(pausedAndRisk, /Pause reason:/);
  assert.match(pausedAndRisk, /Injury \/ Medical/);
  assert.match(pausedAndRisk, /Risk reason:/);
  assert.match(pausedAndRisk, /No session in 18 days/);
  assert.match(pausedAndRisk, /Account is paused/);

  // 2. Medium risk active member shows RiskSummary
  const mediumRisk = render({
    status: 'active',
    churnRisk: 'medium',
    engagementScore: 70,
    riskReasons: ['No re-evaluation recorded'],
    riskReason: 'No re-evaluation recorded. Send an engagement message.',
  });
  assert.match(mediumRisk, /Risk reason:/);
  assert.match(mediumRisk, /No re-evaluation recorded/);

  // 3. Low-risk active member omits RiskSummary
  const healthy = render({
    status: 'active',
    churnRisk: 'low',
    engagementScore: 90,
    riskReason: undefined,
    riskReasons: [],
  });
  assert.doesNotMatch(healthy, /Risk reason:/);

  // 4. Pending enrollment omits RiskSummary
  const pending = render({
    status: 'pending_enrollment',
    churnRisk: 'low',
    engagementScore: 0,
    riskReason: undefined,
    riskReasons: [],
  });
  assert.doesNotMatch(pending, /Risk reason:/);
});

test('MembersContent groups plans by athlete: plan count, expandable per-plan actions, no one-time MRR, one selection', async () => {
  const { MembersContent } = load('app/owner/members/MembersContent.tsx', uiMocks);
  const members = [
    makeMember({ id: memA, program: 'Unlimited Monthly', planType: 'eft', status: 'active', mrr: 280, riskReasons: undefined, riskReason: undefined }),
    makeMember({ id: '22222222-2222-4222-8222-222222222222', program: 'Ten Pack', planType: 'otc', status: 'active', mrr: 400, riskReasons: undefined, riskReason: undefined }),
  ];
  await withDom(async ({ container, clientRoot }) => {
    await act(async () => {
      clientRoot.render(React.createElement(MembersContent, { members, pauses: {} }));
    });
    assert.equal(container.querySelectorAll('tbody tr').length, 1);
    assert.match(container.textContent, /Showing 1–1 of 1 members/);
    assert.doesNotMatch(container.querySelector('tbody').textContent, /\$400/);

    await act(async () => container.querySelector('button[aria-expanded="false"][aria-label^="Show 2 plans"]').click());
    const rows = [...container.querySelectorAll('tbody tr')];
    assert.equal(rows.length, 3);
    const oneTime = rows.find((r) => r.getAttribute('data-plan-id') === members[1].id);
    assert.match(oneTime.textContent, /Ten Pack/);
    assert.match(oneTime.textContent, /—/);
    assert.doesNotMatch(oneTime.textContent, /\$/);
    assert.ok(oneTime.querySelector('button[aria-label$="— Ten Pack"]'));

    await act(async () => container.querySelector('tbody input[type="checkbox"]').click());
    assert.match(container.textContent, /1 member selected/);
  });
});
