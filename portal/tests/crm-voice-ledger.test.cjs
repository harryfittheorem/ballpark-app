const {test,before}=require("node:test");
const assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript");
const {execFileSync}=require("node:child_process");
if(process.env.CRM_REHEARSAL_PROFILE!=="voice-tests")throw Error("Run with CRM_REHEARSAL_PROFILE=voice-tests only");
require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {localSQL,literal,fixtureLocation:L,fixtureTenant:TENANT}=require("../lib/crm/local.ts");
const A="90000000-0000-0000-0000-000000000004",OWNER="90000000-0000-0000-0000-000000000001";
const T="70000000-0000-0000-0000-000000000001",OTHER="70000000-0000-0000-0000-000000000002";
const actor={userId:A,role:"admin",tenantId:TENANT},run=(q,who=actor)=>localSQL(q,who);
const read=()=>run(`SELECT crm_voice_snapshot('${L}','${T}');`);
const {voiceBinding}=require("../lib/crm/voice-store.ts");
const {voiceURL}=require("../lib/crm/voice-twilio.ts");
const command=(id,epoch,action,data={},key=crypto.randomUUID())=>run(`SELECT crm_voice_command('${id}','${key}',${epoch},'${action}',${literal(data)});`);
let binding;
const event=(id,leg,kind,data,epoch=0)=>localSQL(`SELECT crm_voice_event('${id}','${leg}','${kind}',${epoch},${literal({...data,AccountSid:binding.account_sid,...(data.From&&!data.From.startsWith("client:")?{From:binding.sender}:{})})});`);
const status=(id,leg,sid,s)=>event(id,leg,"status",{AccountSid:"AC_SYNTH_ONE",CallSid:sid,CallStatus:s});
let call;
before(async()=>{
 execFileSync("python",["scripts/crm-preview.py","reset"],{stdio:"pipe",timeout:120000});
 await localSQL(`INSERT INTO auth.users(id,raw_user_meta_data) VALUES('${A}','{"app_role":"admin","tenant_slug":"one"}');
 INSERT INTO staff_locations VALUES('${A}','${L}');
 INSERT INTO crm_pilot_config(location_id,operator_id,staff_handset,approved_numbers,approval,active,paused,last_worker_at,updated_by)
 SELECT '${L}','${A}','+15005550115',ARRAY[sender,'+15005550115',(SELECT phone FROM crm_threads WHERE id='${T}'),
 (SELECT phone FROM crm_threads WHERE id='${OTHER}')],'Synthetic voice test only',true,false,now(),'${OWNER}' FROM crm_locations WHERE location_id='${L}';
 INSERT INTO crm_voice_config(location_id,tenant_id,enabled,state,application_sid,key_sid,encrypted_credentials,speech_approved,recording_approved,media_origin)
 VALUES('${L}','${TENANT}',true,'ready','AP${"1".repeat(32)}','SK${"2".repeat(32)}','never-a-real-key',true,true,'https://voice.example.test');
 UPDATE crm_threads SET data=data||'{"voice_consent":true,"hold":null,"contact_kind":"staff_test","contact_reviewed":true}' WHERE id IN ('${T}','${OTHER}');
 SELECT true;`);
});
test("native logical call uses one outbox intent and Off starts no assistance, transcription or model jobs",async()=>{
 await localSQL(`UPDATE crm_threads SET data=data||'{"voice_consent":false}' WHERE id='${T}'; SELECT true;`);
 try {
  const blocked=await read();
  assert.equal(blocked.voice.capabilities.browser.ready,true);
  assert.equal(blocked.methods.browser.ready,false);
  assert.match(blocked.methods.browser.reason,/permission/i);
  await assert.rejects(run(`SELECT crm_voice_start('${L}','${T}','voice-no-consent',${blocked.thread.revision},'{"method":"browser","mode":"off"}');`),/permission/i);
 } finally {await localSQL(`UPDATE crm_threads SET data=data||'{"voice_consent":true}' WHERE id='${T}'; SELECT true;`);}
 const s=await read();assert.equal(s.voice.capabilities.browser.ready,true);
 const options={method:"phone",mode:"off",request_recording:false,request_transcript:false};
 const start=()=>run(`SELECT crm_voice_start('${L}','${T}','voice-durable-once',${s.thread.revision},${literal(options)});`);
 const first=await start();call=first.voice.session;
 binding=await localSQL(`SELECT to_jsonb(c) FROM crm_voice_calls c WHERE id='${call.id}';`);
 assert.equal(binding.media_origin,"https://voice.example.test");
 const privateBinding=await localSQL(`SELECT crm_voice_internal('binding','${call.id}');`);
 assert.equal(privateBinding.callback_url,"https://voice.example.test");
 const scopedBinding=await voiceBinding(true,call.id);
 const mediaURL=new URL(voiceURL(scopedBinding,"media",{leg:"staff"}));
 assert.equal(mediaURL.origin,"https://voice.example.test");
 assert.equal(mediaURL.pathname,"/api/crm/calls/media");
 assert.equal(mediaURL.searchParams.get("preview"),"1");
 assert.equal(mediaURL.searchParams.get("call_id"),call.id);
 assert.equal(call.mode,"off");assert.equal(call.listening,false);
 const replay=await start();assert.equal(replay.voice.session.id,call.id);
 const counts=await localSQL(`SELECT jsonb_build_object('calls',(SELECT count(*) FROM crm_voice_calls),'effects',(SELECT count(*) FROM crm_voice_effects),'jobs',(SELECT count(*) FROM crm_voice_jobs));`);
 assert.deepEqual(counts,{calls:1,effects:0,jobs:0});
 await assert.rejects(run(`SELECT crm_voice_start('${L}','${T}','voice-durable-once',${s.thread.revision},'{"method":"phone","mode":"listen"}');`),/does not match/);
 await assert.rejects(run(`SELECT crm_voice_session('${call.id}');`,{...actor,userId:OWNER}),/not authorized/);
 await assert.rejects(command(call.id,0,"consent",{listening:true,evidence:"Both people consented",policy_version:call.policy_version}),/Both human/);
});
test("staff answer is not customer answer; consent and epochs fence queued processing and speech",async()=>{
 const prepared=await localSQL(`SELECT crm_pilot_prepare('${L}',NULL,true);`);
 await localSQL(`SELECT crm_pilot_begin('${prepared[0]}');`);
 await event(call.id,"staff","entry",{AccountSid:"AC_SYNTH_ONE",CallSid:"CA_STAFF",From:"+15005550100",To:"+15005550115"});
 let s=await read();assert.equal(s.voice.session.phase,"ringing");assert.equal(s.calls[0].recipient,null);
 await event(call.id,"staff","conference",{AccountSid:"AC_SYNTH_ONE",CallSid:"CA_STAFF",FriendlyName:`crm-call-${call.id}`,ConferenceSid:"CF_SYNTH",StatusCallbackEvent:"participant-join"});
 await event(call.id,"customer","entry",{AccountSid:"AC_SYNTH_ONE",CallSid:"CA_CUSTOMER",From:"+15005550100",To:s.thread.phone});
 await event(call.id,"customer","conference",{AccountSid:"AC_SYNTH_ONE",CallSid:"CA_CUSTOMER",FriendlyName:`crm-call-${call.id}`,ConferenceSid:"CF_SYNTH",StatusCallbackEvent:"participant-join"});
 s=await read();assert.equal(s.voice.session.phase,"connected");
 let current=await command(call.id,0,"consent",{listening:true,speaking:true,recording:false,post_transcript:false,evidence:"Both staff and test recipient heard the disclosure and expressly agreed",policy_version:call.policy_version});
 current=await command(call.id,current.epoch,"mode",{mode:"speak"});assert.equal(current.listening,true);
 const epoch=current.epoch;
 await event(call.id,"customer","transcript",{AccountSid:"AC_SYNTH_ONE",CallSid:"CA_CUSTOMER",Track:"inbound_track",TranscriptionSid:"GT_TEST",SequenceId:"1",text:"Next Tuesday",Final:"false"},epoch);
 assert.equal((await read()).voice.session.pending_jobs,0);
 const packet={AccountSid:"AC_SYNTH_ONE",CallSid:"CA_CUSTOMER",Track:"inbound_track",TranscriptionSid:"GT_TEST",SequenceId:"2",text:"Can we book an assessment?",Final:"true"};
 await event(call.id,"customer","transcript",packet,epoch);await event(call.id,"customer","transcript",packet,epoch);
 assert.equal((await read()).voice.session.pending_jobs,1);
 current=await command(call.id,epoch,"pause");assert.equal(current.listening,false);assert.equal(current.pending_jobs,0);
 await event(call.id,"customer","transcript",{...packet,SequenceId:"3"},epoch);
 assert.equal((await read()).voice.session.transcript_version,1);
 await assert.rejects(command(call.id,epoch,"ask",{text:"Book now"}),/changed/);
 current=await command(call.id,current.epoch,"remove");assert.equal(current.mode,"off");assert.equal(current.phase,"connected");
 await status(call.id,"customer","CA_CUSTOMER","completed");
 await status(call.id,"staff","CA_STAFF","completed");
 const ended=(await read()).voice.session;assert.equal(ended.phase,"ended");assert.equal(ended.transcript.length,0);
 await assert.rejects(command(call.id,ended.epoch,"ask",{text:"Execute a stale booking"}),/ended or expired/);
});
test("browser call reuses authoritative slots, exact thread and confirmed domain outcome without duplicate booking",async()=>{
 await localSQL(`UPDATE crm_threads SET data=data||'{"parent":"Synthetic staff guardian","athlete":"Exact synthetic athlete","age":10,"email":"voice-test@example.test","verified":true}' WHERE id='${T}';
 INSERT INTO coach_availability(coach_id,tenant_id,location_id,day_of_week,start_time,end_time)
 SELECT '50000000-0000-0000-0000-000000000001','${TENANT}','${L}',d,'00:00','23:59' FROM generate_series(0,6) d; SELECT true;`);
 const cfg={id:"",slug:"voice-exact-calendar",name:"Exact assessment",kind:"Assessment",mode:"Personal",active:true,description:"Synthetic only",
 timezone:"America/Chicago",duration:60,before:10,after:10,notice:0,horizon:10000,hosts:["50000000-0000-0000-0000-000000000001"],
 service_id:"60000000-0000-0000-0000-000000000004",cage:"Evaluation cage",
 weekly:Array.from({length:7},(_,day)=>({day,windows:[{start:"00:00",end:"23:59"}]})),exceptions:[]};
 const saved=await run(`SELECT crm_calendar_save('${L}',${literal(cfg)});`,{...actor,userId:"90000000-0000-0000-0000-000000000010"});
 const calendar=saved.calendars.find(c=>c.slug===cfg.slug);
 const before=await read();
 const started=await run(`SELECT crm_voice_start('${L}','${T}','voice-browser-once',${before.thread.revision},'{"method":"browser","mode":"listen"}');`);
 call=started.voice.session;
 binding=await localSQL(`SELECT to_jsonb(c) FROM crm_voice_calls c WHERE id='${call.id}';`);
 assert.equal(call.mode,"off");assert.equal(call.requested_mode,"listen");
 await localSQL(`SELECT crm_voice_internal('browser_permit','${call.id}',jsonb_build_object('hash',encode(sha256(convert_to('nonce','UTF8')),'hex')));`);
 const from=`client:crm_${A.replaceAll("-","")}_${call.id.replaceAll("-","")}`;
 await assert.rejects(event(call.id,"staff","entry",{AccountSid:binding.account_sid,CallSid:"CA_BROWSER",From:from,call_permit:"wrong"}),/permit rejected/);
 await event(call.id,"staff","entry",{AccountSid:binding.account_sid,CallSid:"CA_BROWSER",From:from,call_permit:"nonce"});
 await event(call.id,"staff","conference",{CallSid:"CA_BROWSER",FriendlyName:`crm-call-${call.id}`,ConferenceSid:"CF_BROWSER",StatusCallbackEvent:"participant-join"});
 const ids=await localSQL(`SELECT crm_pilot_prepare('${L}',NULL,true);`);
 await localSQL(`SELECT crm_pilot_begin('${ids[0]}');`);
 await event(call.id,"customer","entry",{CallSid:"CA_BROWSER_CUSTOMER",From:binding.sender,To:binding.recipient});
 await event(call.id,"customer","conference",{CallSid:"CA_BROWSER_CUSTOMER",FriendlyName:`crm-call-${call.id}`,ConferenceSid:"CF_BROWSER",StatusCallbackEvent:"participant-join"});
 let current=await command(call.id,0,"consent",{listening:true,speaking:false,recording:false,post_transcript:false,evidence:"Both synthetic staff participants explicitly consented",policy_version:call.policy_version});
 const options=await run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'get_call_booking_options','{}');`);
 assert.equal(options.identity.athlete,"Exact synthetic athlete");
 const date=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
 const available=await run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'get_call_availability',${literal({calendar_id:calendar.id,date})});`);
 assert.equal(available.timezone,"America/Chicago");assert.ok(available.slots.length>1);
 const input={calendar_id:calendar.id,starts_at:available.slots[0].starts_at};
 const prepared=await run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'propose_call_booking',${literal(input)});`);
 assert.equal(prepared.details.athlete,"Exact synthetic athlete");
 const count=()=>localSQL(`SELECT to_jsonb(count(*)) FROM crm_lead_appointments WHERE request_key='${call.id}';`);
 assert.equal(await count(),0);
 await assert.rejects(run(`SELECT crm_voice_confirm('${call.id}',${current.epoch},'${prepared.proposal_id}','tampered',${prepared.review_version});`),/payload does not match/);
 const confirm=()=>run(`SELECT crm_voice_confirm('${call.id}',${current.epoch},'${prepared.proposal_id}','${prepared.payload_hash}',${prepared.review_version});`);
  let [result]=await Promise.all([confirm(),confirm(),confirm()]);
 assert.equal(result.proposals.find(p=>p.id===prepared.proposal_id).status,"confirmed");
 await confirm();assert.equal(await count(),1);
 const linked=await localSQL(`SELECT to_jsonb(thread_id) FROM crm_lead_appointments WHERE request_key='${call.id}';`);
 assert.equal(linked,T);
  await status(call.id,"customer","CA_BROWSER_CUSTOMER","completed");
  await status(call.id,"staff","CA_BROWSER","completed");
});
test("My phone booking, stale model protection, recording retention and late deletion stay bound to one call",async()=>{
 await localSQL(`UPDATE crm_threads SET data=data||'{"parent":"Other synthetic staff","athlete":"Phone synthetic athlete","email":"voice-second@example.test","age":14}' WHERE id='${OTHER}'; SELECT true;`);
 const snapshot=await run(`SELECT crm_voice_snapshot('${L}','${OTHER}');`);
 call=(await run(`SELECT crm_voice_start('${L}','${OTHER}','voice-phone-booking',${snapshot.thread.revision},'{"method":"phone","mode":"off","request_recording":true,"request_transcript":true}');`)).voice.session;
 binding=(await localSQL(`SELECT crm_voice_internal('binding','${call.id}');`)).call;
 const attempt=await localSQL(`SELECT crm_pilot_prepare('${L}',NULL,true);`);
 await localSQL(`SELECT crm_pilot_begin('${attempt[0]}');`);
 await event(call.id,"staff","entry",{CallSid:"CA_PHONE_STAFF",From:binding.sender,To:binding.staff_handset});
 await event(call.id,"staff","conference",{CallSid:"CA_PHONE_STAFF",FriendlyName:`crm-call-${call.id}`,ConferenceSid:"CF_PHONE",StatusCallbackEvent:"participant-join"});
 await event(call.id,"customer","entry",{CallSid:"CA_PHONE_CUSTOMER",From:binding.sender,To:binding.recipient});
 await event(call.id,"customer","conference",{CallSid:"CA_PHONE_CUSTOMER",FriendlyName:`crm-call-${call.id}`,ConferenceSid:"CF_PHONE",StatusCallbackEvent:"participant-join"});
 let current=await command(call.id,0,"consent",{listening:false,speaking:false,recording:true,post_transcript:true,evidence:"Approved synthetic recording and post-call processing only",policy_version:call.policy_version});
 assert.equal(current.mode,"off");assert.equal(current.pending_jobs,0);
 await localSQL(`SELECT crm_voice_internal('enqueue','${call.id}',${literal({kind:"record_customer",key:"test-recording",payload:{leg:"customer"}})});`);
 const effect=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_effects WHERE call_id='${call.id}' AND key='test-recording';`);
 await localSQL(`SELECT crm_voice_internal('effect_claim','${effect}');`);
 const recordingSid="RE"+"a".repeat(32);
 const completed={CallSid:"CA_PHONE_CUSTOMER",RecordingSid:recordingSid,RecordingStatus:"completed",RecordingDuration:"17"};
 await assert.rejects(event(call.id,"customer","recording",completed,0),/generation rejected/);
 await event(call.id,"customer","recording",{...completed,RecordingStatus:"in-progress"},current.epoch);
 assert.equal((await localSQL(`SELECT to_jsonb(r) FROM crm_voice_recordings r WHERE call_id='${call.id}';`)).epoch,current.epoch);
 await localSQL(`SELECT crm_voice_internal('effect_finish','${effect}',${literal({phase:"succeeded",sid:recordingSid})});`);
 let recording=await localSQL(`SELECT to_jsonb(r) FROM crm_voice_recordings r WHERE call_id='${call.id}';`);
 assert.equal(recording.status,"processing","create response is durable even if the callback is lost");
 assert.equal(recording.epoch,current.epoch,"late create response preserves callback generation");
 await event(call.id,"customer","recording",completed,current.epoch);await event(call.id,"customer","recording",completed,current.epoch);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_effects WHERE call_id='${call.id}' AND kind='batch_config';`),1);
 await localSQL(`SELECT crm_voice_internal('audit_playback','${call.id}',${literal({recording_id:recording.id})});`);
 current=await command(call.id,current.epoch,"mode",{mode:"listen"});
 current=await command(call.id,current.epoch,"consent",{listening:true,speaking:false,recording:true,post_transcript:true,evidence:"Both synthetic parties now approved live assistance",policy_version:call.policy_version});
 await localSQL(`INSERT INTO crm_voice_effects(call_id,kind,key,epoch,phase,payload)
  VALUES('${call.id}','stt_customer','live-stt-generation',${current.epoch},'dispatched','{"leg":"customer"}');
  SELECT crm_voice_internal('enqueue','${call.id}','{"kind":"record_customer","key":"live-recording-generation","payload":{"leg":"customer"}}');`);
 const liveRecordingEffect=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_effects WHERE call_id='${call.id}' AND key='live-recording-generation';`);
 await localSQL(`SELECT crm_voice_internal('effect_claim','${liveRecordingEffect}');`);
 const liveSid="RE"+"b".repeat(32);
 await event(call.id,"customer","recording",{...completed,RecordingSid:liveSid},current.epoch);
 let liveRecording=await localSQL(`SELECT to_jsonb(r) FROM crm_voice_recordings r WHERE call_id='${call.id}' AND sid='${liveSid}';`);
 assert.equal(liveRecording.epoch,current.epoch);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_effects WHERE call_id='${call.id}' AND kind='batch_config' AND payload->>'recording_id'='${liveRecording.id}';`),0,"callback before response must not start a second pipeline for a live-STT generation");
 await localSQL(`SELECT crm_voice_internal('effect_finish','${liveRecordingEffect}',${literal({phase:"succeeded",sid:liveSid})});`);
 await assert.rejects(event(call.id,"customer","recording",{...completed,RecordingSid:liveSid},1),/generation/);
 assert.equal((await localSQL(`SELECT to_jsonb(r) FROM crm_voice_recordings r WHERE id='${liveRecording.id}';`)).epoch,current.epoch);
 const options=await run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'get_call_booking_options','{}');`);
 const calendar=options.calendars[0].id,date=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
 const available=await run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'get_call_availability',${literal({calendar_id:calendar,date})});`);
 const proposal=await run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'propose_call_booking',${literal({calendar_id:calendar,starts_at:available.slots.at(-1).starts_at})});`);
 const packet={CallSid:"CA_PHONE_CUSTOMER",Track:"inbound_track",TranscriptionSid:"GT_PHONE",SequenceId:"1",Final:"true",text:"Please check the exact date again."};
 await event(call.id,"customer","transcript",packet,current.epoch);
 const job=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_jobs WHERE call_id='${call.id}' AND phase='pending' LIMIT 1;`);
 await localSQL(`SELECT crm_voice_internal('job_claim','${job}');`);
 assert.equal((await localSQL(`SELECT crm_voice_internal('model_dispatch','${job}');`)).allowed,true);
 await event(call.id,"customer","transcript",{...packet,SequenceId:"2",text:"A newer preference needs staff review."},current.epoch);
 assert.equal((await localSQL(`SELECT crm_voice_internal('model_dispatch','${job}');`)).allowed,false);
 await assert.rejects(localSQL(`SELECT crm_voice_worker_tool('${job}','get_call_booking_options','{}');`),/authority expired/);
 const conflict=await run(`SELECT crm_voice_confirm('${call.id}',${current.epoch},'${proposal.proposal_id}','${proposal.payload_hash}',${proposal.review_version});`);
 assert.equal(conflict.proposals.find(p=>p.id===proposal.proposal_id).status,"conflict");
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_lead_appointments WHERE request_key='${call.id}';`),0);
 const fresh=await run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'propose_call_booking',${literal({calendar_id:calendar,starts_at:available.slots.at(-1).starts_at})});`);
 await run(`SELECT crm_voice_confirm('${call.id}',${current.epoch},'${fresh.proposal_id}','${fresh.payload_hash}',${fresh.review_version});`);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_lead_appointments WHERE request_key='${call.id}';`),1);
 await localSQL(`UPDATE crm_voice_calls SET presence_until=now()-interval '1 second' WHERE id='${call.id}'; SELECT true;`);
 await assert.rejects(run(`SELECT crm_voice_touch('${call.id}',${current.epoch});`),/changed/);
 await assert.rejects(run(`SELECT crm_voice_tool('${call.id}',${current.epoch},'get_call_booking_options','{}');`),/no longer active/);
 const marker="PRIVATE_DELETE_CONTENT_SENTINEL";
 await localSQL(`INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question,phase)
  SELECT '${call.id}',${current.epoch},'delete-content-'||v, '${marker}',v FROM unnest(ARRAY['pending','processing','completed','failed']) v;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,phase,payload,result) VALUES
   ('${call.id}','command','private-review',${current.epoch},'succeeded','{"text":"${marker}","expected_text":"${marker}"}','{"text":"${marker}","phase":"succeeded"}'),
   ('${call.id}','speak','private-inflight',${current.epoch},'dispatched','{"text":"${marker}","output_version":0}',NULL);`);
 const inflight=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_effects WHERE call_id='${call.id}' AND key='private-inflight';`);
 const lateJob=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_jobs WHERE call_id='${call.id}' AND source_key='delete-content-processing';`);
 current=await command(call.id,current.epoch,"delete");assert.equal(current.deletion_pending,true);
 await localSQL(`SELECT crm_voice_internal('effect_finish','${inflight}','{"phase":"succeeded","text":"${marker}","reason":"${marker}"}');
  SELECT crm_voice_internal('job_finish','${lateJob}','{"messages":[{"kind":"suggestion","text":"${marker}"}]}');
  SELECT crm_voice_internal('enqueue','${call.id}','{"kind":"speak","key":"late-private","payload":{"text":"${marker}"}}');`);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_jobs WHERE call_id='${call.id}' AND question<>'';`),0);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_effects WHERE call_id='${call.id}' AND (payload::text LIKE '%${marker}%' OR result::text LIKE '%${marker}%');`),0);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_messages WHERE call_id='${call.id}';`),0,"late work cannot recreate deleted text");
 const deleteEffect=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_effects WHERE call_id='${call.id}' AND kind='delete_recording' AND payload->>'recording_id'='${recording.id}';`);
 await localSQL(`SELECT crm_voice_internal('effect_claim','${deleteEffect}');SELECT crm_voice_internal('effect_finish','${deleteEffect}','{"phase":"succeeded"}');`);
 await event(call.id,"customer","recording",completed,1);
 assert.equal(await localSQL(`SELECT to_jsonb(phase) FROM crm_voice_effects WHERE id='${deleteEffect}';`),"pending");
 assert.equal((await run(`SELECT crm_voice_session('${call.id}');`)).deletion_pending,true,"late completion reopens the same idempotent provider deletion");
 await event(call.id,"staff","status",{CallSid:"CA_PHONE_STAFF",CallStatus:"completed",CallDuration:"25"});
 await event(call.id,"customer","status",{CallSid:"CA_PHONE_CUSTOMER",CallStatus:"completed",CallDuration:"10"});
 const history=(await run(`SELECT crm_voice_snapshot('${L}','${OTHER}');`)).calls.find(item=>item.id===call.id);
 assert.equal(history.staff.duration_seconds,25);assert.equal(history.recipient.duration_seconds,10);
});
test("cleanup retries only exact recording deletion, survives crashes, and exposes its bounded recovery action",async()=>{
 const deletion=await localSQL(`SELECT to_jsonb(e) FROM crm_voice_effects e WHERE call_id='${call.id}' AND kind='delete_recording' AND payload->>'sid'='RE${"b".repeat(32)}';`);
 assert.ok(deletion);
 await localSQL(`INSERT INTO crm_voice_effects(call_id,kind,key,epoch,phase,payload)
  VALUES('${call.id}','record_customer','uncertain-create-no-retry',0,'unknown','{"leg":"customer"}');`);
 for(let attempt=1;attempt<=5;attempt++){
  const claimed=await localSQL(`SELECT crm_voice_internal('effect_claim','${deletion.id}');`);
  assert.ok(claimed);
  if(attempt===2){
   await localSQL(`UPDATE crm_voice_effects SET updated_at=now()-interval '91 seconds' WHERE id='${deletion.id}';
    SELECT crm_voice_housekeeping('${L}');`);
  }else{
   await localSQL(`SELECT crm_voice_internal('effect_finish','${deletion.id}','{"phase":"unknown"}');
    SELECT crm_voice_housekeeping('${L}');`);
   assert.equal(await localSQL(`SELECT to_jsonb(phase) FROM crm_voice_effects WHERE id='${deletion.id}';`),"unknown","backoff does not immediately repeat a DELETE");
   await localSQL(`UPDATE crm_voice_effects SET next_attempt_at=now()-interval '1 second' WHERE id='${deletion.id}';
    SELECT crm_voice_housekeeping('${L}');`);
  }
 }
 for(let pass=0;pass<3;pass++)await localSQL(`SELECT crm_voice_housekeeping('${L}');`);
 const exhausted=await run(`SELECT crm_voice_session('${call.id}');`);
 assert.match(exhausted.cleanup_error,/five attempts/);assert.equal(exhausted.deletion_pending,true);
 assert.equal(await localSQL(`SELECT to_jsonb(cleanup_attempts) FROM crm_voice_effects WHERE id='${deletion.id}';`),5);
 assert.equal(await localSQL(`SELECT crm_voice_internal('effect_claim','${deletion.id}');`),null);
 assert.equal(await localSQL(`SELECT to_jsonb(phase) FROM crm_voice_effects WHERE call_id='${call.id}' AND key='uncertain-create-no-retry';`),"unknown");
 const retried=await command(call.id,exhausted.epoch,"delete");
 assert.equal(retried.cleanup_error,null);
 assert.equal(await localSQL(`SELECT to_jsonb(cleanup_attempts) FROM crm_voice_effects WHERE id='${deletion.id}';`),0);
 await localSQL(`SELECT crm_voice_internal('effect_claim','${deletion.id}');
  SELECT crm_voice_internal('effect_finish','${deletion.id}','{"phase":"succeeded"}');`);
 assert.equal(await localSQL(`SELECT to_jsonb(status) FROM crm_voice_recordings WHERE sid='RE${"b".repeat(32)}' AND call_id='${call.id}';`),"deleted");
});
test("private rehearsal transport accepts a bounded suite response larger than the old 4 MB cap",async()=>{
 const value=await localSQL(`SELECT jsonb_build_object('payload',repeat('x',5*1024*1024));`);
 assert.equal(value.payload.length,5*1024*1024);
});
test("definitive pre-leg dispatch rejection ends its native session, not an unanswered human call",async()=>{
 const snapshot=await read();
 const result=await run(`SELECT crm_voice_start('${L}','${T}','reject-${crypto.randomUUID()}',${snapshot.thread.revision},
  '{"method":"phone","mode":"off","request_recording":false,"request_transcript":false}');`);
 const id=result.voice.session.id;
 await localSQL(`INSERT INTO crm_pilot_attempts(location_id,outbox_id,policy_revision,request,phase,result)
  VALUES('${L}','${id}',1,'{}','finished','{"status":"failed","reason":"HTTP 403, code 10005"}');
  SELECT crm_voice_internal('settle_attempt',id) FROM crm_pilot_attempts WHERE outbox_id='${id}';`);
 const session=await run(`SELECT crm_voice_session('${id}');`);
 assert.equal(session.phase,"ended");assert.equal(session.mode,"off");
 assert.equal(session.listening,false);
 const legs=await localSQL(`SELECT jsonb_build_object('staff',staff_status,'customer',customer_status) FROM crm_voice_calls WHERE id='${id}';`);
 assert.equal(legs.staff,null);assert.equal(legs.customer,null);
 const marker="PRIVATE_EXPIRY_CONTENT_SENTINEL";
 await localSQL(`INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question,phase,review_version)
  SELECT '${id}',0,'expiry-'||v,'${marker}',v,0 FROM unnest(ARRAY['pending','processing','completed','failed']) v;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,phase,payload,result)
  VALUES('${id}','command','expiry-private',0,'succeeded','{"text":"${marker}","question":"${marker}"}','{"text":"${marker}"}');
  INSERT INTO crm_voice_messages(call_id,kind,text,epoch) VALUES('${id}','recap','${marker}',0);
  INSERT INTO crm_voice_utterances(call_id,source_key,speaker,text,final,epoch) VALUES('${id}','expiry-packet','customer','${marker}',true,0);
  INSERT INTO crm_voice_recordings(call_id,speaker,sid,epoch,status) VALUES('${id}','staff','RE${"c".repeat(32)}',0,'ready');
  INSERT INTO crm_voice_proposals(call_id,operation_id,epoch,review_version,payload,payload_hash,details)
  VALUES('${id}','${crypto.randomUUID()}',0,0,'{"private":"${marker}"}','expiry-hash','{"private":"${marker}"}');
  UPDATE crm_voice_calls SET delete_after=now()-interval '1 second',consent='{"post_transcript":true}' WHERE id='${id}';`);
 const hidden=await run(`SELECT crm_voice_session('${id}');`);
 for(const key of ["messages","transcript","recordings","proposals"])assert.deepEqual(hidden[key],[],`${key} must be inaccessible without waiting for the worker`);
 assert.equal(hidden.consent,null);assert.equal(hidden.pending_jobs,0);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_messages WHERE call_id='${id}';`),1,"physical cleanup has deliberately not run");
 const expiredRecording=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_recordings WHERE call_id='${id}';`);
 await assert.rejects(localSQL(`SELECT crm_voice_internal('audit_playback','${id}','{"recording_id":"${expiredRecording}"}');`),/unavailable/);
 const expiredJob=await localSQL(`SELECT to_jsonb(id) FROM crm_voice_jobs WHERE call_id='${id}' AND source_key='expiry-processing';`);
 await localSQL(`SELECT crm_voice_internal('job_finish','${expiredJob}','{"messages":[{"kind":"recap","text":"${marker}"}]}');
  SELECT crm_voice_housekeeping('${L}');`);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_jobs WHERE call_id='${id}' AND question<>'';`),0);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_effects WHERE call_id='${id}' AND (payload::text LIKE '%${marker}%' OR result::text LIKE '%${marker}%');`),0);
 assert.equal(await localSQL(`SELECT to_jsonb(count(*)) FROM crm_voice_messages WHERE call_id='${id}';`),0);
});
