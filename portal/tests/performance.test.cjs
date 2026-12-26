const {test}=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');
const fs=require('node:fs');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {answerStream,readAnswer}=require('../lib/assistant/answerStream.ts');
const {visiblePoll}=require('../lib/visiblePoll.ts');
const {once,traces}=require('../lib/performance.ts');
test('navigation separates connection, origin and residual; never pairs unrelated samples',async()=>{
  const {navigationTiming}=await import('../../scripts/portal-performance-samples.mjs');
  const nav={domainLookupStart:10,domainLookupEnd:20,connectStart:20,secureConnectionStart:40,
    connectEnd:80,requestStart:100,responseStart:400,responseEnd:550,transferSize:100,
    serverTiming:[{name:'total',duration:180}]};
  assert.deepEqual(navigationTiming(nav,{location:'India',temperature:'cold'}),{
    location:'India',temperature:'cold',browserTtfb:400,dns:10,connection:20,tls:40,
    beforeRequestOther:30,originHeaders:180,estimatedNetworkProxy:120,browserResponseEnd:550});
  for(const change of [{serverTiming:[]},{redirectCount:1},{transferSize:0},{workerStart:2}])
    assert.equal(navigationTiming({...nav,...change}).estimatedNetworkProxy,null);
});
test('stream, direct end, explicit flush and writeHead deliver sanitized header snapshots',async t=>{
  const http=require('node:http');
  const {recentTimings}=require('../lib/performance.ts');
  require('../lib/requestTiming.ts').install();
  const server=http.createServer((req,res)=>{
    const trace=traces.getStore();
    trace.auth=2;trace.live=3;trace.calls=1;trace.db=4;
    if(req.url.includes('stream'))res.write('start');
    if(req.url.includes('flush'))res.flushHeaders();
    if(req.url.includes('head'))res.writeHead(200);
    res.end('end');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  for(const mode of ['stream','flush','head','end']){
    const res=await fetch(`http://127.0.0.1:${server.address().port}/api/mcp/private-${mode}?sensitive=1`);
    assert.equal(await res.text(),mode==='stream'?'startend':'end');
    const timing=res.headers.get('server-timing');
    assert.match(timing,/auth;dur=2, live;dur=3, db;dur=4;desc="1 queries".*total;dur=/);
    const sample=recentTimings().at(-1);
    assert.equal(sample.serverTiming,timing);
    assert.equal(sample.route,'/api/mcp/:path');
    assert.doesNotMatch(JSON.stringify(sample),/private|sensitive/);
  }
});
test('successful snapshot reads are timed by area under either Suite function name',async t=>{
  const http=require('node:http');
  require('../lib/requestTiming.ts').install();
  const server=http.createServer((req,res)=>{res.writeHead(req.url.includes('missing')?404:200);res.end('{}');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {NODE_ENV,REPLIT_DEPLOYMENT}=process.env;
  Object.assign(process.env,{NODE_ENV:'production',REPLIT_DEPLOYMENT:'1'});
  const {queue}=globalThis.clubhouseMetrics;queue.length=0;
  t.after(()=>{
    server.close();queue.length=0;
    for(const [key,value] of Object.entries({NODE_ENV,REPLIT_DEPLOYMENT}))
      if(value===undefined)delete process.env[key];else process.env[key]=value;
  });
  const call=path=>traces.run({memo:new Map(),db:0,calls:0,busy:0,waiting:0},async()=>
    (await fetch(`http://127.0.0.1:${server.address().port}/rest/v1/rpc/${path}`,{method:'POST'})).text());
  for(const name of ['crm_suite_snapshot','crm_suite_snapshot_json','crm_suite_snapshot_json?missing','crm_suite_snapshot_jsonx'])await call(name);
  assert.deepEqual(queue.filter(s=>s.metric==='snapshot').map(s=>s.area),['suite','suite']);
});
test('request promises are single-flight and isolated even for the same id',async()=>{
  let reads=0;
  const run=()=>traces.run({memo:new Map()},async()=>{
    const fetch=()=>once('live:same',async()=>++reads);
    return Promise.all([fetch(),fetch()]);
  });
  assert.deepEqual(await Promise.all([run(),run()]),[[1,1],[2,2]]);
});
test('answer streaming delivers progress before completion; conflict is not reinterpreted',async()=>{
  let release;
  const gate=new Promise(resolve=>release=resolve);
  const events=[];
  const stream=answerStream(async send=>{send({tool:'Members'});send({answer:'Two athletes.'});await gate;return Response.json({turns:[]})});
  const response=readAnswer(stream,frame=>events.push(frame));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(events,[{accepted:true},{tool:'Members'},{answer:'Two athletes.'}]);
  release();assert.deepEqual(await (await response).json(),{turns:[]});
  const conflict=Response.json({repeated:true},{status:409});
  assert.equal(await readAnswer(conflict,()=>assert.fail()),conflict);
});
test('hidden tabs lose timers, resume once even when focus also fires, clean up on exit',()=>{
  const active=new Set();global.document=new EventTarget();global.window=new EventTarget();
  window.setInterval=(fn,delay)=>{assert.equal(delay,30000);active.add(fn);return fn};window.clearInterval=id=>active.delete(id);
  let ticks=0;
  const stop=visiblePoll(()=>ticks++,30000,true);
  assert.equal(active.size,1);
  document.hidden=true;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));
  assert.equal(active.size,0);assert.equal(ticks,0);
  document.hidden=false;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));
  assert.equal(ticks,1);assert.equal(active.size,1);
  stop();document.dispatchEvent(new Event('visibilitychange'));assert.equal(ticks,1);assert.equal(active.size,0);
});
test('reference cache expires, invalidates and isolates location, tenant and variant', async t=>{
  const {referenceRows,invalidateScheduleReferences}=require('../lib/scheduleReferences.ts');
  let now=100,n=0;t.mock.method(Date,'now',()=>now);
  const read=(tenant='t',location='l',variant='capacity')=>referenceRows(tenant,variant,location,async()=>({data:[++n],error:null}));
  (await read()).pop();assert.deepEqual(await read(),[1]);
  assert.deepEqual(await read('other'),[2]);assert.deepEqual(await read('t','other'),[3]);assert.deepEqual(await read('t','l','types'),[4]);
  now+=5000;assert.deepEqual(await read(),[5]);invalidateScheduleReferences();assert.deepEqual(await read(),[6]);
});
test('only hashed assets use negotiated immutable delivery',async t=>{
  const {staticAssets}=require('../scripts/static-assets.cjs');
  const dir=fs.mkdtempSync('/tmp/asset-test-');t.after(()=>fs.rmSync(dir,{recursive:true}));fs.mkdirSync(dir+'/chunks');
  fs.writeFileSync(dir+'/chunks/main-abcdef012345.js','test');
  const serve=await staticAssets(dir);
  for(const [accepted,expected] of [['br,gzip','br'],['br;q=0,gzip','gzip'],['identity',undefined]]){
    let headers,body;
    assert.ok(await serve({method:'GET',headers:{'accept-encoding':accepted},url:'/_next/static/chunks/main-abcdef012345.js'},{writeHead:(_,h)=>headers=h,end:b=>body=b}));
    assert.equal(headers['Content-Encoding'],expected);assert.equal(headers.Vary,'Accept-Encoding');assert.equal(headers['Cache-Control'],'public, max-age=31536000, immutable');
    const z=require('node:zlib');assert.equal(String(expected==='br'?z.brotliDecompressSync(body):expected?z.gunzipSync(body):body),'test');
  }
  for(const url of ['/owner','/_next/static/chunks/main.js','/_next/static/chunks/main-abcdef012345.js.map'])assert.equal(await serve({url,method:'GET',headers:{}},{}),false);
});
test('answer previews precede completion and cannot expose other tool fields or notices',async()=>{
  const {readModelStream}=require('../lib/assistant/modelStream.ts');
  for(const [name,notice] of [['final_answer',null],['final_answer',{kind:'role_denied'}],['other',null]]){
    const stream=new TransformStream();const writer=stream.writable.getWriter();
    const send=event=>writer.write(new TextEncoder().encode(`data: ${JSON.stringify({index:0,...event})}\n\n`));
    const seen=[];const result=readModelStream(new Response(stream.readable),s=>seen.push(s));
    await send({type:'content_block_start',content_block:{type:'tool_use',name,input:{}}});
    const part=partial_json=>send({type:'content_block_delta',delta:{type:'input_json_delta',partial_json}});
    await part(`{"notice":${JSON.stringify(notice)},"confident":true,"answer":"Hel`);await part('lo');await send({type:'ping'});
    assert.deepEqual(seen,notice||name!=='final_answer'?[]:['Hel','Hello']);
    await part('","links":["private"]}');await send({type:'content_block_stop'});await send({type:'message_stop'});
    assert.equal((await result).content[0].input.answer,'Hello');assert.ok(!seen.join('').includes('private'));
  }
});
test('vitals accept only numeric samples and fixed areas, never URLs or identifiers',()=>{
  const {areaFor,validVitals}=require('../lib/monitoring/areas.ts');
  assert.equal(areaFor('/owner/members/private-id?q=private'),'members');
  assert.equal(areaFor('/owner/private-id'),'owner');
  assert.equal(areaFor('/login'),'other');
  assert.ok(validVitals({area:'crm',values:{TTFB:390,LCP:1000,CLS:.04,INP:25}}));
  for(const x of [{area:'owner',values:{TTFB:'390'}},{area:'admin',values:{CLS:-1}},{area:'admin',values:{CLS:1},id:'private'},{area:'owner',values:{jobFailure:1}},{area:'owner/secret',values:{INP:1}}])assert.equal(validVitals(x),false);
});
test('alert requests deduplicate, fail explicitly and use the test sink only',async()=>{
  const source=fs.readFileSync(`${__dirname}/../lib/monitoring/alerts.ts`,'utf8');
  const api={},sent=[];
  new Function('require','exports','process',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(()=>({
    buildEmailSender:()=>({from:'test@example.test'}),sendResendEmail:async(payload,options)=>{sent.push({payload,options});return {ok:sent.length===1};},
  }),api,{env:{}});
  const alert={reason:'cold',area:'owner'};
  assert.equal(await api.sendAlert(alert,1000),false);assert.equal(sent.length,0);
  assert.equal(await api.sendAlert(alert,1000,true),true);assert.equal(await api.sendAlert(alert,2000,true),false);
  assert.equal(sent[0].options.idempotencyKey,sent[1].options.idempotencyKey);
  assert.match(sent[0].payload.to,/^delivered\+clubhouse-monitor@resend\.dev$/);
  assert.equal(sent[0].options.privateLog,true);
});
test('a failed CRM job and batch 404 request monitoring without waiting on email',async()=>{
  const code=ts.transpileModule(fs.readFileSync(`${__dirname}/../lib/monitoring/queue.ts`,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const api={},batches=[],attempts=[],logs=[];
  const mocks={
    '../performance':{traces:{exit:fn=>fn()}},
    '../supabase/serviceClient':{createServiceClient:()=>({rpc:(name,{p_samples})=>({abortSignal:async()=>{
      assert.equal(name,'portal_record_metrics');batches.push(p_samples);
      return {data:[{reason:'batch404',area:'agents'}],error:null};
    }})})},
    './alerts':{recipientReady:()=>true,sendAlert:async alert=>{attempts.push(alert);return attempts.length>1;}},
  };
  new Function('require','exports','globalThis','process','console',code)(key=>mocks[key],api,{}, {env:{NODE_ENV:'production',REPLIT_DEPLOYMENT:'1'}},{error:message=>logs.push(message)});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  api.record('snapshot','contacts',2010);api.record('batch404','agents',1);await settle();
  assert.deepEqual(batches[0].map(s=>s.metric),['snapshot','batch404']);assert.equal(api.monitorStatus().delivery,'delivery-failed');
  api.record('jobFailure','bulk',1);await settle();assert.equal(api.monitorStatus().delivery,'provider-accepted');
  api.record('batch404','agents',1);await settle();assert.equal(attempts.length,2);assert.equal(logs.length,1);
});
test('storage recovers on a save without alerts, keeps delivery failures and never replays samples',async()=>{
  const code=ts.transpileModule(fs.readFileSync(`${__dirname}/../lib/monitoring/queue.ts`,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const api={},batches=[],logs=[];
  const results=[
    {data:[{reason:'batch404',area:'agents'}],error:null},
    {data:null,error:{message:'private database detail'}},
    {data:[],error:null},
    {data:[],error:null},
  ];
  const mocks={
    '../performance':{traces:{exit:fn=>fn()}},
    '../supabase/serviceClient':{createServiceClient:()=>({rpc:(_,{p_samples})=>({abortSignal:async()=>{batches.push(p_samples);return results.shift();}})})},
    './alerts':{recipientReady:()=>true,sendAlert:async()=>false},
  };
  new Function('require','exports','globalThis','process','console',code)(key=>mocks[key],api,{}, {env:{NODE_ENV:'production',REPLIT_DEPLOYMENT:'1'}},{error:message=>logs.push(message)});
  const save=async value=>{api.record('jobFailure','bulk',value);await new Promise(resolve=>setImmediate(resolve));return api.monitorStatus();};
  assert.deepEqual(await save(1),{storage:'healthy',delivery:'delivery-failed'});
  assert.deepEqual(await save(2),{storage:'storage-unavailable',delivery:'delivery-failed'});
  assert.deepEqual(await save(3),{storage:'recovered',delivery:'delivery-failed'});
  assert.deepEqual(await save(4),{storage:'recovered',delivery:'delivery-failed'});
  assert.deepEqual(batches.map(batch=>batch.map(sample=>sample.value)),[[1],[2],[3],[4]]);
  assert.deepEqual(logs.map(line=>{const {kind,status,stage}=JSON.parse(line);return [kind,status,stage];}),[
    ['delivery','delivery-failed','send'],['storage','storage-unavailable','write'],['storage','recovered',undefined],
  ]);
  assert.doesNotMatch(logs.join(''),/private/);
});
test('benchmark distinguishes missing answer previews, completed turns and connector reads',async()=>{
  const {benchmark}=await import('../../scripts/portal-performance-samples.mjs');
  const options={questions:Array.from({length:30},(_,i)=>i),read:async()=>({content:['fixture']})};
  const report=await benchmark({...options,ask:async(i,{onText})=>{
    if(i%2===0)onText('Partial');
    return {answer:'Completed',confident:true};
  }});
  assert.equal(report.reads.n,48);
  assert.ok(report.reads.max>=report.reads.p95 && report.reads.p95>=report.reads.median);
  assert.equal(report.previewCount,15);
  assert.equal(report.answers[1].first,null);
  assert.ok(report.firstP95>=report.first);
  const noPreview=await benchmark({...options,ask:async()=>({answer:'Completed',confident:true})});
  assert.equal(noPreview.first,null);assert.equal(noPreview.firstP95,null);
  await assert.rejects(benchmark({...options,ask:async()=>({answer:'Denied',confident:true,notices:['denied']})}),/Not an answered/);
});
