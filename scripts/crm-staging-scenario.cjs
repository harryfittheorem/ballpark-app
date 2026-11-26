#!/usr/bin/env node
// Explicit local fixture operations only. No Supabase, Stripe, Meta Graph or
// Twilio transport is invoked. Never accepts a database URL or real phone.
const fs=require('node:fs');
const path=require('node:path');
const {createHmac,randomUUID}=require('node:crypto');
if(process.env.NODE_ENV==='production')throw new Error('Synthetic staging only');
process.chdir(path.resolve(__dirname,'..'));
process.env.CRM_REHEARSAL_PROFILE='staging';
const ts=require('../portal/node_modules/typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const {localSQL,literal,assertUUID,previewReady}=require('../portal/lib/crm/local.ts');
const {syntheticInbound,localSigner}=require('../portal/lib/crm/provider.ts');
const L='20000000-0000-0000-0000-000000000001',T='10000000-0000-0000-0000-000000000001';
const gm={userId:'90000000-0000-0000-0000-000000000010',role:'admin',tenantId:T};
async function main(){
 if(!previewReady())throw new Error('Start the CRM isolated rehearsal workflow first; do not reset it');
 const action=process.argv[2]||'status';
 if(action==='status'){
  console.log(JSON.stringify(await localSQL(`SELECT jsonb_build_object('mode','isolated synthetic staging','timezone',timezone,
   'connection',connection,'pilot_paused',(SELECT paused FROM crm_pilot_config WHERE location_id='${L}'),
   'worker_last_checked',(SELECT last_worker_at FROM crm_pilot_config WHERE location_id='${L}'),
   'native_bookings',(SELECT count(*) FROM bookings WHERE location_id='${L}'),
   'outbox_states',(SELECT COALESCE(jsonb_object_agg(status,n),'{}') FROM (SELECT status,count(*) n FROM crm_outbox WHERE location_id='${L}' GROUP BY status) q))
   FROM crm_locations WHERE location_id='${L}';`)));return;
 }
 if(action==='meta'){
  if(!process.env.REPLIT_DEV_DOMAIN)throw new Error('Run from the Replit workspace with its development domain');
  const body=JSON.stringify({entry:[{id:'91000',changes:[{field:'leadgen',value:{leadgen_id:'910001',page_id:'91000',form_id:'91010'}}]}]});
  const signature=`sha256=${createHmac('sha256',await localSigner()).update(body).digest('hex')}`;
  const response=await fetch(`https://${process.env.REPLIT_DEV_DOMAIN}/api/crm/ingress/meta?preview=1`,{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':signature},body});
  if(!response.ok)throw new Error(`Isolated Meta adapter returned HTTP ${response.status}`);
  console.log(JSON.stringify({mode:'signed synthetic adapter; no Graph API',result:'received',
   sourced_opportunities:await localSQL(`SELECT count(*) FROM crm_suite_records WHERE location_id='${L}' AND kind='lead_event' AND external_key='meta:910001';`)}));return;
 }
 if(action==='stop'){
  await syntheticInbound(L,'+15005550120','STOP',`staging-stop-${randomUUID()}`);
  console.log(JSON.stringify({mode:'simulated signed inbound; not Twilio delivery',result:'STOP recorded for the fixed synthetic endpoint'}));return;
 }
 const id=assertUUID(process.argv[3]||'');
 const state=await localSQL(`SELECT crm_snapshot('${L}');`,gm),thread=state.threads.find(t=>t.id===id);
 if(!thread)throw new Error('Thread is not in the private Frisco fixture location');
 if(action==='no-show'){
  if(!thread.booking?.id)throw new Error('Book this synthetic opportunity first');
  await localSQL(`UPDATE bookings SET status='no_show' WHERE id='${assertUUID(thread.booking.id)}' AND location_id='${L}';SELECT true;`);
  console.log(JSON.stringify({mode:'isolated native booking fixture','result':'no-show persisted; inspect callback and workflow evidence'}));return;
 }
 if(action==='enroll'){
  if(thread.stage==='Enrolled'){console.log(JSON.stringify({result:'Already enrolled; no duplicate fixture created'}));return;}
  const parent=randomUUID(),family=randomUUID(),kid=randomUUID(),membership=randomUUID();
  const command={kind:'resolve',key:`fixture-enroll:${id}`,thread_id:id,revision:thread.revision,
   text:'Explicit synthetic fixture identity for enrollment rehearsal, not a real customer verification',
   verified_family_id:family,verified_kid_id:kid};
  await localSQL(`BEGIN;SET request.jwt.claims='${JSON.stringify({sub:gm.userId,tenant_id:T,app_role:'admin',role:'authenticated'})}';
   INSERT INTO auth.users(id,raw_user_meta_data) VALUES('${parent}','{}');
   INSERT INTO families(id,tenant_id,parent_user_id,primary_location_id,role) VALUES('${family}','${T}','${parent}','${L}','parent');
   INSERT INTO kids(id,family_id,first_name,last_name) VALUES('${kid}','${family}',${literal(thread.athlete)}#>>'{}','Synthetic fixture');
   SELECT crm_execute('${L}',${literal(command)});
   INSERT INTO memberships(id,tenant_id,kid_id,status) VALUES('${membership}','${T}','${kid}','active');
   COMMIT;SELECT true;`);
  console.log(JSON.stringify({mode:'isolated canonical membership fixture','result':'Native enrollment observer exercised; no Stripe, payment or real account operation'}));return;
 }
 throw new Error('Use status, meta, stop, no-show <synthetic-thread-id> or enroll <synthetic-thread-id>');
}
main().catch(error=>{const detail=error.stderr?.match(/ERROR:\s+([^\n]+)/)?.[1];
 console.error(`Staging scenario failed${detail?`: ${detail}`:''}. No real provider action was attempted.`);process.exitCode=1;});
