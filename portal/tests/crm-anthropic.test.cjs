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
  assert.equal(init.headers['x-api-key'],config.key);assert.equal(init.headers['anthropic-version'],'2023-06-01');
  assert.equal(init.headers.Authorization,undefined);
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
  await assert.rejects(()=>anthropicStagingModel(config,async()=>response())(input),error=>/not confirmed|rejected API authorization/.test(error.message)&&!error.message.includes('private provider'));
 }
});
test('provider validation failures are actionable without disclosing raw error text',async()=>{
 for(const [status,message,code] of [
  [400,'Private account: credit balance is too low','billing'],
  [400,'anthropic-version unsupported private detail','version'],
  [400,'2026-10-21 is not a valid API version','version'],
  [400,'Private workspace selection required','workspace'],
  [400,'Private OAuth authentication unavailable','authorization'],
  [400,'Private unsupported request field','request'],
  [404,'Private model identity','model'],
  [403,'Private organization policy','permission'],
  [429,'Private rate limit','rate_limit'],
 ]){
  await assert.rejects(()=>anthropicStagingModel(config,async()=>Response.json({error:{message}},{status}))(input),
    error=>error.code===code&&!error.message.includes('Private')&&!error.message.includes('private detail'));
 }
});
test('approved non-secret workspace selection is sent only in the provider header',async()=>{
 const workspace='wrkspc_synthetic_fixture';
 await anthropicStagingModel({...config,workspace},async(url,init)=>{
  assert.equal(init.headers['anthropic-workspace-id'],workspace);assert.ok(!init.body.includes(workspace));
  return Response.json({stop_reason:'end_turn',content:[{type:'text',text:'{"type":"reply","text":"Synthetic draft."}'}]});
 })(input);
});
