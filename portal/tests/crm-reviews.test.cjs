const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const {execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
process.env.CRM_REHEARSAL_PROFILE='reviews-acceptance';
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {localSQL,fixtureLocation:L,fixtureTenant:T,literal}=require('../lib/crm/local.ts');
const {reviewsHandlers}=require('../lib/crm/reviews.ts');
const {reviewStore}=require('../lib/crm/reviews-store.ts');
const {businessScope,GoogleReviews,replyHash}=require('../lib/crm/googleReviews.ts');
const {openCredential,sealCredential}=require('../lib/crm/credentialVault.ts');
const manager={preview:true,sessionId:'reviews-synthetic-session',userId:'90000000-0000-0000-0000-000000000010',
 role:'admin',tenantId:T,locations:[{id:L,name:'Synthetic facility'}]};
const staff={...manager,role:'coach'};
const url=`https://portal.test/api/crm/reviews?preview=1&location_id=${L}`;
const req=body=>new Request(url,{...(body?{method:'POST',body:JSON.stringify(body)}:{}),
 headers:{origin:'https://portal.test','content-type':'application/json'}});
let calls=0,writes=0,revoked=false,quota=false,verified=true,lose=false,failWrite=false,revokeFail=false,missingScope=false,refreshes=0;
const original={reviewId:'review_1',starRating:'FIVE',comment:'Exact provider text\nDo not alter.',
 reviewer:{displayName:'Synthetic Reviewer'},createTime:'2026-11-01T12:00:00Z',updateTime:'2026-12-01T12:00:00Z'};
let current=structuredClone(original);
const transport=async(raw,init={})=>{
 calls++; assert.equal(init.redirect,'error');const u=new URL(raw);
 if(raw==='https://oauth2.googleapis.com/token'){
  if(init.body.get('grant_type')==='refresh_token') refreshes++;
  if(revoked)return Response.json({error:'invalid_grant'},{status:400});
  return Response.json({access_token:'synthetic-only-access',refresh_token:'synthetic-only-refresh',token_type:'Bearer',expires_in:3600,scope:missingScope?'gmail.readonly':businessScope});
 }
 if(raw==='https://oauth2.googleapis.com/revoke')return new Response('',{status:revokeFail?503:200});
 assert.ok(!raw.includes('gmail'));assert.equal(init.headers.Authorization,'Bearer synthetic-only-access');
 if(revoked)return Response.json({provider_private_body:'never-expose'},{status:401});
 if(quota)return Response.json({provider_private_body:'never-expose'},{status:429,headers:{'Retry-After':'180'}});
 if(u.hostname==='mybusinessaccountmanagement.googleapis.com')return Response.json({
  accounts:[{name:u.searchParams.get('pageToken')?'accounts/456':'accounts/123',accountName:'Synthetic account'}],
  ...(u.searchParams.get('pageToken')?{}:{nextPageToken:'accounts-next'})});
 if(u.hostname==='mybusinessbusinessinformation.googleapis.com')return Response.json({
  locations:[{name:u.searchParams.get('pageToken')?'locations/12':'locations/11',title:'Synthetic verified facility'}],
  ...(u.searchParams.get('pageToken')?{}:{nextPageToken:'locations-next'})});
 if(u.hostname==='mybusinessverifications.googleapis.com')return Response.json({hasVoiceOfMerchant:verified,hasBusinessAuthority:verified});
 assert.equal(u.hostname,'mybusiness.googleapis.com');
 if(u.pathname.endsWith('/reply')){
  writes++;
  if(failWrite)throw new Error('provider_private_body');
  if(init.method==='DELETE')delete current.reviewReply;
  else current.reviewReply={comment:JSON.parse(init.body).comment,updateTime:new Date().toISOString()};
  if(lose)throw new Error('lost-response');
  return init.method==='DELETE'?new Response('',{status:200}):Response.json(current.reviewReply);
 }
 if(u.pathname.endsWith('/reviews'))return Response.json({reviews:[structuredClone(current)],averageRating:4.7,totalReviewCount:247,
  ...(u.searchParams.get('pageToken')?{}:{nextPageToken:'reviews-next'})});
 return Response.json(structuredClone(current));
};
const config=callback=>({client_id:'987654-fixture.apps.googleusercontent.com',client_secret:'synthetic-application-secret',redirect_uri:callback});
const deps={request:transport,config,synthetic:true};
const handlers=reviewsHandlers(async()=>manager,deps);
const get=async(h=handlers)=>{const r=await h.GET(req());assert.equal(r.status,200);return r.json();};
const clearCooldown=()=>localSQL(`UPDATE crm_review_connections SET document=document-'next_refresh_at'-'last_provider_call' WHERE location_id='${L}'; SELECT true;`);
const post=async(body,status=200,{cooldown=false,h=handlers}={})=>{
 if(!cooldown)await clearCooldown();
 const state=await get(h);
 const r=await h.POST(req({revision:state.revision,...body}));
 const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data;
};
const authorize=async()=>{
 const start=await post({action:'connect',confirm_authority:true});
 const auth=new URL(start.authorization_url);
 assert.equal(auth.searchParams.get('scope'),businessScope);assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
 const redirect=auth.searchParams.get('redirect_uri');
 const cb=new Request(redirect+'&state='+auth.searchParams.get('state')+'&code=synthetic-only-code');
 const result=await handlers.callback(cb);assert.equal(result.status,303,await result.text());
 return cb;
};
const map=async()=>{
 await post({action:'accounts'});
 await post({action:'locations',account:'accounts/123'});
 return post({action:'select',account:'accounts/123',location:'locations/11',confirm_mapping:true});
};
const preview=async(kind,comment)=>post({action:'preview',kind,review_id:'review_1',comment});
const reply=async(kind,comment,p,status=200,operation=randomUUID())=>post({
 action:'reply',kind,comment,review_id:'review_1',baseline:p.preview.baseline,operation_id:operation,confirm_public:true},status);
function realContextHarness() {
 // Exercise the production resolver, substituting only external auth/storage
 // boundaries. Identity, JWT claim extraction, location checks, rehearsal
 // mapping and the returned session binding are the real implementation.
 const realLocation='21000000-0000-0000-0000-000000000001';
 const state={sessionId:'91000000-0000-0000-0000-000000000001',grant:true};
 const client={
  auth:{
   getUser:async()=>({data:{user:{id:manager.userId}},error:null}),
   getSession:async()=>({data:{session:{access_token:'header.'+Buffer.from(JSON.stringify({
    sub:manager.userId,session_id:state.sessionId,app_role:'admin',tenant_id:T})).toString('base64url')+'.signature'}}}),
  },
  from(table){
   const filters=[];
   return {
    select(){return this;},eq(key,value){filters.push(row=>row[key]===value);return this;},
    in(key,values){filters.push(row=>values.includes(row[key]));return this;},limit(){return this;},
    then(resolve,reject){
     const rows=table==='locations'?[{id:realLocation,tenant_id:T,name:'Synthetic real-context facility',timezone:'America/Chicago'}]:
      state.grant?[{user_id:manager.userId,location_id:realLocation}]:[];
     return Promise.resolve({data:rows.filter(row=>filters.every(test=>test(row))),error:null}).then(resolve,reject);
    },
   };
  },
 };
 const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/crm/context.ts'),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const load=name=>{
  if(name==='@/lib/supabase/server')return {createClient:async()=>client};
  if(name==='@/lib/auth')return require('../lib/auth.ts');
  if(name==='node:fs/promises')return {readFile:async()=>JSON.stringify({location_id:realLocation,operator_id:manager.userId})};
  if(name==='./local')return require('../lib/crm/local.ts');
  return require(name);
 };
 new Function('require','exports','module',code)(load,module.exports,module);
 return {resolve:module.exports.crmContext,state};
}
before(()=>execFileSync('python',['scripts/crm-preview.py','reset'],{cwd:path.resolve(__dirname,'../..'),env:process.env,stdio:'pipe'}));

test('Google reviews: synthetic provider acceptance on isolated PostgreSQL only',async t=>{
 await t.test('permissions, tenant/location isolation, CSRF, private tables and readiness',async()=>{
  const denied=reviewsHandlers(async()=>({...manager,locations:[]}),deps);
  assert.equal((await denied.GET(req())).status,403);
  assert.equal((await denied.POST(req({action:'connect'}))).status,403);
  const staffHandlers=reviewsHandlers(async()=>staff,deps);
  assert.equal((await get(staffHandlers)).can_manage,false);
  assert.equal((await staffHandlers.POST(req({action:'connect'}))).status,403);
  assert.equal((await handlers.POST(new Request(url,{method:'POST',headers:{origin:'https://evil.test','content-type':'application/json'},body:'{}'}))).status,403);
  await assert.rejects(()=>localSQL('SELECT * FROM crm_review_connections;',staff),/permission denied/);
  await assert.rejects(()=>localSQL(`SELECT crm_reviews_purge();`,staff),/permission denied/);
  assert.equal(await reviewStore({...manager,tenantId:'10000000-0000-0000-0000-000000000002'},L,'read'),null);
  const plain=await reviewsHandlers(async()=>manager).GET(req());const data=await plain.json();
  assert.equal(data.readiness.oauth,false);assert.equal(data.readiness.authorization,false);
  assert.equal(data.readiness.public_replies,false);assert.equal(data.synthetic,false);
 });
 await t.test('real rehearsal context preserves verified session binding for connect/callback and rejects a changed session',async()=>{
  const harness=realContextHarness(),resolved=reviewsHandlers(harness.resolve,deps);
  const context=await harness.resolve(req());
  assert.equal(context.sessionId,harness.state.sessionId);
  assert.equal(context.locations[0].id,L);
  assert.equal(context.userId,manager.userId);
  let start=await post({action:'connect',confirm_authority:true},200,{h:resolved});
  let auth=new URL(start.authorization_url);
  let callback=new Request(auth.searchParams.get('redirect_uri')+'&state='+auth.searchParams.get('state')+'&code=fixture');
  assert.equal((await resolved.callback(callback)).status,303);
  start=await post({action:'connect',confirm_authority:true},200,{h:resolved});
  auth=new URL(start.authorization_url);
  callback=new Request(auth.searchParams.get('redirect_uri')+'&state='+auth.searchParams.get('state')+'&code=fixture');
  const session=harness.state.sessionId,n=calls;
  harness.state.sessionId='91000000-0000-0000-0000-000000000002';
  assert.equal((await resolved.callback(callback)).status,409);
  assert.equal(calls,n,'changed-session callbacks must never exchange a Google code');
  harness.state.sessionId=session;
  assert.equal((await resolved.callback(callback)).status,303);
  harness.state.sessionId=undefined;
  await post({action:'connect',confirm_authority:true},409,{h:resolved});
  harness.state.sessionId=session;harness.state.grant=false;
  assert.equal((await resolved.GET(req())).ok,false);
  assert.equal(calls,n+1,'missing app location authority must never call Google');
 });
 await t.test('OAuth is single-use, actor/session/location-bound, encrypted and independent from Gmail',async()=>{
  const start=await post({action:'connect',confirm_authority:true});
  const auth=new URL(start.authorization_url),callback=new Request(auth.searchParams.get('redirect_uri')+'&state='+auth.searchParams.get('state')+'&code=fixture');
  const wrong=reviewsHandlers(async()=>({...manager,sessionId:'wrong-session'}),deps);
  assert.equal((await wrong.callback(callback)).status,409);
  assert.equal((await handlers.callback(callback)).status,303);
  assert.equal((await handlers.callback(callback)).status,409);
  const stored=await reviewStore(manager,L,'read');const raw=JSON.stringify(stored);
  assert.ok(!raw.includes('synthetic-only-refresh')&&!raw.includes('synthetic-only-access'));
  assert.ok(!JSON.stringify(await get()).includes('grant'));
  assert.equal((await get()).state,'authorized');
 });
 await t.test('cancelled, expired and missing-scope OAuth do not damage an existing valid grant',async()=>{
  let start=await post({action:'connect',confirm_authority:true});
  let auth=new URL(start.authorization_url);
  let callback=new Request(auth.searchParams.get('redirect_uri')+'&state='+auth.searchParams.get('state')+'&error=access_denied');
  assert.equal((await handlers.callback(callback)).status,409);
  assert.equal((await get()).state,'authorized');
  start=await post({action:'connect',confirm_authority:true});auth=new URL(start.authorization_url);
  await localSQL(`UPDATE crm_review_connections SET document=jsonb_set(document,'{oauth,expires}',to_jsonb((now()-interval '1 minute')::text)) WHERE location_id='${L}'; SELECT true;`);
  callback=new Request(auth.searchParams.get('redirect_uri')+'&state='+auth.searchParams.get('state')+'&code=fixture');
  const n=calls;assert.equal((await handlers.callback(callback)).status,409);assert.equal(calls,n);
  start=await post({action:'connect',confirm_authority:true});auth=new URL(start.authorization_url);
  missingScope=true;
  callback=new Request(auth.searchParams.get('redirect_uri')+'&state='+auth.searchParams.get('state')+'&code=fixture');
  assert.equal((await handlers.callback(callback)).status,409);missingScope=false;
  assert.equal((await get()).state,'authorized');
 });
 await t.test('paginated account/location inventory and verified exact mapping; unverified rejected',async()=>{
  let state=await post({action:'accounts'});assert.equal(state.accounts_next,'accounts-next');
  state=await post({action:'accounts',page_token:'accounts-next'});assert.equal(state.accounts[0].name,'accounts/456');
  await post({action:'locations',account:'accounts/123'},409);
  await post({action:'accounts'});
  state=await post({action:'locations',account:'accounts/123'});
  assert.equal(state.locations_next,'locations-next');
  state=await post({action:'locations',account:'accounts/123',page_token:'locations-next'});assert.equal(state.locations[0].name,'locations/12');
  await post({action:'select',account:'accounts/123',location:'locations/11',confirm_mapping:true},409);
  await post({action:'locations',account:'accounts/123'});
  verified=false;await post({action:'select',account:'accounts/123',location:'locations/11',confirm_mapping:true},409);
  assert.equal((await get()).mapping,undefined);verified=true;
  state=await map();assert.equal(state.page.averageRating,4.7);assert.equal(state.page.totalReviewCount,247);
  assert.equal(state.page.reviews[0].comment,original.comment);
  assert.deepEqual(state.mapping,{account:'accounts/123',location:'locations/11'});
  const raw=JSON.stringify(await reviewStore(manager,L,'read'));assert.ok(!raw.includes(original.comment));
 });
 await t.test('cache-only reads, cooldown, cursor validation and exact provider summary',async()=>{
  const before=calls;await get();await get();assert.equal(calls,before);
  await post({action:'sync',refresh:true},409,{cooldown:true});assert.equal(calls,before);
  await post({action:'sync',page_token:'arbitrary'},403);
  const state=await post({action:'sync',page_token:'reviews-next'});
  assert.equal(state.page_key,require('../lib/crm/googleReviews.ts').hash('reviews-next'));
  const n=calls;await post({action:'sync',page_token:'reviews-next'},200,{cooldown:true});assert.equal(calls,n);
  const coach=reviewsHandlers(async()=>staff,deps);
  const read=await get(coach);assert.equal(read.can_reply,false);assert.equal(read.accounts,undefined);
 });
 await t.test('fresh public preview, explicit consent, optimistic conflicts, create/edit/delete and replay rejection',async()=>{
  const p=await preview('put','Human-approved reply\nExact text.');
  assert.equal(p.preview.baseline,replyHash(current));assert.equal(writes,0);
  await post({action:'reply',kind:'put',review_id:'review_1',comment:'No consent',baseline:p.preview.baseline,operation_id:randomUUID()},409);
  const id=randomUUID();let result=await reply('put',p.preview.comment,p,200,id);
  assert.equal(result.operation.status,'confirmed');assert.equal(current.reviewReply.comment,p.preview.comment);
  let p2=await preview('put','Edited by staff');
  await reply('put','Edited by staff',p2,409,id);assert.equal(writes,1);
  current.reviewReply={comment:'Changed externally',updateTime:new Date().toISOString()};
  await reply('put','Edited by staff',p2,409);assert.equal(writes,1);
  p2=await preview('put','Edited by staff');result=await reply('put','Edited by staff',p2);
  assert.equal(result.operation.status,'confirmed');assert.equal(writes,2);
  const p3=await preview('delete');result=await reply('delete','',p3);
  assert.equal(result.operation.status,'confirmed');assert.equal(current.reviewReply,undefined);assert.equal(writes,3);
  const replay=await preview('put','Human-approved reply\nExact text.');
  await reply('put',replay.preview.comment,replay,409,id);assert.equal(writes,3);
  await post({action:'preview',kind:'delete',review_id:'review_1'},409);
 });
 await t.test('lost outcomes are never repeated; reconciliation confirms or exposes provider conflict',async()=>{
  let p=await preview('put','Lost response but applied');
  lose=true;let state=await reply('put','Lost response but applied',p);lose=false;
  assert.equal(state.operation.status,'unknown');const n=writes;
  await post({action:'sync'},409);assert.equal(writes,n);
  state=await post({action:'reconcile'});assert.equal(state.operation.status,'confirmed');assert.equal(writes,n);
  p=await preview('put','Did not reach Google');
  failWrite=true;state=await reply('put','Did not reach Google',p);failWrite=false;
  assert.equal(state.operation.status,'unknown');
  state=await post({action:'reconcile'});assert.equal(state.operation.status,'conflict');
  await post({action:'accept_provider'},409);
  state=await post({action:'accept_provider',confirm_public:true});assert.equal(state.operation.status,'confirmed');
 });
 await t.test('revocation during an uncertain reply permits reconnect without losing its original mapping',async()=>{
  const p=await preview('put','Uncertain then reconnect');
  lose=true;await reply('put','Uncertain then reconnect',p);lose=false;
  revoked=true;await post({action:'reconcile'},409);revoked=false;
  assert.equal((await get()).state,'authorization_required');
  await authorize();
  let state=await get();assert.equal(state.state,'connected');assert.equal(state.operation.status,'unknown');
  assert.equal(state.mapping.location,'locations/11');
  state=await post({action:'reconcile'});assert.equal(state.operation.status,'confirmed');
 });
 await t.test('quota backoff is provider-aware; raw provider bodies never reach portal',async()=>{
  quota=true;const result=await post({action:'sync',refresh:true},409);quota=false;
  assert.ok(!JSON.stringify(result).includes('provider_private_body'));
  const state=await get();assert.ok(Date.parse(state.next_refresh_at)>Date.now()+170000);
  const n=calls;await post({action:'accounts'},409,{cooldown:true});assert.equal(calls,n);
 });
 await t.test('revoked access purges content, reconnect is safe and refresh tokens stay encrypted',async()=>{
  revoked=true;await post({action:'sync',refresh:true},409);revoked=false;
  let state=await get();assert.equal(state.state,'authorization_required');assert.equal(state.page,undefined);
  await authorize();await map();
  const row=await reviewStore(manager,L,'read');
  const grant=JSON.parse(await openCredential(row.document.grant,`crm:reviews:${T}:${L}:grant`,true));
  grant.expires_at=0;row.document.grant=await sealCredential(JSON.stringify(grant),`crm:reviews:${T}:${L}:grant`,true);
  await localSQL(`UPDATE crm_review_connections SET document=${literal(row.document)} WHERE location_id='${L}'; SELECT true;`);
  await post({action:'sync',refresh:true});assert.equal(refreshes,1);
 });
 await t.test('leases exclude concurrent changes, expired leases are fenced and mappings cannot cross facilities',async()=>{
  const lease=randomUUID();await reviewStore(manager,L,'acquire',lease);
  await assert.rejects(()=>reviewStore(manager,L,'acquire',randomUUID()),/busy|changed/);
  await localSQL(`UPDATE crm_review_connections SET busy_until=now()-interval '1 second' WHERE location_id='${L}'; SELECT true;`);
  const next=randomUUID();await reviewStore(manager,L,'acquire',next);
  await assert.rejects(()=>reviewStore(manager,L,'save',lease,{}),/busy|changed/);
  await reviewStore(manager,L,'release',next);
  await assert.rejects(()=>localSQL(`INSERT INTO crm_review_connections(location_id,tenant_id,document)
    VALUES('20000000-0000-0000-0000-000000000002','${T}','{"mapping":{"account":"accounts/456","location":"locations/11"}}');`),/unique/);
 });
 await t.test('expiry/purge works without visitors and disconnected content/grants are removed',async()=>{
  await localSQL(`UPDATE crm_review_connections SET document=jsonb_set(document,'{temporary_expires}',to_jsonb((now()-interval '1 day')::text)) WHERE location_id='${L}'; SELECT crm_reviews_purge(); SELECT true;`);
  let row=await reviewStore(manager,L,'read');assert.equal(row.document.temporary,undefined);
  await post({action:'sync',refresh:true});
  revokeFail=true;await post({action:'disconnect',confirm_disconnect:true},409);revokeFail=false;
  row=await reviewStore(manager,L,'read');assert.equal(row.document.state,'disconnect_pending');assert.equal(row.document.temporary,undefined);assert.equal(row.document.mapping,undefined);
  await post({action:'disconnect',confirm_disconnect:true});
  row=await reviewStore(manager,L,'read');assert.deepEqual(row.document,{state:'disconnected'});
  await assert.rejects(()=>localSQL(`SELECT crm_reviews_store('save','${L}','${T}','${randomUUID()}','{"temporary":"ciphertext","temporary_expires":"2099-01-01T00:00:00Z"}');`),/expiry/);
 });
});

test('provider validation rejects path injection and unbounded/malformed responses',async()=>{
 const client=new GoogleReviews(transport);
 await assert.rejects(()=>client.reviews('token','accounts/123/evil','locations/11'),/invalid/);
 await assert.rejects(()=>client.reply('token','accounts/123','locations/11','../reviews','delete',''),/invalid/);
 const malformed=new GoogleReviews(async()=>Response.json({reviews:[{reviewId:'r',starRating:'FIFTY'}]}));
 await assert.rejects(()=>malformed.reviews('token','accounts/123','locations/11'),/confirm/);
 const huge=new GoogleReviews(async()=>new Response('x'.repeat(1000001)));
 await assert.rejects(()=>huge.reviews('token','accounts/123','locations/11'),/confirm/);
});
