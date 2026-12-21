import type { VoiceBinding } from "./voice-store";
import { CallingError } from "./calling";
import { connectionCredential } from "./connections";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { openCredential } from "./credentialVault";
import { voiceInternal } from "./voice-store";
import type { BrowserCallCredential } from "./voice-types";

export type ProviderPhase = "failed" | "unknown";
export class VoiceProviderError extends Error {
  constructor(public phase: ProviderPhase, public status?: number,public code?:number) { super("Voice provider operation unavailable"); }
}
export type VoiceTransport = (path: string, method?: "GET" | "POST" | "DELETE", body?: URLSearchParams | object) => Promise<any>;
export async function voiceTransport(binding: VoiceBinding, isolated: boolean, request: typeof fetch = fetch): Promise<VoiceTransport> {
  if (binding.call.simulated) throw new CallingError("This isolated connection cannot make a real audio request.", 409, "simulated");
  const credentials = await connectionCredential(binding.call.location_id, binding.call.tenant_id, isolated, true);
  if (credentials.account !== binding.call.account_sid || !/^AC[0-9a-f]{32}$/i.test(credentials.account)) throw new VoiceProviderError("failed");
  return async (path, method = "GET", body) => {
    // Paths are constructed in this module/call adapter, never from model output.
    const voice = path.startsWith("/v2/") || path.startsWith("/v3/");
    if (!/^\/(?:2010-04-01\/Accounts\/AC[0-9a-f]{32}\/|v[23]\/)[A-Za-z0-9_./?=&%-]+$/i.test(path) || path.includes(".."))
      throw new VoiceProviderError("failed");
    if (!voice && !path.startsWith(`/2010-04-01/Accounts/${credentials.account}/`)) throw new VoiceProviderError("failed");
    const json = body && !(body instanceof URLSearchParams);
    const form=body instanceof URLSearchParams?new URLSearchParams(body):null;
    // REST array parameters use repeated keys, unlike space-separated TwiML attributes.
    if(form)for(const key of ["StatusCallbackEvent","RecordingStatusCallbackEvent","ConferenceStatusCallbackEvent"]) {
      const values=form.getAll(key).flatMap(value=>value.trim().split(/\s+/).filter(Boolean));
      if(values.length){form.delete(key);for(const value of values)form.append(key,value);}
    }
    try {
      const response = await request(`https://${voice ? "voice" : "api"}.twilio.com${path}`, {
        method, signal: AbortSignal.timeout(12000), redirect: "error",
        headers: { Authorization: `Basic ${Buffer.from(`${credentials.account}:${credentials.token}`).toString("base64")}`,
          ...(body ? { "Content-Type": json ? "application/json" : "application/x-www-form-urlencoded" } : {}) },
        ...(body ? { body: json ? JSON.stringify(body) : String(form) } : {}),
      });
      if (method === "DELETE" && response.status === 404) return {};
      if (!response.ok) {
        let code:number|undefined;
        if(response.status>=400&&response.status<500)try{const data=await response.json();if(Number.isSafeInteger(data?.code)&&data.code>=0&&data.code<=999999)code=data.code;}catch{/* Never retain provider message/body. */}
        throw new VoiceProviderError(response.status >= 400 && response.status < 500 && ![408,409,429].includes(response.status) ? "failed" : "unknown", response.status,code);
      }
      if (response.status === 204) return {};
      const data = await response.json();
      if (data && typeof data === "object") return data;
      throw new VoiceProviderError("unknown");
    } catch (error) { if (error instanceof VoiceProviderError) throw error; throw new VoiceProviderError("unknown"); }
  };
}
export function voiceBase(binding: VoiceBinding) {
  const url = new URL(binding.callback_url);
  if (url.protocol !== "https:" || !["/", "/api/crm/provider", "/api/crm/calls/media"].includes(url.pathname) || url.username || url.password) throw new VoiceProviderError("failed");
  return url;
}
export function voiceURL(binding: VoiceBinding, path: "media" | "events" | "batch", params: Record<string, string> = {}) {
  const base = voiceBase(binding), url = new URL(`/api/crm/calls/${path}`, base.origin);
  if (base.searchParams.get("preview") === "1") url.searchParams.set("preview", "1");
  url.searchParams.set("call_id", binding.call.id);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}
export const accountPath = (binding: VoiceBinding) => `/2010-04-01/Accounts/${binding.call.account_sid}`;
export const xml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[char]!));
export async function agentInvitePermit(b:VoiceBinding,isolated:boolean,effect:string) {
  const credential=await connectionCredential(b.call.location_id,b.call.tenant_id,isolated,true);
  if(credential.account!==b.call.account_sid)throw new VoiceProviderError("failed");
  return createHmac("sha256",credential.token).update(`agent:${b.call.id}:${b.call.epoch}:${effect}`).digest("hex");
}
export function conferenceTwiML(binding: VoiceBinding, leg: "staff" | "customer") {
  const callback = voiceURL(binding, "events", { kind: "conference" });
  return `<Response><Dial><Conference participantLabel="${leg}" beep="false" startConferenceOnEnter="true" endConferenceOnExit="true" statusCallback="${xml(callback)}" statusCallbackMethod="POST" statusCallbackEvent="start end join leave">crm-call-${binding.call.id}</Conference></Dial></Response>`;
}
export function idleAgentTwiML(binding: VoiceBinding) {
  return `<Response><Pause length="60"/><Redirect method="POST">${xml(voiceURL(binding, "media", { leg: "agent", epoch: String(binding.call.epoch) }))}</Redirect></Response>`;
}
export function aiSpeechTwiML(binding: VoiceBinding, text: string, effectId: string) {
  // Always identify the AI; never a raw tool response or unreviewed model output.
  return `<Response><Say language="en-US">${xml(`I'm the AI assistant helping our staff. ${text}`)}</Say><Redirect method="POST">${xml(voiceURL(binding,"media",{leg:"agent",epoch:String(binding.call.epoch),completed:effectId}))}</Redirect></Response>`;
}
export async function browserCredential(binding: VoiceBinding, isolated: boolean): Promise<BrowserCallCredential> {
  if (!binding.config.enabled || binding.config.state !== "ready" || binding.call.method !== "browser" ||
    binding.call.staff_sid || binding.call.ended_at) throw new CallingError("The browser call may already be connected. Refresh status rather than redialing.", 409, "reconcile");
  const secret = JSON.parse(await openCredential(binding.config.encrypted_credentials,
    `crm:voice:${binding.call.tenant_id}:${binding.call.location_id}`, isolated)) as { secret: string };
  const nonce = randomBytes(24).toString("base64url"), now = Math.floor(Date.now()/1000);
  const expiry = await voiceInternal(isolated,"browser_permit",binding.call.id,{hash:createHash("sha256").update(nonce).digest("hex")});
  const header = Buffer.from(JSON.stringify({typ:"JWT",alg:"HS256",cty:"twilio-fpa;v=1"})).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    jti:`${binding.config.key_sid}-${now}-${randomBytes(8).toString("hex")}`,
    iss:binding.config.key_sid,sub:binding.call.account_sid,iat:now,nbf:now-5,exp:now+90,
    grants:{identity:`crm_${binding.call.actor_id.replaceAll("-","")}_${binding.call.id.replaceAll("-","")}`,
      voice:{outgoing:{application_sid:binding.config.application_sid},incoming:{allow:false}}},
  })).toString("base64url");
  const unsigned = `${header}.${payload}`;
  return {token:`${unsigned}.${createHmac("sha256",secret.secret).update(unsigned).digest("base64url")}`,
    permit:nonce,call_id:binding.call.id,expires_at:expiry.expires_at};
}
