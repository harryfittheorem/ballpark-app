const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const g=require('../lib/crm/googleMail.ts');
const config={client_id:'123456789-test.apps.googleusercontent.com',client_secret:'synthetic-client-secret',redirect_uri:'https://portal.test/api/crm/gmail/callback'};
test('Google authorization requests only mailbox read/send and offline refresh, with unique state and PKCE',()=>{
 const first=g.newGoogleAuthorization(config),second=g.newGoogleAuthorization(config),url=new URL(first.url);
 assert.equal(url.origin,'https://accounts.google.com');assert.equal(url.searchParams.get('access_type'),'offline');
 assert.deepEqual(url.searchParams.get('scope').split(' '),[...g.gmailScopes]);
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.notEqual(first.state,second.state);
 assert.ok(!first.url.includes(config.client_secret));assert.ok(!first.url.includes(first.verifier));
 assert.throws(()=>g.newGoogleAuthorization({...config,redirect_uri:'http://untrusted.test/callback'}),/not provisioned/);
});
test('code exchange and refresh enforce scopes, sanitize provider errors and preserve refresh token',async()=>{
 let calls=0;
 const fake=async(url,init)=>{
  calls++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init.redirect,'error');
  assert.equal(init.body.get('client_secret'),config.client_secret);
  return Response.json({access_token:'synthetic-access',refresh_token: calls===1?'synthetic-refresh':undefined,
   token_type:'Bearer',expires_in:3600,scope:g.gmailScopes.join(' ')});
 };
 const value=await g.exchangeGoogleCode(config,'synthetic-code','a'.repeat(43),fake);
 assert.equal(value.refresh_token,'synthetic-refresh');
 const refreshed=await g.refreshGoogleGrant(config,value,fake);assert.equal(refreshed.refresh_token,value.refresh_token);
 await assert.rejects(()=>g.refreshGoogleGrant(config,value,async()=>new Response('raw-secret-provider-body',{status:400})),e=>e.code==='authorization_required'&&!e.message.includes('raw-secret'));
 await assert.rejects(()=>g.exchangeGoogleCode(config,'x','a'.repeat(43),async()=>Response.json({scope:g.gmailScopes[1]})),e=>e.code==='missing_scope');
});
const original={id:'123abc',thread_id:'456def',from:'staff@example.test',subject:'Staff pilot check',text:'Synthetic question',
 rfc_message_id:'<source@example.test>',references:[],received_at:Date.now()};
test('staff lookup is bounded; ingested messages are revalidated instead of trusting the search result',async()=>{
 const since=Date.now()-60000;
 const data={id:original.id,threadId:original.thread_id,labelIds:['INBOX'],internalDate:String(Date.now()),payload:{
  mimeType:'text/plain',headers:[{name:'From',value:'Staff <staff@example.test>'},{name:'Subject',value:original.subject},{name:'Message-ID',value:original.rfc_message_id}],
  body:{data:Buffer.from('Synthetic question').toString('base64url')}}};
 const fake=async(url)=>{
  assert.ok(url.startsWith('https://gmail.googleapis.com/'));
  if(!url.includes('/messages/')){
   const q=new URL(url).searchParams;assert.equal(q.get('maxResults'),'10');
   assert.ok(q.get('q').includes('from:"staff@example.test"'));assert.ok(q.get('q').includes('after:'));
   return Response.json({messages:[{id:original.id}]});
  }
  return Response.json(data);
 };
 assert.deepEqual(await g.listStaffMessageIds('synthetic-token',['staff@example.test'],since,fake),[original.id]);
 assert.equal((await g.fetchStaffMessage('synthetic-token',original.id,['staff@example.test'],since,fake)).text,'Synthetic question');
 await assert.rejects(()=>g.fetchStaffMessage('synthetic-token',original.id,['another@example.test'],since,fake),e=>e.code==='invalid_message');
 await assert.rejects(()=>g.listStaffMessageIds('synthetic-token',[],since,fake),e=>e.code==='invalid_message');
 data.payload.headers[0].value='staff@example.test\r\nBcc: customer@example.test';
 await assert.rejects(()=>g.fetchStaffMessage('synthetic-token',original.id,['staff@example.test'],since,fake),e=>e.code==='invalid_message');
});
test('private-thread replies have fixed recipient, references and message identity; acceptance is not delivery',async()=>{
 const envelope=g.staffReplyEnvelope('mailbox@example.test',original,['staff@example.test'],'Synthetic reply','00000000-0000-4000-8000-000000000001');
 const raw=Buffer.from(envelope.raw,'base64url').toString('utf8');
 assert.match(raw,/To: staff@example.test\r\n/);assert.match(raw,/In-Reply-To: <source@example.test>/);assert.ok(!raw.includes('\r\nBcc:'));
 const sent=await g.sendStaffReply('synthetic-token',envelope,async(url,init)=>{
  assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  assert.equal(JSON.parse(init.body).threadId,original.thread_id);
  return Response.json({id:'newmessage',threadId:original.thread_id});
 });
 assert.equal(sent.status,'accepted');assert.ok(!('delivered' in sent));
 assert.throws(()=>g.staffReplyEnvelope('mailbox@example.test',original,['different@example.test'],'Hello','00000000-0000-4000-8000-000000000001'),e=>e.code==='invalid_message');
 assert.throws(()=>g.staffReplyEnvelope('mailbox@example.test',{...original,rfc_message_id:'<id>\r\nBcc: victim@test.invalid'},['staff@example.test'],'Hello','00000000-0000-4000-8000-000000000001'),e=>e.code==='invalid_message');
});
test('uncertain sends never retry, mismatch remains unknown and token/provider text is not returned',async()=>{
 const envelope=g.staffReplyEnvelope('mailbox@example.test',original,['staff@example.test'],'Synthetic reply','00000000-0000-4000-8000-000000000001');
 let calls=0;
 const result=await g.sendStaffReply('synthetic-token',envelope,async()=>{calls++;throw Error('sensitive failure');});
 assert.equal(result.status,'unknown');assert.equal(calls,1);assert.ok(!JSON.stringify(result).includes('sensitive'));
 assert.equal((await g.sendStaffReply('synthetic-token',envelope,async()=>new Response('private error',{status:503}))).status,'unknown');
 assert.equal((await g.sendStaffReply('synthetic-token',envelope,async()=>new Response('private error',{status:403}))).status,'rejected');
 assert.equal((await g.sendStaffReply('synthetic-token',envelope,async()=>Response.json({id:'x',threadId:'wrong'}))).status,'unknown');
});
