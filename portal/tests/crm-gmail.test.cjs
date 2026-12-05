const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const {execFileSync}=require('node:child_process');
const {randomUUID,createHash}=require('node:crypto');
process.env.CRM_REHEARSAL_PROFILE='gmail-acceptance'; // Disposable, never staging.
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {localSQL,fixtureLocation:L,fixtureTenant:T,literal}=require('../lib/crm/local.ts');
const {gmailHandlers}=require('../lib/crm/gmail.ts');
const {gmailScopes}=require('../lib/crm/googleMail.ts');
const {pilotRPC}=require('../lib/crm/pilot.ts');
const manager={preview:true,staging:true,userId:'90000000-0000-0000-0000-000000000010',role:'admin',tenantId:T,locations:[{id:L,name:'Frisco'}]};
const staff={...manager,userId:'90000000-0000-0000-0000-000000000011',role:'coach'};
const corporate={...manager,userId:'90000000-0000-0000-0000-000000000013',role:'coach'};
const thread='70000000-0000-0000-0000-000000000001',mail='mailbox@clubhouse.test',person='staff@clubhouse.test';
const config=callback=>({client_id:'123456-fixture.apps.googleusercontent.com',client_secret:'synthetic-google-application-secret',redirect_uri:callback});
let calls=0,sends=0,refreshes=0,unknown=false,found=false,profile=mail;
const transport=async(url,init={})=>{
 calls++;assert.equal(init.redirect,'error');
 if(url==='https://oauth2.googleapis.com/token'){
  if(init.body.get('grant_type')==='refresh_token')refreshes++;
  return Response.json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',token_type:'Bearer',expires_in:3600,scope:gmailScopes.join(' ')});
 }
 if(url==='https://oauth2.googleapis.com/revoke')return new Response('',{status:200});
 assert.match(url,/^https:\/\/gmail.googleapis.com\/gmail\/v1\/users\/me\//);
 if(url.endsWith('/profile'))return Response.json({emailAddress:profile});
 if(url.endsWith('/messages/send')){
  sends++;if(unknown)throw new Error('synthetic-provider-private-body-never-return');
  return Response.json({id:'sent123',threadId:'googleThread1'});
 }
 if(url.includes('/messages?')){
  const q=new URL(url).searchParams.get('q');
  if(q.includes('in:sent'))return Response.json({messages:found?[{id:'sent123'}]:[]});
  assert.ok(q.includes(`from:"${person}"`));return Response.json({messages:[{id:'inbound123'}]});
 }
 if(url.includes('/messages/sent123')){
  const rfc=await localSQL(`SELECT to_jsonb(rfc_message_id) FROM crm_google_send_attempts WHERE status IN ('unknown','attempting') LIMIT 1;`);
  return Response.json({id:'sent123',threadId:'googleThread1',labelIds:['SENT'],payload:{headers:[{name:'Message-ID',value:rfc}]}});
 }
 return Response.json({id:'inbound123',threadId:'googleThread1',labelIds:['INBOX'],internalDate:String(Date.now()),
  payload:{mimeType:'text/plain',body:{data:Buffer.from('Synthetic staff correspondence only').toString('base64url')},
   headers:[{name:'From',value:person},{name:'Subject',value:'Staff-only rehearsal'},{name:'Message-ID',value:'<incoming@clubhouse.test>'}]}});
};
const handlers=gmailHandlers(async()=>manager,{request:transport,config});
const url=`https://portal.test/api/crm/gmail?location_id=${L}&preview=1`;
const cookie='crm_staging_session=synthetic-bound-session';
const request=(body,cookieValue=cookie)=>new Request(url,{...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers:{origin:'https://portal.test','content-type':'application/json',cookie:cookieValue}});
const get=async()=>{const r=await handlers.GET(request());assert.equal(r.status,200);return r.json();};
const post=async(body,expected=200)=>{const r=await handlers.POST(request(body));const result=await r.json();assert.equal(r.status,expected,JSON.stringify(result));return result;};
const connectBody=revision=>({action:'connect',revision,mailbox_email:mail,links:[{email:person,thread_id:thread}],confirm_staff_only:true,approval:'Synthetic staff email consent',
 policy:{start_hour:0,end_hour:24,daily_cap:3,approval:'Synthetic all-hours policy; no actual recipients'}});
const callback=(state,cookieValue=cookie)=>new Request(`https://portal.test/api/crm/gmail/callback?preview=1&state=${state}&code=synthetic-code`,{headers:{cookie:cookieValue}});
const authorize=async()=>new URL((await post(connectBody((await get()).revision))).authorization_url).searchParams.get('state');
before(()=>execFileSync('python',['scripts/crm-preview.py','reset'],{cwd:path.resolve(__dirname,'../..'),stdio:'pipe',env:process.env}));
test('durable location Gmail lifecycle, provider doubles only; no real mailbox access',async t=>{
 await t.test('staff reads are permitted but manager setup, exact location and private tables are enforced',async()=>{
  assert.equal((await gmailHandlers(async()=>staff,{request:transport,config}).GET(request())).status,200);
  assert.equal((await gmailHandlers(async()=>staff,{request:transport,config}).POST(request(connectBody(0)))).status,403);
  assert.equal((await gmailHandlers(async()=>corporate,{request:transport,config}).GET(request())).status,403);
  assert.equal((await handlers.GET(new Request(url.replace(L,'20000000-0000-0000-0000-000000000002')))).status,403);
  assert.equal((await handlers.POST(new Request(url,{method:'POST',headers:{origin:'https://evil.test','content-type':'application/json'},body:'{}'}))).status,403);
  await assert.rejects(()=>localSQL('SELECT * FROM crm_google_mailboxes;',staff),/permission denied/);
  await assert.rejects(()=>localSQL('SELECT * FROM crm_google_oauth_states;',staff),/permission denied/);
  await assert.rejects(()=>localSQL('SELECT * FROM crm_google_send_attempts;',staff),/permission denied/);
  assert.equal(calls,0);
 });
 await t.test('authorization reserves hashed nonce and encrypted PKCE; stale/expired/replayed/other-session callbacks fail closed',async()=>{
  await post({...connectBody(0),approval:''},409);
  const state=await authorize(),digest=createHash('sha256').update(state).digest('hex');
  const stored=await localSQL('SELECT to_jsonb(s) FROM crm_google_oauth_states s LIMIT 1;');
  assert.equal(stored.id,digest);assert.ok(!JSON.stringify(stored).includes(state));
  assert.ok(!JSON.stringify(stored).includes('synthetic-bound-session'));
  const other=await handlers.callback(callback(state,'crm_staging_session=another-session'));
  assert.match(other.headers.get('location'),/authorization_failed/);assert.equal(calls,0);
  await localSQL(`UPDATE crm_google_oauth_states SET expires_at=now()-interval '1 second';SELECT true;`);
  assert.match((await handlers.callback(callback(state))).headers.get('location'),/authorization_failed/);
  const fresh=await authorize();
  assert.match((await handlers.callback(callback(fresh))).headers.get('location'),/connected/);
  const before=calls;
  assert.match((await handlers.callback(callback(fresh))).headers.get('location'),/authorization_failed/);
  assert.equal(calls,before);assert.equal((await get()).state,'connected');
  const raw=JSON.stringify(await get());assert.ok(!raw.includes('synthetic-access'));assert.ok(!raw.includes('synthetic-refresh'));assert.ok(!raw.includes('synthetic-google-application-secret'));
 });
 await t.test('sync preserves one exact private thread, deduplicates imports and refreshes encrypted grants',async()=>{
  await post({action:'sync'});await post({action:'sync'});
  const current=await get();assert.equal(current.messages.length,1);assert.equal(current.messages[0].thread_id,thread);
  const row=await localSQL(`SELECT to_jsonb(m) FROM crm_google_mailboxes m WHERE location_id='${L}';`);
  assert.ok(!JSON.stringify(row).includes('synthetic-access'));
  const {openCredential,sealCredential}=require('../lib/crm/credentialVault.ts');
  const aad=`crm:gmail:${T}:${L}:${row.epoch}`,grant=JSON.parse(await openCredential(row.encrypted_grant,aad,true));
  grant.expires_at=0;
  await localSQL(`UPDATE crm_google_mailboxes SET encrypted_grant=${literal(await sealCredential(JSON.stringify(grant),aad,true))}#>>'{}';SELECT true;`);
  await post({action:'sync'});assert.equal(refreshes,1);
 });
 await t.test('manual review, STOP, recipient timezone and shared contact cap precede any send',async()=>{
  const id=(await get()).messages[0].id;
  const body={action:'reply',message_id:id,key:randomUUID(),text:'Reviewed synthetic reply',confirm_send:true};
  await post({...body,confirm_send:false},409);
  await localSQL(`UPDATE crm_threads SET data=data||'{"hold":"STOP"}' WHERE id='${thread}';SELECT true;`);
  assert.match((await post(body,409)).error,/STOP/);
  await localSQL(`UPDATE crm_threads SET data=data||'{"hold":null,"recipient_timezone":"unresolved"}' WHERE id='${thread}';SELECT true;`);
  assert.match((await post(body,409)).error,/timezone/);assert.equal(sends,0);
  await localSQL(`UPDATE crm_threads SET data=data||'{"recipient_timezone":"America/New_York"}' WHERE id='${thread}';SELECT true;`);
  const sent=await post(body);assert.equal(sent.attempts[0].status,'accepted');assert.equal(sends,1);
  assert.equal(await localSQL(`SELECT crm_contact_attempt_count('${L}','${thread}','+15005550101');`),1);
  const {localExecute}=require('../lib/crm/local.ts');
  await localSQL(`UPDATE crm_locations SET dispatch_policy='{"start_hour":0,"end_hour":24,"daily_cap":1,"approval":"Synthetic shared-cap verification"}' WHERE location_id='${L}';SELECT true;`);
  const snapshot=await localSQL(`SELECT crm_snapshot('${L}');`,staff);
  await localExecute(L,{kind:'send',key:'gmail:cross-channel-cap',thread_id:thread,
    revision:snapshot.threads.find(t=>t.id===thread).revision,text:'Synthetic SMS must remain blocked by Gmail attempt'},staff);
  await localSQL(`INSERT INTO crm_pilot_config(location_id,operator_id,staff_handset,approved_numbers,approval,updated_by)
    SELECT l.location_id,'${staff.userId}','+15005550115',ARRAY[l.sender,t.phone,'+15005550115'],
      'Synthetic cross-channel cap fixture only','${manager.userId}' FROM crm_locations l
      JOIN crm_threads t ON t.location_id=l.location_id WHERE t.id='${thread}'; SELECT true;`);
  await pilotRPC(staff,'crm_pilot_manage',{p_location:L,p_action:'start',p_payload:{confirm:'STAFF ONLY'}});
  await localExecute(L,{kind:'dispatch',key:'gmail:cross-channel-dispatch',thread_id:thread},staff);
  const queued=await localSQL(`SELECT jsonb_build_object('status',status,'reason',reason,'attempted',attempted_at) FROM crm_outbox WHERE logical_key='gmail:cross-channel-cap';`);
  assert.equal(queued.status,'held');assert.match(queued.reason,/contact cap/);assert.equal(queued.attempted,null);
  await post(body);assert.equal(sends,1);
  await post({...body,text:'Changed argument with the old key'},409);assert.equal(sends,1);
 });
 await t.test('uncertain send survives disconnect; reconciliation reads evidence but never sends again',async()=>{
  const id=(await get()).messages.find(m=>m.direction==='inbound').id,key=randomUUID();unknown=true;
  const result=await post({action:'reply',message_id:id,key,text:'Synthetic uncertain reply',confirm_send:true});
  const attempt=result.attempts.find(a=>a.id===key);assert.equal(attempt.status,'unknown');assert.equal(sends,2);
  await post({action:'reply',message_id:id,key:randomUUID(),text:'Forbidden resend',confirm_send:true},409);
  let current=await get();
  current=await post({action:'disconnect',revision:current.revision,confirm_disconnect:true});assert.equal(current.state,'disconnected');
  const uncertain=await post({action:'reconcile',attempt_id:key});assert.equal(uncertain.attempts.find(a=>a.id===key).status,'unknown');
  found=true;
  const reconciled=await post({action:'reconcile',attempt_id:key});assert.equal(reconciled.attempts.find(a=>a.id===key).status,'accepted');
  assert.equal(sends,2);
  await post({action:'sync'},409);
  const revoked=await post({action:'revoke',revision:current.revision,confirm_disconnect:true});assert.equal(revoked.state,'disconnected');
  assert.match(revoked.error,/confirmed.*revocation/);
  assert.equal(await localSQL(`SELECT encrypted_grant IS NULL FROM crm_google_mailboxes WHERE location_id='${L}';`),true);
 });
 await t.test('wrong Google identity never replaces the approved mailbox grant',async()=>{
  profile='other@clubhouse.test';
  const state=await authorize();assert.match((await handlers.callback(callback(state))).headers.get('location'),/authorization_failed/);
  const current=await get();assert.equal(current.mailbox,mail);assert.equal(current.state,'authorization_required');
  assert.match(current.error,/does not match Expected staff mailbox/);
  assert.equal(await localSQL(`SELECT encrypted_grant IS NULL FROM crm_google_mailboxes WHERE location_id='${L}';`),true);
 });
});
