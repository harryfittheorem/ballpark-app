import type { CRMContext } from "./http";
import type { CallingSnapshot } from "./calling-types";
import { CallingError } from "./calling";
import { voiceRPC, voiceBinding } from "./voice-store";
import { browserCredential } from "./voice-twilio";
import { processingAllowed, hangupVoice } from "./voice-media";
import { readCalling, startContactCall } from "./callingStore";

export async function readVoiceCalling(ctx:CRMContext,location:string,thread:string|null):Promise<CallingSnapshot> {
  let state:CallingSnapshot;
  try {state=await voiceRPC(ctx,"crm_voice_snapshot",{p_location:location,p_thread:thread});}
  catch(error) {if(error instanceof CallingError&&error.code==="release_required")return readCalling(ctx,location,thread);throw error;}
  if(state.voice&&(process.env.CRM_CALL_PROCESSING_SCOPE!=="approved-staff-only"||
    !state.voice.setup.real_context_approved||(state.voice as unknown as {test_eligible:boolean}).test_eligible===false)) {
    for(const key of ["listen","speak","recording","transcription"] as const)state.voice.capabilities[key]={
      ready:false,reason:"Audio processing needs facility approval and an explicitly reviewed staff test contact. Ordinary calling remains usable."};
    state.agent=state.voice.capabilities.listen;
  }
  return state;
}
export async function startVoiceCalling(ctx:CRMContext,location:string,thread:string,key:string,revision:number,options:Record<string,unknown>) {
  let state=await readVoiceCalling(ctx,location,thread);
  if(!state.voice?.setup.enabled) {
    if(options.method!=="phone"||options.mode!=="off"||options.request_recording||options.request_transcript)
      throw new CallingError("Enable the approved voice setup before choosing this option. Ordinary My phone calls remain available.",409,"agent_unavailable");
    return {calling:await startContactCall(ctx,location,thread,key,revision)};
  }
  const method=options.method,mode=options.mode;
  if(!["phone","browser"].includes(String(method))||!["off","listen","speak"].includes(String(mode)))throw new CallingError("Choose valid call options.",400);
  if(mode!=="off"&&!state.voice.capabilities[mode as "listen"|"speak"].ready)
    throw new CallingError(state.voice.capabilities[mode as "listen"|"speak"].reason||"Assistance is unavailable.",409,"agent_unavailable");
  state=await voiceRPC(ctx,"crm_voice_start",{p_location:location,p_thread:thread,p_key:key,p_revision:revision,p_options:options});
  if(method==="phone") {
    try { await (await import("./pilot")).drainPilotLocation(ctx.preview, location); }
    catch { /* The call stays queued for the location worker. */ }
    state=await readVoiceCalling(ctx, location, thread);
  }
  const call=state.calls.find(c=>c.operation_key===key&&c.actor_id===ctx.userId&&c.thread_id===thread);
  if(!call)throw new CallingError("Call intent could not be reconciled. Refresh; do not dial again.",503,"reconcile");
  const binding=await voiceBinding(ctx.preview,call.id);
  if(binding&&mode!=="off"&&!processingAllowed(binding)) {
    // No media/model starts here. The bound session remains an ordinary call
    // awaiting staff disclosure rather than silently processing real context.
    throw new CallingError("This contact is not an approved staff audio test. Refresh the existing call; do not dial again.",409,"reconcile");
  }
  return {calling:state,...(method==="browser"&&binding?{browser:await browserCredential(binding,ctx.preview)}:{})};
}
export async function hangupVoiceCalling(ctx:CRMContext,location:string,call:string) {
  const session=await voiceRPC(ctx,"crm_voice_session",{p_call:call});
  if(session.location_id!==location)throw new CallingError("Call control not authorized.",403);
  const binding=await voiceBinding(ctx.preview,call);if(!binding)return null;
  return hangupVoice(ctx.preview,binding);
}
