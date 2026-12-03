#!/usr/bin/env node
// Local regression proof only; requires the synthetic browser-created record.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.env.NODE_ENV==='production')throw new Error('Private staging only');
process.chdir(path.resolve(__dirname,'..'));process.env.CRM_REHEARSAL_PROFILE='staging';
const ts=require('../portal/node_modules/typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {localSQL,literal}=require('../portal/lib/crm/local.ts');
const {syntheticInbound}=require('../portal/lib/crm/provider.ts');
const L='20000000-0000-0000-0000-000000000001',key='synthetic-stop-restart-probe';
const actor={userId:'90000000-0000-0000-0000-000000000011',role:'coach',tenantId:'10000000-0000-0000-0000-000000000001'};
const evidence='generated-artifacts/crm-rollout/stop-restart.json';
let checkpoint='private binding';
async function main(){
 assert.equal(await localSQL(`SELECT to_jsonb(connection='simulated' AND account_sid='AC_SYNTH_FRISCO') FROM crm_locations WHERE location_id='${L}';`),true);
 if(process.argv[2]==='before'){
  checkpoint='browser-created target';
  const state=await localSQL(`SELECT crm_snapshot('${L}');`,actor);
  const targets=state.threads.filter(t=>t.phone==='+15005550120'&&t.parent.startsWith('Synthetic UI '));
  assert.equal(targets.length,1);const target=targets[0];assert.ok(target.booking?.id);assert.notEqual(target.hold,'STOP');
  checkpoint='synthetic SMS permission';
  if(!target.consent){
   await localSQL(`SELECT crm_execute('${L}',${literal({kind:'consent',key:key+':permission',thread_id:target.id,revision:target.revision,
    channel:'sms',recipient_timezone:'America/Chicago',text:'Explicit simulated staff fixture SMS permission; no real person or live permission'})});`,actor);
  }
  const fresh=(await localSQL(`SELECT crm_snapshot('${L}');`,actor)).threads.find(t=>t.id===target.id);
  checkpoint='queued synthetic intent';
  const cached=await localSQL(`SELECT payload FROM crm_actions WHERE location_id='${L}' AND key='${key}';`);
  const command=cached||{kind:'send',key,thread_id:target.id,revision:fresh.revision,text:'Synthetic STOP/restart regression only; never delivered'};
  await localSQL(`SELECT crm_execute('${L}',${literal(command)});`,actor);
  const queued=await localSQL(`SELECT to_jsonb(status) FROM crm_outbox WHERE location_id='${L}' AND logical_key='${key}';`);
  assert.ok(['queued','held'].includes(queued));
  checkpoint='signed synthetic STOP';
  await syntheticInbound(L,'+15005550120','STOP','synthetic-stop-restart-inbound');
  const proof={mode:'signed synthetic inbound; no Twilio',thread_id:target.id,booking_id:target.booking.id,
   queued_before_stop:queued,stop_at:new Date().toISOString(),shared_database_touched:false};
  fs.writeFileSync(evidence,JSON.stringify(proof,null,2)+'\n');
  console.log('PASS: staged SMS intent existed; signed synthetic STOP applied. Restart only CRM isolated rehearsal, then run after.');
 }else if(process.argv[2]==='after'){
  const proof=JSON.parse(fs.readFileSync(evidence));
  const state=await localSQL(`SELECT crm_snapshot('${L}');`,actor),target=state.threads.find(t=>t.id===proof.thread_id);
  assert.equal(target.hold,'STOP');assert.equal(target.booking.id,proof.booking_id);
  const rows=await localSQL(`SELECT jsonb_agg(jsonb_build_object('status',status,'provider_sid',provider_sid)) FROM crm_outbox WHERE location_id='${L}' AND logical_key='${key}';`);
  assert.equal(rows.length,1);assert.equal(rows[0].status,'suppressed');assert.equal(rows[0].provider_sid,null);
  await syntheticInbound(L,'+15005550120','I have another question','synthetic-stop-restart-later-reply');
  assert.equal((await localSQL(`SELECT crm_snapshot('${L}');`,actor)).threads.find(t=>t.id===proof.thread_id).hold,'STOP');
  Object.assign(proof,{checked_after_restart:new Date().toISOString(),result:'passed',outbox_rows:1,
   outbox_status:'suppressed',provider_sid:null,booking_preserved:true,later_reply_cleared_stop:false});
  fs.writeFileSync(evidence,JSON.stringify(proof,null,2)+'\n');
  console.log('PASS: worker restart preserved one suppressed intent, STOP and canonical booking; later reply did not clear STOP.');
 }else throw new Error('Use before or after');
}
main().catch(error=>{const reason=error.stderr?.match(/ERROR:\s+([^\n]+)/)?.[1]||error.code||(error.message.startsWith('Synthetic')?error.message:error.name);
 console.error(`Isolated STOP/restart check failed at ${checkpoint}: ${reason}. No reset or real provider action performed.`);process.exitCode=1;});
