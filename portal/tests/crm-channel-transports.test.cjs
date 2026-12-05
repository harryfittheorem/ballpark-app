const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,f);
const {routeTwilioSMS,routingFingerprint,safeNumber}=require('../lib/crm/twilioAccount.ts');
const {newMailEnvelope,sendNewMail,listConversationReplies,reconcileNewMail}=require('../lib/crm/googleMail.ts');
const account='AC'+'a'.repeat(32),sid='PN'+'b'.repeat(32),credentials={account,token:'c'.repeat(32)};
const original={account_sid:account,sid,phone_number:'+15005550006',capabilities:{sms:true,voice:true},
 sms_url:'https://old.test/sms',sms_method:'POST',voice_url:'https://calling.test/voice',voice_method:'POST',voice_application_sid:'existing-voice-app',trunk_sid:'existing-voice-trunk'};
test('SMS-only callback approval never changes voice or purchases a number',async()=>{
 const calls=[],fingerprint=routingFingerprint(safeNumber(original,account));
 const request=async(url,init)=>{
  calls.push([url,init.method]);assert.ok(url.endsWith(`/IncomingPhoneNumbers/${sid}.json`));
  if(init.method==='POST'){
   assert.deepEqual([...init.body.keys()],['SmsUrl','SmsMethod']);
   return Response.json({...original,sms_url:init.body.get('SmsUrl'),sms_method:'POST'});
  }
  return Response.json(original);
 };
 const routed=await routeTwilioSMS(credentials,sid,fingerprint,'https://portal.test/sms',request);
 assert.equal(routed.voice_url,original.voice_url);assert.equal(routed.voice_application_sid,original.voice_application_sid);
 assert.equal(calls.length,2);
 let writes=0;
 await assert.rejects(routeTwilioSMS(credentials,sid,fingerprint,'https://portal.test/sms',async(_url,init)=>{
  if(init.method==='POST')writes++;
  return Response.json({...original,sms_application_sid:'existing-sms-app'});
 }));
 assert.equal(writes,0);
});
test('first email requires no fabricated inbound; acceptance never asserts inbox delivery',async()=>{
 const envelope=newMailEnvelope('facility@clubhouse.test','staff@clubhouse.test','Staff test','First outbound message','90000000-0000-0000-0000-000000000001');
 const raw=Buffer.from(envelope.raw,'base64url').toString();assert.match(raw,/To: staff@clubhouse.test/);assert.doesNotMatch(raw,/In-Reply-To:|References:/);
 let calls=0;
 const sent=await sendNewMail('synthetic-access',envelope,async(url,init)=>{
  calls++;assert.ok(url.endsWith('/messages/send'));assert.equal(JSON.parse(init.body).threadId,undefined);
  return Response.json({id:'newMessage',threadId:'newThread'});
 });
 assert.equal(calls,1);assert.equal(sent.status,'accepted');assert.equal(sent.thread_id,'newThread');assert.equal(sent.delivered,undefined);
 const unknown=await sendNewMail('synthetic-access',envelope,async()=>{calls++;throw new Error('PRIVATE_TOKEN_PROVIDER_EXCEPTION');});
 assert.deepEqual(unknown,{status:'unknown'});assert.equal(calls,2);
 assert.throws(()=>newMailEnvelope('facility@clubhouse.test','staff@clubhouse.test','Bad\r\nBcc: other@clubhouse.test','text','90000000-0000-0000-0000-000000000001'));
});
test('reply polling only enumerates the known conversation, and reconciliation never sends',async()=>{
 const calls=[];
 const replies=await listConversationReplies('synthetic-access','approvedThread',async(url,init)=>{
  calls.push(url);assert.equal(init.method,undefined);
  assert.ok(url.includes('/threads/approvedThread?format=metadata'));
  return Response.json({id:'approvedThread',messages:[{id:'reply1',threadId:'approvedThread',internalDate:String(Date.now()),labelIds:['INBOX'],payload:{headers:[{name:'From',value:'staff@clubhouse.test'}]}}]});
 });
 assert.equal(replies[0].thread_id,'approvedThread');assert.equal(calls.length,1);
 const id='<clubhouse.fixture@clubhouse.test>';
 const found=await reconcileNewMail('synthetic-access',id,async(url,init)=>{
  assert.equal(init.method,undefined);assert.ok(!url.includes('/send'));
  return url.includes('/messages?')?Response.json({messages:[{id:'sent1'}]}):
   Response.json({id:'sent1',threadId:'approvedThread',payload:{headers:[{name:'Message-ID',value:id}]}});
 });
 assert.deepEqual(found,{id:'sent1',thread_id:'approvedThread'});
});
