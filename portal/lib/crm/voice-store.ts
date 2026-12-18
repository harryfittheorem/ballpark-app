import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";
import { CallingError } from "./calling";

const functions = {
  crm_voice_snapshot: { p_location: "uuid", p_thread: "uuid" },
  crm_voice_session: { p_call: "uuid" },
  crm_voice_touch: { p_call: "uuid", p_epoch: "integer" },
  crm_voice_start: { p_location: "uuid", p_thread: "uuid", p_key: "text", p_revision: "integer", p_options: "jsonb" },
  crm_voice_command: { p_call: "uuid", p_key: "uuid", p_epoch: "integer", p_action: "text", p_payload: "jsonb" },
  crm_voice_confirm: { p_call: "uuid", p_epoch: "integer", p_proposal: "uuid", p_hash: "text", p_version: "integer" },
  crm_voice_tool: { p_call: "uuid", p_epoch: "integer", p_name: "text", p_args: "jsonb" },
  crm_voice_internal: { p_operation: "text", p_id: "uuid", p_data: "jsonb" },
  crm_voice_event: { p_call: "uuid", p_leg: "text", p_kind: "text", p_epoch: "integer", p_event: "jsonb" },
  crm_voice_worker_tool: { p_job: "uuid", p_name: "text", p_args: "jsonb" },
  crm_voice_admin: { p_tenant: "uuid", p_actor: "uuid", p_role: "text", p_location: "uuid", p_action: "text", p_data: "jsonb" },
  crm_voice_housekeeping: { p_location: "uuid" },
  crm_voice_batch_result: { p_recording: "uuid", p_result: "jsonb" },
} as const;
type FunctionName = keyof typeof functions;
export function voiceError(error: unknown): CallingError {
  if (error instanceof CallingError) return error;
  const m = String((error as { message?: string })?.message || "");
  if (/does not exist|Could not find|PGRST202/.test(m)) return new CallingError("The calling release has not been applied to this location.", 503, "release_required");
  const explanations: [RegExp, string, number?][] = [
    [/not authorized|permission revoked|authority expired/i, "Your staff access to this call is no longer authorized.", 403],
    [/Both human/, "Wait until both people are connected, then confirm disclosure and consent."],
    [/ended or expired|no longer active/, "This call session ended or changed. Refresh before continuing."],
    [/consent|disclosure|policy version/i, "The current approved disclosure and separate consent are required."],
    [/Speech processing|Recording has not/, "This processing option has not been approved for this facility."],
    [/Speaking is not/, "Invite speaking and obtain consent before using public speech."],
    [/Review the exact/, "Review the current public response again before inviting speech."],
    [/Earlier speech/, "Silence the earlier pending speech before inviting another response."],
    [/changed|payload does not match|Operation key/, "The reviewed call state changed. Refresh and review again."],
    [/Provisioning outcome uncertain/, "Setup may have created provider resources. Reconcile those resources before trying again."],
    [/setup is not ready/, "Voice setup is not ready for this facility."],
    [/already completed|already has/, "This call already has a confirmed booking. Use the normal calendar for another appointment."],
    [/Choose an active|exact date|exact time/, "Choose a supported appointment type and an exact date and timezone."],
    [/No consented transcript/, "No consented transcript is available. Use the normal manual note or composer."],
    [/Browser call cannot/, "The browser call may already be connected. Refresh its status; do not redial."],
  ];
  const match = explanations.find(([pattern]) => pattern.test(m));
  return match ? new CallingError(match[1], match[2] || 409, "call_state_changed")
    : new CallingError("The call operation could not be confirmed. Refresh status; it will not be automatically repeated.", 503, "reconcile");
}
export async function voiceRPC(ctx: CRMContext | boolean, name: FunctionName, args: Record<string, unknown>): Promise<any> {
  const isolated = typeof ctx === "boolean" ? ctx : ctx.preview;
  try {
    if (isolated) {
      const expressions = Object.entries(functions[name]).map(([key, type]) => {
        const value = args[key];
        if (value === null || value === undefined) return `NULL::${type}`;
        if (type === "uuid") return `'${assertUUID(String(value))}'::uuid`;
        if (type === "integer") {
          if (!Number.isSafeInteger(value)) throw new Error("Invalid integer argument");
          return String(value);
        }
        return type === "jsonb" ? literal(value) : `(${literal(String(value))}#>>'{}')`;
      });
      return await localSQL(`SELECT public.${name}(${expressions.join(",")});`, typeof ctx === "boolean" ? undefined : ctx);
    }
    const client = typeof ctx === "boolean" ? (await import("../supabase/serviceClient")).createServiceClient() : ctx.client;
    if (!client) throw new CallingError("Staff sign-in required.", 403, "permission_denied");
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data;
  } catch (error) { throw voiceError(error); }
}
export async function voiceInternal(isolated: boolean, operation: string, id: string, data: unknown = {}) {
  const result=await voiceRPC(isolated,"crm_voice_internal",{p_operation:operation,p_id:id,p_data:data});
  if(result&&(operation==="binding"||operation==="from_attempt")) {
    const url=new URL("/api/crm/calls/media",result.callback_url);
    if(isolated)url.searchParams.set("preview","1");
    result.callback_url=url.toString();
  }
  return result;
}
export type VoiceBinding = {
  call: {
    id: string; tenant_id: string; actor_id: string; location_id: string; thread_id: string;
    method: "phone" | "browser"; requested_mode: "off" | "listen" | "speak"; mode: "off" | "listen" | "speak";
    account_sid: string; sender: string; staff_handset: string; recipient: string; epoch: number;
    staff_sid: string | null; customer_sid: string | null; agent_sid: string | null; conference_sid: string | null;
    agent_media_sid: string | null;
    staff_status: string | null; customer_status: string | null; staff_joined: boolean; customer_joined: boolean;
    listening: boolean; paused: boolean; speech_silenced: boolean; consent: Record<string, unknown> | null;
    output_version: number;
    presence_until: string;
    simulated: boolean; ended_at: string | null; deleted_at: string | null; expires_at: string; delete_after:string;
  };
  config: {
    enabled: boolean; state: string; application_sid: string; key_sid: string; encrypted_credentials: string;
    speech_approved: boolean; recording_approved: boolean; real_context_approved: boolean;
    policy_version: string; disclosure: string; retention_days: number; media_origin?: string | null;
  };
  attempt: { id: string; phase: string } | null;
  callback_url: string;
  processing_eligible: boolean;
  effects: { id: string; kind: string; key: string; epoch: number; phase: string; provider_sid: string | null; payload: Record<string, any> }[];
  recordings: { id: string; sid: string; epoch:number; speaker: "staff" | "customer"; status: string; transcription_id: string | null }[];
};
export const voiceBinding = (isolated: boolean, call: string): Promise<VoiceBinding | null> => voiceInternal(isolated, "binding", call);
