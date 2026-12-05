const {test,before}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const {execFileSync}=require('node:child_process'),{createHash,randomUUID}=require('node:crypto');
process.env.CRM_REHEARSAL_PROFILE='normal-mailbox-acceptance';
// Synthetic process-only vault key, never a workspace secret or shared ciphertext.
process.env.CRM_CONNECTION_KEY='c'.repeat(64);
// Prevent best-effort diagnostic helpers from reaching any shared project,
// even if a future CI environment happens to provide real service credentials.
process.env.SUPABASE_SERVICE_ROLE_KEY='';
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,f);
const {localSQL,fixtureLocation:L,fixtureTenant:T,literal}=require('../lib/crm/local.ts');
const {normalMailbox}=require('../lib/crm/normal-mailbox.ts');
const {openCredential}=require('../lib/crm/credentialVault.ts');
const {gmailScopes}=require('../lib/crm/googleMail.ts');
const actor={preview:false,userId:'90000000-0000-0000-0000-000000000010',role:'admin',sessionId:'90000000-0000-0000-0000-000000000099',tenantId:T,locations:[{id:L,name:'Fixture'}]};
actor.client={rpc:async(name,args)=>({data:await localSQL(`SELECT ${name}('${args.p_location}');`,actor)})};
const rpc=async(ctx,location,operation,args={})=>localSQL(`SELECT crm_normal_mailbox('${ctx.tenantId}','${ctx.userId}','${ctx.role}','${location}','${operation}',${literal(args)});`);
const locate=async(ctx,state)=>localSQL(`SELECT to_jsonb(location_id) FROM crm_google_oauth_states WHERE id='${state}' AND tenant_id='${ctx.tenantId}' AND actor_id='${ctx.userId}';`);
const config=callback=>({client_id:'123456-fixture.apps.googleusercontent.com',client_secret:'synthetic-application-secret',redirect_uri:callback});
let providerCalls=0,profile='facility@clubhouse.test',revokes=0;
const transport=async(url,init)=>{
 providerCalls++;
 if(url.endsWith('/token'))return Response.json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',token_type:'Bearer',expires_in:3600,scope:gmailScopes.join(' ')});
 if(url.endsWith('/profile'))return Response.json({emailAddress:profile});
 if(url.endsWith('/revoke')){revokes++;return new Response('',{status:200});}
 throw new Error('Unexpected message access');
};
const readiness=async()=>({ready:true,encryption:true,database:true,oauth:true,blockers:[]});
const handlers=normalMailbox({rpc,locate,config,request:transport,readiness});
const request=body=>new Request(`https://portal.test/api/crm/gmail?location_id=${L}`,{
 headers:{origin:'https://portal.test','content-type':'application/json'},
 ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
const read=async(ctx=actor,target=handlers)=>{const r=await target.handle(request(),ctx,false);assert.equal(r.status,200);return r.json();};
const post=async(body,status=200,ctx=actor,target=handlers)=>{
 const r=await target.handle(request(body),ctx,true);const result=await r.json();assert.equal(r.status,status,JSON.stringify(result));return result;
};
const start=async()=>{const status=await read();const result=await post({action:'connect',revision:status.revision,mailbox_email:'facility@clubhouse.test',confirm_consent:true});
 return new URL(result.authorization_url).searchParams.get('state');};
const callback=(state,ctx=actor,extra='code=synthetic')=>handlers.callback(new Request(`https://portal.test/api/crm/gmail/callback?state=${state}&${extra}`),ctx);
before(async()=>{
 execFileSync('python',['scripts/crm-preview.py'],{stdio:'pipe',timeout:180000});
 // This is a hardcoded disposable profile, never the configured shared target.
 await localSQL('DROP TABLE IF EXISTS crm_channel_diagnostics,crm_channel_connection_leases CASCADE; SELECT true;');
 for(const file of ['20261205120000_crm_channel_release_repair.sql','20261205120100_crm_normal_mailbox.sql'])
  await localSQL(fs.readFileSync(`supabase/migrations/${file}`,'utf8'));
 await localSQL(`DELETE FROM crm_google_oauth_states; DELETE FROM crm_google_mailboxes WHERE location_id='${L}'; SELECT true;`);
});
test('additive release repair restores missing objects, private leases and scoped retention',async()=>{
 const first=randomUUID(),second=randomUUID();
 assert.equal(await localSQL(`SELECT to_jsonb(crm_channel_connection_lease('${L}','${first}'));`),true);
 assert.equal(await localSQL(`SELECT to_jsonb(crm_channel_connection_lease('${L}','${second}'));`),false);
 await localSQL(`SELECT crm_channel_connection_lease('${L}','${second}',true);`);
 assert.equal(await localSQL(`SELECT to_jsonb(crm_channel_connection_lease('${L}','${second}'));`),false);
 await localSQL(`SELECT crm_channel_connection_lease('${L}','${first}',true);`);
 assert.equal(await localSQL(`SELECT to_jsonb(crm_channel_connection_lease('${L}','${second}'));`),true);
 await localSQL(`SELECT crm_channel_connection_lease('${L}','${second}',true);`);
 await assert.rejects(localSQL(`SET ROLE authenticated; SELECT crm_channel_connection_lease('${L}','${first}');`));
 await localSQL(`INSERT INTO crm_channel_diagnostics(tenant_id,location_id,channel,action,stage,outcome,category,actor_id,correlation_id,created_at)
  SELECT '${T}','${L}','twilio','health','verification','succeeded','none','${actor.userId}',gen_random_uuid(),now() FROM generate_series(1,10001);
  INSERT INTO crm_channel_diagnostics(tenant_id,location_id,channel,action,stage,outcome,category,actor_id,correlation_id,created_at)
  VALUES('${T}','${L}','twilio','health','verification','succeeded','none','${actor.userId}',gen_random_uuid(),now()-interval '91 days');
  SELECT crm_channel_diagnostics_cleanup();`);
 assert.equal(await localSQL(`SELECT count(*)::int FROM crm_channel_diagnostics WHERE location_id='${L}';`),10000);
 assert.equal(await localSQL(`SELECT count(*)::int FROM crm_channel_diagnostics WHERE created_at<now()-interval '90 days';`),0);
 // Reapplying the uniquely-versioned repair preserves existing history.
 await localSQL(fs.readFileSync('supabase/migrations/20261205120000_crm_channel_release_repair.sql','utf8'));
 assert.equal(await localSQL(`SELECT count(*)::int FROM crm_channel_diagnostics WHERE location_id='${L}';`),10000);
});
test('normal location authorization without staging identity, contacts or mappings',async()=>{
 const before=providerCalls;let status=await read();assert.equal(status.state,'disconnected');assert.equal(providerCalls,before);
 const state=await start(), response=await callback(state);
 assert.match(response.headers.get('location'),/staff\/crm\?view=settings&gmail=connected&location_id=/);
 status=await read();assert.equal(status.state,'connected');assert.equal(providerCalls,before+2);
 assert.deepEqual(status.messages,[]);assert.deepEqual(status.links,[]);
 assert.doesNotMatch(JSON.stringify(status),/synthetic-access|synthetic-refresh|encrypted|verifier|session_hash/);
 const row=await rpc(actor,L,'read');assert.ok(row.encrypted_grant.startsWith('v1.'));
 const grant=JSON.parse(await openCredential(row.encrypted_grant,`crm:gmail:${T}:${L}:${row.epoch}`,false));
 assert.equal(grant.refresh_token,'synthetic-refresh');
 await assert.rejects(openCredential(row.encrypted_grant,`crm:gmail:${T}:${L}:wrong-generation`,false));
 assert.match((await callback(state)).headers.get('location'),/authorization_failed$/);
});
test('OAuth session changes, cancellation, mismatch, stale state and concurrent callbacks fail closed',async()=>{
 let state=await start(),calls=providerCalls;
 assert.match((await callback(state,{...actor,sessionId:'new-session'})).headers.get('location'),/gmail=authorization_failed(?:&|$)/);
 assert.equal(providerCalls,calls);
 assert.match((await callback(state,actor,'error=access_denied')).headers.get('location'),/gmail=authorization_failed(?:&|$)/);
 assert.equal(providerCalls,calls);
 state=await start();profile='wrong@clubhouse.test';
 assert.match((await callback(state)).headers.get('location'),/gmail=authorization_failed(?:&|$)/);
 assert.equal((await read()).state,'authorization_required');profile='facility@clubhouse.test';
 const stale=await start();state=await start();calls=providerCalls;
 assert.match((await callback(stale)).headers.get('location'),/authorization_failed$/);assert.equal(providerCalls,calls);
 const responses=await Promise.all([callback(state),callback(state)]);
 assert.equal(responses.filter(r=>r.headers.get('location').includes('gmail=connected')).length,1);
 assert.equal(providerCalls,calls+2);
});
test('disconnect invalidates pending authorization and revoke is explicit',async()=>{
 const state=await start();let status=await read();
 await post({action:'disconnect',revision:status.revision,confirm_disconnect:true});
 const calls=providerCalls;assert.match((await callback(state)).headers.get('location'),/authorization_failed$/);assert.equal(providerCalls,calls);
 await callback(await start());status=await read();
 await post({action:'revoke',revision:status.revision,confirm_disconnect:true});assert.equal(revokes,1);
 status=await read();assert.equal(status.state,'disconnected');assert.equal(status.revocation_confirmed,true);
 assert.equal((await rpc(actor,L,'read')).encrypted_grant,null);
});
test('prerequisites, permissions, CSRF, expiry and storage races cannot authorize',async()=>{
 const blocked=normalMailbox({rpc,locate,config,request:transport,readiness:async()=>({ready:false,database:false,encryption:false,oauth:false,blockers:['Engineering setup required']})});
 const status=await read(actor,blocked);assert.deepEqual(status.readiness.blockers,['Engineering setup required']);
 await post({action:'connect',revision:0},409,actor,blocked);
 const invalid=normalMailbox({rpc,locate,config:()=>{throw new Error('PRIVATE_CLIENT_CONFIGURATION');},request:transport,readiness});
 const invalidStatus=await read(actor,invalid);
 assert.equal(invalidStatus.readiness.ready,false);assert.equal(invalidStatus.readiness.oauth,false);
 assert.match(invalidStatus.readiness.blockers[0],/secure callback/);
 assert.ok(!JSON.stringify(invalidStatus).includes('PRIVATE_CLIENT_CONFIGURATION'));
 const denied=await handlers.handle(request(),{...actor,locations:[]},false);assert.equal(denied.status,403);
 const csrf=await handlers.handle(new Request(`https://portal.test/api/crm/gmail?location_id=${L}`,{method:'POST',headers:{origin:'https://evil.test','content-type':'application/json'},body:'{}'}),actor,true);assert.equal(csrf.status,403);
 const state=await start();await localSQL(`UPDATE crm_google_oauth_states SET expires_at=now()-interval '1 second'; SELECT true;`);
 assert.match((await callback(state)).headers.get('location'),/gmail=authorization_failed(?:&|$)/);
 const revision=(await read()).revision;
 const results=await Promise.all([post({action:'connect',revision,mailbox_email:'facility@clubhouse.test',confirm_consent:true},200).then(()=>true).catch(()=>false),
  post({action:'connect',revision,mailbox_email:'facility@clubhouse.test',confirm_consent:true},200).then(()=>true).catch(()=>false)]);
 assert.equal(results.filter(Boolean).length,1);
 await assert.rejects(localSQL(`SET ROLE authenticated; SELECT crm_channel_release_readiness();`));
 await assert.rejects(localSQL(`SET ROLE authenticated; SELECT * FROM crm_google_oauth_states;`));
});
