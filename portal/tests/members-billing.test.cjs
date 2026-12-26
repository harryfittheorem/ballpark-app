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
      const found = [target, `${target}.ts`, `${target}.tsx`, path.join(target, "index.ts")].find(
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

const tenantId = '55555555-5555-4555-8555-555555555555';
const kidA = '11111111-1111-4111-8111-111111111111';
const kidB = '11111111-1111-4111-8111-111111111112';
const kidC = '11111111-1111-4111-8111-111111111113';
const kidD = '11111111-1111-4111-8111-111111111114';
const kidE = '11111111-1111-4111-8111-111111111115';
const memA = '22222222-2222-4222-8222-222222222221';
const memB = '22222222-2222-4222-8222-222222222222';
const memC = '22222222-2222-4222-8222-222222222223';
const memD = '22222222-2222-4222-8222-222222222224';
const memE = '22222222-2222-4222-8222-222222222225';

function makeMember(overrides) {
  return {
    id: memA,
    kidId: kidA,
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
    nextCharge: 'Jun 1',
    mrr: 250,
    lifetime: 1000,
    joinedDate: 'Jan 2025',
    cardLast4: '4242',
    cardBrand: 'Visa',
    cardExpMonth: 12,
    cardExpYear: 2029,
    competitionLevel: null,
    sportType: null,
    ...overrides,
  };
}

test('matchesSportFilter handles Baseball, Fastpitch/Slowpitch/legacy Softball, Both, and empty values', () => {
  const { matchesSportFilter } = load('app/owner/members/MembersContent.tsx', {
    'next/navigation': {
      useRouter: () => ({ push() {}, replace() {} }),
      useSearchParams: () => new URLSearchParams(),
    },
    'next/link': link,
  });

  // Baseball
  assert.equal(matchesSportFilter('Baseball', 'baseball'), true);
  assert.equal(matchesSportFilter('baseball', 'baseball'), true);
  assert.equal(matchesSportFilter('Both', 'baseball'), true);
  assert.equal(matchesSportFilter('both', 'baseball'), true);
  assert.equal(matchesSportFilter('Fastpitch Softball', 'baseball'), false);
  assert.equal(matchesSportFilter('Slowpitch Softball', 'baseball'), false);
  assert.equal(matchesSportFilter('softball', 'baseball'), false);
  assert.equal(matchesSportFilter(null, 'baseball'), false);
  assert.equal(matchesSportFilter('', 'baseball'), false);

  // Softball
  assert.equal(matchesSportFilter('Fastpitch Softball', 'softball'), true);
  assert.equal(matchesSportFilter('Slowpitch Softball', 'softball'), true);
  assert.equal(matchesSportFilter('Softball', 'softball'), true);
  assert.equal(matchesSportFilter('softball', 'softball'), true);
  assert.equal(matchesSportFilter('Both', 'softball'), true);
  assert.equal(matchesSportFilter('both', 'softball'), true);
  assert.equal(matchesSportFilter('Baseball', 'softball'), false);
  assert.equal(matchesSportFilter('baseball', 'softball'), false);
  assert.equal(matchesSportFilter(undefined, 'softball'), false);
});

test('getOwnerMembers selects kids.sport_type and maps it onto OwnerMember.sportType', async () => {
  const queries = load('lib/supabase/ownerQueries.ts', {
    '@/lib/retention/queries': { getRetentionDataset: async () => ({}) },
  });

  let membershipsSelect = '';
  const client = {
    from(table) {
      const state = { table };
      const builder = {
        select(cols) {
          if (table === 'memberships') membershipsSelect = cols;
          return builder;
        },
        eq() { return builder; },
        in() { return builder; },
        gte() { return builder; },
        gt() { return builder; },
        lte() { return builder; },
        range() { return builder; },
        order() { return builder; },
        then(resolve) {
          if (state.table === 'memberships') {
            return resolve({
              data: [
                {
                  id: memA,
                  plan_name: 'Unlimited Monthly',
                  plan_type: 'eft',
                  status: 'active',
                  amount_cents: 25000,
                  billing_anchor_day: 1,
                  started_at: '2026-01-15T00:00:00Z',
                  kid_id: kidA,
                  family_id: '33333333-3333-4333-8333-333333333333',
                  kids: {
                    first_name: 'Maya',
                    last_name: 'Lopez',
                    age_group: '14U',
                    competition_level: 'Travel',
                    sport_type: 'Fastpitch Softball',
                  },
                  families: {
                    parent_first_name: 'Elena',
                    parent_last_name: 'Lopez',
                    parent_email: 'elena@example.com',
                    parent_phone: null,
                    card_last4: '4242',
                    card_brand: 'Visa',
                    card_exp_month: 12,
                    card_exp_year: 2029,
                    last_active_at: null,
                  },
                },
              ],
              error: null,
            });
          }
          return resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };

  const members = await queries.getOwnerMembers(client, tenantId);
  assert.match(membershipsSelect, /sport_type/);
  assert.equal(members.length, 1);
  assert.equal(members[0].sportType, 'Fastpitch Softball');
});

test('MembersContent filters by Baseball/Softball, respects ?filter= URL param, and syncs URL on click', async () => {
  const replacedUrls = [];
  let currentParams = new URLSearchParams('filter=softball');

  const { MembersContent } = load('app/owner/members/MembersContent.tsx', {
    'next/navigation': {
      useRouter: () => ({
        push() {},
        replace(url) {
          replacedUrls.push(url);
          const q = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
          currentParams = new URLSearchParams(q);
        },
      }),
      useSearchParams: () => currentParams,
    },
    'next/link': link,
  });

  const members = [
    makeMember({ id: memA, kidId: kidA, name: 'Lucas Baseball', sportType: 'Baseball' }),
    makeMember({ id: memB, kidId: kidB, name: 'Maya Fastpitch', sportType: 'Fastpitch Softball' }),
    makeMember({ id: memC, kidId: kidC, name: 'Chloe Slowpitch', sportType: 'Slowpitch Softball' }),
    makeMember({ id: memD, kidId: kidD, name: 'Riley Legacy', sportType: 'softball' }),
    makeMember({ id: memE, kidId: kidE, name: 'Jordan Dual', sportType: 'Both' }),
  ];

  await withDom(async ({ container, clientRoot }) => {
    await act(async () => {
      clientRoot.render(React.createElement(MembersContent, { members }));
    });

    // Initial ?filter=softball shows Fastpitch, Slowpitch, legacy softball, and Both (4 total), NOT Baseball-only
    assert.match(container.textContent, /Maya Fastpitch/);
    assert.match(container.textContent, /Chloe Slowpitch/);
    assert.match(container.textContent, /Riley Legacy/);
    assert.match(container.textContent, /Jordan Dual/);
    assert.doesNotMatch(container.textContent, /Lucas Baseball/);

    const findTab = label =>
      [...container.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(label));

    const baseballBtn = findTab('Baseball');
    const softballBtn = findTab('Softball');
    const allBtn = findTab('All');
    assert.ok(baseballBtn, 'Baseball filter tab exists');
    assert.ok(softballBtn, 'Softball filter tab exists');
    assert.match(baseballBtn.textContent, /2/); // Lucas + Jordan
    assert.match(softballBtn.textContent, /4/); // Maya + Chloe + Riley + Jordan

    // Click Baseball -> filters to Lucas + Jordan and syncs URL to ?filter=baseball
    await act(async () => { baseballBtn.click(); });
    assert.match(container.textContent, /Lucas Baseball/);
    assert.match(container.textContent, /Jordan Dual/);
    assert.doesNotMatch(container.textContent, /Maya Fastpitch/);
    assert.equal(replacedUrls.at(-1), '/owner/members?filter=baseball');

    // Click All -> removes filter param from URL
    await act(async () => { allBtn.click(); });
    assert.match(container.textContent, /Lucas Baseball/);
    assert.match(container.textContent, /Maya Fastpitch/);
    assert.equal(replacedUrls.at(-1), '/owner/members');
  });
});

test('BillingContent renders 4-card KPI row, contextual drawers, separated Top 5 packages, and compact Auto-Collect Health bar', async () => {
  const pushedUrls = [];
  const { BillingContent } = load('app/owner/billing/BillingContent.tsx', {
    'next/navigation': {
      usePathname: () => '/owner/billing',
      useRouter: () => ({ push: url => pushedUrls.push(url), replace() {}, refresh() {} }),
      useSearchParams: () => new URLSearchParams(),
    },
    'next/link': link,
  });

  const autoCollectAttempts = [
    {
      id: 'tx-1',
      membershipId: memA,
      kidId: kidA,
      revenueCategory: 'membership',
      date: 'Dec 10, 2026',
      createdAt: '2026-12-10T12:00:00Z',
      member: 'Lucas Baseball',
      package: 'Unlimited Monthly',
      amount: 280,
      method: 'EFT',
      status: 'paid',
    },
    {
      id: 'tx-2',
      membershipId: memB,
      kidId: kidB,
      revenueCategory: 'membership',
      date: 'Dec 9, 2026',
      createdAt: '2026-12-09T12:00:00Z',
      member: 'Maya Fastpitch',
      package: 'Team Training',
      amount: 450,
      method: 'EFT',
      status: 'failed',
    },
  ];

  const packages = [
    { name: 'Unlimited Monthly', planType: 'eft', price: 280, activeCount: 15, mrr: 4200, collected: 12000, pctRevenue: 40, ltv: 3000 },
    { name: 'Team Training', planType: 'eft', price: 450, activeCount: 6, mrr: 2700, collected: 8000, pctRevenue: 20, ltv: 4500 },
    { name: 'Pitching Lab', planType: 'eft', price: 200, activeCount: 8, mrr: 1600, collected: 4000, pctRevenue: 10, ltv: 1200 },
    { name: 'Hitting Club', planType: 'eft', price: 150, activeCount: 6, mrr: 900, collected: 2500, pctRevenue: 8, ltv: 900 },
    { name: 'Cage Monthly', planType: 'eft', price: 120, activeCount: 5, mrr: 600, collected: 1800, pctRevenue: 6, ltv: 720 },
    { name: 'Sixth Recurring Plan', planType: 'eft', price: 90, activeCount: 2, mrr: 180, collected: 540, pctRevenue: 2, ltv: 540 },
    { name: '8-Pack Lessons', planType: 'otc', price: 320, activeCount: 12, mrr: 0, collected: 6400, pctRevenue: 10, ltv: 960 },
    { name: '4-Pack Lessons', planType: 'otc', price: 180, activeCount: 10, mrr: 0, collected: 3600, pctRevenue: 4, ltv: 540 },
  ];

  const failedPayments = [
    {
      id: 'fp-1',
      kidId: kidB,
      membershipId: memB,
      member: 'Maya Fastpitch',
      parent: 'Elena Fastpitch',
      parentEmail: 'elena@example.com',
      amount: 450,
      package: 'Team Training',
      failedDate: 'Dec 9',
      failedAt: '2026-12-09T12:00:00Z',
      reason: 'Insufficient funds',
      attempts: 2,
      nextAttempt: 'Dec 16',
      source: 'membership',
      failureCount: 2,
      isPaused: true,
    },
  ];

  const data = {
    kpis: {
      mrr: 10180,
      collectedMtd: 4700,
      autoPayRate: 92,
      pastDue: 450,
      // Intentionally differs from recurring EFT failedCount to verify the card
      // and Review button reflect the exact same 30-day recurring EFT dataset.
      failedPaymentsCount: 5,
      activeMembers: 20,
    },
    mtdAdjustments: {
      collected: 4700,
      refunded: 280,
      disputed: 120,
      net: 4300,
    },
    packages,
    recentTransactions: [
      ...autoCollectAttempts,
      {
        id: 'tx-refund',
        membershipId: memC,
        kidId: kidC,
        revenueCategory: 'membership',
        date: 'Dec 11, 2026',
        createdAt: '2026-12-11T10:00:00Z',
        member: 'Noah Refunded',
        package: 'Unlimited Monthly',
        amount: 280,
        method: 'CARD',
        status: 'refunded',
        refundedAmount: 280,
      },
      {
        id: 'tx-otc',
        membershipId: memA,
        kidId: kidA,
        revenueCategory: 'membership',
        date: 'Dec 11, 2026',
        createdAt: '2026-12-11T12:00:00Z',
        member: 'Owen Packbuyer',
        package: '8-Pack Lessons',
        amount: 320,
        method: 'CARD',
        status: 'failed',
      },
      {
        id: 'tx-retail',
        posOrderId: 'pos-1',
        revenueCategory: 'retail',
        date: 'Dec 11, 2026',
        createdAt: '2026-12-11T15:00:00Z',
        member: 'Walk-in Retail',
        package: 'IH T-Shirt',
        amount: 25,
        method: 'CARD',
        status: 'paid',
      },
      {
        id: 'tx-old',
        membershipId: memA,
        kidId: kidA,
        revenueCategory: 'membership',
        date: 'Oct 1, 2026',
        createdAt: '2026-10-01T12:00:00Z',
        member: 'Older Recurring',
        package: 'Unlimited Monthly',
        amount: 280,
        method: 'EFT',
        status: 'failed',
      },
    ],
    autoCollectAttempts,
    paidCount: 1,
    failedCount: 1,
    countsScope: 'recurring EFT attempts, last 30 days',
    fetchedAt: '2026-12-12T12:00:00Z',
  };

  // Static render checks: updated subtitle, 4-column KPI row, no removed widgets, Top 5 Recurring packages, horizontal Auto-Collect bar
  const html = renderToStaticMarkup(React.createElement(BillingContent, { data, failedPayments }));
  assert.match(html, /Monitor collections, payment health, and outstanding balances\./);
  assert.doesNotMatch(html, /Annual Projection/);
  assert.doesNotMatch(html, /Payment safety and adjustments/);
  assert.doesNotMatch(html, /Auto-Pay Rate/);
  assert.doesNotMatch(html, /MRR Summary/);
  assert.doesNotMatch(html, /Disputed \(MTD\)/);
  assert.doesNotMatch(html, /gx-donut/);
  assert.doesNotMatch(html, /Refreshed /);
  assert.match(html, /class="gx-kpi-grid--4"/);
  assert.doesNotMatch(html, /class="gx-kpi-grid--3"/);
  assert.match(html, /class="gx-billing-insights"/);
  assert.match(html, /Recurring EFT attempts · Last 30 days/);
  assert.match(html, /Review 1 Failed Payment →/);
  assert.doesNotMatch(html, /Review 5 Failed Payments/);
  // Top 5 recurring plans shown; 6th recurring plan is excluded from initial Top 5
  assert.match(html, /Unlimited Monthly/);
  assert.doesNotMatch(html, /Sixth Recurring Plan/);

  // Interactive checks: 4 KPI cards -> contextual drawers, Escape closes & restores focus, package toggle + All Packages drawer, Auto-Collect drawer
  await withDom(async ({ dom, container, clientRoot }) => {
    await act(async () => {
      clientRoot.render(React.createElement(BillingContent, { data, failedPayments }));
    });

    assert.match(container.textContent, /Refreshed /);

    const kpiGrid = container.querySelector('.gx-kpi-grid--4');
    assert.ok(kpiGrid, 'Billing Overview renders a single 4-column KPI row');
    assert.equal(kpiGrid.getAttribute('aria-label'), 'Financial summary');
    const kpiCards = [...kpiGrid.querySelectorAll('.gx-kpi')];
    assert.equal(kpiCards.length, 4, 'Financial summary has exactly 4 KPI cards');
    assert.match(kpiCards[0].textContent, /Collected \(MTD\)/);
    assert.match(kpiCards[1].textContent, /Refunded \(MTD\)/);
    assert.match(kpiCards[2].textContent, /Net Collected \(MTD\)/);
    assert.match(kpiCards[3].textContent, /Past Due/);

    const getOpenDialog = () => container.querySelector('.gx-overlay[data-state="open"] [role="dialog"]');

    // 1. Collected (MTD) drawer
    kpiCards[0].focus();
    await act(async () => { kpiCards[0].click(); });
    let dialog = getOpenDialog();
    assert.ok(dialog, 'Collected Payments drawer opens');
    assert.match(dialog.textContent, /Collected Payments/);
    assert.match(dialog.textContent, /\$4,700\.00/);
    assert.match(dialog.textContent, /Lucas Baseball/);
    // Escape closes drawer and restores focus to originating KPI card
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    assert.equal(getOpenDialog(), null, 'Escape closes drawer');
    assert.equal(dom.window.document.activeElement, kpiCards[0], 'Focus restores to originating KPI card');

    // 2. Refunded (MTD) drawer
    await act(async () => { kpiCards[1].click(); });
    dialog = getOpenDialog();
    assert.ok(dialog, 'Refunded Transactions drawer opens');
    assert.match(dialog.textContent, /Refunded Transactions/);
    assert.match(dialog.textContent, /Noah Refunded/);
    assert.match(dialog.textContent, /\$280\.00/);
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // 3. Net Collected (MTD) drawer reconciles Gross, Refunds, Disputes -> Net
    await act(async () => { kpiCards[2].click(); });
    dialog = getOpenDialog();
    assert.ok(dialog, 'Net Collections Breakdown drawer opens');
    assert.match(dialog.textContent, /Net Collections Breakdown/);
    assert.match(dialog.textContent, /Gross Collected \(MTD\)/);
    assert.match(dialog.textContent, /\$4,700\.00/);
    assert.match(dialog.textContent, /Less: Refunds \(MTD\)/);
    assert.match(dialog.textContent, /\$280\.00/);
    assert.match(dialog.textContent, /Less: Active & Lost Disputes \(MTD\)/);
    assert.match(dialog.textContent, /\$120\.00/);
    assert.match(dialog.textContent, /\$4,300\.00/);
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // 4. Past Due -> Outstanding Payments drawer shows real failedPayments
    await act(async () => { kpiCards[3].click(); });
    dialog = getOpenDialog();
    assert.ok(dialog, 'Outstanding Payments drawer opens');
    assert.match(dialog.textContent, /Outstanding Payments/);
    assert.match(dialog.textContent, /Maya Fastpitch/);
    assert.match(dialog.textContent, /Insufficient funds/);
    assert.match(dialog.textContent, /Membership Paused/);
    const openFailedFromOutstanding = [...dialog.querySelectorAll('button')].find(b => b.textContent.includes('Open Failed Payments'));
    assert.ok(openFailedFromOutstanding);
    await act(async () => { openFailedFromOutstanding.click(); });
    assert.equal(pushedUrls.at(-1), '/owner/failed-payments');

    // 5. Revenue by Package: initially shows Top 5 Recurring (MRR) only (no OTC plans, no 6th plan), then switches to One-Time (Collected) and opens All Packages drawer
    const pkgSection = container.querySelector('section[aria-label="Revenue by Package"]');
    assert.match(pkgSection.textContent, /Unlimited Monthly/);
    assert.doesNotMatch(pkgSection.textContent, /Sixth Recurring Plan/);
    assert.doesNotMatch(pkgSection.textContent, /8-Pack Lessons/);

    const oneTimeTab = [...container.querySelectorAll('[role="tab"]')].find(b => b.textContent.includes('One-Time (Collected)'));
    assert.ok(oneTimeTab, 'One-Time (Collected) category tab exists');
    await act(async () => { oneTimeTab.click(); });
    assert.match(pkgSection.textContent, /8-Pack Lessons/);
    assert.match(pkgSection.textContent, /4-Pack Lessons/);
    assert.doesNotMatch(pkgSection.textContent, /Unlimited Monthly/);

    const recurringTab = [...container.querySelectorAll('[role="tab"]')].find(b => b.textContent.includes('Recurring (MRR)'));
    await act(async () => { recurringTab.click(); });
    const viewAllPkgBtn = [...pkgSection.querySelectorAll('button')].find(b => b.textContent.includes('View All Packages'));
    assert.ok(viewAllPkgBtn, 'View All Packages button exists');
    await act(async () => { viewAllPkgBtn.click(); });
    dialog = getOpenDialog();
    assert.ok(dialog, 'All Packages drawer opens');
    assert.match(dialog.textContent, /Sixth Recurring Plan/);
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // 6. Auto-Collect Health: Review button uses 30-day recurring EFT count & Failed row opens drawer pre-filtered
    const reviewBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Review 1 Failed Payment'));
    assert.ok(reviewBtn, 'Review button reflects 30-day recurring EFT failed count');
    await act(async () => { reviewBtn.click(); });
    assert.equal(pushedUrls.at(-1), '/owner/failed-payments?window=30d');

    const failedRowBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Failed') && b.textContent.includes('1') && !b.textContent.includes('Review'));
    assert.ok(failedRowBtn, 'Failed status row is clickable');
    await act(async () => { failedRowBtn.click(); });

    dialog = getOpenDialog();
    assert.ok(dialog, 'Auto-Collect Health attempts drawer opens');
    assert.match(dialog.textContent, /Auto-Collect Health — Payment Attempts/);
    assert.match(dialog.textContent, /Recurring EFT attempts · Last 30 days/);
    assert.match(dialog.textContent, /Maya Fastpitch/);
    assert.match(dialog.textContent, /Team Training/);
    assert.match(dialog.textContent, /\$450/);
    assert.doesNotMatch(dialog.textContent, /Lucas Baseball/);
    assert.doesNotMatch(dialog.textContent, /Owen Packbuyer/);
    assert.doesNotMatch(dialog.textContent, /Walk-in Retail/);
    assert.doesNotMatch(dialog.textContent, /Older Recurring/);

    const profileLink = dialog.querySelector(`a[href="/owner/players/${kidB}?membership=${memB}#payment-history"]`);
    assert.ok(profileLink, 'Attempts drawer links directly to member profile');

    const modalAllBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('All'));
    assert.match(modalAllBtn.textContent, /All\s*2/);
    await act(async () => { modalAllBtn.click(); });
    assert.match(dialog.textContent, /Lucas Baseball/);
    assert.match(dialog.textContent, /Maya Fastpitch/);
    assert.doesNotMatch(dialog.textContent, /Owen Packbuyer/);

    const modalPaidBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Paid'));
    await act(async () => { modalPaidBtn.click(); });
    assert.match(dialog.textContent, /Lucas Baseball/);
    assert.doesNotMatch(dialog.textContent, /Maya Fastpitch/);

    const failedPaymentsBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent.includes('Open Failed Payments'));
    assert.ok(failedPaymentsBtn, 'Attempts drawer includes link to Failed Payments view');
    await act(async () => { failedPaymentsBtn.click(); });
    assert.equal(pushedUrls.at(-1), '/owner/failed-payments?window=30d');
  });
});

test('FailedPaymentsContent supports 30-day filter pre-selection and toggling back to all-time failures', async () => {
  const replacedUrls = [];
  const { FailedPaymentsContent } = load('app/owner/failed-payments/FailedPaymentsContent.tsx', {
    'next/navigation': {
      usePathname: () => '/owner/failed-payments',
      useRouter: () => ({ push() {}, replace: url => replacedUrls.push(url), refresh() {} }),
      useSearchParams: () => new URLSearchParams('window=30d'),
    },
    'next/link': link,
  });

  const nowMs = Date.now();
  const recentIso = new Date(nowMs - 5 * 86_400_000).toISOString();
  const oldIso = new Date(nowMs - 60 * 86_400_000).toISOString();

  const payments = [
    {
      id: 'fp-recent',
      kidId: kidA,
      membershipId: memA,
      member: 'Recent Failure',
      parent: 'Parent Recent',
      parentEmail: 'recent@example.com',
      amount: 280,
      package: 'Unlimited Monthly',
      failedDate: 'Dec 13',
      failedAt: recentIso,
      reason: 'Insufficient funds',
      attempts: 1,
      nextAttempt: 'Dec 20',
      source: 'membership',
      failureCount: 1,
      isPaused: false,
    },
    {
      id: 'fp-old',
      kidId: kidB,
      membershipId: memB,
      member: 'Historic Failure',
      parent: 'Parent Old',
      parentEmail: 'old@example.com',
      amount: 450,
      package: 'Team Training',
      failedDate: 'Oct 15',
      failedAt: oldIso,
      reason: 'Card expired',
      attempts: 2,
      nextAttempt: 'Oct 22',
      source: 'membership',
      failureCount: 2,
      isPaused: true,
    },
  ];

  await withDom(async ({ container, clientRoot }) => {
    await act(async () => {
      clientRoot.render(React.createElement(FailedPaymentsContent, { payments, initialWindow: '30d' }));
    });

    assert.match(container.textContent, /Filtered to last 30 days/);
    assert.match(container.textContent, /Recent Failure/);
    assert.doesNotMatch(container.textContent, /Historic Failure/);

    // Switch to all-time failures
    const viewAllBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'View all time');
    assert.ok(viewAllBtn, 'View all time button is shown when 30-day filter is active');
    await act(async () => { viewAllBtn.click(); });

    assert.equal(replacedUrls.at(-1), '/owner/failed-payments');
    assert.match(container.textContent, /Recent Failure/);
    assert.match(container.textContent, /Historic Failure/);
    assert.doesNotMatch(container.textContent, /Filtered to last 30 days/);

    // Toggle back to Last 30 days
    const last30Btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Last 30 days'));
    assert.ok(last30Btn, 'Last 30 days pill button exists');
    await act(async () => { last30Btn.click(); });

    assert.equal(replacedUrls.at(-1), '/owner/failed-payments?window=30d');
    assert.match(container.textContent, /Recent Failure/);
    assert.doesNotMatch(container.textContent, /Historic Failure/);
  });
});

const pauseMocks = {
  'next/navigation': { useRouter: () => ({}), useSearchParams: () => new URLSearchParams() },
  'next/link': link,
  '../../schedule/NewBookingForm': { NewBookingForm: () => null },
};
const paused = makeMember({ status: 'paused', pauseStart: '2026-12-18', pauseEnd: '2027-01-18',
  measurements: [], measurementCount: 0, recentPayments: [], amountCents: 25000, subscriptionStatus: 'paused', bookingCount: 0 });
const pauseEvent = { id: 'pause1', eventType: 'pause', createdBy: 'Owner', createdAt: '2026-12-18T12:00:00Z',
  note: 'Paused for 1 month (31 days) from 2026-12-18 to 2027-01-18 (reason: Other: Winter break (school))' };

test('pause details only match the current window, including a scheduled pause that has started', () => {
  const { currentPause } = load('lib/owner/pauseDetails.ts');
  const scheduled = { ...paused, status: 'at-risk' };
  const event = { ...pauseEvent, note: 'Pause scheduled for 1 month (31 days) from 2026-12-18 to 2027-01-18 (reason: injury)' };
  assert.equal(currentPause(scheduled, [event]).reason, 'Injury / Medical');
  assert.equal(currentPause(scheduled, [event]).scheduled, true);
  assert.equal(currentPause(paused, [event]).scheduled, false);
  assert.equal(currentPause(paused, [event]).reason, 'Injury / Medical');
  assert.equal(currentPause(makeMember({}), [event]), null);
  for (const events of [[], [{ eventType: 'resume' }, event], [{ ...event, note: event.note.replace('12-18', '12-17') }]]) {
    assert.equal(currentPause(paused, events).reason, 'Reason not recorded');
    assert.equal(currentPause(paused, events).by, null);
  }
});

test('pause directory shows only the short reason until the status is expanded', async () => {
  const { MembersContent } = load('app/owner/members/MembersContent.tsx', pauseMocks);
  const { directoryPauses } = load('lib/owner/directoryPauses.ts');
  const db = {
    from(table) { assert.equal(table, 'membership_admin_events'); return this; },
    select() { return this; }, order() { return this; },
    eq(k, v) { assert.equal(k, 'tenant_id'); assert.equal(v, tenantId); return this; },
    in(k, ids) { if (k === 'membership_id') assert.deepEqual(ids, [memA]); return this; },
    range() { return { data: [{ membership_id: memA, event_type: 'pause', note: pauseEvent.note, created_by: 'Owner' }] }; },
  };
  const members = [paused, makeMember({ id: memB, kidId: kidB })];
  const pauses = await directoryPauses(db, tenantId, members);
  await withDom(async ({ container, clientRoot }) => {
    await act(async () => clientRoot.render(React.createElement(MembersContent, { members, pauses })));
    const details = container.querySelector('details');
    assert.equal(details.open, false);
    const summary = details.querySelector('summary');
    assert.match(summary.textContent, /PausedOther/);
    assert.doesNotMatch(summary.textContent, /Winter/);
    await act(async () => summary.click());
    assert.equal(details.open, true);
    assert.match(details.textContent, /Other — Winter break \(school\)/);
    assert.match(details.textContent, /January 18, 2027/);
    assert.match(details.textContent, /Paused by: Owner/);
  });
});

test('pause profile shows the reason and preserves both history views after resume', () => {
  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', pauseMocks);
  const { buildMemberTimeline } = load('lib/owner/member-timeline.ts');
  const adminEvents = [pauseEvent];
  const timeline = buildMemberTimeline({ membership: { id: memA, planName: 'Monthly' }, adminEvents });
  const render = changes => renderToStaticMarkup(React.createElement(MemberDetailContent, {
    member: { ...paused, adminEvents, timeline, ...changes },
  }));
  const active = render({ status: 'active', subscriptionStatus: 'active', pauseStart: null, pauseEnd: null });
  assert.doesNotMatch(active, /Pause reason:/);
  assert.equal(active.split('Other — Winter break (school)').length - 1, 2);
  const scheduled = render({ status: 'active', subscriptionStatus: 'active', adminEvents: [{ ...pauseEvent,
    note: pauseEvent.note.replace('Paused for', 'Pause scheduled for').replace('Other: Winter break (school)', 'travel') }] });
  assert.match(scheduled, /Scheduled by: Owner/);
  assert.match(scheduled, /Travel \/ Out of town/);
  const profile = render({});
  assert.match(profile, /Pause reason:/);
  assert.match(profile, /Paused by: Owner/);
  assert.equal(profile.split('Other — Winter break (school)').length - 1, 3);
});
