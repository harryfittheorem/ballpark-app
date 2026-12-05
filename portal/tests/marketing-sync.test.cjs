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
const { savedReportKey, reportSync, loadSavedReport } = require('../lib/marketing/meta/savedReports.ts');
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
