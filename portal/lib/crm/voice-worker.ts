import { voiceRPC,voiceInternal } from "./voice-store";
import { drainVoiceEffects } from "./voice-media";
import { CallingError } from "./calling";
export async function drainVoice(isolated:boolean,location:string) {
  try {
    await voiceRPC(isolated,"crm_voice_housekeeping",{p_location:location});
    await drainVoiceEffects(isolated,location);
    const listing=await voiceInternal(isolated,"list",location);
    if(listing.jobs.length)await (await import("./voice-agent")).drainVoiceJobs(isolated,location,listing.jobs);
  } catch(error) {
    if(error instanceof CallingError&&error.code==="release_required")return;
    // Optional agent failure never aborts or retries a human call dispatch.
    console.error("[crm-call] optional processing unavailable");
  }
}
