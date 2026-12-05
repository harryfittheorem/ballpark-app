import { processingAllowed } from "./voice-media";
import { voiceInternal, type VoiceBinding } from "./voice-store";
import { voiceURL, VoiceProviderError, type VoiceTransport } from "./voice-twilio";
import { connectionCredential } from "./connections";
import { CallingError } from "./calling";

export async function submitBatch(isolated:boolean,b:VoiceBinding,effect:any,transport:VoiceTransport) {
  if(!processingAllowed(b)||!b.config.speech_approved||!b.call.consent?.post_transcript||b.call.deleted_at||
    !Number.isFinite(Date.parse(b.call.delete_after))||Date.parse(b.call.delete_after)<=Date.now())
    throw new VoiceProviderError("failed");
  const recording=b.recordings.find(r=>r.id===effect.payload.recording_id&&r.sid===effect.payload.sid&&r.status==="ready");
  if(!recording)throw new VoiceProviderError("failed");
  if(effect.kind==="batch_config") {
    const configuration=await transport("/v2/Configurations/Transcription","POST",{
      unique_name:`crm_voice_${recording.id.replaceAll("-","")}`,description:"Staff-approved single-channel call transcript",
      configuration:{configurationType:"Transcription",transcriptionEngine:"deepgram",speechModel:"nova-3",language:"en-US",
        transcriptionStatusCallback:{url:voiceURL(b,"batch",{recording_id:recording.id}),method:"POST"},
        participantDefaults:[{audioChannelIndex:1,type:recording.speaker==="staff"?"HUMAN_AGENT":"CUSTOMER"}]},
      // Intentionally no conversationConfigurationId or transcript storage destination.
    });
    if(!/^voice_transcriptionconfiguration_[a-z0-9]+$/i.test(configuration.id))throw new VoiceProviderError("unknown");
    await voiceInternal(isolated,"enqueue",b.call.id,{kind:"batch",key:`batch:${recording.id}`,
      payload:{recording_id:recording.id,sid:recording.sid,configuration_id:configuration.id}});
    return configuration;
  }
  if(!/^voice_transcriptionconfiguration_[a-z0-9]+$/i.test(effect.payload.configuration_id))throw new VoiceProviderError("failed");
  const result=await transport("/v3/Transcriptions","POST",{
    transcriptionConfigurationId:effect.payload.configuration_id,inputSource:"SOURCE_ID",sourceId:recording.sid,
    participants:[{audioChannelIndex:1,type:recording.speaker==="staff"?"HUMAN_AGENT":"CUSTOMER"}],
  });
  const id=result.transcription?.id||result.id;
  if(!/^voice_transcription_[a-z0-9]+$/i.test(id||""))throw new VoiceProviderError("unknown");
  return {id};
}

/** No provider URL, auth header, audio file, or redirect is exposed to a browser. */
export async function recordingResponse(b:VoiceBinding,isolated:boolean,recordingId:string,range:string|null,request:typeof fetch=fetch) {
  const recording=b.recordings.find(r=>r.id===recordingId&&r.status==="ready");
  const deadline=Date.parse(b.call.delete_after);
  if(!recording||b.call.deleted_at||b.call.simulated||!Number.isFinite(deadline)||deadline<=Date.now())throw new CallingError("This recording is not available.",404,"not_found");
  await voiceInternal(isolated,"audit_playback",b.call.id,{recording_id:recording.id});
  const credential=await connectionCredential(b.call.location_id,b.call.tenant_id,isolated,true);
  if(credential.account!==b.call.account_sid)throw new CallingError("Recording account is not available.",409);
  let url=new URL(`https://api.twilio.com/2010-04-01/Accounts/${credential.account}/Recordings/${recording.sid}.wav`);
  const headers:Record<string,string>={Authorization:`Basic ${Buffer.from(`${credential.account}:${credential.token}`).toString("base64")}`};
  if(range&&/^bytes=\d{0,10}-\d{0,10}$/.test(range))headers.Range=range;
  for(let redirect=0;redirect<4;redirect++) {
    if(deadline<=Date.now())throw new CallingError("This recording is not available.",404,"not_found");
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    let response:Response;
    try {response=await request(url,{headers,redirect:"manual",signal:controller.signal});}
    finally {clearTimeout(timer);} // Limit headers, not a long recording's playback.
    if([301,302,303,307,308].includes(response.status)) {
      const next=new URL(response.headers.get("location")||"",url);
      const permitted=next.protocol==="https:"&&!next.username&&!next.password&&(
        /(^|\.)twilio(?:cdn)?\.com$/i.test(next.hostname)||
        (/twilio/i.test(next.hostname)&&/\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/i.test(next.hostname)));
      if(!permitted)break;
      if(next.origin!==url.origin)delete headers.Authorization;
      await response.body?.cancel();url=next;continue;
    }
    if(!response.ok||!response.body)break;
    if(deadline<=Date.now()){await response.body.cancel();throw new CallingError("This recording is not available.",404,"not_found");}
    const out=new Headers({"Content-Type":"audio/wav","Cache-Control":"private, no-store, max-age=0",
      "X-Content-Type-Options":"nosniff","Content-Disposition":`inline; filename="${recording.speaker}-${recording.id}.wav"`});
    for(const name of ["content-length","content-range","accept-ranges"])if(response.headers.has(name))out.set(name,response.headers.get(name)!);
    return new Response(response.body,{status:response.status===206?206:200,headers:out});
  }
  throw new CallingError("Recording playback could not be loaded. Refresh or reconnect the facility account.",503,"playback_unavailable");
}
