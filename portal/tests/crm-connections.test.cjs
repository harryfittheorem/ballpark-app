const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const {execFileSync}=require('node:child_process');
// A named disposable profile only; never reset the accepted staging profile.
process.env.CRM_REHEARSAL_PROFILE='connections-acceptance';
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {localSQL,fixtureLocation:L,fixtureTenant:T,literal}=require('../lib/crm/local.ts');
const {connectionHandlers,connectionCredential,applicationOrigin}=require('../lib/crm/connections.ts');
const {sealCredential,openCredential}=require('../lib/crm/credentialVault.ts');
const {routeTwilioNumber,routingFingerprint,safeNumber}=require('../lib/crm/twilioAccount.ts');
const {processProviderRequest,twilioSignature}=require('../lib/crm/provider.ts');
const {drainPilotLocation}=require('../lib/crm/pilot.ts');
const {pilotRPC}=require('../lib/crm/pilot.ts');
const {localExecute}=require('../lib/crm/local.ts');
const manager={preview:true,staging:true,userId:'90000000-0000-0000-0000-000000000010',role:'admin',tenantId:T,locations:[{id:L,name:'Frisco'}]};
const staff={...manager,userId:'90000000-0000-0000-0000-000000000011',role:'coach'};
const corporate={...manager,userId:'90000000-0000-0000-0000-000000000013',role:'coach'};
const account='AC'+'a'.repeat(32),token='b'.repeat(32),sid='PN'+'c'.repeat(32);
const sender='+15005550006',recipient='+15005550101',handset='+15005550115';
let routing={sms_url:'https://old.invalid/inbox',voice_url:'https://old.invalid/call',sms_method:'POST',voice_method:'POST'};
let writes=0,requests=0,rejectProvider=false;
const number=()=>({account_sid:account,sid,phone_number:sender,friendly_name:'Dedicated test line',capabilities:{sms:true,voice:true},...routing});
const fake=async(url,init)=>{
 requests++;
 assert.match(url,/^https:\/\/api.twilio.com\/2010-04-01\/Accounts\/AC/);
 assert.equal(init.redirect,'error');
 if(rejectProvider)return new Response('{}',{status:401});
 if(init.method==='POST'){
  writes++; const p=init.body;routing={sms_url:p.get('SmsUrl'),voice_url:p.get('VoiceUrl'),sms_method:'POST',voice_method:'POST'};
  return Response.json(number());
 }
 if(url.includes('IncomingPhoneNumbers.json'))return Response.json({incoming_phone_numbers:[number()]});
 if(url.includes('IncomingPhoneNumbers/'))return Response.json(number());
 return Response.json({sid:account,friendly_name:'Approved fixture account',status:'active',type:'Trial',auth_token:'NEVER_RETURN_THIS_PROVIDER_FIELD'});
};
const handlers=connectionHandlers(async()=>manager,fake);
const url=`https://portal.test/api/crm/connections?location_id=${L}&preview=1`;
const request=body=>new Request(url,body?{method:'POST',headers:{origin:'https://portal.test','content-type':'application/json'},body:JSON.stringify(body)}:undefined);
const get=async()=>{const r=await handlers.GET(request());assert.equal(r.status,200);return r.json();};
const post=async body=>{const r=await handlers.POST(request(body));const result=await r.json();assert.equal(r.status,200,JSON.stringify(result));return result;};
before(()=>execFileSync('python',['scripts/crm-preview.py','reset'],{cwd:path.resolve(__dirname,'../..'),stdio:'pipe',env:process.env}));
test('self-service connection, durable encryption, authorization and signed real-path callbacks (provider double)',async t=>{
 await t.test('loopback proxy requests use the public staging callback, not localhost',()=>{
  const domain=process.env.REPLIT_DEV_DOMAIN,mode=process.env.NODE_ENV;
  try{
   process.env.REPLIT_DEV_DOMAIN='synthetic-preview.replit.dev';process.env.NODE_ENV='development';
   assert.equal(applicationOrigin(new Request('https://localhost:5000/api/crm/connections')),'https://synthetic-preview.replit.dev');
   assert.equal(applicationOrigin(new Request('https://portal.test/api/crm/connections')),'https://portal.test');
  }finally{
   if(domain===undefined)delete process.env.REPLIT_DEV_DOMAIN;else process.env.REPLIT_DEV_DOMAIN=domain;
   if(mode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=mode;
  }
 });
 await t.test('manager and exact location checks precede credential inspection',async()=>{
  assert.equal((await connectionHandlers(async()=>staff,fake).GET(request())).status,403);
  assert.equal((await connectionHandlers(async()=>corporate,fake).GET(request())).status,403);
  assert.equal((await handlers.GET(new Request(url.replace(L,'20000000-0000-0000-0000-000000000002')))).status,403);
  const bad=new Request(url,{method:'POST',headers:{origin:'https://evil.test','content-type':'application/json'},body:'{}'});
  assert.equal((await handlers.POST(bad)).status,403);
  assert.equal(requests,0);
  await assert.rejects(()=>localSQL('SELECT encrypted_credential FROM crm_channel_connections;',staff),/permission denied/);
 });
 await t.test('vault authenticates ciphertext and tenant/location scope',async()=>{
  const cipher=await sealCredential('synthetic-test-secret','tenant:location',true);
  assert.ok(!cipher.includes('synthetic-test-secret'));
  assert.equal(await openCredential(cipher,'tenant:location',true),'synthetic-test-secret');
  await assert.rejects(()=>openCredential(cipher,'another-tenant:location',true),/Protected credential/);
  await assert.rejects(()=>openCredential(cipher.slice(0,-4)+'0000','tenant:location',true),/Protected credential/);
 });
 await t.test('authorize validates account, stores only ciphertext and returns safe fields',async()=>{
  const initial=await get();assert.ok(initial.operators.some(o=>o.id===staff.userId));assert.equal(initial.storage_ready,true);
  const result=await post({action:'authorize',revision:0,account_sid:account,auth_token:token});
  assert.equal(result.connection.state,'authorized');assert.equal(writes,0);
  const raw=JSON.stringify(result);
  assert.ok(!raw.includes(token));assert.ok(!raw.includes('NEVER_RETURN'));
  assert.equal(result.connection.numbers[0].voice_url,'https://old.invalid/call');
  const stored=await localSQL(`SELECT to_jsonb(c) FROM crm_channel_connections c WHERE location_id='${L}';`);
  assert.ok(!JSON.stringify(stored).includes(token));
  assert.equal((await connectionCredential(L,T,true)).token,token);
  const stale=await handlers.POST(request({action:'disconnect',revision:0}));assert.equal(stale.status,409);
 });
 await t.test('missing approvals or handset never mutate provider routing',async()=>{
  const r=await handlers.POST(request({action:'bind',revision:1,number_sid:sid}));
  assert.equal(r.status,409);assert.equal(writes,0);
 });
 await t.test('routing preview detects external changes and application overrides',async()=>{
  const old=safeNumber(number(),account);routing.sms_url='https://changed.invalid';
  await assert.rejects(()=>routeTwilioNumber({account,token},sid,routingFingerprint(old),'https://portal.test/api/crm/provider?preview=1',fake),/routing changed/);
  assert.equal(writes,0);routing.sms_url=old.sms_url;
 });
 await t.test('binding approves both handsets and native operator, paused with no send',async()=>{
  const result=await post({action:'bind',revision:1,number_sid:sid,operator_id:staff.userId,
   confirm_routing:true,confirm_dedicated:true,confirm_consent:true,confirm_registration:true,
   approved_numbers:[recipient,handset],staff_handset:handset,approval:'Synthetic staff-only test consent',
   policy:{start_hour:0,end_hour:24,daily_cap:3,approval:'Synthetic all-hours fixture policy only'}});
  assert.equal(writes,1);assert.equal(result.connection.state,'routed');
  assert.equal(result.saved_operator_id,staff.userId);
  assert.equal((await get()).saved_operator_id,staff.userId);
  assert.equal(result.actor_id,manager.userId);
  assert.equal(result.connection.callback_url,'https://portal.test/api/crm/provider?preview=1');
  const p=await pilotRPC(staff,'crm_pilot_status',{p_location:L});
  assert.equal(p.paused,true);assert.equal(p.active,false);assert.equal(p.operator_id,staff.userId);
  assert.equal(await localSQL('SELECT count(*) FROM crm_pilot_attempts;'),0);
 });
 await t.test('health refresh repairs an older saved preview without routing writes or starting transport',async()=>{
  await localSQL(`UPDATE crm_channel_connections SET info=jsonb_set(info,'{numbers,0,sms_url}','"https://old.invalid/inbox"'::jsonb) WHERE location_id='${L}';SELECT true;`);
  const current=await get(),beforeWrites=writes;
  assert.notEqual(routingFingerprint(current.connection.numbers[0]),routingFingerprint(safeNumber(number(),account)));
  const refreshed=await post({action:'health',revision:current.connection.revision});
  assert.equal(routingFingerprint(refreshed.connection.numbers[0]),routingFingerprint(safeNumber(number(),account)));
  assert.equal(writes,beforeWrites);
  assert.equal(refreshed.saved_operator_id,staff.userId);
  const pilot=await pilotRPC(staff,'crm_pilot_status',{p_location:L});
  assert.equal(pilot.paused,true);assert.equal(pilot.active,false);
  assert.equal(await localSQL('SELECT count(*) FROM crm_pilot_attempts;'),0);
 });
 await t.test('repeat binding uses the confirmed routing snapshot and saves a changed operator',async()=>{
  const current=await get();
  assert.equal(routingFingerprint(current.connection.numbers[0]),routingFingerprint(safeNumber(number(),account)));
  const bind=async(operator,revision)=>post({action:'bind',revision,number_sid:sid,operator_id:operator,
   confirm_routing:true,confirm_dedicated:true,confirm_consent:true,confirm_registration:true,
   approved_numbers:[recipient,handset],staff_handset:handset,approval:'Synthetic staff-only repeat approval',
   policy:{start_hour:0,end_hour:24,daily_cap:3,approval:'Synthetic fixture only'}});
  const changed=await bind(manager.userId,current.connection.revision);
  assert.equal(changed.saved_operator_id,manager.userId);
  assert.equal((await get()).saved_operator_id,manager.userId);
  const restored=await bind(staff.userId,changed.connection.revision);
  assert.equal(restored.saved_operator_id,staff.userId);
  const pilot=await pilotRPC(staff,'crm_pilot_status',{p_location:L});
  assert.equal(pilot.paused,true);assert.equal(pilot.active,false);
  assert.equal(await localSQL('SELECT count(*) FROM crm_pilot_attempts;'),0);
 });
 await t.test('real-shaped signatures use canonical staging callback, never synthetic signer',async()=>{
  const callback='https://portal.test/api/crm/provider?preview=1';
  const form=new URLSearchParams({AccountSid:account,To:sender,From:recipient,MessageSid:'SM'+'d'.repeat(32),Body:'Synthetic inbound test'});
  const signed=()=>new Request(callback,{method:'POST',body:form,headers:{'x-twilio-signature':twilioSignature(callback,form,token)}});
  assert.equal((await processProviderRequest(signed(),true)).status,200);
  assert.equal((await processProviderRequest(signed(),true)).status,200);
  assert.equal(await localSQL(`SELECT count(*) FROM crm_provider_events WHERE provider_sid='SM${'d'.repeat(32)}';`),1);
  assert.equal((await processProviderRequest(new Request(callback,{method:'POST',body:form}),true)).status,403);
 });
 await t.test('UI-approved binding reaches transport with encrypted credential and signed delivery receipt',async()=>{
  await pilotRPC(staff,'crm_pilot_manage',{p_location:L,p_action:'start',p_payload:{confirm:'STAFF ONLY'}});
  const thread='70000000-0000-0000-0000-000000000001';
  const snapshot=await localSQL(`SELECT crm_snapshot('${L}');`,staff);
  const current=snapshot.threads.find(t=>t.id===thread);
  await localExecute(L,{kind:'send',key:'connection-test:reviewed',thread_id:thread,revision:current.revision,text:'Synthetic staff-reviewed transport test'},staff);
  const original=global.fetch;let sends=0;
  global.fetch=async(url,init)=>{
   sends++;assert.equal(url,`https://api.twilio.com/2010-04-01/Accounts/${account}/Messages.json`);
   assert.equal(init.body.get('To'),recipient);assert.equal(init.body.get('From'),sender);
   assert.ok(init.body.get('StatusCallback').includes('preview=1'));
   return Response.json({sid:'SM'+'e'.repeat(32)});
  };
  try{
   await drainPilotLocation(true,L);
   await drainPilotLocation(true,L);
   assert.equal(sends,1);
  }finally{global.fetch=original;}
  const attempt=await localSQL(`SELECT to_jsonb(a) FROM crm_pilot_attempts a LIMIT 1;`);
  const callback=`https://portal.test/api/crm/provider?preview=1&dispatch_id=${attempt.id}&leg=sms`;
  const form=new URLSearchParams({AccountSid:account,From:sender,To:recipient,MessageSid:'SM'+'e'.repeat(32),MessageStatus:'delivered'});
  assert.equal((await processProviderRequest(new Request(callback,{method:'POST',body:form,headers:{'x-twilio-signature':twilioSignature(callback,form,token)}}),true)).status,200);
  assert.equal(await localSQL(`SELECT to_jsonb(status) FROM crm_outbox WHERE provider_sid='SM${'e'.repeat(32)}';`),'delivered');
 });
 await t.test('health failure pauses dispatch; disconnect retains STOP reception credentials',async()=>{
  const thread='70000000-0000-0000-0000-000000000001';
  const snapshot=await localSQL(`SELECT crm_snapshot('${L}');`,staff);
  await localExecute(L,{kind:'send',key:'connection-test:queued-stop',thread_id:thread,
   revision:snapshot.threads.find(t=>t.id===thread).revision,text:'Synthetic pending staff reply'},staff);
  rejectProvider=true;
  const result=await handlers.POST(request({action:'health',revision:(await get()).connection.revision}));assert.equal(result.status,409);
  const health=await get();assert.equal(health.connection.state,'authorization_error');
  assert.equal(await localSQL(`SELECT connection='missing' FROM crm_locations WHERE location_id='${L}';`),true);
  rejectProvider=false;
  await post({action:'disconnect',revision:health.connection.revision});
  await assert.rejects(()=>connectionCredential(L,T,true),/disconnected/);
  assert.equal((await connectionCredential(L,T,true,true)).token,token);
  const callback='https://portal.test/api/crm/provider?preview=1';
  const form=new URLSearchParams({AccountSid:account,To:sender,From:recipient,MessageSid:'SM'+'f'.repeat(32),Body:'STOP'});
  assert.equal((await processProviderRequest(new Request(callback,{method:'POST',body:form,
   headers:{'x-twilio-signature':twilioSignature(callback,form,token)}}),true)).status,200);
  const stopped=await localSQL(`SELECT crm_snapshot('${L}');`,staff);
  assert.equal(stopped.threads.find(t=>t.id===thread).hold,'STOP');
  assert.equal(await localSQL(`SELECT count(*) FROM crm_outbox WHERE logical_key='connection-test:queued-stop' AND status='queued';`),0);
 });
 await t.test('uncertain previous dispatch blocks credential replacement before any routing write',async()=>{
  const current=await get(),beforeWrites=writes;
  await localSQL(`UPDATE crm_outbox SET status='unknown' WHERE logical_key='connection-test:reviewed';SELECT true;`);
  const response=await handlers.POST(request({action:'authorize',revision:current.connection.revision,account_sid:account,auth_token:'9'.repeat(32)}));
  assert.equal(response.status,409);assert.match((await response.json()).error,/Reconcile uncertain/);
  assert.equal(writes,beforeWrites);
  assert.equal((await connectionCredential(L,T,true,true)).token,token);
 });
});
