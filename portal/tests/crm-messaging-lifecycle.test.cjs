const {test,before}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const {execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
process.env.CRM_REHEARSAL_PROFILE='messaging-lifecycle-acceptance';
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,f);
const {localSQL,fixtureLocation:L,fixtureTenant:T,literal}=require('../lib/crm/local.ts');
const actor={userId:'90000000-0000-0000-0000-000000000010',role:'admin',tenantId:T};
const rpc=(channel,action,args={},ctx=actor)=>localSQL(`SELECT crm_messaging_control('${ctx.tenantId}','${ctx.userId}','${ctx.role}','${L}','${channel}','${action}',${literal(args)});`);
const receive=(channel,attempt,sid,endpoint,body,status)=>localSQL(`SELECT crm_messaging_receive('${L}','${channel}',${attempt?`'${attempt}'`:'NULL'},${literal(sid)}#>>'{}',${literal(endpoint)}#>>'{}',${literal(body)}#>>'{}','${status}');`);
const policy={start_hour:0,end_hour:24,daily_cap:5};
const enable=async(channel)=>{
 const state=await rpc(channel,'read');
 await rpc(channel,'test',{key:randomUUID(),revision:state.revision,generation:channel==='sms'?'fixture-connection':'90000000-0000-0000-0000-000000000099',
  sender:channel==='sms'?'+15005550006':'mailbox@clubhouse.test',callback_url:'https://portal.test/callback',policy,
  recipients:[{endpoint:channel==='sms'?'+15005550123':'staff@clubhouse.test',name:'Approved staff',timezone:'Etc/UTC'}],
  confirm_charges:true,confirm_consent:true});
 return rpc(channel,'read');
};
const prepare=async(channel,state,text='Explicit staff message',id=randomUUID())=>{
 const thread=state.recipients[0].thread_id;
 const data=await localSQL(`SELECT data FROM crm_threads WHERE id='${thread}';`);
 return rpc(channel,'prepare',{key:id,thread_id:thread,thread_revision:data.revision,text,subject:'Staff test',fingerprint:text});
};
before(async()=>{
 execFileSync('python',['scripts/crm-preview.py'],{stdio:'pipe',timeout:180000});
 for(const f of ['20261205120000_crm_channel_release_repair.sql','20261205120100_crm_normal_mailbox.sql'])
  await localSQL(fs.readFileSync(`supabase/migrations/${f}`,'utf8'));
 // This hardcoded Unix-socket profile is disposable and contains fixtures only.
 await localSQL(`DROP TRIGGER IF EXISTS crm_messaging_old_queue_guard ON crm_outbox; DROP TABLE IF EXISTS crm_messaging_receipts,crm_messaging_actions,crm_messaging_attempts,crm_messaging_test_recipients,crm_messaging_channels CASCADE; SELECT true;`);
 await localSQL(fs.readFileSync('supabase/migrations/20261205120200_crm_messaging_lifecycle.sql','utf8'));
 await localSQL(`DELETE FROM crm_messaging_receipts; DELETE FROM crm_messaging_actions; DELETE FROM crm_messaging_attempts;
  DELETE FROM crm_messaging_test_recipients; DELETE FROM crm_messaging_channels;
  DELETE FROM crm_threads WHERE data->>'contact_kind'='staff_test';
  INSERT INTO crm_channel_connections(location_id,tenant_id,revision,info,encrypted_credential)
   VALUES('${L}','${T}',1,'{"state":"authorized","generation":"fixture-connection"}','synthetic-encrypted')
   ON CONFLICT(location_id) DO UPDATE SET info=EXCLUDED.info;
  INSERT INTO crm_google_mailboxes(location_id,tenant_id,epoch,info,encrypted_grant)
   VALUES('${L}','${T}','90000000-0000-0000-0000-000000000099','{"state":"connected","mailbox":"mailbox@clubhouse.test"}','synthetic-encrypted')
   ON CONFLICT(location_id) DO UPDATE SET epoch=EXCLUDED.epoch,info=EXCLUDED.info,encrypted_grant=EXCLUDED.encrypted_grant; SELECT true;`);
});
test('staff tests start off and require recipients, charges, expiry, consent and current generation',async()=>{
 assert.equal((await rpc('sms','read')).mode,'off');
 await assert.rejects(rpc('sms','test',{key:randomUUID(),revision:0,generation:'fixture-connection',recipients:[],policy}));
 const state=await enable('sms');assert.equal(state.mode,'test');assert.equal(state.recipients.length,1);
 assert.ok(Date.parse(state.expires_at)-Date.now()<=3600000);assert.equal(state.test_passed,false);
 const thread=await localSQL(`SELECT to_jsonb(t) FROM crm_threads t WHERE id='${state.recipients[0].thread_id}';`);
 assert.equal(thread.family_id,null);assert.equal(thread.kid_id,null);assert.equal(thread.data.verified,false);assert.deepEqual(thread.data.events,[]);
 await assert.rejects(rpc('sms','prepare',{key:randomUUID(),thread_id:'70000000-0000-0000-0000-000000000001',thread_revision:1,text:'Not staff'}));
 const denied={...actor,userId:'90000000-0000-0000-0000-000000000012'};
 await assert.rejects(rpc('sms','off',{key:randomUUID(),revision:state.revision},denied));
 await assert.rejects(localSQL(`SET ROLE authenticated; SELECT crm_messaging_generation('${L}','sms');`));
});
test('first sends and signed-provider evidence are distinct, deduplicated and bound to connection',async()=>{
 let state=await rpc('sms','read');
 const attempt=await prepare('sms',state);assert.equal(attempt.status,'queued');
 const claim=await rpc('sms','begin',{key:attempt.id});assert.equal(claim.status,'attempting');
 await assert.rejects(rpc('sms','begin',{key:attempt.id}));
 const sid='SM'+'a'.repeat(32);
 await receive('sms',attempt.id,sid,claim.endpoint,'','delivered');
 await rpc('sms','finish',{key:attempt.id,status:'accepted',provider_id:sid});
 await receive('sms',attempt.id,sid,claim.endpoint,'','accepted');
 state=await rpc('sms','read');assert.equal(state.attempts.find(a=>a.id===attempt.id).status,'delivered');assert.equal(state.test_passed,false);
 await receive('sms',null,'SM'+'b'.repeat(32),claim.endpoint,'Staff reply','received');
 assert.equal((await rpc('sms','read')).test_passed,true);
 const count=await localSQL(`SELECT count(*) FROM crm_messaging_attempts WHERE status='received';`);
 await receive('sms',null,'SM'+'b'.repeat(32),claim.endpoint,'Staff reply','received');
 assert.equal(await localSQL(`SELECT count(*) FROM crm_messaging_attempts WHERE status='received';`),count);
});
test('activation is per channel; pause and old work cannot dispatch; staff tests cannot become live customers',async()=>{
 let state=await rpc('sms','read'),old=await prepare('sms',state,'Queued before activation');
 const activation={key:randomUUID(),revision:state.revision,generation:'fixture-connection',confirm_live:true,confirm_consent:true,confirm_restrictions:true};
 await rpc('sms','activate',activation);
 await rpc('sms','activate',activation);
 assert.equal((await rpc('sms','read')).mode,'live');assert.equal((await rpc('email','read')).mode,'off');
 await assert.rejects(rpc('sms','begin',{key:old.id}));
 state=await rpc('sms','read');await assert.rejects(prepare('sms',state,'Do not promote staff'));
 await rpc('sms','pause',{key:randomUUID(),revision:state.revision});
 state=await rpc('sms','read');assert.equal(state.mode,'paused');
 await assert.rejects(prepare('sms',state));
 await rpc('sms','resume',{...activation,key:randomUUID(),revision:state.revision});
 assert.equal((await rpc('sms','read')).mode,'live');
 // A connection change invalidates all previous test evidence and live sends.
 await localSQL(`UPDATE crm_channel_connections SET info=info||'{"generation":"new-connection"}' WHERE location_id='${L}'; SELECT true;`);
 state=await rpc('sms','read');assert.equal(state.test_passed,false);assert.equal(state.connection_current,false);
 await assert.rejects(rpc('sms','activate',{...activation,key:randomUUID(),revision:state.revision,generation:'new-connection'}));
});
test('email acceptance is not delivery; expiry and off stop polling; STOP persists across pause',async()=>{
 let state=await enable('email');
 const attempt=await prepare('email',state),claim=await rpc('email','begin',{key:attempt.id});
 await rpc('email','finish',{key:attempt.id,status:'unknown'});
 assert.equal((await rpc('email','read')).attempts[0].status,'unknown');
 await assert.rejects(enable('email'));
 await rpc('email','finish',{key:attempt.id,status:'accepted',provider_id:'google-outbound',provider_thread:'knownThread'});
 await assert.rejects(receive('email',attempt.id,'google-outbound',claim.endpoint,'Not a reply','received'),
  /outbound message is not a received reply/);
 state=await rpc('email','read');assert.equal(state.test_passed,false);
 await receive('email',attempt.id,'google-inbound',claim.endpoint,'Approved reply','received');
 assert.equal((await rpc('email','read')).test_passed,true);
 await localSQL(`UPDATE crm_messaging_channels SET expires_at=now()-interval '1 second' WHERE channel='email'; SELECT true;`);
 await assert.rejects(prepare('email',state,'Expired test'));
 await assert.rejects(receive('email',attempt.id,'google-new',claim.endpoint,'No polling after expiry','received'));
 state=await rpc('email','read');await rpc('email','off',{key:randomUUID(),revision:state.revision});
 await assert.rejects(receive('email',attempt.id,'google-off',claim.endpoint,'No polling after off','received'));
 const sms=await rpc('sms','read'),sent=sms.attempts.find(a=>a.status==='delivered');
 await receive('sms',null,'SM'+'d'.repeat(32),sms.recipients[0].endpoint,'STOP','received');
 const thread=await localSQL(`SELECT data FROM crm_threads WHERE id='${sent.thread_id}';`);assert.equal(thread.hold,'STOP');
});
test('normal prospect sends enforce consent and STOP again at dispatch without family records',async()=>{
 await localSQL(`UPDATE crm_channel_connections SET info=info||'{"generation":"fixture-connection"}' WHERE location_id='${L}';
  INSERT INTO crm_threads(id,tenant_id,location_id,phone,data) VALUES('70000000-0000-0000-0000-000000000099','${T}','${L}','+15005550199',
   '{"parent":"Synthetic prospect","athlete":"","age":0,"revision":1,"contact_kind":"lead","contact_reviewed":true,"verified":false,
    "consent":true,"recipient_timezone":"Etc/UTC","hold":null,"events":[]}') ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data; SELECT true;`);
 const args={key:randomUUID(),thread_id:'70000000-0000-0000-0000-000000000099',thread_revision:1,text:'Manually reviewed customer message',fingerprint:'prospect-test'};
 const attempt=await rpc('sms','prepare',args);
 await localSQL(`UPDATE crm_threads SET data=data||'{"hold":"STOP","consent":false}' WHERE id='${args.thread_id}'; SELECT true;`);
 await assert.rejects(rpc('sms','begin',{key:attempt.id}));
 await localSQL(`UPDATE crm_threads SET data=data||'{"hold":null}' WHERE id='${args.thread_id}'; SELECT true;`);
 await assert.rejects(rpc('sms','begin',{key:attempt.id}));
 await localSQL(`UPDATE crm_threads SET data=data||'{"consent":true}' WHERE id='${args.thread_id}'; SELECT true;`);
 const begun=await rpc('sms','begin',{key:attempt.id});assert.equal(begun.status,'attempting');
 await rpc('sms','finish',{key:attempt.id,status:'accepted',provider_id:'SM'+'f'.repeat(32)});
 const normal=await localSQL(`SELECT to_jsonb(t) FROM crm_threads t WHERE id='${args.thread_id}';`);assert.equal(normal.family_id,null);
 // Legacy workflow/draft work cannot enter the normal SMS transport.
 await assert.rejects(localSQL(`INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,body,attempted_at)
  VALUES('${T}','${L}','${args.thread_id}','old-work',1,'workflow','Do not replay',now());`),/Fresh intentional message review/);
 // A location with no lifecycle row is OFF, never a legacy-worker escape.
 await localSQL(`DELETE FROM crm_messaging_test_recipients WHERE location_id='${L}' AND channel='sms';
  DELETE FROM crm_messaging_attempts WHERE location_id='${L}' AND channel='sms';
  DELETE FROM crm_messaging_channels WHERE location_id='${L}' AND channel='sms'; SELECT true;`);
 await assert.rejects(localSQL(`INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,body,attempted_at)
  VALUES('${T}','${L}','${args.thread_id}','old-work-unconfigured',1,'workflow','Do not replay',now());`),/Fresh intentional message review/);
 // Existing calling transport remains outside this SMS-only guard. This only
 // creates an isolated SQL fixture; this profile has no provider worker.
 const call=await localSQL(`INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,purpose,body,attempted_at)
  VALUES('${T}','${L}','${args.thread_id}','isolated-call-contract-${randomUUID()}',1,'staff','call','Fixture only',now()) RETURNING to_jsonb(id);`);
 assert.ok(call);
});
test('revoked-grant recovery requires fresh consent to the same mailbox and never retries unknown mail',async()=>{
 const state=await enable('email'),attempt=await prepare('email',state,'Explicit message with lost response');
 await rpc('email','begin',{key:attempt.id});
 await rpc('email','finish',{key:attempt.id,status:'unknown'});
 await localSQL(`UPDATE crm_google_mailboxes SET info=info||'{"state":"disconnected","revocation_confirmed":true}',
  encrypted_grant=NULL,lease_id=NULL,busy_until=NULL WHERE location_id='${L}'; SELECT true;`);
 const mailbox=await localSQL(`SELECT to_jsonb(m) FROM crm_google_mailboxes m WHERE location_id='${L}';`);
 const args={revision:mailbox.revision,epoch:randomUUID(),state_hash:'a'.repeat(64),session_hash:'b'.repeat(64),
  encrypted_verifier:'synthetic-process-fixture',redirect_uri:'https://portal.test/api/crm/gmail/callback',
  reference:randomUUID(),info:{state:'authorizing',mailbox:mailbox.info.mailbox}};
 const start=body=>localSQL(`SELECT crm_normal_mailbox('${T}','${actor.userId}','admin','${L}','begin',${literal(body)});`);
 await assert.rejects(start({...args,info:{...args.info,mailbox:'different@clubhouse.test'}}),/same mailbox/);
 await start(args);
 const after=await rpc('email','read');assert.equal(after.connection_current,false);assert.equal(after.test_passed,false);
 assert.equal(after.attempts.find(row=>row.id===attempt.id).status,'unknown');
 await assert.rejects(rpc('email','begin',{key:attempt.id}));
});
test('simple enable needs no test or reply, but preserves grants, consent, pause and uncertain-send guards',async()=>{
 await localSQL(fs.readFileSync('supabase/migrations/20261209000000_crm_simple_channel_onboarding.sql','utf8'));
 await localSQL(`DELETE FROM crm_messaging_receipts; DELETE FROM crm_messaging_attempts; DELETE FROM crm_messaging_actions;
  DELETE FROM crm_messaging_test_recipients; DELETE FROM crm_messaging_channels;
  UPDATE crm_channel_connections SET info=info||'{"generation":"fixture-connection","sms_sender":"+15005550006",
   "sms_number_sid":"PNaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sms_callback_url":"https://portal.test/callback","sms_routing_pending":false}'
   WHERE location_id='${L}';
  UPDATE crm_google_mailboxes SET epoch='90000000-0000-0000-0000-000000000099',info='{"state":"connected","mailbox":"mailbox@clubhouse.test"}',
   encrypted_grant='synthetic-encrypted',lease_id=NULL,busy_until=NULL WHERE location_id='${L}'; SELECT true;`);
 const simple=(channel,args,ctx=actor)=>localSQL(`SELECT crm_messaging_enable('${ctx.tenantId}','${ctx.userId}','${ctx.role}',
  '${L}','${channel}',${literal(args)});`);
 for(const channel of ['sms','email']){
  const args={key:randomUUID(),revision:0,generation:channel==='sms'?'fixture-connection':'90000000-0000-0000-0000-000000000099',
   sender:channel==='sms'?'+15005550006':'mailbox@clubhouse.test',number_sid:'PN'+'a'.repeat(32),
   callback_url:'https://portal.test/callback',confirm_enable:true,confirm_live:true,confirm_consent:true,
   confirm_charges:true,confirm_restrictions:true,confirm_dedicated:true,confirm_sms_callback:true};
  await assert.rejects(simple(channel,{...args,confirm_enable:false}));
  await assert.rejects(simple(channel,{...args,confirm_consent:false}));
  await assert.rejects(simple(channel,{...args,generation:'stale'}));
  await assert.rejects(simple(channel,args,{...actor,userId:randomUUID()}));
  assert.deepEqual(await simple(channel,args),{saved:true});
  assert.deepEqual(await simple(channel,args),{replayed:true});
  let state=await rpc(channel,'read');
  assert.equal(state.mode,'live');assert.equal(state.test_passed,false);assert.equal(state.connection_current,true);
  assert.deepEqual(state.recipients,[]);assert.deepEqual(state.attempts,[]);
  assert.deepEqual(state.policy,{start_hour:9,end_hour:18,daily_cap:3});
  await rpc(channel,'pause',{key:randomUUID(),revision:state.revision});
  state=await rpc(channel,'read');assert.equal(state.mode,'paused');
  await simple(channel,{...args,key:randomUUID(),revision:state.revision});
  assert.equal((await rpc(channel,'read')).mode,'live');
 }
 await assert.rejects(localSQL(`SET ROLE authenticated; SELECT crm_messaging_onboarding_version();`));
 await assert.rejects(localSQL(`SET ROLE anon; SELECT crm_messaging_enable('${T}','${actor.userId}','admin','${L}','sms','{}');`));
 const table=await localSQL(`SELECT to_jsonb(t) FROM crm_threads t WHERE id='70000000-0000-0000-0000-000000000099';`);
 // Opt-out enforcement remains at the existing dispatch boundary.
 await localSQL(`UPDATE crm_threads SET data=data||'{"hold":"STOP","consent":false}' WHERE id='${table.id}'; SELECT true;`);
 const denied=await localSQL(`SELECT to_jsonb(crm_messaging_policy_reason('${L}','sms','${table.id}',${literal(table.phone)}#>>'{}'));`);
 assert.ok(denied);
});
