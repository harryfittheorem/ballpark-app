import { voiceRPC, type VoiceBinding } from "./voice-store";
import { accountPath, voiceTransport, VoiceProviderError } from "./voice-twilio";
import { CallingError } from "./calling";
/** Read exact known resources only. Never search by phone/time, create a call,
 * retry an uncertain booking, or infer recipient answer from the staff leg. */
export async function reconcileVoice(isolated:boolean,b:VoiceBinding) {
  if(b.call.simulated)throw new CallingError("This call has no real provider audio to reconcile.",409,"simulated");
  const transport=await voiceTransport(b,isolated);
  let found=false;
  for(const [leg,sid] of [["staff",b.call.staff_sid],["customer",b.call.customer_sid]] as const) {
    if(!sid)continue;
    const actual=await transport(`${accountPath(b)}/Calls/${sid}.json`);
    if(actual.sid!==sid||actual.account_sid!==b.call.account_sid)throw new CallingError("Provider identity could not be verified.",409,"reconcile");
    await voiceRPC(isolated,"crm_voice_event",{p_call:b.call.id,p_leg:leg,p_kind:"status",p_epoch:b.call.epoch,
      p_event:{AccountSid:actual.account_sid,CallSid:sid,CallStatus:actual.status,CallDuration:actual.duration,source:"authorized_provider_read"}});
    found=true;
  }
  for(const recording of b.recordings.filter(r=>["processing","stopped"].includes(r.status))) {
    let actual;
    try {actual=await transport(`${accountPath(b)}/Recordings/${recording.sid}.json`);}
    catch(error){if(error instanceof VoiceProviderError&&error.status===404)continue;throw error;}
    const sid=recording.speaker==="staff"?b.call.staff_sid:b.call.customer_sid;
    if(actual.sid!==recording.sid||actual.account_sid!==b.call.account_sid||actual.call_sid!==sid)
      throw new CallingError("Recording identity could not be verified.",409,"reconcile");
    await voiceRPC(isolated,"crm_voice_event",{p_call:b.call.id,p_leg:recording.speaker,p_kind:"recording",p_epoch:recording.epoch,
      p_event:{AccountSid:actual.account_sid,CallSid:sid,RecordingSid:actual.sid,RecordingStatus:actual.status,RecordingDuration:actual.duration}});
  }
  if(!found)throw new CallingError("There is no exact provider call ID yet. Check the staff handset/provider log; do not redial while the outcome is uncertain.",409,"reconcile");
}
