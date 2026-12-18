import { CallingError } from "./calling";
import type { PilotClaim, PilotTransportResult } from "./pilotTransport";
import { voiceBinding, voiceInternal, type VoiceBinding } from "./voice-store";
import { accountPath, voiceTransport, voiceURL, VoiceProviderError, idleAgentTwiML, agentInvitePermit, type VoiceTransport } from "./voice-twilio";

export function processingAllowed(binding: VoiceBinding) {
  if (binding.call.simulated) return process.env.CRM_MODEL_STAGING_ENABLED === "synthetic-only" && process.env.CRM_MODEL_PROVIDER === "anthropic";
  return process.env.CRM_CALL_PROCESSING_SCOPE === "approved-staff-only" && binding.processing_eligible && binding.config.real_context_approved;
}
const humanLegs = ["staff","customer"] as const;
const humanSid = (b: VoiceBinding, leg: typeof humanLegs[number]) => leg==="staff" ? b.call.staff_sid : b.call.customer_sid;
const sttName = (b: VoiceBinding, leg: string, epoch: number) => `voice_${b.call.id.replaceAll("-","")}_${epoch}_${leg}`;
async function enqueue(isolated: boolean,b: VoiceBinding,kind:string,key:string,payload:object={}) {
  await voiceInternal(isolated,"enqueue",b.call.id,{kind,key,payload});
}
async function finish(isolated:boolean,id:string,phase:"succeeded"|"failed"|"unknown",sid?:string) {
  await voiceInternal(isolated,"effect_finish",id,{phase,...(sid?{sid}:{})});
}
/** Used by the existing pilot worker, never a second human dial queue. */
export async function dispatchVoiceClaim(isolated:boolean,claim:PilotClaim,enabled=false):Promise<PilotTransportResult|null> {
  let b:VoiceBinding|null;
  try { b=await voiceInternal(isolated,"from_attempt",claim.id); }
  catch(error) { if(error instanceof CallingError && error.code==="release_required")return null;throw error; }
  if(!b)return null;
  if(b.call.simulated)return {status:"accepted",provider_sid:`SIM-VOICE-${claim.id}`,reason:"Isolated conference intent; no actual human answer or media"};
  if(!enabled||b.call.ended_at||b.call.deleted_at)return {status:"blocked",reason:"Existing approved facility transport is not available; no new call was placed"};
  const openCalling=b.config.enabled && b.config.state==="ready" && b.config.media_origin?.startsWith("https://") && claim.recipient===b.call.recipient;
  if(b.call.account_sid!==claim.account_sid || b.call.sender!==claim.sender || b.call.recipient!==claim.recipient ||
    (!openCalling && (!claim.approved_numbers?.includes(claim.recipient) || !claim.approval)))
    return {status:"blocked",reason:"Voice call did not match the approved dispatch binding"};
  if(b.call.method==="browser") {
    if(!b.call.staff_sid || !b.call.staff_joined)return {status:"unknown",reason:"Browser leg was not verified; no customer redial"};
    await enqueue(isolated,b,"recipient","recipient");
    await drainVoiceEffects(isolated,b.call.location_id);
    return {status:"accepted",provider_sid:b.call.staff_sid,reason:"Verified staff browser leg; customer status tracked separately"};
  }
  try {
    const transport=await voiceTransport(b,isolated);
    const result=await transport(`${accountPath(b)}/Calls.json`,"POST",new URLSearchParams({
      To:b.call.staff_handset,From:b.call.sender,Url:voiceURL(b,"media",{leg:"staff"}),
      Method:"POST",StatusCallback:voiceURL(b,"events",{kind:"status",leg:"staff"}),StatusCallbackMethod:"POST",
      StatusCallbackEvent:"initiated ringing answered completed",Timeout:"25",
    }));
    if(!/^CA[0-9a-f]{32}$/i.test(result.sid))throw new VoiceProviderError("unknown");
    await voiceInternal(isolated,"bind_leg",b.call.id,{leg:"staff",sid:result.sid});
    return {status:"accepted",provider_sid:result.sid,reason:"Staff leg requested; customer has not yet been dialed"};
  } catch(error) {
    const rejected=error instanceof VoiceProviderError&&error.phase==="failed";
    return {status:rejected?"failed":"unknown",reason:rejected?
      `Voice dispatch rejected${error.status?` (HTTP ${error.status}${error.code?`, code ${error.code}`:""})`:" by account or callback validation"}. No automatic redial.`:
      "Voice dispatch outcome requires provider evidence; no automatic redial"};
  }
}
async function stopSTT(b:VoiceBinding,transport:VoiceTransport) {
  const results=await Promise.allSettled(b.effects.filter(e=>e.kind.startsWith("stt_")&&["succeeded","unknown","dispatched"].includes(e.phase)).map(async effect => {
    const leg=effect.kind.slice(4) as typeof humanLegs[number],sid=humanSid(b,leg);
    if(!sid)return;
    try { await transport(`${accountPath(b)}/Calls/${sid}/Transcriptions/${sttName(b,leg,effect.epoch)}.json`,"POST",new URLSearchParams({Status:"stopped"})); }
    catch(error) { if(!(error instanceof VoiceProviderError&&error.status===404))throw error; }
  }));
  if(results.some(result=>result.status==="rejected"))throw new VoiceProviderError("unknown");
}
/** Idempotent stop/mute requests do not dial, create tools, or drop humans. */
async function syncMedia(isolated:boolean,b:VoiceBinding,transport:VoiceTransport) {
  const active=!b.call.ended_at&&!b.call.deleted_at&&Date.parse(b.call.expires_at)>Date.now()&&b.call.listening&&!b.call.paused&&
    b.call.mode!=="off"&&Date.parse(b.call.presence_until)>Date.now()&&processingAllowed(b)&&b.config.enabled;
  const stops:Promise<unknown>[]=[];
  if(b.call.agent_sid) {
    if(b.call.conference_sid)stops.push(transport(`${accountPath(b)}/Conferences/${b.call.conference_sid}/Participants/${b.call.agent_sid}.json`,"POST",new URLSearchParams({Muted:"true"})));
    // Replacing only the AI leg interrupts Say. Humans remain in the conference.
    if(!active&&b.call.conference_sid)stops.push((async()=>{
      await transport(`${accountPath(b)}/Conferences/${b.call.conference_sid}/Participants/${b.call.agent_sid}.json`,"DELETE");
      await voiceInternal(isolated,"agent_removed",b.call.id,{sid:b.call.agent_sid,media_sid:b.call.agent_media_sid});
    })());
    else if(b.call.agent_media_sid)stops.push(transport(`${accountPath(b)}/Calls/${b.call.agent_media_sid}.json`,"POST",new URLSearchParams({Twiml:idleAgentTwiML(b)})));
  }
  else if(b.call.agent_media_sid)stops.push((async()=>{
    try {await transport(`${accountPath(b)}/Calls/${b.call.agent_media_sid}.json`,"POST",new URLSearchParams({Status:"completed"}));}
    catch(error){if(!(error instanceof VoiceProviderError&&error.status===404))throw error;}
    await voiceInternal(isolated,"agent_removed",b.call.id,{media_sid:b.call.agent_media_sid});
  })());
  stops.push(stopSTT(active?{...b,effects:b.effects.filter(e=>e.epoch!==b.call.epoch)}:b,transport));
  const recording=!!b.call.consent?.recording&&!b.call.ended_at&&!b.call.deleted_at&&Date.parse(b.call.expires_at)>Date.now()&&processingAllowed(b)&&b.config.recording_approved;
  for(const r of b.recordings.filter(r=>r.status==="processing"&&(!recording||r.epoch!==b.call.epoch))) {
    const sid=humanSid(b,r.speaker);if(sid)stops.push((async()=>{
      try {
        const result=await transport(`${accountPath(b)}/Calls/${sid}/Recordings/${r.sid}.json`,"POST",new URLSearchParams({Status:"stopped"}));
        if(!["stopped","processing","completed","absent","deleted"].includes(result.status))throw new VoiceProviderError("unknown");
      } catch(error){if(!(error instanceof VoiceProviderError&&error.status===404))throw error;}
      await voiceInternal(isolated,"record_stopped",b.call.id,{recording_id:r.id});
    })());
  }
  const results=await Promise.allSettled(stops);
  if(results.some(result=>result.status==="rejected"&&!(result.reason instanceof VoiceProviderError&&result.reason.status===404)))throw new VoiceProviderError("unknown");
  if(active) {
    for(const leg of humanLegs)if(humanSid(b,leg))await enqueue(isolated,b,`stt_${leg}`,`stt:${leg}:${b.call.epoch}`,{leg});
    if(!b.call.agent_sid&&b.call.mode==="speak"&&b.call.conference_sid&&b.call.consent?.speaking)await enqueue(isolated,b,"agent",`agent:${b.call.epoch}`);
  }
  if(recording)for(const leg of humanLegs)if(humanSid(b,leg))await enqueue(isolated,b,`record_${leg}`,`record:${leg}:${b.call.epoch}`,{leg});
}
export async function runVoiceEffect(isolated:boolean,id:string) {
  const effect=await voiceInternal(isolated,"effect_claim",id);
  if(!effect)return;
  let b=await voiceBinding(isolated,effect.call_id);
  if(!b)return;
  if(b.call.simulated) {await finish(isolated,id,"failed");return;} // No fabricated media/provider proof.
  try {
    const transport=await voiceTransport(b,isolated),path=accountPath(b);let result:any={};
    if(effect.kind==="sync")await syncMedia(isolated,b,transport);
    else if(effect.kind==="recipient") {
      result=await transport(`${path}/Calls.json`,"POST",new URLSearchParams({
        To:b.call.recipient,From:b.call.sender,Url:voiceURL(b,"media",{leg:"customer"}),Method:"POST",
        StatusCallback:voiceURL(b,"events",{kind:"status",leg:"customer"}),StatusCallbackMethod:"POST",
        StatusCallbackEvent:"initiated ringing answered completed",Timeout:"25",
      }));
    } else if(effect.kind.startsWith("stt_")) {
      if(!processingAllowed(b)||!b.call.listening||Date.parse(b.call.presence_until)<=Date.now()||effect.epoch!==b.call.epoch)throw new VoiceProviderError("failed");
      const leg=effect.payload.leg as typeof humanLegs[number],sid=humanSid(b,leg);if(!sid)throw new VoiceProviderError("failed");
      result=await transport(`${path}/Calls/${sid}/Transcriptions.json`,"POST",new URLSearchParams({
        Name:sttName(b,leg,b.call.epoch),Track:"inbound_track",InboundTrackLabel:leg,
        StatusCallbackUrl:voiceURL(b,"events",{kind:"transcript",leg,epoch:String(b.call.epoch)}),
        StatusCallbackMethod:"POST",PartialResults:"true",LanguageCode:"en-US",TranscriptionEngine:"deepgram",SpeechModel:"nova-3",
        EnableAutomaticPunctuation:"true",
      }));
    } else if(effect.kind==="agent") {
      if(!processingAllowed(b)||!b.call.conference_sid||b.call.mode!=="speak"||Date.parse(b.call.presence_until)<=Date.now())throw new VoiceProviderError("failed");
      result=await transport(`${path}/Conferences/${b.call.conference_sid}/Participants.json`,"POST",new URLSearchParams({
        To:`app:${b.config.application_sid}?voice_call=${b.call.id}&voice_leg=agent&epoch=${b.call.epoch}&voice_effect=${effect.id}&voice_permit=${await agentInvitePermit(b,isolated,effect.id)}`,
        From:b.call.sender,Label:`agent-${b.call.epoch}`,Muted:"true",EndConferenceOnExit:"false",
        StatusCallback:voiceURL(b,"events",{kind:"status",leg:"agent"}),StatusCallbackMethod:"POST",
      }));
      result.sid=result.call_sid;
    } else if(effect.kind==="speak") {
      if(!processingAllowed(b)||!b.call.agent_sid||!b.call.agent_media_sid||!b.call.conference_sid||b.call.speech_silenced||b.call.paused||
        b.call.mode!=="speak"||effect.epoch!==b.call.epoch||effect.payload.output_version!==b.call.output_version)throw new VoiceProviderError("failed");
      // Fetch-time epoch/output checks prevent a delayed update replaying stale speech.
      await transport(`${path}/Calls/${b.call.agent_media_sid}.json`,"POST",new URLSearchParams({
        Url:voiceURL(b,"media",{leg:"agent",epoch:String(b.call.epoch),speech:effect.id}),Method:"POST",
      }));
      b=(await voiceBinding(isolated,b.call.id))!;
      if(b.call.speech_silenced||b.call.paused||b.call.mode!=="speak"||effect.payload.output_version!==b.call.output_version)throw new VoiceProviderError("failed");
      await transport(`${path}/Conferences/${b.call.conference_sid}/Participants/${b.call.agent_sid}.json`,"POST",new URLSearchParams({Muted:"false"}));
      // Remain dispatched until the signed post-Say completion callback.
      return;
    } else if(effect.kind.startsWith("record_")) {
      if(!processingAllowed(b)||!b.call.consent?.recording||!b.config.recording_approved||b.call.ended_at)throw new VoiceProviderError("failed");
      const leg=effect.payload.leg as typeof humanLegs[number],sid=humanSid(b,leg);if(!sid)throw new VoiceProviderError("failed");
      result=await transport(`${path}/Calls/${sid}/Recordings.json`,"POST",new URLSearchParams({
        RecordingTrack:"inbound",RecordingChannels:"mono",RecordingStatusCallback:voiceURL(b,"events",{kind:"recording",leg,epoch:String(effect.epoch)}),
        RecordingStatusCallbackMethod:"POST",RecordingStatusCallbackEvent:"in-progress completed absent",
      }));
    } else if(effect.kind==="stop_media") {
      const leg=effect.payload.leg as typeof humanLegs[number],sid=humanSid(b,leg);
      if(!sid||!humanLegs.includes(leg))throw new VoiceProviderError("failed");
      if(effect.payload.type==="recording"&&/^RE[0-9a-f]{32}$/i.test(effect.payload.sid))
        await transport(`${path}/Calls/${sid}/Recordings/${effect.payload.sid}.json`,"POST",new URLSearchParams({Status:"stopped"}));
      else if(effect.payload.type==="stt"&&Number.isSafeInteger(effect.payload.epoch))
        await transport(`${path}/Calls/${sid}/Transcriptions/${sttName(b,leg,effect.payload.epoch)}.json`,"POST",new URLSearchParams({Status:"stopped"}));
      else throw new VoiceProviderError("failed");
    } else if(effect.kind==="stop_agent") {
      if(!/^CA[0-9a-f]{32}$/i.test(effect.payload.sid)||!b.call.conference_sid)throw new VoiceProviderError("failed");
      await transport(`${path}/Conferences/${b.call.conference_sid}/Participants/${effect.payload.sid}.json`,"DELETE");
      await voiceInternal(isolated,"agent_removed",b.call.id,{sid:effect.payload.sid});
    } else if(effect.kind==="delete_recording") {
      if(!/^RE[0-9a-f]{32}$/i.test(effect.payload.sid))throw new VoiceProviderError("failed");
      try{await transport(`${path}/Recordings/${effect.payload.sid}.json`,"DELETE");}
      catch(error){if(!(error instanceof VoiceProviderError&&error.status===404))throw error;}
    } else if(effect.kind==="delete_transcript") {
      // Webhook-only Batch has no persisted provider transcript destination.
      // There is no documented v3 transcript DELETE; do not invent one.
    } else if(effect.kind==="batch"||effect.kind==="batch_config") {
      const {submitBatch}=await import("./voice-transcripts");
      result=await submitBatch(isolated,b,effect,transport);
    } else throw new VoiceProviderError("failed");
    if(["recipient","agent"].includes(effect.kind)&&!/^CA[0-9a-f]{32}$/i.test(result.sid))throw new VoiceProviderError("unknown");
    if(effect.kind.startsWith("record_")&&!/^RE[0-9a-f]{32}$/i.test(result.sid||""))throw new VoiceProviderError("unknown");
    if(effect.kind.startsWith("stt_")&&!/^GT[0-9a-f]{32}$/i.test(result.sid||""))throw new VoiceProviderError("unknown");
    await finish(isolated,id,"succeeded",result.sid||result.id);
    // A start can finish after removal/withdrawal. Stop the exact late resource.
    const current=await voiceBinding(isolated,b.call.id);
    if(current&&(current.call.epoch!==effect.epoch||current.call.deleted_at||current.call.ended_at)&&
      /^(stt_|record_)/.test(effect.kind))await enqueue(isolated,current,"stop_media",`stop-media:${effect.id}`,{
        type:effect.kind.startsWith("stt_")?"stt":"recording",leg:effect.payload.leg,epoch:effect.epoch,sid:result.sid,
      });
  } catch(error) {await finish(isolated,id,error instanceof VoiceProviderError?error.phase:"unknown");}
}
export async function drainVoiceEffects(isolated:boolean,location:string) {
  const listing=await voiceInternal(isolated,"list",location);
  for(const id of listing.effects)await runVoiceEffect(isolated,id);
}
export async function drainCallEffects(isolated:boolean,call:string) {
  for(let pass=0;pass<2;pass++) {
    const b=await voiceBinding(isolated,call);if(!b)return;
    const pending=b.effects.filter(e=>e.phase==="pending").sort((a,b)=>Number(b.kind==="sync")-Number(a.kind==="sync"));
    for(const e of pending.slice(0,10))await runVoiceEffect(isolated,e.id);
  }
}
export async function hangupVoice(isolated:boolean,b:VoiceBinding) {
  const transport=await voiceTransport(b,isolated);
  for(const sid of [b.call.customer_sid,b.call.staff_sid])if(sid) {
    const actual=await transport(`${accountPath(b)}/Calls/${sid}.json`);
    if(actual.sid!==sid||actual.account_sid!==b.call.account_sid)throw new VoiceProviderError("failed");
    await transport(`${accountPath(b)}/Calls/${sid}.json`,"POST",new URLSearchParams({Status:"completed"}));
  }
  return "Hang-up requested. Waiting for signed provider confirmation.";
}
