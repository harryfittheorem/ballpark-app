const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {anthropicStagingModel}=require('../lib/crm/model.ts');
const config={key:'synthetic-fixture-key',enabled:true,model:'claude-sonnet-5-5'};
const input={knowledge:'Approved synthetic location rules',knowledgeVersion:1,available:[],results:[],
 thread:{athlete:'Synthetic athlete',stage:'New inquiry',selection:null,booking:null,phone:'NEVER_INCLUDE_PHONE',events:[{simulated:true,author:'guardian',kind:'SMS',body:'Synthetic evaluation inquiry'}]}};
test('Anthropic requires platform enablement and synthetic-only events before any external request',async()=>{
 let calls=0;const request=async()=>{calls++;return Response.json({});};
 await assert.rejects(()=>anthropicStagingModel({...config,enabled:false},request)(input),/not provisioned/);
 await assert.rejects(()=>anthropicStagingModel({...config,key:''},request)(input),/not provisioned/);
 await assert.rejects(()=>anthropicStagingModel(config,request)({...input,thread:{...input.thread,events:[{simulated:false}]}}),/not approved/);
 assert.equal(calls,0);
});
test('Anthropic gets bounded synthetic context, no phone or external tools; response remains staff-reviewed',async()=>{
 const model=anthropicStagingModel(config,async(url,init)=>{
  assert.equal(url,'https://api.anthropic.com/v1/messages');assert.equal(init.redirect,'error');
  assert.equal(init.headers.Authorization,`Bearer ${config.key}`);assert.equal(init.headers['anthropic-version'],'2026-10-21');
  const body=JSON.parse(init.body);assert.equal(body.model,config.model);assert.equal(body.max_tokens,4096);
  assert.equal(body.tools,undefined);assert.ok(!init.body.includes('NEVER_INCLUDE_PHONE'));
  return Response.json({stop_reason:'end_turn',content:[{type:'text',text:'{"type":"reply","text":"A staff-reviewed synthetic draft."}'}]});
 });
 assert.deepEqual(await model(input),{type:'reply',text:'A staff-reviewed synthetic draft.'});
});
test('Anthropic errors, refusals, truncation, malformed JSON and unsupported actions never become a fallback success',async()=>{
 for(const response of [
  ()=>new Response('private provider error',{status:401}),
  ()=>Response.json({stop_reason:'max_tokens',content:[]}),
  ()=>Response.json({stop_reason:'end_turn',content:[{type:'text',text:'not JSON'}]}),
  ()=>Response.json({stop_reason:'end_turn',content:[{type:'text',text:'{"type":"tool","name":"send_sms","args":{}}'}]}),
 ]){
  await assert.rejects(()=>anthropicStagingModel(config,async()=>response())(input),error=>/not confirmed/.test(error.message)&&!error.message.includes('private provider'));
 }
});
