import { createHash, timingSafeEqual } from "node:crypto";
import { assertUUID, literal, localSQL, previewReady } from "./local";
import { connectionCredential } from "./connections";
import { localSigner, signatureValid } from "./provider";
import { voiceBinding, voiceInternal, voiceRPC, type VoiceBinding } from "./voice-store";
import { aiSpeechTwiML, conferenceTwiML, idleAgentTwiML, voiceBase, agentInvitePermit } from "./voice-twilio";
import { processingAllowed } from "./voice-media";
import { resolveTwilioLocation } from "./twilio-location";
const xmlReply=(body:string)=>new Response(body,{headers:{"Content-Type":"text/xml","Cache-Control":"no-store"}});
const noContent=()=>new Response(null,{status:204});
const deny=()=>new Response("Provider event not authorized",{status:403});
const hangup=()=>xmlReply("<Response><Hangup/></Response>");

async function signed(request:Request,b:VoiceBinding,isolated:boolean,raw:string,json=false) {
  if(isolated&&!previewReady())return false;
  const incoming=new URL(request.url),base=voiceBase(b);
  const canonical=new URL(incoming.pathname+incoming.search,base.origin).toString();
  const secret=b.call.simulated&&isolated?await localSigner():
    (await connectionCredential(b.call.location_id,b.call.tenant_id,isolated,true)).token;
  const fields=json?new URLSearchParams():new URLSearchParams(raw);
  if(json) {
    const actual=Buffer.from(incoming.searchParams.get("bodySHA256")||"");
    const expected=Buffer.from(createHash("sha256").update(raw).digest("hex"));
    if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return false;
  }
  return signatureValid(canonical,fields,request.headers.get("x-twilio-signature")||"",secret);
}
/** Twilio callbacks are fast; model/booking work is handled by the existing worker. */
export async function voiceIngress(request:Request,kind:"media"|"events"|"batch") {
  try {
    const url=new URL(request.url),isolated=url.searchParams.get("preview")==="1";
    const raw=await request.text();if(raw.length>(kind==="batch"?512000:24000))return deny();
    const form=new URLSearchParams(kind==="batch"?"":raw);
    const callParam=url.searchParams.get("call_id")||form.get("call_id")||form.get("voice_call")||"";
    if(!callParam && kind==="media") return inboundSharedMedia(request, form, isolated);
    const callId=assertUUID(callParam);
    let b=await voiceBinding(isolated,callId);
    if(!b||!await signed(request,b,isolated,raw,kind==="batch"))return deny();
    if(kind==="batch") {
      const result=JSON.parse(raw),recording=assertUUID(url.searchParams.get("recording_id")||"");
      if(!b.recordings.some(r=>r.id===recording))return deny();
      await voiceRPC(isolated,"crm_voice_batch_result",{p_recording:recording,p_result:{
        id:result.id,account_sid:result.accountId,source_id:result.sourceId,status:result.status,
        sentences:Array.isArray(result.sentences)?result.sentences.slice(0,500).map((s:any)=>({
          text:typeof s.text==="string"?s.text.slice(0,4000):"",offset_ms:Number.isFinite(s.startTimeSeconds)?Math.max(0,Math.round(s.startTimeSeconds*1000)):null,
        })):[],
      }});
      return noContent();
    }
    if(kind==="events"&&url.searchParams.get("kind")==="recording"&&!url.searchParams.has("epoch"))return deny();
    const fields=Object.fromEntries(form),epoch=Number(url.searchParams.get("epoch")||form.get("epoch")||0);
    if(!Number.isSafeInteger(epoch)||epoch<0||fields.AccountSid!==b.call.account_sid)return deny();
    let leg=url.searchParams.get("leg")||form.get("voice_leg")||(b.call.method==="browser"&&kind==="media"?"staff":"");
    if(kind==="events"&&url.searchParams.get("kind")==="conference") {
      leg=fields.CallSid===b.call.staff_sid?"staff":fields.CallSid===b.call.customer_sid?"customer":fields.CallSid===b.call.agent_sid?"agent":"";
      if(!leg)return noContent(); // Conference-end lacks a human CallSid; never invent answer evidence.
    }
    if(!["staff","customer","agent"].includes(leg))return deny();
    if(kind==="media") {
      if(leg==="agent") {
        if(!processingAllowed(b)||b.call.mode!=="speak"||Date.parse(b.call.presence_until)<=Date.now()||b.call.paused||b.call.ended_at||b.call.deleted_at||epoch!==b.call.epoch)return hangup();
        if(fields.CallSid!==b.call.agent_media_sid) {
          const invitation=b.effects.find(e=>e.id===fields.voice_effect&&e.kind==="agent"&&e.epoch===epoch&&["dispatched","succeeded"].includes(e.phase));
          if(!invitation)return hangup();
          const expected=Buffer.from(await agentInvitePermit(b,isolated,invitation.id)),supplied=Buffer.from(fields.voice_permit||"");
          if(expected.length!==supplied.length||!timingSafeEqual(expected,supplied)||
            fields.ApplicationSid&&fields.ApplicationSid!==b.config.application_sid)return hangup();
          const entry=await voiceRPC(isolated,"crm_voice_event",{p_call:callId,p_leg:leg,p_kind:"entry",p_epoch:epoch,p_event:fields});
          if(!entry.allowed)return hangup();
          b=(await voiceBinding(isolated,callId))!;
        }
        const completed=url.searchParams.get("completed");
        if(completed) {
          const effect=b.effects.find(e=>e.id===completed&&e.kind==="speak"&&e.epoch===epoch&&e.phase==="dispatched");
          if(effect)await voiceInternal(isolated,"effect_finish",effect.id,{phase:"succeeded"});
          return xmlReply(idleAgentTwiML(b));
        }
        const speech=url.searchParams.get("speech"),effect=b.effects.find(e=>e.id===speech&&e.kind==="speak"&&e.phase==="dispatched"&&e.epoch===epoch);
        if(speech&&effect&&!b.call.speech_silenced&&effect.payload.output_version===b.call.output_version) {
          const started=await voiceInternal(isolated,"speech_started",callId,{effect_id:effect.id});
          if(started.allowed)return xmlReply(aiSpeechTwiML(b,String(effect.payload.text),effect.id));
        }
        return xmlReply(idleAgentTwiML(b));
      }
      if(leg==="staff"&&b.call.method==="browser"&&(!b.config.enabled||b.config.state!=="ready"))return hangup();
      const entry=await voiceRPC(isolated,"crm_voice_event",{p_call:callId,p_leg:leg,p_kind:"entry",p_epoch:epoch,p_event:fields});
      return entry.allowed?xmlReply(conferenceTwiML(b,leg as "staff"|"customer")):hangup();
    }
    const eventKind=url.searchParams.get("kind");
    if(!["status","conference","transcript","recording"].includes(eventKind||""))return deny();
    const sid=leg==="staff"?b.call.staff_sid:leg==="customer"?b.call.customer_sid:b.call.agent_sid;
    if(!sid&&eventKind==="status") {
      if(leg==="agent"&&epoch!==b.call.epoch)return noContent();
      const expectedTo=leg==="staff"?b.call.staff_handset:leg==="customer"?b.call.recipient:null;
      const allowedEffect=leg==="staff"?["attempting","finished"].includes(b.attempt?.phase||""):b.effects.some(e=>e.kind===(leg==="agent"?"agent":"recipient")&&["dispatched","unknown"].includes(e.phase));
      if(!allowedEffect||fields.From!==b.call.sender||(expectedTo&&fields.To!==expectedTo)||!/^CA[0-9a-f]{32}$/i.test(fields.CallSid||""))return deny();
      await voiceInternal(isolated,"bind_leg",callId,{leg,sid:fields.CallSid});
    }
    if(eventKind==="transcript") {
      const effect=b.effects.find(e=>e.kind===`stt_${leg}`&&e.epoch===epoch&&["dispatched","succeeded","unknown"].includes(e.phase));
      if(!effect||effect.provider_sid&&effect.provider_sid!==fields.TranscriptionSid)return deny();
      if(fields.TranscriptionEvent==="transcription-error") {
        await voiceRPC(isolated,"crm_voice_event",{p_call:callId,p_leg:leg,p_kind:"speech_error",p_epoch:epoch,p_event:fields});
        return noContent();
      }
      if(fields.TranscriptionEvent!=="transcription-content")return noContent();
      let data:any;try {data=JSON.parse(fields.TranscriptionData||"{}");}catch{return noContent();}
      fields.text=typeof data.transcript==="string"?data.transcript.slice(0,4000):"";
      // No customer/model-supplied role, binding, tool name or endpoint is trusted.
    }
    await voiceRPC(isolated,"crm_voice_event",{p_call:callId,p_leg:leg,p_kind:eventKind,p_epoch:epoch,p_event:fields});
    if(eventKind==="conference"&&leg==="staff"&&fields.StatusCallbackEvent==="participant-join"&&b.call.method==="browser") {
      try { await (await import("./pilot")).drainPilotLocation(isolated, b.call.location_id); }
      catch { /* Customer leg stays queued for the location worker. */ }
    }
    return noContent();
  } catch {return deny();}
}
/** Inbound calls hit the shared TwiML app without a call id. Match the dialed number, and do not guess when senders are shared. */
async function inboundSharedMedia(request:Request, form:URLSearchParams, isolated:boolean) {
  const account=form.get("AccountSid")||"", phone=form.get("To")||"", peer=form.get("From");
  if(!account || !phone) return deny();
  let location;
  try { location=await resolveTwilioLocation(account, phone, peer, isolated); }
  catch { return deny(); }
  // Shared sender with no single matching contact: hang up without attaching the call to the wrong location.
  if(!location) return xmlReply("<Response/>");
  try {
    const credential=await connectionCredential(location.location_id, location.tenant_id, isolated, true);
    if(credential.account!==account || !signatureValid(request.url, form, request.headers.get("x-twilio-signature")||"", credential.token)) return deny();
  } catch { return deny(); }
  try {
    const event=Object.fromEntries(form);
    if(isolated) await localSQL(`SELECT crm_pilot_inbound(${literal(account)}#>>'{}',${literal(event)});`);
    else {
      const { createServiceClient } = await import("../supabase/serviceClient");
      await createServiceClient().rpc("crm_pilot_inbound", { p_account: account, p_event: event });
    }
  } catch { /* Storage can reject an unsigned or unpatched inbound call; the handset still hangs up cleanly. */ }
  return xmlReply("<Response/>");
}
