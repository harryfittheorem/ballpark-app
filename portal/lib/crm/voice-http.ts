import { crmContext } from "./context";
import { applicationOrigin } from "./connections";
import { CallingError } from "./calling";
import { assertUUID } from "./local";
import { voiceRPC, voiceBinding, voiceError } from "./voice-store";
import { browserCredential } from "./voice-twilio";
import { drainCallEffects, processingAllowed } from "./voice-media";
import { callTool } from "../assistant/tools";
import type { CallAssistantContext } from "../assistant/callTools";
import { checkRateLimit } from "../rateLimit";
import { recordingResponse } from "./voice-transcripts";

export const voiceReply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function voiceBody(request:Request) {
  if(request.headers.get("origin")&&request.headers.get("origin")!==applicationOrigin(request))throw new CallingError("Request origin not authorized.",403);
  if(!request.headers.get("content-type")?.includes("application/json"))throw new CallingError("JSON required.",400);
  const raw=await request.text();if(raw.length>7000)throw new CallingError("Request too large.",413);
  let data:any;try {data=JSON.parse(raw);}catch{throw new CallingError("Invalid request.",400);}
  if(!data||typeof data!=="object"||Array.isArray(data))throw new CallingError("Invalid request.",400);
  return data as Record<string,any>;
}
export async function voiceStaff(request:Request,location:string) {
  const ctx=await crmContext(request);assertUUID(location);
  if(!ctx.locations.some(l=>l.id===location))throw new CallingError("Location not authorized.",403);
  return ctx;
}
export async function voiceSessionHandler(request:Request,confirmOnly=false) {
  try {
    const url=new URL(request.url),write=request.method==="POST",body=write?await voiceBody(request):{};
    if(confirmOnly&&body.preview===true)url.searchParams.set("preview","1");
    const ctx=await voiceStaff(new Request(url,{headers:request.headers}),String(url.searchParams.get("location_id")||body.location_id||""));
    const location=String(url.searchParams.get("location_id")||body.location_id);
    const call=assertUUID(String(url.searchParams.get("call_id")||body.call_id||""));
    let session=await voiceRPC(ctx,"crm_voice_session",{p_call:call});
    if(session.location_id!==location||session.actor_id!==ctx.userId)throw new CallingError("Call not authorized.",403);
    if(!write)return voiceReply({session});
    if(!checkRateLimit(`crm-voice:${ctx.userId}`,40,60000).allowed)throw new CallingError("Too many call controls. Refresh status.",429);
    const key=assertUUID(String(body.key||"")),epoch=Number(body.epoch),action=confirmOnly?"confirm":String(body.action);
    if(!Number.isSafeInteger(epoch)||epoch<0)throw new CallingError("Refresh the call session.",400);
    if(action==="touch") {
      await voiceRPC(ctx,"crm_voice_touch",{p_call:call,p_epoch:epoch});
      return voiceReply({renewed:true});
    }
    if(action==="browser_token") {
      if(epoch!==session.epoch)throw new CallingError("Call changed. Refresh.",409);
      const binding=await voiceBinding(ctx.preview,call);if(!binding)throw new CallingError("Call unavailable.",404);
      return voiceReply({session,browser:await browserCredential(binding,ctx.preview)});
    }
    if(action==="reconcile") {
      const binding=await voiceBinding(ctx.preview,call);if(!binding)throw new CallingError("Call unavailable.",404);
      await (await import("./voice-reconcile")).reconcileVoice(ctx.preview,binding);
      return voiceReply({session:await voiceRPC(ctx,"crm_voice_session",{p_call:call})});
    }
    if(action==="confirm") {
      session=await voiceRPC(ctx,"crm_voice_confirm",{p_call:call,p_epoch:epoch,p_proposal:assertUUID(String(body.proposal_id)),
        p_hash:String(body.payload_hash||""),p_version:body.review_version});
      return voiceReply({session,success:session.proposals.some((p:any)=>p.id===body.proposal_id&&p.status==="confirmed")});
    }
    if(action==="availability"||action==="prepare_booking") {
      const bound:CallAssistantContext={kind:"supervised_call",callId:call,epoch,locationId:location,isolated:ctx.preview,
        run:(name,input)=>voiceRPC(ctx,"crm_voice_tool",{p_call:call,p_epoch:epoch,p_name:name,p_args:input})};
      const name=action==="prepare_booking"?"propose_call_booking":body.calendar_id?"get_call_availability":"get_call_booking_options";
      const result=await callTool(bound,name,name==="get_call_booking_options"?{}:{calendar_id:body.calendar_id,
        ...(action==="availability"?{date:body.date}:{starts_at:body.starts_at})});
      if(!result.ok)throw new CallingError(result.error,409,"tool_unavailable");
      return voiceReply({session:await voiceRPC(ctx,"crm_voice_session",{p_call:call}),availability:result.data,
        ...("proposal" in result?{proposal:result.proposal}:{})});
    }
    const allowed=["consent","mode","pause","resume","remove","silence","ask","speak","recap","delete"];
    if(!allowed.includes(action))throw new CallingError("Unknown call action.",400);
    if(["consent","mode","ask","speak","resume","recap"].includes(action)) {
      const binding=await voiceBinding(ctx.preview,call);
      // Recording-only consent still has its own approval, but no model is started.
      const needsProcessing=action!=="consent"||body.listening||body.speaking||body.recording||body.post_transcript;
      if(binding&&needsProcessing&&!processingAllowed(binding))throw new CallingError(
        "Real audio processing is restricted to explicitly approved staff test calls. Ordinary calling remains usable.",409,"processing_approval_required");
    }
    const {action:ignored,key:ignoredKey,epoch:ignoredEpoch,...payload}=body;
    session=await voiceRPC(ctx,"crm_voice_command",{p_call:call,p_key:key,p_epoch:epoch,p_action:action,p_payload:payload});
    if(["consent","mode","pause","resume","remove","silence","delete"].includes(action)) {
      await drainCallEffects(ctx.preview,call);
      session=await voiceRPC(ctx,"crm_voice_session",{p_call:call});
    }
    return voiceReply({session});
  } catch(error) {const e=voiceError(error);return voiceReply({error:e.message,code:e.code},e.status);}
}
export async function voiceRecordingHandler(request:Request) {
  try {
    const url=new URL(request.url),location=assertUUID(url.searchParams.get("location_id")||"");
    const ctx=await voiceStaff(request,location),call=assertUUID(url.searchParams.get("call_id")||"");
    const session=await voiceRPC(ctx,"crm_voice_session",{p_call:call});
    if(session.location_id!==location)throw new CallingError("Recording not authorized.",403);
    const binding=await voiceBinding(ctx.preview,call);if(!binding)throw new CallingError("Recording unavailable.",404);
    return await recordingResponse(binding,ctx.preview,assertUUID(url.searchParams.get("recording_id")||""),request.headers.get("range"));
  }catch(error){const e=voiceError(error);return voiceReply({error:e.message,code:e.code},e.status);}
}
