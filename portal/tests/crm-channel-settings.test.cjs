const {test,before}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto'),ts=require('typescript');
process.env.CRM_REHEARSAL_PROFILE='channel-settings-acceptance';
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,f);
const {localSQL,fixtureLocation:L,fixtureTenant:T,literal}=require('../lib/crm/local.ts');
const {connectionHandlers}=require('../lib/crm/connections.ts');
const {gmailHandlers}=require('../lib/crm/gmail.ts');
const {gmailScopes}=require('../lib/crm/googleMail.ts');
const {sealCredential}=require('../lib/crm/credentialVault.ts');
const {pilotRPC,drainPilotLocation}=require('../lib/crm/pilot.ts');
const {localExecute}=require('../lib/crm/local.ts');
const {diagnosticRow,recordDiagnostic,diagnosticCategory}=require('../lib/crm/diagnostics.ts');
const manager={preview:true,staging:true,userId:'90000000-0000-0000-0000-000000000010',role:'admin',tenantId:T,locations:[{id:L,name:'Frisco'}]};
const staff={...manager,userId:'90000000-0000-0000-0000-000000000011',role:'coach'};
const account='AC'+'a'.repeat(32),token='b'.repeat(32),sid='PN'+'c'.repeat(32);
let routes={sms_url:'https://old.invalid/private?token=never-log',voice_url:'https://old.invalid/voice',sms_method:'POST',voice_method:'POST'};
let writes=0,partial=false,providerFailure=false,phone='+15005550006';
const fake=async(url,init)=>{
 if(providerFailure)throw new Error('PRIVATE_PROVIDER_RESPONSE authorization=secret');
 const number=()=>({account_sid:account,sid,phone_number:phone,friendly_name:'Facility number',capabilities:{sms:true,voice:true},...routes});
 if(init.method==='POST'){
  writes++;routes={sms_url:init.body.get('SmsUrl'),voice_url:init.body.get('VoiceUrl'),sms_method:'POST',voice_method:'POST'};
  if(partial)throw new Error('PRIVATE_PARTIAL_WRITE');
  return Response.json(number());
 }
 if(url.includes('IncomingPhoneNumbers.json'))return Response.json({incoming_phone_numbers:[number()]});
 if(url.includes('IncomingPhoneNumbers/'))return Response.json(number());
 return Response.json({sid:account,status:'active',friendly_name:'Facility-owned account',type:'Full',private:'PRIVATE_PROVIDER_RESPONSE'});
};
const internal=connectionHandlers(async()=>manager,fake),customer=connectionHandlers(async()=>manager,fake,true);
const request=(body,channel='connections',extra='')=>new Request(`https://portal.test/api/crm/${channel}?preview=1&location_id=${L}${extra}`,{
 headers:{origin:'https://portal.test','content-type':'application/json',cookie:'crm_staging_session=fixture-session'},
 ...(body?{method:'POST',body:JSON.stringify(body)}:{})
});
const read=async()=>{const r=await customer.GET(request());assert.equal(r.status,200);return r.json();};
const post=async(body,expected=200,target=customer)=>{const r=await target.POST(request(body));const p=await r.json();assert.equal(r.status,expected,JSON.stringify(p));return p;};
const configure=revision=>({action:'configure',revision,number_sid:sid,confirm_ownership:true,confirm_routing:true,confirm_consent:true,confirm_registration:true,
 policy:{start_hour:9,end_hour:18,daily_cap:3}});
const scope={preview:true,tenantId:T,locationId:L,actorId:manager.userId};
before(()=>execFileSync('python',['scripts/crm-preview.py','reset'],{cwd:path.resolve(__dirname,'../..'),stdio:'pipe',env:process.env}));

test('minimal settings enforce server-side rehearsal boundaries and safe recovery (provider doubles)',async t=>{
 await t.test('customer reads exclude internal controls; raw bind cannot bypass minimal setup',async()=>{
  const initial=await read();
  assert.deepEqual(initial.operators,[]);assert.equal(initial.callback_url,'');assert.equal(initial.setup_ready,false);
  assert.equal((await connectionHandlers(async()=>staff,fake,true).GET(request())).status,403);
  assert.equal((await customer.GET(new Request(`https://portal.test/api/crm/connections?preview=1&location_id=${randomUUID()}`))).status,403);
  const authorized=await post({action:'authorize',revision:0,account_sid:account,auth_token:token});
  assert.equal(authorized.connection.state,'authorized');
  assert.equal(authorized.connection.numbers[0].sms_url,'');
  assert.ok(!JSON.stringify(authorized).includes('PRIVATE_PROVIDER_RESPONSE'));
  assert.ok(!JSON.stringify(authorized).includes('never-log'));
  await post(configure(authorized.connection.revision),409);
  await post({...configure(authorized.connection.revision),action:'bind',operator_id:manager.userId},409);
  assert.equal(writes,0);
 });
 await t.test('engineering preparation remains necessary; customer supplied mappings are ignored',async()=>{
  const current=await read();
  await post({action:'bind',revision:current.connection.revision,number_sid:sid,operator_id:staff.userId,
   approved_numbers:['+15005550101','+15005550115'],staff_handset:'+15005550115',approval:'Fixture-only approval',
   policy:{start_hour:9,end_hour:18,daily_cap:3,approval:'Fixture-only approved policy'},
   confirm_routing:true,confirm_dedicated:true,confirm_consent:true,confirm_registration:true},200,internal);
  const ready=await read();assert.equal(ready.setup_ready,true);
  await post({...configure(ready.connection.revision),policy:{start_hour:0,end_hour:24,daily_cap:99}},409);
  await post({...configure(ready.connection.revision),operator_id:manager.userId,approved_numbers:['+19999999999']});
  assert.equal(await localSQL(`SELECT to_jsonb(operator_id) FROM crm_pilot_config WHERE location_id='${L}';`),staff.userId);
  const currentPilot=await localSQL(`SELECT to_jsonb(p) FROM crm_pilot_config p WHERE location_id='${L}';`);
  assert.ok(!currentPilot.approved_numbers.includes('+19999999999'));assert.equal(currentPilot.paused,true);assert.equal(currentPilot.active,false);
 });
 await t.test('stale revisions and overlapping changes cannot write provider routes',async()=>{
  const current=await read(),before=writes;
  await post(configure(current.connection.revision-1),409);
  const lease=randomUUID();
  assert.equal(await localSQL(`SELECT crm_channel_connection_lease('${L}','${lease}',false);`),true);
  await post(configure(current.connection.revision),409);
  assert.equal(writes,before);
  await localSQL(`SELECT crm_channel_connection_lease('${L}','${lease}',true);`);
 });
 await t.test('another location in this tenant can share the sender',async()=>{
  const other=await localSQL(`SELECT to_jsonb(l) FROM crm_locations l WHERE location_id<>'${L}' LIMIT 1;`);
  phone=other.sender;
  let current=await read();await post({action:'health',revision:current.connection.revision});
  current=await read();const before=writes;
  const shared=await post(configure(current.connection.revision));
  assert.equal(shared.connection.sender,other.sender);assert.ok(writes>before);
  phone='+15005550006';
  current=await read();await post({action:'health',revision:current.connection.revision});
  current=await read();await post(configure(current.connection.revision));
 });
 await t.test('partial provider writes stay paused with correlated sanitized history',async()=>{
  const current=await read(),before=writes;partial=true;
  const failed=await post(configure(current.connection.revision),409);partial=false;
  assert.equal(writes,before+1);assert.equal(failed.routing_review_required,true);
  assert.equal(await localSQL(`SELECT paused FROM crm_pilot_config WHERE location_id='${L}';`),true);
  const events=await localSQL(`SELECT jsonb_agg(to_jsonb(d)) FROM crm_channel_diagnostics d WHERE correlation_id='${failed.reference}';`);
  assert.ok(events.some(e=>e.stage==='routing'&&e.outcome==='unknown'));
  assert.ok(!JSON.stringify(events).includes('PRIVATE'));
  assert.equal(await localSQL(`SELECT count(*) FROM crm_pilot_attempts WHERE location_id='${L}';`),0);
  await post({action:'health',revision:current.connection.revision});
 });
 await t.test('provider exception text is absent from customer responses and diagnostic events',async()=>{
  providerFailure=true;const current=await read();
  const failed=await post({action:'health',revision:current.connection.revision},409);providerFailure=false;
  assert.ok(!JSON.stringify(failed).includes('PRIVATE_PROVIDER_RESPONSE'));
  const raw=await localSQL(`SELECT jsonb_agg(to_jsonb(d)) FROM crm_channel_diagnostics d;`);
  for(const secret of [token,'PRIVATE_PROVIDER_RESPONSE','never-log','+15005550115'])assert.ok(!JSON.stringify(raw).includes(secret));
 });
});

test('durable diagnostic allowlist, private access, bounded retention and safe fallback',async t=>{
 await t.test('unknown fields, exception text and caller timestamps cannot enter history',async()=>{
  const reference=randomUUID();
  const event={channel:'twilio',action:'health',stage:'verification',outcome:'succeeded',correlationId:reference,
   error:'PRIVATE_EXCEPTION',headers:{Authorization:'PRIVATE_HEADER'},created_at:'1999-01-01',url:'https://x.test/?token=PRIVATE_URL'};
  const row=diagnosticRow(scope,event);
  assert.equal(Object.keys(row).length,12);assert.ok(!JSON.stringify(row).includes('PRIVATE'));
  assert.equal(diagnosticCategory(new Error('secret unexpected failure')),'platform');
  assert.throws(()=>diagnosticRow(scope,{...event,stage:'PRIVATE_STAGE'}));
  await recordDiagnostic(scope,event);
  const saved=await localSQL(`SELECT to_jsonb(d) FROM crm_channel_diagnostics d WHERE correlation_id='${reference}';`);
  assert.ok(Date.now()-Date.parse(saved.created_at)<60000);assert.equal(saved.actor_id,manager.userId);
  for(const actor of [manager,staff,{...manager,tenantId:randomUUID()}]){
   await assert.rejects(()=>localSQL('SELECT * FROM crm_channel_diagnostics;',actor),/permission denied/);
   await assert.rejects(()=>localSQL('SELECT crm_channel_diagnostics_cleanup();',actor),/permission denied/);
   await assert.rejects(()=>localSQL(`SELECT crm_pilot_status('${L}');`,actor),/permission denied/);
   await assert.rejects(()=>localSQL(`SELECT crm_connection_setup('${L}','{}','{}');`,actor),/permission denied/);
   await assert.rejects(()=>localSQL(`SELECT crm_channel_internal('${T}','${manager.userId}','admin','${L}','status','{}');`,actor),/permission denied/);
  }
 });
 await t.test('cleanup expires only diagnostic events and caps each scoped history',async()=>{
  await localSQL(`INSERT INTO crm_channel_diagnostics(tenant_id,location_id,channel,action,stage,outcome,category,actor_id,correlation_id,created_at)
   SELECT '${T}','${L}','twilio','health','verification','succeeded','none','${manager.userId}',gen_random_uuid(),
   CASE WHEN n=1 THEN now()-interval '91 days' ELSE now() END FROM generate_series(1,10010) n;SELECT true;`);
  const before=await localSQL('SELECT count(*) FROM crm_pilot_attempts;');
  await localSQL('SELECT crm_channel_diagnostics_cleanup();');
  assert.equal(await localSQL(`SELECT count(*) FROM crm_channel_diagnostics WHERE tenant_id='${T}' AND location_id='${L}';`),10000);
  assert.equal(await localSQL("SELECT count(*) FROM crm_channel_diagnostics WHERE created_at<now()-interval '90 days';"),0);
  assert.equal(await localSQL('SELECT count(*) FROM crm_pilot_attempts;'),before);
 });
 await t.test('diagnostic persistence loss never throws or changes a completed operation',async()=>{
  const messages=[],original=console.warn;console.warn=text=>messages.push(text);
  await localSQL('ALTER TABLE crm_channel_diagnostics RENAME TO crm_channel_diagnostics_offline;SELECT true;');
  try {
   await assert.doesNotReject(()=>recordDiagnostic(scope,{channel:'twilio',action:'dispatch',stage:'finish',outcome:'accepted',correlationId:randomUUID()}));
   assert.equal(messages.length,1);assert.match(messages[0],/crm_diagnostic_persistence_failed/);
   assert.ok(!messages[0].includes('psql'));assert.ok(!messages[0].includes('ERROR'));
  }finally{console.warn=original;await localSQL('ALTER TABLE crm_channel_diagnostics_offline RENAME TO crm_channel_diagnostics;SELECT true;');}
 });
 await t.test('completed dispatch is not resent when diagnostic storage is down',async()=>{
  const current=await read();await post({action:'health',revision:current.connection.revision});
  await post(configure((await read()).connection.revision));
  await localSQL(`UPDATE crm_locations SET dispatch_policy=dispatch_policy||'{"start_hour":0,"end_hour":24}' WHERE location_id='${L}';SELECT true;`);
  await pilotRPC(staff,'crm_pilot_manage',{p_location:L,p_action:'start',p_payload:{confirm:'STAFF ONLY'}});
  const snapshot=await localSQL(`SELECT crm_snapshot('${L}');`,staff),thread=snapshot.threads[0];
  await localExecute(L,{kind:'send',key:'diagnostic-outage-send',thread_id:thread.id,revision:thread.revision,text:'Synthetic diagnostic outage acceptance'},staff);
  const originalFetch=global.fetch,originalWarn=console.warn;let sends=0;
  global.fetch=async()=>{sends++;return Response.json({sid:'SM'+'d'.repeat(32)});};console.warn=()=>{};
  await localSQL('ALTER TABLE crm_channel_diagnostics RENAME TO crm_channel_diagnostics_offline;SELECT true;');
  try {
   await drainPilotLocation(true,L);await drainPilotLocation(true,L);
   assert.equal(sends,1);
   assert.equal(await localSQL(`SELECT to_jsonb(status) FROM crm_outbox WHERE logical_key='diagnostic-outage-send';`),'accepted');
  } finally {
   global.fetch=originalFetch;console.warn=originalWarn;
   await localSQL('ALTER TABLE crm_channel_diagnostics_offline RENAME TO crm_channel_diagnostics;SELECT true;');
   await pilotRPC(staff,'crm_pilot_manage',{p_location:L,p_action:'pause',p_payload:{}});
  }
 });
});

test('customer Gmail authorization reuses internal mappings and accurately reports revoked/expired grants',async()=>{
 const mail='mailbox@clubhouse.test',person='staff@clubhouse.test',thread='70000000-0000-0000-0000-000000000001';
 let rejectedToken=false,rejectedRevoke=false,rejectedAPI=false;
 const config=redirect_uri=>({client_id:'123456-fixture.apps.googleusercontent.com',client_secret:'fixture-private-secret',redirect_uri});
 const transport=async(url)=>{
  if(url.endsWith('/token'))return rejectedToken?new Response('PRIVATE_OAUTH_BODY',{status:401}):
   Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:3600,scope:gmailScopes.join(' ')});
  if(url.endsWith('/revoke'))return new Response('',{status:rejectedRevoke?503:200});
  if(rejectedAPI)return new Response('PRIVATE_REVOKED_GRANT',{status:401});
  return Response.json({emailAddress:mail});
 };
 const internalMail=gmailHandlers(async()=>manager,{config,request:transport});
 const publicMail=gmailHandlers(async()=>manager,{config,request:transport,customerOnly:true});
 const send=async(body,expected=200,h=publicMail)=>{
  const r=await h.POST(request(body,'gmail','&customer=1')),p=await r.json();assert.equal(r.status,expected,JSON.stringify(p));return p;
 };
 const get=async()=>{const r=await publicMail.GET(request(null,'gmail','&customer=1'));return r.json();};
 const basic={action:'connect',revision:0,mailbox_email:mail,confirm_staff_only:true,confirm_consent:true,policy:{start_hour:9,end_hour:18,daily_cap:3}};
 await send({...basic,links:[{email:person,thread_id:thread}],approval:'Browser cannot create internal approval'},409);
 const prepared=await internalMail.POST(request({...basic,links:[{email:person,thread_id:thread}],approval:'Fixture-only staff approval',
  policy:{...basic.policy,approval:'Fixture policy'}},'gmail'));
 assert.equal(prepared.status,200);
 let status=await get();assert.equal(status.setup_ready,true);assert.deepEqual(status.links,[]);assert.deepEqual(status.messages,[]);assert.equal(status.callback_url,'');
 const connect=await send({...basic,revision:status.revision,links:[{email:'unauthorized@fixture.test',thread_id:randomUUID()}]});
 assert.equal((await localSQL(`SELECT info->'links' FROM crm_google_mailboxes WHERE location_id='${L}';`))[0].email,person);
 let state=new URL(connect.authorization_url).searchParams.get('state');
 rejectedToken=true;
 let callback=await publicMail.callback(new Request(`https://portal.test/api/crm/gmail/callback?preview=1&state=${state}&code=PRIVATE_AUTH_CODE`,
  {headers:{cookie:'crm_staging_session=fixture-session'}}));
 assert.match(callback.headers.get('location'),/authorization_failed/);
 status=await get();assert.equal(status.state,'authorization_required');
 rejectedToken=false;
 const connected=await send({...basic,revision:status.revision});
 state=new URL(connected.authorization_url).searchParams.get('state');
 callback=await publicMail.callback(new Request(`https://portal.test/api/crm/gmail/callback?preview=1&state=${state}&code=fixture-code`,
  {headers:{cookie:'crm_staging_session=fixture-session'}}));
 assert.match(callback.headers.get('location'),/gmail=connected/);
 // Expired grant must be refreshed; a revoked refresh never leaves a healthy label.
 const mailbox=await localSQL(`SELECT to_jsonb(m) FROM crm_google_mailboxes m WHERE location_id='${L}';`);
 const expired=await sealCredential(JSON.stringify({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_at:0,scopes:gmailScopes}),
  `crm:gmail:${T}:${L}:${mailbox.epoch}`,true);
 await localSQL(`UPDATE crm_google_mailboxes SET encrypted_grant=${literal(expired)}#>>'{}' WHERE location_id='${L}';SELECT true;`);
 rejectedToken=true;
 assert.equal((await publicMail.POST(request({action:'sync'},'gmail',`&conversation_id=${thread}`))).status,409);
 assert.equal((await get()).state,'authorization_required');
 rejectedToken=false;
 const reconnect=async()=>{
  const response=await send({...basic,revision:(await get()).revision}),nonce=new URL(response.authorization_url).searchParams.get('state');
  const r=await publicMail.callback(new Request(`https://portal.test/api/crm/gmail/callback?preview=1&state=${nonce}&code=fixture-code`,
   {headers:{cookie:'crm_staging_session=fixture-session'}}));assert.match(r.headers.get('location'),/gmail=connected/);
 };
 await reconnect();
 // A provider-side 401 before local token expiry also requires reconnect.
 rejectedAPI=true;
 assert.equal((await publicMail.POST(request({action:'sync'},'gmail',`&conversation_id=${thread}`))).status,409);
 assert.equal((await get()).state,'authorization_required');rejectedAPI=false;
 await reconnect();
 status=await get();rejectedRevoke=true;
 const failed=await send({action:'revoke',revision:status.revision,confirm_disconnect:true},409);
 assert.match(failed.error,/did not confirm revocation/);assert.equal((await get()).state,'disconnected');
 const events=await localSQL(`SELECT jsonb_agg(to_jsonb(d)) FROM crm_channel_diagnostics d WHERE channel='gmail';`);
 assert.ok(events.some(e=>e.stage==='token'&&e.outcome==='failed'));
 assert.ok(events.some(e=>e.stage==='revocation'&&e.outcome==='unknown'));
 assert.ok(events.some(e=>e.action==='refresh'&&e.outcome==='failed'));
 for(const value of ['PRIVATE_AUTH_CODE','PRIVATE_OAUTH_BODY','fixture-access','fixture-refresh',person])assert.ok(!JSON.stringify(events).includes(value));
});
