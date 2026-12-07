const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),Module=require('node:module');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,f);
const {harness}=require('./helpers/crm-component-harness.cjs');
const {mergeConversationHistory}=require('../components/crm/conversation-history.ts');
const {messagingHandlers,messagingRPC,MessagingPolicyError}=require('../lib/crm/messaging.ts');
const L='20000000-0000-0000-0000-000000000001',T='70000000-0000-0000-0000-000000000001';
const state=()=>({mode:'test',revision:2,sender:'+15005550006',connection_current:true,test_passed:false,
 expires_at:new Date(Date.now()+3600000).toISOString(),policy:{start_hour:0,end_hour:24,daily_cap:3},
 recipients:[{endpoint:'+15005550123',thread_id:T,thread_revision:1}],attempts:[]});
test('schema failures have a stable release code; ordinary policy conflicts do not',async()=>{
 const file=require.resolve('../lib/supabase/serviceClient.ts'),previous=require.cache[file],fake=new Module(file);
 let code='PGRST202';fake.loaded=true;fake.exports={createServiceClient:()=>({rpc:async()=>({error:{code,message:'PRIVATE_DATABASE_DETAILS'}})})};require.cache[file]=fake;
 const ctx={preview:false,tenantId:L,userId:T,role:'admin'};
 try {
  await assert.rejects(messagingRPC(ctx,L,'sms','read'),e=>e.code==='CHANNEL_RELEASE_REQUIRED'&&!e.message.includes('PRIVATE'));
  code='P0001';
  await assert.rejects(messagingRPC(ctx,L,'sms','read'),e=>e.code==='CHANNEL_POLICY_CONFLICT'&&!e.message.includes('PRIVATE'));
 }finally{if(previous)require.cache[file]=previous;else delete require.cache[file];}
 for(const [error,expected] of [[new MessagingPolicyError('Outside recipient contact hours'),409],
  [new MessagingPolicyError('Engineering release required','CHANNEL_RELEASE_REQUIRED'),503]]){
  const api=messagingHandlers(async()=>{throw error;});
  const response=await api.GET(new Request(`https://portal.test/api/crm/messaging?location_id=${L}&channel=sms`));
  assert.equal(response.status,expected);assert.equal((await response.json()).code,error.code);
 }
});
test('SMS enables with one review and no mandatory test or reply; sender changes invalidate approval',async()=>{
 let current={...state(),mode:'off',revision:0,sender:null,policy:null,recipients:[],expires_at:null};
 const calls=[],numbers=[{sid:'PN-one',phone:'+15005550006',sms:true},{sid:'PN-two',phone:'+15005550007',sms:true}];
 const ui=harness('portal/components/crm/CRMChannelMessaging.tsx',{locationId:L,channel:'sms',connected:true,numbers},async(_url,init={})=>{
  if(init.method!=='POST')return Response.json(current);
  const body=JSON.parse(init.body);calls.push(body);
  assert.equal(body.action,'enable');assert.equal(body.number_sid,'PN-two');
  assert.equal(body.confirm_consent,true);assert.equal(body.confirm_sms_callback,true);
  current={...current,mode:'live',revision:1,sender:numbers[1].phone};return Response.json(current);
 });
 try{
  await ui.flush();ui.button('Enable texting').props.onClick();await ui.flush();
  assert.match(ui.text(),/GoHighLevel/);assert.match(ui.text(),/09:00–18:00/);
  assert.equal(ui.button('Confirm and enable texting').props.disabled,true);
  ui.all().find(n=>n.type==='select').props.onChange({target:{value:'PN-one'}});
  await ui.flush();ui.all().find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});
  await ui.flush();assert.equal(ui.button('Confirm and enable texting').props.disabled,false);
  ui.all().find(n=>n.type==='select').props.onChange({target:{value:'PN-two'}});
  await ui.flush();assert.equal(ui.button('Confirm and enable texting').props.disabled,true);
  ui.all().find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});
  await ui.flush();ui.button('Confirm and enable texting').props.onClick();await ui.flush();
  assert.deepEqual(calls.map(c=>c.action),['enable']);
  assert.ok(ui.button('Open Conversations'));assert.ok(ui.button('Pause messaging'));
 }finally{ui.dispose();}
});
test('Gmail enables without a staff-test form, and an unreleased enable path preserves existing controls',async()=>{
 let current={...state(),mode:'off',revision:0,policy:null,recipients:[],expires_at:null};
 const calls=[];
 const ui=harness('portal/components/crm/CRMChannelMessaging.tsx',{locationId:L,channel:'email',connected:true},async(_url,init={})=>{
  if(init.method!=='POST')return Response.json(current);
  const body=JSON.parse(init.body);calls.push(body);
  return Response.json({code:'CHANNEL_RELEASE_REQUIRED',error:'Simplified messaging setup needs a platform update.'},{status:503});
 });
 try{
  await ui.flush();assert.equal(ui.all().filter(n=>n.type==='textarea').length,0);
  ui.button('Enable email').props.onClick();await ui.flush();
  ui.all().find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});
  await ui.flush();ui.button('Confirm and enable email').props.onClick();await ui.flush();
  assert.equal(calls.length,1);assert.equal(calls[0].action,'enable');assert.equal(calls[0].number_sid,undefined);
  assert.match(ui.text(),/platform update/);assert.ok(ui.button('Refresh'));
  assert.ok(ui.button('Optional: send yourself a test'));
 }finally{ui.dispose();}
});
test('enable fails closed before provider changes when approval or the database release is missing',async()=>{
 const file=require.resolve('../lib/supabase/serviceClient.ts'),previous=require.cache[file],fake=new Module(file);
 const calls=[];
 fake.loaded=true;fake.exports={createServiceClient:()=>({
  rpc:async(name)=>{calls.push(name);return name==='crm_messaging_control'
   ?{data:{mode:'off',revision:0}}:{error:{code:'PGRST202'}};},
  from:()=>{throw new Error('No storage or provider change may run before release approval');},
 })};
 require.cache[file]=fake;
 const ctx={preview:false,tenantId:L,userId:T,role:'admin',locations:[{id:L}],
  client:{rpc:async()=>({data:true})}};
 const api=messagingHandlers(async()=>ctx,async()=>{throw new Error('No provider request expected');});
 const body={action:'enable',key:require('node:crypto').randomUUID(),revision:0,confirm_enable:true,
  confirm_live:true,confirm_charges:true,confirm_consent:true,confirm_restrictions:true};
 const post=args=>api.POST(new Request(`https://portal.test/api/crm/messaging?location_id=${L}&channel=sms`,{
  method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/json'},body:JSON.stringify(args)}));
 try{
  let response=await post({...body,confirm_consent:false});assert.equal(response.status,409);
  assert.deepEqual(calls,['crm_messaging_control']);
  response=await post(body);assert.equal(response.status,503);
  assert.equal((await response.json()).code,'CHANNEL_RELEASE_REQUIRED');
  assert.deepEqual(calls,['crm_messaging_control','crm_messaging_control','crm_messaging_onboarding_version']);
 }finally{if(previous)require.cache[file]=previous;else delete require.cache[file];}
});
test('a policy-denied send retains controls and refreshes the revision before pause',async()=>{
 let current=state();const calls=[];
 const ui=harness('portal/components/crm/CRMChannelMessaging.tsx',{locationId:L,channel:'sms',connected:true},async(_url,init={})=>{
  if(init.method!=='POST')return Response.json(current);
  const body=JSON.parse(init.body);calls.push(body);
  if(body.action==='send'){current={...current,revision:3};return Response.json({code:'CHANNEL_POLICY_CONFLICT',error:'Outside recipient contact hours'},{status:409});}
  assert.equal(body.action,'pause');assert.equal(body.revision,3);current={...current,mode:'paused',revision:4};return Response.json(current);
 });
 try {
  await ui.flush();const input=ui.all().find(n=>n.type==='textarea');input.props.onChange({target:{value:'Explicit staff test'}});
  await ui.flush();assert.equal(ui.button('Send test SMS').props.disabled,false);
  ui.button('Send test SMS').props.onClick();await ui.flush();
  assert.match(ui.text(),/Outside recipient contact hours/);assert.ok(ui.button('Refresh'));assert.ok(ui.button('Pause messaging'));
  ui.button('Pause messaging').props.onClick();await ui.flush();
  assert.deepEqual(calls.map(c=>c.action),['send','pause']);assert.match(ui.text(),/Messaging is paused independently/);
 }finally{ui.dispose();}
});
test('an open conversation refreshes callback/reply evidence without losing its draft or invoking providers',async()=>{
 let current={...state(),mode:'live',conversation:{id:T,revision:1,contact_kind:'lead',identity_reviewed:true,email_consent:false},
  messages:[{id:'outbound',body:'First message',status:'accepted',created_at:'2026-12-05T12:00:00Z',direction:'outbound'}]};
 const requests=[];
 const ui=harness('portal/components/crm/CRMNormalConversation.tsx',{locationId:L,threadId:T,channel:'sms',onChanged(){},onSettings(){}},
  async(url,init={})=>{requests.push([url,init.method||'GET']);return Response.json(current);});
 try{
  await ui.flush();ui.all().find(n=>n.type==='textarea').props.onChange({target:{value:'Preserve my unsent draft'}});await ui.flush();
  current={...current,messages:[{...current.messages[0],status:'delivered'},
   {id:'reply',body:'A newly received reply',status:'received',created_at:'2026-12-05T12:01:00Z',direction:'inbound'}]};
  assert.equal(ui.timers.size,1);const timer=[...ui.timers.values()][0];assert.equal(timer.delay,10000);
  timer.fn();await ui.flush();
  assert.match(ui.text(),/delivered/);assert.match(ui.text(),/A newly received reply/);
  assert.equal(ui.all().find(n=>n.type==='textarea').props.value,'Preserve my unsent draft');
  assert.ok(requests.length>=2);assert.ok(requests.every(([url,method])=>method==='GET'&&url.includes(`conversation_id=${T}`)));
 }finally{ui.dispose();}
 assert.equal(ui.timers.size,0);
});
test('normal SMS and email drafts stay separated by actor, exact thread and channel',async()=>{
 const memory=new Map(),previous=global.sessionStorage;
 global.sessionStorage={getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const props={locationId:L,threadId:T,actorId:'staff-one',channel:'sms',onChanged(){},onSettings(){}};
 const ui=harness('portal/components/crm/CRMNormalConversation.tsx',props,async()=>Response.json({...state(),messages:[]}));
 const draft=()=>ui.all().find(n=>n.type==='textarea');
 try{
  await ui.flush();draft().props.onChange({target:{value:'Thread one SMS draft'}});await ui.flush();
  props.threadId='70000000-0000-0000-0000-000000000002';await ui.flush();
  assert.equal(draft().props.value,'');
  draft().props.onChange({target:{value:'Thread two SMS draft'}});await ui.flush();
  props.threadId=T;await ui.flush();assert.equal(draft().props.value,'Thread one SMS draft');
  props.channel='email';await ui.flush();assert.equal(draft().props.value,'');
  props.channel='sms';await ui.flush();assert.equal(draft().props.value,'Thread one SMS draft');
  props.actorId='staff-two';await ui.flush();assert.equal(draft().props.value,'');
  props.active=false;await ui.flush();assert.equal(ui.timers.size,0);
 }finally{ui.dispose();global.sessionStorage=previous;}
});
test('historical thread events and outbox entries remain read-only beside current delivery evidence',async()=>{
 const old={id:'legacy-event',body:'An older conversation',status:'received',created_at:'2026-12-04T10:00:00Z',direction:'inbound'};
 const queued={...old,id:'legacy-outbox',body:'A historical unsent draft',status:'queued',direction:'outbound'};
 const duplicate={...old,id:'event-copy',body:'Current text',attemptId:'current'};
 const current={...old,id:'current',body:'Current text',status:'delivered',created_at:'2026-12-05T10:00:00Z',direction:'outbound'};
 const merged=mergeConversationHistory([old,queued,duplicate],[current]);
 assert.equal(merged.length,3);assert.equal(merged.filter(m=>m.body==='Current text').length,1);
 const ui=harness('portal/components/crm/CRMNormalConversation.tsx',{locationId:L,threadId:T,channel:'sms',history:[old,queued,duplicate],onChanged(){},onSettings(){}},
  async()=>Response.json({...state(),messages:[current]}));
 try{
  await ui.flush();assert.match(ui.text(),/An older conversation/);assert.match(ui.text(),/Queued previously · requires fresh review/);
  assert.equal(ui.button('Recheck status'),undefined);assert.match(ui.text(),/delivered/);
 }finally{ui.dispose();}
});
