const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');

function load(file, mocks = {}) {
  const filename = path.join(root, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  function scopedRequire(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.startsWith('@/') || id.startsWith('.')) {
      const target = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(filename), id);
      const found = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (found) return load(path.relative(root, found), mocks);
    }
    return require(id);
  }
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(scopedRequire, mod, mod.exports);
  return mod.exports;
}

const { resolveRevenueRange, parseRevenueRange, buildRevenueTrend } = load('lib/reports/dateRange.ts');
// 2026-12-19 is a Saturday.
const today = '2026-12-19';

test('every preset resolves to the expected calendar days', () => {
  for (const [id, from, to] of [
    ['today', today, today],
    ['yesterday', '2026-12-18', '2026-12-18'],
    ['this_week', '2026-12-13', today],
    ['last_week', '2026-12-06', '2026-12-12'],
    ['last_7', '2026-12-12', '2026-12-18'],
    ['last_30', '2026-11-19', '2026-12-18'],
    ['last_90', '2026-09-20', '2026-12-18'],
    ['mtd', '2026-12-01', today],
    ['last_month', '2026-11-01', '2026-11-30'],
    ['qtd', '2026-10-01', today],
    ['ytd', '2026-01-01', today],
    ['last_year', '2025-01-01', '2025-12-31'],
  ]) assert.deepEqual(resolveRevenueRange(id, today), { id, from, to }, id);
});

test('URL parameters default safely and keep old start/end links working', () => {
  const fallback = { id: 'last_30', from: '2026-11-19', to: '2026-12-18' };
  assert.deepEqual(parseRevenueRange({}, today), fallback);
  for (const params of [
    { range: 'nonsense' },
    { range: 'custom' },
    { range: 'custom', start: '2026-02-30', end: '2026-03-01' },
    { range: 'custom', start: '2026-03-02', end: '2026-03-01' },
    { range: 'custom', start: '2020-01-01', end: '2026-01-01' },
  ]) assert.deepEqual(parseRevenueRange(params, today), fallback, JSON.stringify(params));
  assert.deepEqual(parseRevenueRange({ start: '2026-01-05', end: '2026-01-09' }, today), { id: 'custom', from: '2026-01-05', to: '2026-01-09' });
});

test('trend buckets cover the whole range by day, week or month', () => {
  const events = [{ day: '2026-12-02', amount: 10, planType: 'eft' }, { day: '2026-12-02', amount: 5, planType: 'otc' }];
  const daily = buildRevenueTrend(events, '2026-12-01', '2026-12-31');
  assert.equal(daily.length, 31);
  assert.deepEqual(daily[1], { key: '2026-12-02', label: 'Dec 2', eft: 10, otc: 5, total: 15 });
  const weekly = buildRevenueTrend(events, '2026-10-01', '2026-12-18');
  assert.equal(weekly.length, 12);
  assert.equal(weekly.reduce((sum, p) => sum + p.total, 0), 15);
  const monthly = buildRevenueTrend(events, '2025-12-01', '2026-12-18');
  assert.equal(monthly.length, 13);
  assert.equal(monthly[0].label, 'Dec 25');
});

function client(pages) {
  const calls = [];
  return { calls, from(table) {
    const filters = {};
    let columns = '';
    const query = {
      select(value) { columns = value; return query; },
      eq() { return query; }, order() { return query; },
      gte(key, value) { filters.gte = value; return query; },
      lt(key, value) { filters.lt = value; return query; },
      range(from, to) {
        calls.push({ table, columns, from, to, ...filters });
        return Promise.resolve({ data: pages(from, to), error: null });
      },
      then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
    };
    return query;
  } };
}

test('range totals use Central day boundaries and read past the first page', async () => {
  const { getRevenueReportsData } = load('lib/supabase/ownerQueries.ts');
  const payment = { amount_cents: 100, created_at: '2026-12-02T18:00:00Z', memberships: { plan_type: 'eft', plan_name: 'Unlimited' } };
  const db = client((from) => (from === 0 ? Array(1000).fill(payment) : from === 1000 ? [{ ...payment, memberships: null, pos_order_id: 'sale' }] : []));
  const data = await getRevenueReportsData(db, 'tenant', { from: '2026-12-01', to: '2026-12-18' });
  assert.equal(data.eftVsOtc.eftTotal, 1000);
  assert.equal(data.eftVsOtc.otcTotal, 1);
  assert.equal(data.eftVsOtc.retailCount, 1);
  assert.equal(data.trend.reduce((sum, p) => sum + p.total, 0), 1001);
  const ranged = db.calls.filter(call => call.columns.includes('plan_name'));
  assert.deepEqual(ranged.map(call => call.from), [0, 1000]);
  assert.equal(ranged[0].gte, '2026-12-01T06:00:00.000Z');
  assert.equal(ranged[0].lt, '2026-12-19T06:00:00.000Z');
});

test('the page shows the picker and only the owner sections', () => {
  const { RevenueReportsContent } = load('app/owner/revenue-reports/RevenueReportsContent.tsx', {
    'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => '/owner/revenue-reports', useSearchParams: () => new URLSearchParams() },
    'next/link': { __esModule: true, default: ({ href, children }) => React.createElement('a', { href }, children) },
  });
  const render = (eftTotal) => renderToStaticMarkup(React.createElement(RevenueReportsContent, {
    range: { id: 'last_30', from: '2026-11-19', to: '2026-12-18' },
    today,
    transactions: [],
    data: {
      eftVsOtc: { eftTotal, otcTotal: 0, eftCount: 1, otcCount: 0, eftMomPct: 5, otcMomPct: 5 },
      monthly: [], programBreakdown: [], cohortRetention: [],
      packages: [{ name: 'Unlimited', planType: 'eft', price: 200, activeCount: 1, mrr: 200, collected: 150, pctRevenue: 100, ltv: 1200 }],
      trend: [{ key: '2026-12-02', label: 'Dec 2', eft: eftTotal, otc: 0, total: eftTotal }],
    },
  }));
  const html = render(150);
  for (const text of ['Last 30 days', 'Nov 19, 2026', 'Revenue Trend', 'Revenue by Package', 'Collected', '$150']) assert.ok(html.includes(text), text);
  for (const text of ['6-Month Trend', 'Sessions by Program', 'LTV', 'Cohort Retention', 'MoM', 'Report Date Window', 'Filter by date range']) assert.ok(!html.includes(text), text);
  const empty = render(0);
  assert.match(empty, /No revenue in this period/);
  assert.match(empty, /Last 30 days/);
});

const reactMocks = {
  'next/navigation': { useRouter: () => ({ push() {} }) },
  'next/link': { __esModule: true, default: ({ href, children }) => React.createElement('a', { href }, children) },
};

test('retention uses the month picker and hides the placeholder panels', () => {
  const { lastMonths } = load('components/owner/MonthRangePicker.tsx', reactMocks);
  assert.deepEqual(lastMonths('last_3', '2026-11'), { id: 'last_3', from: '2026-09', to: '2026-11' });
  assert.deepEqual(lastMonths('last_12', '2026-11'), { id: 'last_12', from: '2025-12', to: '2026-11' });
  const { RetentionReportContent } = load('components/owner/RetentionReportContent.tsx', reactMocks);
  const data = {
    scope: 'owner', locations: [{ id: 'l1', tenant_id: 't', name: 'One', timezone: 'America/Chicago', recorded_at: '2026-01-01' }],
    memberships: [], segments: [], coverage: [], policies: [], names: {}, issues: [], asOf: '2026-12-19T12:00:00Z',
    finance: { available: false, reason: 'No finance' }, instructors: { available: false, reason: 'No instructors' }, pauseAnalytics: null,
  };
  const html = renderToStaticMarkup(React.createElement(RetentionReportContent, { data, mode: 'retention' }));
  assert.match(html, /Last completed month/);
  assert.match(html, /Nov 2026/);
  for (const text of ['aria-label="Period"', 'Scope benchmark', 'Instructor attribution']) assert.ok(!html.includes(text), text);
  const churn = renderToStaticMarkup(React.createElement(RetentionReportContent, { data, mode: 'churn' }));
  for (const text of ['aria-label="Period"', 'Scope benchmark', 'Instructor attribution']) assert.ok(churn.includes(text), text);
});

test('engagement groups members by days since their last session', () => {
  const { EngagementContent } = load('app/owner/engagement/EngagementContent.tsx', reactMocks);
  const members = [3, 30, null].map((days, i) => ({
    id: String(i), kidId: 'k', name: `Member ${i}`, age: '12U', status: 'active', engagementScore: 90,
    lastSession: 'x', lastActive: 'x', daysSinceLastSession: days,
  }));
  const html = renderToStaticMarkup(React.createElement(EngagementContent, { members }));
  assert.match(html, /25d\+<span[^>]*>2</);
  assert.ok(!html.includes('Urgent Alerts'));
  assert.ok(html.includes('Needs Outreach'));
});
