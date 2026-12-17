// The Meta ads report must honor the requested from/to: daily rows, window and
// summary all follow the request (report_meta_ads and Ask or jump read these).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
function load(file) {
  const filename = path.join(root, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (id.startsWith('@/')) return load(id.slice(2) + '.ts');
      if (id.startsWith('.')) return load(path.relative(root, path.resolve(path.dirname(filename), id)) + '.ts');
      return require(id);
    }, mod, mod.exports);
  return mod.exports;
}

const { seriesForRequest } = load('lib/marketing/series.ts');

// Stored history Nov 1 – Dec 15. Inside Dec 3–9 the rows add up to the Frisco
// figures from the acceptance run: $270.61 spend and 16 leads.
const weekSpend = [3866, 3866, 3866, 3866, 3866, 3866, 3865]; // 27061 minor units
const weekLeads = [2, 3, 2, 2, 3, 2, 2]; // 16
function day(date, spend, leads) {
  return { date, spend_minor: spend, impressions: spend * 3, inline_link_clicks: Math.round(spend / 100), leads, reach: null };
}
const daily = [];
for (let d = 1; d <= 30; d++) daily.push(day(`2026-11-${String(d).padStart(2, '0')}`, 5000, 4));
for (let d = 1; d <= 15; d++) {
  const date = `2026-12-${String(d).padStart(2, '0')}`;
  daily.push(d >= 3 && d <= 9 ? day(date, weekSpend[d - 3], weekLeads[d - 3]) : day(date, 9000, 7));
}
const campaignDaily = daily.map((row) => ({ ...row, id: 'c1', name: 'Frisco Leads' }));
const stored = { from: '2026-11-01', to: '2026-12-15' };
const input = { daily, campaign_daily: campaignDaily, reach_window: { ...stored, reach: 9999 } };

test('a requested range filters daily rows, sets the window and fills the summary', () => {
  const view = seriesForRequest(input, stored, { from: '2026-12-03', to: '2026-12-09' });
  assert.deepEqual(view.window, { from: '2026-12-03', to: '2026-12-09' });
  assert.deepEqual(view.coverage, { from: '2026-12-03', to: '2026-12-09' });
  assert.equal(view.daily.length, 7);
  assert.ok(view.daily.every((row) => row.date >= '2026-12-03' && row.date <= '2026-12-09'));
  assert.ok(view.campaign_daily.every((row) => row.date >= '2026-12-03' && row.date <= '2026-12-09'));
  assert.equal(view.summary.spend_minor, 27061);
  assert.equal((view.summary.spend_minor / 100).toFixed(2), '270.61');
  assert.equal(view.summary.leads, 16);
  assert.equal(view.summary.impressions, 27061 * 3);
  assert.equal(view.summary.inline_link_clicks, view.daily.reduce((s, r) => s + r.inline_link_clicks, 0));
  assert.equal(view.summary.cpl_minor, 27061 / 16);
  // Reach cannot be summed across days, so a sub-range does not borrow the account reach.
  assert.equal(view.summary.reach, null);
  assert.equal(view.partial, false);
});

test('without a range the summary covers the stored window instead of being null', () => {
  const view = seriesForRequest(input, stored, null);
  assert.deepEqual(view.window, stored);
  assert.equal(view.daily.length, daily.length);
  assert.equal(view.summary.spend_minor, daily.reduce((s, r) => s + r.spend_minor, 0));
  assert.equal(view.summary.reach, 9999);
});

test('the Marketing page keeps its full history but still gets the requested summary', () => {
  const view = seriesForRequest(input, stored, { from: '2026-12-03', to: '2026-12-09' }, true);
  assert.deepEqual(view.coverage, stored);
  assert.deepEqual(view.window, { from: '2026-12-03', to: '2026-12-09' });
  assert.equal(view.daily.length, daily.length);
  assert.equal(view.summary.spend_minor, 27061);
});

test('a range reaching past stored history is marked partial', () => {
  const view = seriesForRequest(input, stored, { from: '2026-10-25', to: '2026-11-02' });
  assert.equal(view.partial, true);
  assert.equal(view.daily.length, 2);
});

test('the meta route returns the requested window and summary, and only the page asks for full coverage', () => {
  const route = fs.readFileSync(path.join(root, 'app/api/owner/marketing/meta/route.ts'), 'utf8');
  const campaignBranch = route.slice(route.indexOf("if (level === 'campaign') {"), route.indexOf('await loadSavedAdHierarchy('));
  assert.match(campaignBranch, /seriesForRequest\(/);
  assert.match(campaignBranch, /summary: view\.summary/);
  assert.match(campaignBranch, /window: view\.window/);
  assert.doesNotMatch(campaignBranch, /summary: null/);
  assert.match(route, /searchParams\.get\('coverage'\) === 'full'/);
  const page = fs.readFileSync(path.join(root, 'app/owner/marketing/AdsTab.tsx'), 'utf8');
  assert.match(page, /params\.set\('coverage', 'full'\)/);
  const tool = fs.readFileSync(path.join(root, 'lib/agent/tools.ts'), 'utf8');
  const metaTool = tool.slice(tool.indexOf('report_meta_ads'), tool.indexOf('report_meta_ads') + 1500);
  assert.doesNotMatch(metaTool, /coverage/);
});
