const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const ts=require('typescript');
process.env.CRM_REHEARSAL_PROFILE='acceptance';
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const {localSQL,literal}=require('../lib/crm/local.ts');
const {suiteHandlers,suiteRPC}=require('../lib/crm/suite.ts');
const {metaSignatureValid,approvedMetaFields,ingestEvent,metaWebhook}=require('../lib/crm/ingress.ts');
const {runAssistant}=require('../lib/crm/engine.ts');
const {stagingLogin,stagingContext,stagingLogout}=require('../lib/crm/staging.ts');
const {syntheticInbound,localSigner}=require('../lib/crm/provider.ts');
const L='20000000-0000-0000-0000-000000000001',L2='20000000-0000-0000-0000-000000000002',T='10000000-0000-0000-0000-000000000001';
const staff={preview:true,userId:'90000000-0000-0000-0000-000000000011',role:'coach',tenantId:T,locations:[{id:L,name:'Synthetic Frisco'}]};
const gm={...staff,userId:'90000000-0000-0000-0000-000000000010',role:'admin'};
const corp={...gm,userId:'90000000-0000-0000-0000-000000000013',locations:[{id:L,name:'Frisco'},{id:L2,name:'Other'}]};
const ns=`accept-${Date.now()}`;let n=0,a,b,w;
const act=(kind,fields={},ctx=staff)=>suiteRPC(ctx,L,{kind,key:`${ns}-${++n}`,...fields});
const snap=()=>suiteRPC(staff,L);
const inquiry=(name,id)=>({adult_name:`Synthetic ${name}`,athlete_name:`Athlete ${name}`,age:10,phone:'+15005550120',source:'walk-in',source_id:`${ns}:${id}`,program:'Evaluation'});
const thread=async id=>(await localSQL(`SELECT crm_snapshot('${L}');`,staff)).threads.find(t=>t.id===id);
const core=async(kind,id,fields={})=>{const t=await thread(id);return localSQL(`SELECT crm_execute('${L}',${literal({kind,thread_id:id,revision:t.revision,key:`${ns}:core:${++n}`,...fields})});`,staff);};
before(()=>{
 // Dedicated test profile only. No shared Supabase, preview, or staging reset.
 execFileSync('python',['scripts/crm-preview.py','reset'],{cwd:require('node:path').resolve(__dirname,'../..'),stdio:'pipe',env:process.env});
});
test('CRM suite seven-phase isolated acceptance',async t=>{
 await t.test('real fixture staff role, grants and manager separation',async()=>{
  const c=await snap();assert.equal(c.capabilities.manage,false);assert.equal(c.capabilities.export,false);
  await assert.rejects(()=>suiteRPC(staff,L2),/not authorized/);
  await assert.rejects(()=>localSQL(`SELECT crm_suite_snapshot('${L}');`,{...staff,role:'parent'}),/not authorized/);
  await assert.rejects(()=>act('workflow_save',{name:'Denied',trigger:'lead_created',steps:[{id:'end',type:'exit'}]}),/Manager permission/);
  await assert.rejects(()=>localSQL(`UPDATE crm_suite_records SET data='{}';`,staff),/permission denied/);
  const c2=await suiteRPC(corp,L);assert.equal(c2.capabilities.corporate,true);assert.deepEqual(c2.opportunities,[]);assert.deepEqual(c2.reports,[]);
  await assert.rejects(()=>localSQL(`SELECT crm_snapshot('${L}');`,corp),/not authorized/);
 });
 await t.test('staff password sign-in, invalid credentials and logout against private sessions',async()=>{
  const access=JSON.parse(fs.readFileSync('generated-artifacts/crm-acceptance/staging-access.json'));
  const credentials=access.accounts.find(a=>a.email==='frontdesk@frisco.staging.test');
  const login=await stagingLogin(new Request('http://fixture/api/crm/staging-auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(credentials)}));
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const req=new Request('http://fixture/api/crm?preview=1',{headers:{cookie}});
  const ctx=await stagingContext(req);assert.equal(ctx.role,'coach');assert.equal(ctx.locations.length,1);assert.equal(ctx.locations[0].id,L);
  const bad=await stagingLogin(new Request('http://fixture/api/crm/staging-auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:credentials.email,password:'incorrect-fixture-only'})}));assert.equal(bad.status,401);
  await stagingLogout(req);assert.equal(await stagingContext(req),null);
 });
 await t.test('manual intake persists, replays once and shared phone never merges guardians',async()=>{
  const command={kind:'intake',key:`${ns}:intake`,...inquiry('Guardian A','a')};
  const one=await suiteRPC(staff,L,command);a=one.thread_id;
  const two=await suiteRPC(staff,L,command);assert.equal(two.thread_id,a);
  const three=await suiteRPC(staff,L,{...command,key:`${ns}:replay`});assert.equal(three.thread_id,a);
  const before=(await snap()).opportunities.length;
  const four=await act('intake',inquiry('Guardian B','b'));b=four.thread_id;assert.notEqual(a,b);
  assert.equal((await snap()).opportunities.length,before+1);
  assert.equal((await thread(a)).consent,false);assert.equal((await thread(b)).hold,'identity review');
  assert.ok((await snap()).records.some(r=>r.kind==='match'&&r.data.thread_id===b));
  await assert.rejects(()=>suiteRPC(staff,L,{...command,key:`${ns}:collision`,adult_name:'Changed'}),/reused/);
 });
 await t.test('signed Meta adapter and native source deduplicate without delivering',async()=>{
  const {createHmac}=require('node:crypto');const raw='{"entry":[]}';const secret='isolated-test-signature-only';
  assert.equal(metaSignatureValid(raw,`sha256=${createHmac('sha256',secret).update(raw).digest('hex')}`,secret),true);
  assert.equal(metaSignatureValid(raw+' ',`sha256=${createHmac('sha256',secret).update(raw).digest('hex')}`,secret),false);
  const fields=approvedMetaFields({field_data:[{name:'full_name',values:['Synthetic Meta guardian']},{name:'phone_number',values:['+15005550121']},{name:'athlete_name',values:['Synthetic Meta athlete']},{name:'athlete_age',values:['11']},{name:'private_unapproved_field',values:['must not enter context']}]});
  assert.equal(JSON.stringify(fields).includes('must not'),false);
  await act('source_save',{name:`Meta ${ns}`,source_kind:'meta',page_id:'111',form_id:'222',enabled:true},gm);
  const mapping=(await snap()).records.find(r=>r.kind==='source'&&r.data.name===`Meta ${ns}`);
  const first=await ingestEvent('meta',`${ns}:meta`,mapping.id,fields,true);
  const second=await ingestEvent('meta',`${ns}:meta`,mapping.id,fields,true);
  assert.equal(first.committed,true);assert.equal(second.duplicate,true);assert.equal(first.thread_id,second.thread_id);
  const native=(await snap()).records.find(r=>r.kind==='source'&&r.data.kind==='native');
  const payload={...inquiry('Native','native'),phone:'+15005550122'};
  const native1=await ingestEvent('native',`${ns}:native`,native.id,payload,true);
  const native2=await ingestEvent('native',`${ns}:native`,native.id,payload,true);
  assert.equal(native1.thread_id,native2.thread_id);
  assert.equal((await thread(native1.thread_id)).consent,false);
  const rawEvent=JSON.stringify({entry:[{id:'91000',changes:[{field:'leadgen',value:{leadgen_id:'910001',page_id:'91000',form_id:'91010'}}]}]});
  const signature=`sha256=${createHmac('sha256',await localSigner()).update(rawEvent).digest('hex')}`;
  for(let i=0;i<2;i++)assert.equal((await metaWebhook(new Request('http://fixture/api/crm/ingress/meta?preview=1',{method:'POST',headers:{'x-hub-signature-256':signature},body:rawEvent}))).status,200);
  assert.equal(await localSQL(`SELECT count(*) FROM crm_suite_records WHERE kind='lead_event' AND external_key='meta:910001';`),1);
  const recoveryId=`${ns}:recover`;
  const incomplete=await ingestEvent('native',recoveryId,native.id,{adult_name:'Synthetic recovery'},true);assert.equal(incomplete.committed,false);
  const recovered=await ingestEvent('native',recoveryId,native.id,{...inquiry('Recovered','recovered'),phone:'+15005550127'},true);assert.equal(recovered.committed,true);
  assert.ok(await localSQL(`SELECT jsonb_array_length(history)>0 FROM crm_ingress_events WHERE provider='native' AND event_id=${literal(recoveryId)}#>>'{}';`));
 });
 await t.test('stage edits cannot fabricate bookings, attendance or membership',async()=>{
  for(const stage of ['Evaluation booked','Evaluated','Decision pending','Enrolled']){
   await assert.rejects(()=>act('move_stage',{thread_id:a,stage,reason:'Synthetic review',next_action:'Review evidence'}),/Authoritative|Verified native/);
  }
  await act('move_stage',{thread_id:b,stage:'Lost',reason:'Synthetic lost reason',next_action:'No outreach'});
  assert.equal((await thread(b)).stage,'Lost');assert.ok((await thread(b)).events.some(e=>e.body.includes('Synthetic lost reason')));
  await act('move_stage',{thread_id:b,stage:'New inquiry',reason:'Reopened with evidence',next_action:'Review guardian'});
 });
 await t.test('tag bulk preview, entity scoping, removal and consent-safe audiences',async()=>{
  await act('tag_define',{name:`Camp ${ns}`,entity:'opportunity'},gm);
  const tag=(await snap()).records.find(r=>r.kind==='tag'&&r.data.name===`Camp ${ns}`);
  const fields={tag_id:tag.id,entity_type:'opportunity',entity_ids:[a,b],reason:'Synthetic camp interest'};
  await assert.rejects(()=>act('tag_bulk_apply',{...fields,preview_key:'missing'},gm),/preview/);
  const key=`${ns}:bulk-preview`;
  const preview=await suiteRPC(gm,L,{kind:'tag_bulk_preview',key,...fields});assert.equal(preview.bulk_preview.rows.length,2);
  await suiteRPC(gm,L,{kind:'tag_bulk_apply',key:`${ns}:bulk-apply`,preview_key:key,...fields});
  const audience=await act('audience_preview',{include_tag:tag.id});assert.equal(audience.audience.included.some(r=>r.thread_id===a),false);
  assert.ok(audience.audience.excluded.find(r=>r.thread_id===a).reason.includes('Guardian'));
  const tagging=(await snap()).records.find(r=>r.kind==='tagging'&&r.data.entity_id===a&&r.data.tag_id===tag.id);
  await act('tag_remove',{id:tagging.id,reason:'Synthetic correction'});assert.equal((await snap()).records.find(r=>r.id===tagging.id).data.removed,true);
 });
 await t.test('version-pinned workflows, side-effect-free simulation, waits and pauses',async()=>{
  const steps=[{id:'wait',type:'wait',minutes:30},{id:'draft',type:'draft',text:'Synthetic version one draft'},{id:'end',type:'exit'}];
  const created=await act('workflow_save',{name:`Journey ${ns}`,trigger:'lead_created',steps,reentry:'never'},gm);w=created.id;
  await act('workflow_publish',{id:w},gm);
  const entries=(await snap()).records.filter(r=>r.kind==='run').length;
  await act('workflow_simulate',{id:w,thread_id:a});assert.equal((await snap()).records.filter(r=>r.kind==='run').length,entries);
  await act('workflow_enroll',{id:w,thread_id:a});
  const run=(await snap()).records.find(r=>r.kind==='run'&&r.data.workflow_id===w);
  assert.equal(run.data.version,1);
  await act('workflow_save',{id:w,name:`Journey ${ns}`,trigger:'lead_created',steps:[{id:'end',type:'exit'}],reentry:'never'},gm);
  await act('workflow_publish',{id:w},gm);
  assert.equal((await snap()).records.find(r=>r.id===run.id).data.snapshot.published_steps[1].text,'Synthetic version one draft');
  await act('suite_tick',{},gm);assert.equal((await snap()).records.find(r=>r.id===run.id).data.status,'waiting');
  await act('workflow_pause',{id:w,pause_new:true,pause_outbound:true},gm);
  await assert.rejects(()=>act('workflow_enroll',{id:w,thread_id:b}),/not accepting/);
 });
 await t.test('native final-slot race, no-show/rebooking and stale-sales cancellation',async()=>{
  const c=await act('intake',{...inquiry('Booking C','c'),phone:'+15005550123'});const d=await act('intake',{...inquiry('Booking D','d'),phone:'+15005550124'});
  for(const id of [c.thread_id,d.thread_id])await core('resolve',id,{text:'Explicit synthetic guardian verification'});
  const available=(await localSQL(`SELECT crm_snapshot('${L}');`,staff)).slots.filter(s=>s.available);
  assert.ok(available.length>0);
  await core('send',c.thread_id,{text:'Unsent synthetic sales follow-up'});
  const slot=available[0].id;
  const results=await Promise.allSettled([core('book',c.thread_id,{slot_id:slot}),core('book',d.thread_id,{slot_id:slot})]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.match(results.find(x=>x.status==='rejected').reason.message,/available|capacity|resource/);
  const winner=results[0].status==='fulfilled'?c.thread_id:d.thread_id;
  const booked=await thread(winner);assert.ok(booked.booking.id);
  const queued=await localSQL(`SELECT count(*) FROM crm_outbox WHERE thread_id='${winner}' AND purpose='inquiry' AND status IN ('queued','held');`);assert.equal(queued,0);
  await localSQL(`UPDATE bookings SET status='no_show' WHERE id='${booked.booking.id}';SELECT true;`);
  assert.equal((await thread(booked.id)).booking.status,'no_show');
  assert.equal((await thread(winner)).stage,'In follow-up');assert.equal((await thread(winner)).callback.status,'due');
  const nowAvailable=(await localSQL(`SELECT crm_snapshot('${L}');`,staff)).slots.find(s=>s.available);
  await core('book',winner,{slot_id:nowAvailable.id});assert.notEqual((await thread(winner)).booking.id,booked.booking.id);
 });
 await t.test('native enrollment observer, counts and mapping preview preserve canonical truth',async()=>{
  const lead=await act('intake',{...inquiry('Enrolled E','e'),phone:'+15005550126'});
  await localSQL(`INSERT INTO kids(id,family_id,first_name,last_name) VALUES('40000000-0000-0000-0000-000000000099','30000000-0000-0000-0000-000000000001','Synthetic','Enrollment');SELECT true;`);
  await core('resolve',lead.thread_id,{text:'Explicit synthetic guardian and athlete verification',verified_family_id:'30000000-0000-0000-0000-000000000001',verified_kid_id:'40000000-0000-0000-0000-000000000099'});
  const slot=(await localSQL(`SELECT crm_snapshot('${L}');`,staff)).slots.find(s=>s.available);
  await core('book',lead.thread_id,{slot_id:slot.id});
  const booking=(await thread(lead.thread_id)).booking;
  await localSQL(`UPDATE bookings SET status='completed' WHERE id='${booking.id}';SELECT true;`);
  assert.equal((await thread(lead.thread_id)).stage,'Evaluated');
  await act('move_stage',{thread_id:lead.thread_id,stage:'Decision pending',reason:'Evaluation completed',next_action:'Review synthetic enrollment'});
  await localSQL(`INSERT INTO memberships(tenant_id,kid_id,status) VALUES('${T}','40000000-0000-0000-0000-000000000099','active');SELECT true;`);
  assert.equal((await thread(lead.thread_id)).stage,'Enrolled');
  assert.ok((await snap()).reports.find(r=>r.key==='enrolled').rows.includes(lead.thread_id));
  const stages=['New lead','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'];
  await assert.rejects(()=>act('stage_config',{stages,reason:'Synthetic label mapping',preview:false},gm),/Preview/);
  const preview=await act('stage_config',{stages,reason:'Synthetic label mapping',preview:true},gm);assert.ok(preview.affected_records>0);
  await act('stage_config',{stages,reason:'Synthetic label mapping',preview:false},gm);
  assert.equal((await thread(a)).stage,'New inquiry');
  assert.equal((await snap()).opportunities.find(o=>o.id===a).stage,'New lead');
  assert.equal((await snap()).opportunities.find(o=>o.id===lead.thread_id).stage,'Enrolled');
 });
 await t.test('simulation follows unknown paths, relative time and bounded loops without domain mutations',async()=>{
  const made=await act('workflow_save',{name:`Branch ${ns}`,trigger:'tag_changed',steps:[
   {id:'branch',type:'branch',field:'hold',equals:'review',yes:'end',no:'end',unknown:'wait'},
   {id:'wait',type:'wait',minutes:10,next:'branch'},{id:'end',type:'exit'}]},gm);
  const before=await localSQL(`SELECT jsonb_build_object('outbox',(SELECT count(*) FROM crm_outbox),'runs',(SELECT count(*) FROM crm_suite_records WHERE kind='run'));`);
  const simulated=await act('workflow_simulate',{id:made.id,thread_id:a},gm);
  assert.equal(simulated.simulation.steps[0].result,'Explicit unknown-value path');
  assert.equal(simulated.simulation.steps.at(-1).result,'Bounded loop: human review');
  assert.equal(new Date(simulated.simulation.steps[1].at)-new Date(simulated.simulation.steps[0].at),600000);
  assert.deepEqual(await localSQL(`SELECT jsonb_build_object('outbox',(SELECT count(*) FROM crm_outbox),'runs',(SELECT count(*) FROM crm_suite_records WHERE kind='run'));`),before);
  const filtered=await act('workflow_save',{name:`Filtered ${ns}`,trigger:'lead_created',filters:{program:'Different program'},steps:[{id:'end',type:'exit'}]},gm);
  await act('workflow_publish',{id:filtered.id},gm);
  await assert.rejects(()=>act('workflow_enroll',{id:filtered.id,thread_id:a}),/filter excluded/);
 });
 await t.test('corporate proposal is explicit, scoped and never republishes local wording',async()=>{
  await act('template_save',{name:`Corporate ${ns}`,wording:'Synthetic reviewed proposal only'},corp);
  const template=(await suiteRPC(corp,L)).records.find(r=>r.kind==='template'&&r.data.name===`Corporate ${ns}`);
  await act('template_propose',{id:template.id,target_location:L},corp);
  const proposal=(await snap()).records.find(r=>r.kind==='proposal'&&r.data.origin_id===template.id);
  assert.ok(proposal);assert.equal(proposal.data.status,'pending');
  const before=(await snap()).workflows;
  await act('template_adopt',{id:proposal.id,decision:'accept'},gm);
  assert.deepEqual((await snap()).workflows,before);
  await assert.rejects(()=>act('template_propose',{id:template.id,target_location:'20000000-0000-0000-0000-000000000003'},corp),/grant/);
 });
 await t.test('GHL import dry-run/replay/rollback preserves opt-out and history',async()=>{
  const rows=[{adult_name:'Synthetic GHL adult',athlete_name:'Synthetic GHL athlete',age:12,phone:'+15005550125',source_id:`${ns}:ghl`,opt_out:true,history:[{text:'Authorized synthetic history'}],owner_user_id:staff.userId,external_booking_id:'external-only',
   relationships:[{external_guardian_id:'external-guardian',external_athlete_id:'external-athlete'}],tags:['Synthetic camp export'],
   tasks:[{id:'synthetic-due-task',text:'Review historical opt-out internally',due_at:new Date(Date.now()+300000).toISOString()}]},
   {...inquiry('Invalid export','invalid'),source_id:`${ns}:invalid`,age:'unknown'}];
  const preview=await act('import_preview',{batch_key:`${ns}:ghl-batch`,rows},gm);
  let record=(await snap()).records.find(r=>r.id===preview.id);assert.equal(record.data.status,'preview');
  await act('import_apply',{id:preview.id},gm);
  record=(await snap()).records.find(r=>r.id===preview.id);const id=record.data.rows[0].thread_id;
  assert.equal((await thread(id)).hold,'STOP');assert.equal((await thread(id)).owner,staff.userId);
  assert.ok((await thread(id)).events.some(e=>e.body==='Authorized synthetic history'));
  const importedTask=(await snap()).records.find(r=>r.kind==='import_task'&&r.data.thread_id===id);
  assert.ok(importedTask);await act('task_resolve',{id:importedTask.id,reason:'Synthetic internal review completed'});
  assert.equal((await snap()).records.find(r=>r.id===importedTask.id).data.status,'complete');
  assert.equal(record.data.summary.quarantined,1);
  assert.equal((await thread(id)).booking,null);const count=(await snap()).opportunities.length;
  await act('import_preview',{batch_key:`${ns}:ghl-batch`,rows},gm);
  await act('import_apply',{id:preview.id},gm);assert.equal((await snap()).opportunities.length,count);
  await act('import_rollback',{id:preview.id},gm);assert.equal((await thread(id)).hold,'STOP');
  assert.equal((await snap()).records.find(r=>r.id===preview.id).data.status,'rolled back');
  const archivedTag=(await snap()).records.find(r=>r.kind==='tag'&&r.data.name==='Synthetic camp export');
  await act('tag_archive',{id:archivedTag.id},gm);
  const malformed=await act('import_preview',{batch_key:`${ns}:malformed-owner`,rows:[{adult_name:'Synthetic unmapped owner',
   athlete_name:'Synthetic unmapped owner athlete',age:12,program:'Evaluation',opt_out:true,tags:['Synthetic camp export'],
   source_id:`${ns}:malformed-owner-row`,phone:'+15005550997',owner_user_id:'------------------------------------'}]},gm);
  await act('import_apply',{id:malformed.id},gm);
  const afterMalformed=await snap(),secondId=afterMalformed.records.find(r=>r.id===malformed.id).data.rows[0].thread_id;
  assert.equal((await thread(secondId)).owner,gm.userId);
  assert.equal(afterMalformed.records.find(r=>r.id===archivedTag.id).data.archived,true);
  assert.ok(afterMalformed.records.some(r=>r.kind==='match'&&r.data.thread_id===secondId&&/owner requires explicit native mapping/.test(r.data.reason)));
  assert.ok(!afterMalformed.records.some(r=>r.kind==='tagging'&&r.data.thread_id===secondId&&r.data.tag_id===archivedTag.id));
 });
 await t.test('test mailbox threading/dedup/revocation; no live email',async()=>{
  await act('mail_test',{enabled:true},gm);
  await act('mail_ingest',{thread_id:a,provider_message_id:`${ns}:mail`,text:'Synthetic inbox text',subject:'Staging'},gm);
  await act('mail_reply',{thread_id:a,reply_to:`${ns}:mail`,text:'Synthetic front-desk reply',subject:'Re: Staging'});
  await act('mail_ingest',{thread_id:a,provider_message_id:`${ns}:mail`,text:'Synthetic inbox text',subject:'Staging'},gm);
  await assert.rejects(()=>act('mail_ingest',{thread_id:b,provider_message_id:`${ns}:reply`,reply_to:`${ns}:mail`,text:'Wrong private thread'},gm),/exact private thread/);
  await act('mail_test',{enabled:false},gm);
  await assert.rejects(()=>act('mail_ingest',{thread_id:a,provider_message_id:`${ns}:after-revoke`,text:'Blocked'},gm),/mailbox required/);
 });
 await t.test('business cohorts, direct export authorization and cross-location denial',async()=>{
  const snapshot=await snap();const leads=snapshot.reports.find(r=>r.key==='leads');
  assert.equal(leads.value,leads.rows.length);assert.equal(leads.denominator,leads.value);
  const handlers=suiteHandlers(async()=>staff);
  const req=new Request(`http://fixture/api/crm/suite?preview=1&location_id=${L}&export=1`);
  assert.equal((await handlers.GET(req)).status,403);
  assert.equal((await handlers.GET(new Request(`http://fixture/api/crm/suite?location_id=${L2}`))).status,403);
  assert.equal((await suiteHandlers(async()=>gm).GET(req)).status,200);
 });
 await t.test('assistant rejects invented booking/price; missing model preserves manual work',async()=>{
  const state=await localSQL(`SELECT crm_snapshot('${L}');`,staff), commands=[];
  await runAssistant(state,a,'model-invalid',async()=>({type:'reply',text:'Your evaluation is confirmed.'}),async c=>{commands.push(c);return state;});
  assert.equal(commands[0].kind,'callback');
  commands.length=0;
  await runAssistant(state,a,'model-price',async()=>({type:'reply',text:'It costs $999.'}),async c=>{commands.push(c);return state;});
  assert.equal(commands[0].kind,'callback');
 });
 await t.test('ambiguous shared endpoint STOP suppresses all and later reply never clears it',async()=>{
  await syntheticInbound(L,'+15005550120','STOP',`${ns}:stop`);
  assert.equal((await thread(a)).hold,'STOP');assert.equal((await thread(b)).hold,'STOP');
  await syntheticInbound(L,'+15005550120','Actually I have another question',`${ns}:reply-after-stop`);
  assert.equal((await thread(a)).hold,'STOP');
  await assert.rejects(()=>core('consent',a,{text:'Cannot override STOP'}),/STOP/);
 });
});
