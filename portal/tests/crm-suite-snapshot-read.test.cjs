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
