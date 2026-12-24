/** Off never creates an agent audio subscription, tool job or model session. */
export type CallAgentMode = "off" | "listen" | "speak";
export type CallMethod = "phone" | "browser";
export type CallLegEvidence = { status: string; at: string; duration_seconds: number | null };
export type ContactCall = {
  id: string; thread_id: string; operation_key: string; contact_name: string; phone: string; actor_id: string;
  status: string; reason: string | null; created_at: string; attempted_at: string | null;
  simulated: boolean; can_control: boolean;
  staff: CallLegEvidence | null; recipient: CallLegEvidence | null;
};
export type CallReadiness = { ready: boolean; reason: string | null };
export type CallingSnapshot = {
  actor_id: string; location_id: string; caller: string;
  thread: { id: string; name: string; phone: string; revision: number; voice_consent: boolean } | null;
  methods: Record<CallMethod, CallReadiness>;
  agent: CallReadiness;
  calls: ContactCall[];
  voice?: {
    capabilities: import("./voice-types").VoiceCapabilities;
    setup: import("./voice-types").VoiceSetup;
    session: import("./voice-types").VoiceSession | null;
  };
};
const terminal = new Set(["completed", "busy", "no-answer", "failed", "canceled"]);
/** Polls and contact reads can arrive out of order; never erase final evidence. */
export function mergeCallEvidence(prior:ContactCall|undefined,incoming:ContactCall):ContactCall {
  if(!prior)return incoming;
  const leg=(old:CallLegEvidence|null,next:CallLegEvidence|null)=>{
    if(!old)return next;if(!next)return old;
    const rank=(status:string)=>terminal.has(status)?100:status==="in-progress"?4:status==="ringing"?3:status==="queued"?2:1;
    return rank(old.status)>rank(next.status)?old:next;
  };
  const final=new Set(["failed","busy","no-answer","suppressed"]);
  const stale=final.has(prior.status)&&!final.has(incoming.status)&&incoming.status!=="completed";
  return {...incoming,...(stale?{status:prior.status,reason:prior.reason,attempted_at:prior.attempted_at}:{}),
    staff:leg(prior.staff,incoming.staff),recipient:leg(prior.recipient,incoming.recipient)};
}
/** Terminal evidence wins over late ringing. Never infer customer answer from staff. */
export function callDisplay(call: ContactCall): { label: string; active: boolean; uncertain: boolean } {
  if (call.status === "suppressed") return { label: "Cancelled before dialing", active: false, uncertain: false };
  if (call.staff && terminal.has(call.staff.status))
    return { label: call.staff.status === "completed" ? "Call ended" : `Staff phone: ${call.staff.status}`, active: false, uncertain: false };
  if (call.attempted_at && (call.status === "completed" || call.reason?.startsWith("Explicit staff disposition")))
    return { label: "Staff outcome saved · phone status not yet confirmed", active: true, uncertain: true };
  if (["completed", "busy", "no-answer", "failed"].includes(call.status))
    return { label: call.status === "completed" ? "Completed · staff reported" : call.status === "no-answer" ? "No answer" : call.status === "busy" ? "Busy" : "Call failed", active: false, uncertain: false };
  if (call.recipient && terminal.has(call.recipient.status))
    return { label: `Customer ${call.recipient.status} · waiting for staff line to end`, active: true, uncertain: false };
  if (call.status === "unknown") return { label: "Call outcome unknown", active: true, uncertain: true };
  if (call.recipient?.status === "in-progress") return { label: "Customer line answered", active: true, uncertain: false };
  if (call.recipient?.status === "ringing") return { label: "Customer ringing", active: true, uncertain: false };
  if (call.recipient) return { label: "Connecting customer", active: true, uncertain: false };
  if (call.staff?.status === "in-progress") return { label: "Staff phone answered · customer not yet answered", active: true, uncertain: false };
  if (call.staff?.status === "ringing") return { label: "Your phone is ringing", active: true, uncertain: false };
  // Never dialed (for example the location's calling is not connected): nothing is ringing and nothing is
  // uncertain, so this is a finished result for the call history, not a live call that pins a panel or blocks work.
  if (["held", "blocked"].includes(call.status) && !call.attempted_at)
    return { label: "Not dialed", active: false, uncertain: false };
  if (["held", "blocked"].includes(call.status)) return { label: "Call needs attention · not dialing", active: true, uncertain: false };
  if (!call.attempted_at) return { label: "Waiting to dial", active: true, uncertain: false };
  return { label: "Connecting your phone · customer answer not confirmed", active: true, uncertain: false };
}
/**
 * Plain words for the call history: why a call ended the way it did. The stored
 * reason wins; otherwise a short explanation for the status. Live calls need none.
 */
export function callExplanation(call: ContactCall): string {
  if (call.reason) return call.reason;
  const shown = callDisplay(call);
  if (call.status === "unknown") return "The phone provider has not confirmed what happened to this call. Check the contact's phone log before calling again.";
  if (shown.active) return "";
  if (call.status === "held" || call.status === "blocked") return "The call was not placed. Check that calling is connected for this location.";
  if (call.status === "suppressed") return "The call was stopped before dialing.";
  if (call.status === "failed") return "The call could not be connected. Check that calling is connected for this location and that both phone numbers are correct.";
  if (call.status === "busy") return "The line was busy.";
  if (call.status === "no-answer") return "Nobody picked up.";
  return "";
}
