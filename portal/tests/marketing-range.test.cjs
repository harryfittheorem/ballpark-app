const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
let harness;
const originalLoad = Module._load;
const originalResolve = Module._resolveFilename;
const originalTs = require.extensions['.ts'];
const react = {
  useState(initial) {
    const owner = harness;
    const index = owner.cursor++;
    if (!owner.slots[index]) owner.slots[index] = { value: initial };
    return [owner.slots[index].value, (next) => {
      const value = typeof next === 'function' ? next(owner.slots[index].value) : next;
      if (Object.is(value, owner.slots[index].value)) return;
      owner.slots[index].value = value;
      owner.dirty = true;
    }];
  },
  useEffect(effect, deps) {
    const owner = harness;
    const index = owner.cursor++;
    const previous = owner.slots[index];
    if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
    owner.effects.push(() => {
      previous?.cleanup?.();
      owner.slots[index] = { deps, cleanup: effect() };
    });
  },
};
Module._load = function (request) {
  if (request === 'react') return react;
  if (request === 'next/navigation') return {
    usePathname: () => '/owner/marketing',
    // Deliberately stale: the surrounding portal changes the browser URL
    // without remounting this screen or refreshing Next's router snapshot.
    useSearchParams: () => new URLSearchParams(harness.nextSearch),
    useRouter: () => ({ replace: () => { harness.routerCalls++; } }),
  };
  return originalLoad.apply(this, arguments);
};
Module._resolveFilename = function (request, parent, ...rest) {
  const base = request.startsWith('@/') ? path.join(root, request.slice(2))
    : request.startsWith('.') ? path.resolve(path.dirname(parent.filename), request) : null;
  if (base && fs.existsSync(`${base}.ts`)) return originalResolve.call(this, `${base}.ts`, parent, ...rest);
  return originalResolve.call(this, request, parent, ...rest);
};
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
let useReportRange, resolveReportRange, viewForRange, aggregateAdDaily;
try {
  ({ useReportRange } = require('../app/owner/marketing/useReportRange.ts'));
  ({ resolveReportRange } = require('../lib/marketing/metrics.ts'));
  ({ viewForRange, aggregateAdDaily } = require('../lib/marketing/series.ts'));
} finally {
  Module._load = originalLoad;
  Module._resolveFilename = originalResolve;
  if (originalTs) require.extensions['.ts'] = originalTs;
  else delete require.extensions['.ts'];
}

function mount(search = '?tab=ads&view=overview') {
  const previousWindow = global.window;
  const target = new EventTarget();
  let url = new URL(`https://preview.example/owner/marketing${search}`);
  const state = { nextRouterState: true };
  const owner = harness = { slots: [], effects: [], cursor: 0, dirty: false, routerCalls: 0, nextSearch: '?tab=calendar' };
  global.window = {
    get location() { return url; },
    history: {
      state,
      replaceState(nextState, _, href) { this.state = nextState; url = new URL(href, url); },
      pushState(nextState, _, href) { this.state = nextState; url = new URL(href, url); },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
  return {
    render() {
      harness = owner;
      let result;
      for (let pass = 0; pass < 10; pass++) {
        owner.cursor = 0;
        owner.dirty = false;
        result = useReportRange();
        owner.effects.splice(0).forEach((effect) => effect());
        if (!owner.dirty) return result;
      }
      throw new Error('Hook did not settle');
    },
    get routerCalls() { return owner.routerCalls; },
    state,
    close() {
      owner.slots.forEach((slot) => slot?.cleanup?.());
      global.window = previousWindow;
    },
  };
}

test('date changes update mounted reports after lightweight tab navigation', () => {
  const screen = mount('?tab=ads&view=overview&location=frisco&preview=1');
  try {
    let range = screen.render();
    assert.equal(range.rangeId, 'last_7');
    range.setRange({ id: 'last_30' });
    range = screen.render();
    assert.equal(range.rangeId, 'last_30');
    const params = new URLSearchParams(window.location.search);
    assert.equal(params.get('tab'), 'ads');
    assert.equal(params.get('location'), 'frisco');
    assert.equal(params.get('preview'), '1');
    assert.equal(params.get('view'), 'overview');
    assert.equal(screen.routerCalls, 0);
    assert.equal(window.history.state, screen.state);
  } finally { screen.close(); }
});

test('custom inputs retain the first date while the second is still empty', () => {
  const screen = mount();
  try {
    screen.render().setRange({ id: 'custom' });
    screen.render().setRange({ id: 'custom', from: '2026-11-01', to: null });
    assert.equal(screen.render().from, '2026-11-01');
    screen.render().setRange({ id: 'custom', from: '2026-11-01', to: '2026-11-30' });
    assert.equal(screen.render().to, '2026-11-30');
    screen.render().setRange({ id: 'yesterday' });
    const range = screen.render();
    assert.equal(range.rangeId, 'yesterday');
    assert.equal(range.from, null);
    assert.equal(range.to, null);
  } finally { screen.close(); }
});

test('browser navigation updates the report range and preserves URL fragments', () => {
  const screen = mount('?tab=ads&range=last_30#performance');
  try {
    assert.equal(screen.render().rangeId, 'last_30');
    screen.render().setRange({ id: 'last_7' });
    assert.equal(window.location.hash, '#performance');
    window.history.pushState(window.history.state, '', '?tab=ads&range=yesterday');
    window.dispatchEvent(new Event('popstate'));
    assert.equal(screen.render().rangeId, 'yesterday');
  } finally { screen.close(); }
});

test('7 days, 30 days and yesterday recalculate KPIs, campaigns and ads from the same saved rows', () => {
  const screen = mount();
  const oldFetch = global.fetch;
  global.fetch = () => { throw new Error('A covered preset must not fetch'); };
  try {
    const daily = Array.from({ length: 30 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 11, 4 - index)).toISOString().slice(0, 10),
      spend_minor: 100, impressions: 1000, inline_link_clicks: 10, leads: 1,
    }));
    const report = { daily, campaign_daily: daily.map((day) => ({ ...day, id: 'campaign', name: 'Campaign' })), reach_window: null };
    const adDaily = daily.map((day) => ({ ...day, id: 'ad', name: 'Ad' }));
    const totals = [];
    for (const [id, days] of [['last_7', 7], ['last_30', 30], ['yesterday', 1]]) {
      screen.render().setRange({ id });
      const selected = screen.render();
      const window = resolveReportRange(selected.rangeId, 'America/Chicago', new Date('2026-12-05T18:00:00Z'));
      const view = viewForRange(report, window.from, window.to);
      assert.equal(view.daily.length, days);
      assert.equal(view.summary.spend_minor, days * 100);
      assert.equal(view.campaigns[0].spend_minor, days * 100);
      assert.equal(aggregateAdDaily(adDaily, window.from, window.to)[0].spend_minor, days * 100);
      totals.push(view.summary.spend_minor);
    }
    assert.equal(new Set(totals).size, 3);
    assert.equal(screen.routerCalls, 0);
  } finally { global.fetch = oldFetch; screen.close(); }
});
