const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
let database;
const load = Module._load;
Module._load = function(request, parent, main) {
  if (request === 'server-only') return {};
  if (request.endsWith('/supabase/serviceClient')) return { createServiceClient: () => database };
  return load.apply(this, arguments);
};
const resolve = Module._resolveFilename;
Module._resolveFilename = function(request, parent, main, options) {
  if (request.startsWith('.')) {
    const file = path.resolve(path.dirname(parent.filename), request);
    if (fs.existsSync(`${file}.ts`)) return `${file}.ts`;
  }
  return resolve.call(this, request, parent, main, options);
};
require.extensions['.ts'] = (module, filename) => {
  if (!filename.startsWith(root)) throw new Error('Unexpected TypeScript dependency');
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename);
};
const { savedReportKey, reportSync, loadSavedReport, loadSavedAdHierarchy, loadSavedCreatives } = require('../lib/marketing/meta/savedReports.ts');
const { hasAdHierarchy, loadedAdHierarchy, savedHierarchyEntities } = require('../lib/marketing/meta/hierarchy.ts');
const { fetchAdDaily } = require('../lib/marketing/meta/insights.ts');
const { replaceDays, incrementalWindow, safeSnapshot, providerCooldown, runReportingSync } = require('../lib/marketing/meta/syncWorker.ts');
const account = 'act_123';
const at = Date.parse('2026-12-05T12:00:00Z');
const snapshot = (changes = {}) => ({
  cache_key: 'test', account_id: account, kind: 'series', state: 'idle',
  range_from: '2025-11-01', range_to: '2026-12-05',
  last_success_at: new Date(at).toISOString(), next_attempt_at: new Date(at).toISOString(),
  payload: { value: {}, from: '2025-11-01', to: '2026-12-05', full_sync_at: new Date(at).toISOString() },
  ...changes,
});

test('daily coverage keys are shared across users, locations and date selections', () => {
  assert.equal(savedReportKey(account, 'series', '2026-01-01', '2026-12-01'),
    savedReportKey(account, 'series', '2026-02-01', '2026-12-05'));
  assert.notEqual(savedReportKey(account, 'series'), savedReportKey('act_456', 'series'));
});
test('non-additive metrics retain separate exact-range and parent keys', () => {
  assert.notEqual(savedReportKey(account,'ads-range','2026-01-01','2026-01-07'),
    savedReportKey(account,'ads-range','2026-01-01','2026-01-30'));
  assert.notEqual(savedReportKey(account,'children-ad','2026-01-01','2026-01-07','1'),
    savedReportKey(account,'children-ad','2026-01-01','2026-01-07','2'));
});
test('reports become stale after one hour; creatives remain fresh for a day', () => {
  assert.equal(reportSync(snapshot(), at+3_599_999).stale, false);
  assert.equal(reportSync(snapshot(), at+3_600_000).stale, true);
  assert.equal(reportSync(snapshot({kind:'creatives'}), at+3_600_000).stale, false);
});
test('initial import has no fabricated successful sync timestamp', () => {
  const sync = reportSync(snapshot({payload:null,last_success_at:null,state:'queued'}),at);
  assert.equal(sync.state,'importing');
  assert.equal(sync.last_success_at,null);
});
test('failed refresh exposes error while retaining successful timestamp', () => {
  const sync = reportSync(snapshot({state:'error'}),at+3_600_001);
  assert.equal(sync.state,'error');
  assert.equal(sync.last_success_at,new Date(at).toISOString());
  assert.ok(sync.message.includes('Saved results'));
});
test('incremental sync refreshes recent attribution, full reconciliation runs daily', () => {
  assert.deepEqual(incrementalWindow(snapshot(),at),{from:'2026-11-07',to:'2026-12-05',full:false});
  assert.equal(incrementalWindow(snapshot(),at+86_400_001).full,true);
  assert.equal(incrementalWindow(snapshot({range_from:'2024-12-01'}),at).full,true);
});
test('replace refreshed dates includes removals and does not double count', () => {
  const previous=[{date:'2026-01-01',value:1},{date:'2026-01-02',value:2},{date:'2026-01-03',value:3}];
  assert.deepEqual(replaceDays(previous,[{date:'2026-01-03',value:4}],'2026-01-02','2026-01-03'),
    [{date:'2026-01-01',value:1},{date:'2026-01-03',value:4}]);
});
test('Meta usage and Retry-After produce durable cooldown durations', () => {
  assert.equal(providerCooldown(new Headers({'retry-after':'3600'}),at),3600);
  assert.equal(providerCooldown(new Headers({'retry-after':new Date(at+120000).toUTCString()}),at),120);
  assert.equal(providerCooldown(new Headers({'x-app-usage':'{"call_count":81}'})),900);
  assert.equal(providerCooldown(new Headers({'x-business-use-case-usage':'{"123":[{"estimated_time_to_regain_access":60}]}'})),3600);
  assert.equal(providerCooldown(new Headers({'x-app-usage':'invalid'})),0);
});
test('snapshots strip credential-bearing strings and paging fields', () => {
  assert.deepEqual(safeSnapshot({paging:{next:'sensitive'},url:'https://x.test/?access_token=hidden',name:'safe'}),{url:null,name:'safe'});
});
test('saved report requests read the database and never call Facebook', async () => {
  const oldFetch=global.fetch;
  global.fetch=()=>{throw new Error('Network must not be called');};
  try {
    const calls=[];
    database={rpc:async(name,args)=>{calls.push({name,args});return {data:snapshot({payload:{value:{daily:[1]},from:'2025-11-01',to:'2026-12-05'}}),error:null};}};
    const result=await loadSavedReport(account,'series',{from:'2026-01-01',to:'2026-12-05'});
    assert.deepEqual(result.value,{daily:[1]});
    assert.equal(calls.length,1);
    assert.equal(calls[0].name,'request_marketing_report');
    assert.equal(calls[0].args.p_refresh,false);
  } finally {global.fetch=oldFetch;}
});
test('missing storage fails explicitly instead of falling back to Meta', async () => {
  database={rpc:async()=>({error:{code:'PGRST202'},data:null})};
  await assert.rejects(loadSavedReport(account,'series'),/migration and worker/);
});
test('idle or leased worker makes no provider calls', async () => {
  const names=[];
  database={rpc:async(name)=>{names.push(name);return {error:null,data:name==='claim_marketing_report'?[]:0};}};
  assert.deepEqual(await runReportingSync(),{state:'idle'});
  assert.deepEqual(names,['queue_due_marketing_reports','claim_marketing_report']);
});
test('worker saves a successful profile import without exposing credentials', async () => {
  const fetchBefore=global.fetch;
  const tokenBefore=process.env.META_SYSTEM_USER_TOKEN;
  process.env.META_SYSTEM_USER_TOKEN='unit-test-meta-token';
  let finished;
  let networkCalls=0;
  database={
    rpc:async(name,args)=>{
      if(name==='claim_marketing_report') return {data:[snapshot({kind:'profile',payload:null,lease_token:'lease-1',range_from:null,range_to:null})],error:null};
      if(name==='finish_marketing_report') {finished=args;return {data:true,error:null};}
      return {data:0,error:null};
    },
    from:(table)=>({
      select(){return this;},
      eq(){return this;},
      limit:async()=>({data:[{location_id:'test-location'}],error:null}),
      single:async()=>({data:{pause_until:'2000-01-01T00:00:00Z'},error:null}),
    }),
  };
  global.fetch=async()=>{networkCalls++;return new Response(JSON.stringify({timezone_name:'America/Chicago',currency:'USD',name:'Test account'}),{status:200});};
  try {
    assert.deepEqual(await runReportingSync(),{state:'synced',kind:'profile'});
    assert.equal(networkCalls,1);
    assert.equal(finished.p_payload.value.currency,'USD');
    assert.equal(finished.p_error,null);
    assert.equal(JSON.stringify(finished).includes('unit-test-meta-token'),false);
  } finally {
    global.fetch=fetchBefore;
    if(tokenBefore===undefined) delete process.env.META_SYSTEM_USER_TOKEN;
    else process.env.META_SYSTEM_USER_TOKEN=tokenBefore;
  }
});
test('worker schedules a retry instead of overwriting stored data when the provider fails', async () => {
  const fetchBefore=global.fetch;
  const tokenBefore=process.env.META_SYSTEM_USER_TOKEN;
  process.env.META_SYSTEM_USER_TOKEN='unit-test-meta-token';
  let finished;
  let calls=0;
  database={
    rpc:async(name,args)=>{
      if(name==='claim_marketing_report') return {data:[snapshot({kind:'profile',lease_token:'lease-2'})],error:null};
      if(name==='finish_marketing_report') {finished=args;return {data:true,error:null};}
      return {data:0,error:null};
    },
    from:()=>({
      select(){return this;},eq(){return this;},
      limit:async()=>({data:[{}],error:null}),
      single:async()=>({data:{pause_until:'2000-01-01T00:00:00Z'},error:null}),
    }),
  };
  global.fetch=async()=>{calls++;return new Response(JSON.stringify({error:{code:4,message:'provider private details'}}),{status:429});};
  try {
    assert.deepEqual(await runReportingSync(),{state:'retry_scheduled',kind:'profile'});
    assert.equal(calls,1,'No immediate Facebook retry');
    assert.equal(finished.p_payload,null);
    assert.ok(finished.p_error);
    assert.equal(finished.p_error.includes('private details'),false);
  } finally {
    global.fetch=fetchBefore;
    if(tokenBefore===undefined) delete process.env.META_SYSTEM_USER_TOKEN;
    else process.env.META_SYSTEM_USER_TOKEN=tokenBefore;
  }
});
test('all report routes authorize first and contain no provider fetch calls', () => {
  for (const suffix of ['route.ts','ads/route.ts','audience/route.ts']) {
    const source=fs.readFileSync(path.join(root,'app/api/owner/marketing/meta',suffix),'utf8');
    assert.ok(source.includes('requireMarketingReporting('));
    assert.ok(source.includes('loadSavedReport'));
    assert.doesNotMatch(source, /await fetch(AccountNode|AccountSeries|AdDaily|AdAggregate|AudienceBreakdowns|ChildEntities)\(/);
  }
});

const hierarchyRow = (changes = {}) => ({
  date: '2026-12-01', id: 'ad-1', name: 'Ad one',
  campaign_id: 'campaign-1', campaign_name: 'Campaign one',
  adset_id: 'adset-1', adset_name: 'Ad set one',
  spend_minor: 100, impressions: 100, inline_link_clicks: 5,
  leads: 1, frequency: null, ...changes,
});
const hierarchy = (rows = [hierarchyRow()]) => ({
  hierarchy_version: 1, rows, currency: 'USD', incomplete: false,
});

test('one existing ad-daily Facebook request imports both parent IDs and names', async () => {
  const tokenBefore = process.env.META_SYSTEM_USER_TOKEN;
  process.env.META_SYSTEM_USER_TOKEN = 'unit-test-meta-token';
  const requests = [];
  try {
    const loaded = await fetchAdDaily(account, '2026-12-01', '2026-12-02', {
      minGapMs: 0,
      fetchImpl: async (url) => {
        requests.push(new URL(url));
        return new Response(JSON.stringify({ data: [{
          ad_id: 'ad-1', ad_name: 'Ad one', campaign_id: 'campaign-1', campaign_name: 'Campaign one',
          adset_id: 'adset-1', adset_name: 'Ad set one', date_start: '2026-12-01',
          spend: '1.00', impressions: '100', inline_link_clicks: '5', account_currency: 'USD',
        }] }));
      },
    });
    assert.equal(requests.length, 1);
    for (const field of ['campaign_id', 'campaign_name', 'adset_id', 'adset_name']) {
      assert.ok(requests[0].searchParams.get('fields').split(',').includes(field));
      assert.ok(loaded.rows[0][field]);
    }
  } finally {
    if (tokenBefore === undefined) delete process.env.META_SYSTEM_USER_TOKEN;
    else process.env.META_SYSTEM_USER_TOKEN = tokenBefore;
  }
});

test('saved hierarchy drills every parent and date from one dataset with correct ratios', () => {
  const saved = hierarchy([
    hierarchyRow(),
    hierarchyRow({ date: '2026-12-02', spend_minor: 200, leads: 2 }),
    hierarchyRow({ id: 'ad-2', spend_minor: 0, leads: 0 }),
    hierarchyRow({ id: 'outside-campaign', campaign_id: 'campaign-2', adset_id: 'adset-2' }),
    hierarchyRow({ date: '2026-11-01', id: 'outside-dates' }),
  ]);
  const sets = savedHierarchyEntities(saved, 'adset', 'campaign-1', '2026-12-01', '2026-12-02');
  assert.equal(sets.length, 1);
  assert.equal(sets[0].id, 'adset-1');
  assert.equal(sets[0].spend_minor, 300);
  assert.equal(sets[0].leads, 3);
  assert.equal(sets[0].cpl_minor, 100);
  assert.equal(sets[0].cpc_minor, 20);
  assert.equal(sets[0].link_ctr, 0.05);
  assert.equal(sets[0].reach, null);
  assert.equal(sets[0].frequency, null);
  const ads = savedHierarchyEntities(saved, 'ad', 'adset-1', '2026-12-01', '2026-12-02');
  assert.deepEqual(ads.map(row => row.id), ['ad-1', 'ad-2']);
  assert.equal(ads[1].spend_minor, 0);
  assert.deepEqual(savedHierarchyEntities(saved, 'adset', 'missing-parent', '2026-12-01', '2026-12-02'), []);
});

test('hierarchy preserves unknown metrics and picks the latest name regardless of page order', () => {
  const saved = hierarchy([
    hierarchyRow({ date: '2026-12-02', adset_name: 'New name', leads: null }),
    hierarchyRow({ adset_name: 'Old name' }),
  ]);
  const [row] = savedHierarchyEntities(saved, 'adset', 'campaign-1', '2026-12-01', '2026-12-02');
  assert.equal(row.name, 'New name');
  assert.equal(row.leads, null);
  assert.equal(row.cpl_minor, null);
});

test('legacy daily snapshots require one full hierarchy backfill, not a recent-days patch', () => {
  assert.equal(hasAdHierarchy({ rows: [], incomplete: false }), false);
  assert.equal(hasAdHierarchy(hierarchy([{ ...hierarchyRow(), adset_id: null }])), false);
  assert.equal(hasAdHierarchy(hierarchy([])), true);
  assert.equal(incrementalWindow(snapshot({ kind: 'ads-daily' }), at).full, true);
  const current = snapshot({
    kind: 'ads-daily',
    payload: { value: hierarchy(), from: '2025-11-01', to: '2026-12-05', full_sync_at: new Date(at).toISOString() },
  });
  assert.equal(incrementalWindow(current, at).full, false);
});

test('worker persists the enriched hierarchy and backfills the entire legacy coverage in one import', async () => {
  const oldFetch = global.fetch, oldToken = process.env.META_SYSTEM_USER_TOKEN;
  process.env.META_SYSTEM_USER_TOKEN = 'unit-test-meta-token';
  let finished;
  const requests = [];
  database = {
    rpc: async (name, args) => {
      if (name === 'claim_marketing_report') return { data: [snapshot({
        kind: 'ads-daily', lease_token: 'hierarchy-lease',
        payload: { value: { rows: [], incomplete: false }, from: '2025-11-01', to: '2026-12-05', full_sync_at: new Date().toISOString() },
      })], error: null };
      if (name === 'finish_marketing_report') { finished = args; return { data: true, error: null }; }
      return { data: 0, error: null };
    },
    from: () => ({
      select() { return this; }, eq() { return this; },
      limit: async () => ({ data: [{}], error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: { pause_until: '2000-01-01T00:00:00Z' }, error: null }),
    }),
  };
  global.fetch = async (url) => {
    requests.push(new URL(url));
    return new Response(JSON.stringify({ data: [{
      ad_id: 'ad-1', ad_name: 'Ad one', campaign_id: 'campaign-1', campaign_name: 'Campaign one',
      adset_id: 'adset-1', adset_name: 'Ad set one', date_start: '2026-12-01',
      spend: '1.00', impressions: '100', inline_link_clicks: '5', account_currency: 'USD',
    }] }));
  };
  try {
    assert.deepEqual(await runReportingSync(), { state: 'synced', kind: 'ads-daily' });
    assert.equal(requests.length, 1);
    assert.equal(JSON.parse(requests[0].searchParams.get('time_range')).since, '2025-11-01');
    assert.equal(hasAdHierarchy(finished.p_payload.value), true);
    assert.equal(finished.p_payload.value.rows[0].adset_id, 'adset-1');
    assert.equal(finished.p_payload.value.rows[0].campaign_id, 'campaign-1');
    assert.equal(finished.p_payload.from, '2025-11-01');
  } finally {
    global.fetch = oldFetch;
    if (oldToken === undefined) delete process.env.META_SYSTEM_USER_TOKEN;
    else process.env.META_SYSTEM_USER_TOKEN = oldToken;
  }
});

test('all parents reuse the canonical hierarchy snapshot without any Facebook calls', async () => {
  const calls = [];
  const oldFetch = global.fetch;
  global.fetch = () => { throw new Error('No provider requests on drill-down'); };
  database = { rpc: async (name, args) => {
    calls.push(args);
    return { data: snapshot({
      kind: 'ads-daily', payload: { value: hierarchy(), from: '2026-11-01', to: '2026-12-05' },
    }), error: null };
  } };
  try {
    for (const parent of ['campaign-1', 'campaign-2']) {
      const saved = await loadSavedAdHierarchy(account, { from: '2026-12-01', to: '2026-12-02' });
      savedHierarchyEntities(saved.value, 'adset', parent, '2026-12-01', '2026-12-02');
    }
    assert.equal(calls.length, 2);
    assert.ok(calls.every(args => args.p_kind === 'ads-daily' && args.p_parent === null));
    assert.equal(calls[0].p_key, calls[1].p_key);
  } finally { global.fetch = oldFetch; }
});

test('one-time legacy enrichment is atomic and cannot overwrite a running lease or backoff', async () => {
  const filters = [];
  let reads = 0, updates = 0;
  database = {
    rpc: async () => ({ data: snapshot({
      kind: 'ads-daily', state: reads++ === 0 ? 'idle' : 'queued',
      payload: { value: { rows: [], incomplete: false }, from: '2026-11-01', to: '2026-12-05' },
    }), error: null }),
    from: () => ({
      update(value) { updates++; assert.equal(value.state, 'queued'); return this; },
      eq(key, value) { filters.push([key, value]); return this; },
      lte(key) { assert.equal(key, 'next_attempt_at'); return Promise.resolve({ error: null }); },
    }),
  };
  const saved = await loadSavedAdHierarchy(account, { from: '2026-12-01', to: '2026-12-02' });
  assert.equal(updates, 1);
  assert.ok(filters.some(([key, value]) => key === 'state' && value === 'idle'));
  assert.ok(filters.some(([key, value]) => key === 'account_id' && value === account));
  assert.ok(filters.some(([key]) => key === 'last_success_at'));
  assert.equal(saved.value, null);
  assert.equal(saved.sync.state, 'importing');
  assert.equal(saved.sync.last_success_at, null);
});

test('uncovered history never looks empty and failed backfills preserve provider backoff', async () => {
  for (const state of ['queued', 'error']) {
    database = { rpc: async () => ({ data: snapshot({
      kind: 'ads-daily', state,
      payload: { value: hierarchy(), from: '2026-12-01', to: '2026-12-05' },
    }), error: null }) };
    const saved = await loadSavedAdHierarchy(account, { from: '2026-11-01', to: '2026-12-02' });
    assert.equal(saved.value, null);
    assert.equal(saved.sync.last_success_at, null);
    assert.equal(saved.sync.state, state === 'error' ? 'error' : 'importing');
    if (state === 'error') assert.ok(saved.sync.retry_at);
  }
});

test('drill routes use shared saved hierarchy, not independent per-parent imports', () => {
  const route = fs.readFileSync(path.join(root, 'app/api/owner/marketing/meta/route.ts'), 'utf8');
  const ads = fs.readFileSync(path.join(root, 'app/api/owner/marketing/meta/ads/route.ts'), 'utf8');
  assert.ok(route.includes('savedHierarchyEntities(saved.value'));
  assert.doesNotMatch(route, /children-ad|fetchChildEntities/);
  assert.ok(ads.includes('loadSavedAdHierarchy(accountId'));
});

test('already-loaded ad data supports immediate local drill-down without a request', () => {
  const scope = { mode: 'live', connection: 'connected', location_id: 'frisco', ad_account_id: account };
  const ads = {
    ...scope, daily: hierarchy().rows, currency: 'USD', incomplete: false, hierarchy_version: 1,
    coverage: { from: '2026-11-01', to: '2026-12-05' },
  };
  const saved = loadedAdHierarchy(ads, scope, '2026-12-01', '2026-12-02');
  assert.ok(saved);
  assert.equal(savedHierarchyEntities(saved, 'adset', 'campaign-1', '2026-12-01', '2026-12-02')[0].id, 'adset-1');
  assert.equal(savedHierarchyEntities(saved, 'ad', 'adset-1', '2026-12-01', '2026-12-02')[0].id, 'ad-1');
  const client = fs.readFileSync(path.join(root, 'app/owner/marketing/AdsTab.tsx'), 'utf8');
  assert.ok(client.includes('useCampaignDrilldown(localChildren !== null ? null : childrenUrl'));
});

test('local drill-down refuses another account/location, legacy data and uncovered dates', () => {
  const scope = { mode: 'live', connection: 'connected', location_id: 'frisco', ad_account_id: account };
  const ads = {
    ...scope, daily: hierarchy().rows, currency: 'USD', incomplete: false, hierarchy_version: 1,
    coverage: { from: '2026-11-01', to: '2026-12-05' },
  };
  for (const change of [
    { location_id: 'another-location' }, { ad_account_id: 'act_another' }, { mode: 'sample' },
    { hierarchy_version: undefined }, { incomplete: true },
    { coverage: { from: '2026-12-02', to: '2026-12-05' } },
  ]) {
    assert.equal(loadedAdHierarchy({ ...ads, ...change }, scope, '2026-12-01', '2026-12-02'), null);
  }
});

test('legacy creatives are enriched once while existing saved content remains visible', async () => {
  let reads = 0, updates = 0;
  const legacy = [{ id: '123', name: 'Ad', copy: 'Saved text' }];
  database = {
    rpc: async (_name, args) => {
      assert.equal(args.p_kind, 'creatives');
      return { data: snapshot({
        kind: 'creatives', state: reads++ === 0 ? 'idle' : 'queued',
        payload: { value: legacy, from: null, to: null },
      }), error: null };
    },
    from: () => ({
      update() { updates++; return this; },
      eq() { return this; }, lte: async () => ({ error: null }),
    }),
  };
  const saved = await loadSavedCreatives(account);
  assert.equal(updates, 1);
  assert.equal(saved.sync.state, 'refreshing');
  assert.equal(saved.value[0].copy, 'Saved text');
});

test('current creatives do not enqueue work and failed imports retain their retry backoff', async () => {
  for (const state of ['idle', 'error']) {
    database = { rpc: async () => ({ data: snapshot({
      kind: 'creatives', state,
      payload: { value: [{ id: '123', details: state === 'idle' ? { version: 1 } : undefined }], from: null, to: null },
    }), error: null }) };
    const saved = await loadSavedCreatives(account);
    assert.equal(saved.sync.state, state === 'idle' ? 'ready' : 'error');
  }
});
