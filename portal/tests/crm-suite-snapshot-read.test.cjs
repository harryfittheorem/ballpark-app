const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);

const L='20000000-0000-0000-0000-000000000001';
const snapshot={records:[],workflows:[],opportunities:[]};
function setup(answer){
 delete require.cache[require.resolve('../lib/crm/suite.ts')];
 const {suiteRPC}=require('../lib/crm/suite.ts');
 const calls=[];
 const ctx={preview:false,userId:'u',role:'owner',tenantId:'t',locations:[{id:L,name:'x'}],
  client:{rpc:async(name,args)=>{calls.push(name);assert.equal(args.p_location,L);return answer(name);}}};
 return {calls,read:()=>suiteRPC(ctx,L,undefined,{source:''})};
}

test('reads use the json snapshot when it is installed',async()=>{
 const {calls,read}=setup(()=>({data:snapshot,error:null}));
 assert.deepEqual(await read(),snapshot);
 assert.deepEqual(calls,['crm_suite_snapshot_json']);
});

test('a missing function falls back once, then is skipped until the retry window passes',async t=>{
 let installed=false;
 const {calls,read}=setup(name=>name==='crm_suite_snapshot_json'&&!installed
  ?{data:null,error:{code:'PGRST202',message:'missing'}}:{data:snapshot,error:null});
 const start=Date.now();let now=start;t.mock.method(Date,'now',()=>now);
 assert.deepEqual(await read(),snapshot);
 await read();
 assert.deepEqual(calls,['crm_suite_snapshot_json','crm_suite_snapshot','crm_suite_snapshot']);
 installed=true;now=start+10*60_000;calls.length=0;
 await read();
 assert.deepEqual(calls,['crm_suite_snapshot_json']);
});

test('refusals and other failures are not retried against the original',async()=>{
 const {calls,read}=setup(()=>({data:null,error:{code:'P0001',message:'Location not authorized'}}));
 await assert.rejects(read,/not authorized/);
 assert.deepEqual(calls,['crm_suite_snapshot_json']);
});

function handlers(rpc,locations=[{id:L,name:'x'}]){
 delete require.cache[require.resolve('../lib/crm/suite.ts')];
 const {suiteHandlers}=require('../lib/crm/suite.ts');
 return suiteHandlers(async()=>({preview:false,userId:'u',role:'admin',tenantId:'t',locations,client:{rpc}}));
}
const get=(h,query)=>h.GET(new Request(`http://fixture/api/crm/suite?${query}`));

test('the manager flag is read without building the snapshot',async()=>{
 for(const [data,expected] of [[true,true],[false,false],[null,false]]){
  const calls=[];
  const response=await get(handlers(async name=>{calls.push(name);return {data,error:null};}),`location_id=${L}&part=manage`);
  assert.deepEqual((await response.json()).suite,{capabilities:{manage:expected}});
  assert.deepEqual(calls,['crm_suite_manager']);
 }
});

test('partial reads keep the location check',async()=>{
 const h=handlers(async()=>assert.fail('no database call'),[]);
 for(const part of ['manage','no-runs'])assert.equal((await get(h,`location_id=${L}&part=${part}`)).status,403);
});

test('no-runs leaves out run history and nothing else',async()=>{
 const records=[{kind:'run',data:{status:'done'}},{kind:'tag',data:{}},{kind:'template',data:{}}];
 const full={...snapshot,records,workflows:[{id:'w'}],capabilities:{manage:true}};
 const h=handlers(async()=>({data:full,error:null}));
 assert.deepEqual((await(await get(h,`location_id=${L}&part=no-runs`)).json()).suite,{...full,records:records.slice(1)});
 assert.deepEqual((await(await get(h,`location_id=${L}`)).json()).suite,full);
});

test('reading never dispatches due or pending runs; enrolling still does',async t=>{
 const runner=require.resolve('../lib/crm/workflow-runner.ts');
 const real=require.cache[runner];
 const advanced=[];
 require.cache[runner]={id:runner,filename:runner,loaded:true,exports:{advanceWorkflowsAcrossLocations:async o=>{advanced.push(o);}}};
 t.after(()=>{if(real)require.cache[runner]=real;else delete require.cache[runner];});
 const records=[{status:'pending_sms'},{status:'pending_email'},{status:'active',next_at:'2000-01-01T00:00:00Z'},{status:'waiting',next_at:'2000-01-01T00:00:00Z'}]
  .map(data=>({kind:'run',data}));
 const calls=[];
 const h=handlers(async name=>{calls.push(name);return {data:{...snapshot,records},error:null};});
 assert.equal((await get(h,`location_id=${L}`)).status,200);
 assert.deepEqual(advanced,[]);
 assert.deepEqual(calls,['crm_suite_snapshot_json']);
 const response=await h.POST(new Request('http://fixture/api/crm/suite',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({location_id:L,command:{kind:'workflow_enroll',key:'k'}})}));
 assert.equal(response.status,200);
 assert.deepEqual(advanced,[{locationId:L,preview:false}]);
});
