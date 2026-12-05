const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript"),Module=require("node:module");
const original=Module._load,operations=[];
let recordingEffect,recordingBinding;
Module._load=function(name,parent,...rest){
  if(parent?.filename.endsWith("/crm/voice-media.ts")&&name==="./voice-store")return{
    voiceBinding:async()=>recordingBinding,
    voiceInternal:async(...args)=>{operations.push(args);return args[1]==="effect_claim"?recordingEffect:null;},
  };
 if(parent?.filename.endsWith("/crm/voice-twilio.ts")){
  if(name==="./connections")return{connectionCredential:async()=>({account:"AC"+"1".repeat(32),token:"test-only-placeholder"})};
  if(name==="./credentialVault")return{openCredential:async()=>JSON.stringify({secret:"test-only-signing-placeholder"})};
  if(name==="./voice-store")return{voiceInternal:async(...args)=>{operations.push(args);return{expires_at:new Date(Date.now()+90000).toISOString()};}};
 }
 return original.call(this,name,parent,...rest);
};
require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {browserCredential,conferenceTwiML,aiSpeechTwiML,voiceTransport,VoiceProviderError}=require("../lib/crm/voice-twilio.ts");
const {runVoiceEffect}=require("../lib/crm/voice-media.ts");
const {recordingResponse}=require("../lib/crm/voice-transcripts.ts");
const binding={
 call:{id:"00000000-0000-0000-0000-000000000001",actor_id:"00000000-0000-0000-0000-000000000002",
 location_id:"00000000-0000-0000-0000-000000000003",tenant_id:"00000000-0000-0000-0000-000000000004",
 account_sid:"AC"+"1".repeat(32),method:"browser",staff_sid:null,ended_at:null,simulated:false,epoch:0},
 config:{enabled:true,state:"ready",key_sid:"SK"+"2".repeat(32),application_sid:"AP"+"3".repeat(32),encrypted_credentials:"test-only"},
 callback_url:"https://portal.example.test/api/crm/provider?preview=1",
};
test("browser token is short lived, outgoing only, bound to one actor/call and stores only a permit hash",async()=>{
 const credential=await browserCredential(binding,true);
 const decoded=JSON.parse(Buffer.from(credential.token.split(".")[1],"base64url").toString());
 assert.equal(decoded.exp-decoded.iat,90);
 assert.equal(decoded.sub,binding.call.account_sid);
 assert.equal(decoded.grants.voice.outgoing.application_sid,binding.config.application_sid);
 assert.equal(decoded.grants.voice.incoming.allow,false);
 assert.ok(decoded.grants.identity.includes(binding.call.id.replaceAll("-","")));
 assert.ok(credential.permit.length>=32);
 const persisted=operations.find(args=>args[1]==="browser_permit")[3];
 assert.match(persisted.hash,/^[0-9a-f]{64}$/);assert.ok(!JSON.stringify(persisted).includes(credential.permit));
 await assert.rejects(browserCredential({...binding,call:{...binding.call,staff_sid:"CA"+"4".repeat(32)}},true),/already be connected/);
});
test("ordinary TwiML has no recording, transcription, model or speaking agent; public speech is identified and escaped",()=>{
 const twiml=conferenceTwiML(binding,"staff");
 assert.match(twiml,/endConferenceOnExit="true"/);assert.doesNotMatch(twiml,/Transcription|Stream|Record|<Say/);
 const speech=aiSpeechTwiML(binding,'<Dial>https://untrusted.test</Dial> & private output',"operation");
 assert.match(speech,/AI assistant/);assert.ok(!speech.includes("<Dial>"));assert.match(speech,/&lt;Dial&gt;/);
});
test("provider failures never expose provider bodies and uncertain creates are not retried",async()=>{
 let requests=0;
 const transport=await voiceTransport(binding,true,async(_url,init)=>{requests++;assert.deepEqual(new URLSearchParams(init.body).getAll("StatusCallbackEvent"),["initiated","ringing","answered","completed"]);return new Response("secret provider body",{status:503});});
 await assert.rejects(transport(`/2010-04-01/Accounts/${binding.call.account_sid}/Calls.json`,"POST",new URLSearchParams({To:"+15005550000",StatusCallbackEvent:"initiated ringing answered completed"})),
 error=>error instanceof VoiceProviderError&&error.phase==="unknown"&&!error.message.includes("secret"));
 assert.equal(requests,1);
 await assert.rejects(transport("/2010-04-01/Accounts/AC"+"9".repeat(32)+"/Calls.json"),/unavailable/);
 assert.equal(requests,1);
});
test("definitive provider rejection retains only numeric support code, never its private message",async()=>{
 const transport=await voiceTransport(binding,true,async()=>Response.json({code:21211,message:"PRIVATE_PHONE_AND_PROVIDER_DETAILS"},{status:400}));
 await assert.rejects(transport(`/2010-04-01/Accounts/${binding.call.account_sid}/Calls.json`,"POST",new URLSearchParams()),
  error=>error.phase==="failed"&&error.status===400&&error.code===21211&&!error.message.includes("PRIVATE"));
});
test("recording dispatch binds callbacks to the originating consent generation",async()=>{
 const before=global.fetch,scope=process.env.CRM_CALL_PROCESSING_SCOPE;let callback;
 process.env.CRM_CALL_PROCESSING_SCOPE="approved-staff-only";
 recordingEffect={id:"test-recording-effect",call_id:binding.call.id,kind:"record_customer",epoch:7,payload:{leg:"customer"}};
 recordingBinding={...binding,processing_eligible:true,
  call:{...binding.call,epoch:7,customer_sid:"CA"+"4".repeat(32),consent:{recording:true}},
  config:{...binding.config,real_context_approved:true,recording_approved:true}};
 global.fetch=async(url,init)=>{
  assert.match(String(url),/\/Recordings\.json$/);
  callback=new URL(new URLSearchParams(init.body).get("RecordingStatusCallback"));
  return Response.json({sid:"RE"+"5".repeat(32)});
 };
 try{await runVoiceEffect(true,recordingEffect.id);}
 finally{global.fetch=before;if(scope===undefined)delete process.env.CRM_CALL_PROCESSING_SCOPE;else process.env.CRM_CALL_PROCESSING_SCOPE=scope;}
 assert.ok(callback);assert.equal(callback.searchParams.get("epoch"),"7");
 assert.equal(callback.searchParams.get("leg"),"customer");
 assert.equal(callback.searchParams.get("preview"),"1");
});
test("exact recording deletion treats missing resources as deleted, but keeps timeout/5xx outcomes uncertain",async()=>{
 const before=global.fetch;const sid="RE"+"6".repeat(32);
 recordingBinding={...binding,call:{...binding.call,deleted_at:new Date().toISOString()}};
 try{
  for(const status of [404,503,"timeout"]){
   recordingEffect={id:`delete-${status}`,call_id:binding.call.id,kind:"delete_recording",epoch:1,payload:{sid}};
   global.fetch=async(url,init)=>{
    assert.equal(init.method,"DELETE");assert.ok(String(url).endsWith(`/Recordings/${sid}.json`));
    if(status==="timeout")throw new Error("simulated transport timeout");
    return Response.json({code:status===404?20404:20500},{status});
   };
   await runVoiceEffect(true,recordingEffect.id);
   const done=operations.findLast(args=>args[1]==="effect_finish"&&args[2]===recordingEffect.id);
   assert.equal(done[3].phase,status===404?"succeeded":"unknown");
  }
 }finally{global.fetch=before;}
});
test("expired recording playback is denied before credentials or provider access, even before physical cleanup",async()=>{
 let requests=0;const id="00000000-0000-0000-0000-000000000099";
 const expired={...binding,call:{...binding.call,delete_after:new Date(Date.now()-1000).toISOString()},
  recordings:[{id,status:"ready",sid:"RE"+"7".repeat(32),speaker:"customer"}]};
 await assert.rejects(recordingResponse(expired,true,id,null,async()=>{requests++;throw new Error("must not fetch");}),
  error=>error.status===404&&error.code==="not_found");
 assert.equal(requests,0);
});
