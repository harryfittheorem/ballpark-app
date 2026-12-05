const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
let active;
const react = {
  useState(value) {
    const h = active, i = h.index++;
    if (!h.slots[i]) h.slots[i] = { value };
    return [h.slots[i].value, (next) => {
      h.slots[i].value = typeof next === 'function' ? next(h.slots[i].value) : next;
    }];
  },
  useRef(value) {
    const h = active, i = h.index++;
    return h.slots[i] ??= { current: value };
  },
  useCallback(fn, deps) {
    const h = active, i = h.index++, old = h.slots[i];
    if (old && deps.every((value, index) => Object.is(value, old.deps[index]))) return old.fn;
    h.slots[i] = { fn, deps };
    return fn;
  },
  useEffect(effect, deps) {
    const h = active, i = h.index++, old = h.slots[i];
    if (old && deps.every((value, index) => Object.is(value, old.deps[index]))) return;
    h.effects.push(() => {
      old?.cleanup?.();
      h.slots[i] = { deps, cleanup: effect() };
    });
  },
};
const oldLoad = Module._load, oldTs = require.extensions['.ts'];
Module._load = function (name) { return name === 'react' ? react : oldLoad.apply(this, arguments); };
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText, filename);
let useCampaignDrilldown, useAdInspection;
try {
  ({ useCampaignDrilldown } = require('../app/owner/marketing/useCampaignDrilldown.ts'));
  ({ useAdInspection } = require('../app/owner/marketing/useAdInspection.ts'));
}
finally {
  Module._load = oldLoad;
  if (oldTs) require.extensions['.ts'] = oldTs;
  else delete require.extensions['.ts'];
}
const adsets = '/api/owner/marketing/meta?level=adset&parent=campaign-1&from=2026-11-05&to=2026-12-04';
const ads = '/api/owner/marketing/meta?level=ad&parent=adset-1&from=2026-11-05&to=2026-12-04';
const body = (state, entities = [], message = null) => ({
  entities, sync: { state, last_success_at: state === 'ready' ? '2026-12-05T17:00:00Z' : null, message },
});
const response = (data, ok = true) => ({ ok, json: async () => data });
function mount(fetcher, hook = useCampaignDrilldown) {
  const oldWindow = global.window, oldFetch = global.fetch;
  const h = active = { slots: [], effects: [], index: 0, url: null, refresh: 0, timers: new Map(), requests: [], timerId: 0 };
  global.window = {
    location: { origin: 'https://preview.example' },
    setTimeout(fn, delay) { const id = ++h.timerId; h.timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { h.timers.delete(id); },
  };
  global.fetch = async (url, options) => { h.requests.push({ url, signal: options.signal }); return fetcher(url); };
  const screen = {
    render(url = h.url, refresh = h.refresh) {
      h.url = url; h.refresh = refresh; h.index = 0; active = h;
      const value = hook(url, refresh);
      h.effects.splice(0).forEach((effect) => effect());
      return value;
    },
    async settle() {
      for (let i = 0; i < 8; i++) await Promise.resolve();
      return screen.render();
    },
    async poll() {
      const [id, timer] = h.timers.entries().next().value;
      h.timers.delete(id); assert.equal(timer.delay, 10_000); timer.fn();
      return screen.settle();
    },
    get requests() { return h.requests; },
    get timers() { return h.timers.size; },
    close() { h.slots.forEach((slot) => slot?.cleanup?.()); global.window = oldWindow; global.fetch = oldFetch; },
  };
  return screen;
}
test('first drill import polls saved data and displays the ad set automatically', async () => {
  const data = [body('importing'), body('ready', [{ id: 'adset-1' }])];
  const screen = mount(() => response(data.shift()));
  try {
    assert.equal(screen.render(adsets).importing, true);
    assert.equal((await screen.settle()).importing, true);
    const ready = await screen.poll();
    assert.equal(ready.importing, false);
    assert.equal(ready.report.entities[0].id, 'adset-1');
    assert.equal(screen.timers, 0);
    assert.ok(screen.requests.every((request) => request.url === adsets));
  } finally { screen.close(); }
});
test('an ad set opens its ads and immediately hides the previous level rows', async () => {
  const screen = mount((url) => response(body('ready', [{ id: url === ads ? 'ad-1' : 'adset-1' }])));
  try {
    screen.render(adsets); await screen.settle();
    assert.equal(screen.render(ads).report, null);
    assert.equal((await screen.settle()).report.entities[0].id, 'ad-1');
    assert.deepEqual(screen.requests.map((request) => request.url), [adsets, ads]);
  } finally { screen.close(); }
});
test('late polls from an old campaign cannot overwrite the selected campaign', async () => {
  let resolveOld, calls = 0;
  const other = adsets.replace('campaign-1', 'campaign-2');
  const screen = mount((url) => url === other ? response(body('ready', [{ id: 'other' }]))
    : calls++ === 0 ? response(body('importing')) : new Promise((resolve) => { resolveOld = resolve; }));
  try {
    screen.render(adsets); await screen.settle(); await screen.poll();
    screen.render(other); await screen.settle();
    assert.equal(screen.requests[1].signal.aborted, true);
    resolveOld(response(body('ready', [{ id: 'old' }])));
    assert.equal((await screen.settle()).report.entities[0].id, 'other');
    assert.equal(screen.timers, 0);
  } finally { screen.close(); }
});
test('failed requests expose an error; only completed empty reports are empty', async () => {
  const data = [response({ error: 'Saved details unavailable' }, false), response(body('ready'))];
  const screen = mount(() => data.shift());
  try {
    screen.render(adsets);
    const failed = await screen.settle();
    assert.equal(failed.error, 'Saved details unavailable');
    assert.equal(failed.importing, false);
    failed.retry(); screen.render();
    const empty = await screen.settle();
    assert.deepEqual(empty.report.entities, []);
    assert.equal(empty.error, null);
  } finally { screen.close(); }
});
test('manual refresh applies once; automatic database polls never repeat refresh=1', async () => {
  const data = [body('ready'), body('importing'), body('ready', [{ id: 'adset-1' }])];
  const screen = mount(() => response(data.shift()));
  try {
    screen.render(adsets); await screen.settle();
    screen.render(adsets, 1); await screen.settle(); await screen.poll();
    assert.equal(new URL(screen.requests[1].url, 'https://preview.example').searchParams.get('refresh'), '1');
    assert.equal(screen.requests[2].url, adsets);
  } finally { screen.close(); }
});
test('provider retry status is not presented as a successful empty result', async () => {
  const screen = mount(() => response(body('error', [], 'Facebook details are delayed.')));
  try {
    screen.render(adsets);
    const failed = await screen.settle();
    assert.equal(failed.error, 'Facebook details are delayed.');
    assert.equal(failed.importing, false);
    assert.equal(screen.timers, 0);
  } finally { screen.close(); }
});
test('returning to campaigns cancels child requests and scheduled polls', async () => {
  const screen = mount(() => response(body('importing')));
  try {
    screen.render(adsets); await screen.settle();
    assert.equal(screen.timers, 1);
    assert.equal(screen.render(null).report, null);
    assert.equal(screen.timers, 0);
    assert.equal(screen.requests[0].signal.aborted, true);
    assert.equal(screen.requests.length, 1);
  } finally { screen.close(); }
});

test('opening, reopening and switching saved ad details never requests a Meta preview', () => {
  const screen = mount(() => { throw new Error('No preview requests for saved details'); }, useAdInspection);
  try {
    screen.render('frisco', false).open({ id: 'ad-1', name: 'Saved first ad' });
    let current = screen.render();
    assert.equal(current.mode, 'saved');
    assert.equal(current.ad.id, 'ad-1');
    current.open({ id: 'ad-2', name: 'Saved second ad' });
    current = screen.render();
    assert.equal(current.ad.id, 'ad-2');
    assert.equal(current.src, null);
    assert.equal(current.loading, false);
    assert.equal(screen.requests.length, 0);
  } finally { screen.close(); }
});

test('only the explicit live action fetches a correctly scoped placement preview', async () => {
  const screen = mount(() => response({ src: 'https://www.facebook.com/preview/test' }), useAdInspection);
  try {
    screen.render('frisco', true).open({ id: '123', name: 'Saved ad' });
    screen.render().live('stories');
    assert.equal(screen.render().loading, true);
    const live = await screen.settle();
    assert.equal(live.mode, 'live');
    assert.equal(live.src, 'https://www.facebook.com/preview/test');
    const params = new URL(screen.requests[0].url, 'https://preview.example').searchParams;
    assert.equal(params.get('ad'), '123');
    assert.equal(params.get('location'), 'frisco');
    assert.equal(params.get('placement'), 'stories');
    assert.equal(params.get('preview'), '1');
    live.live('stories');
    assert.equal(screen.requests.length, 1, 'Selecting the current live placement again is not another Meta call');
    live.saved();
    assert.equal(screen.render().mode, 'saved');
    assert.equal(screen.requests.length, 1);
  } finally { screen.close(); }
});

test('switching back to saved details cancels a live request and ignores its late response', async () => {
  let resolveLive;
  const screen = mount(() => new Promise(resolve => { resolveLive = resolve; }), useAdInspection);
  try {
    screen.render('frisco', false).open({ id: '123', name: 'First' });
    screen.render().live();
    screen.render().open({ id: '456', name: 'Second' });
    screen.render();
    assert.equal(screen.requests[0].signal.aborted, true);
    resolveLive(response({ src: 'https://www.facebook.com/old-preview' }));
    const current = await screen.settle();
    assert.equal(current.mode, 'saved');
    assert.equal(current.ad.id, '456');
    assert.equal(current.src, null);
  } finally { screen.close(); }
});

test('live errors are visible and changing location closes the selected ad', async () => {
  const screen = mount(() => response({ error: 'Meta preview unavailable' }, false), useAdInspection);
  try {
    screen.render('frisco', false).open({ id: '123', name: 'Ad' });
    screen.render().live();
    assert.equal((await screen.settle()).error, 'Meta preview unavailable');
    screen.render().saved();
    assert.equal(screen.render().error, null);
    screen.render('other-location', false);
    assert.equal((await screen.settle()).ad, null);
  } finally { screen.close(); }
});
