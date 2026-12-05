import type { CRMContext } from "./http";
import type { CRMCommand } from "./types";
import { callDisplay, type CallingSnapshot } from "./calling-types";

export type CallTarget = {
  thread_id: string; account: string; sender: string; staff_handset: string; recipient: string;
  staff_sid: string | null; recipient_sid: string | null; simulated: boolean;
};
export type CallingDependencies = {
  context: (request: Request) => Promise<CRMContext>;
  read: (ctx: CRMContext, location: string, thread: string | null) => Promise<CallingSnapshot>;
  start: (ctx: CRMContext, location: string, thread: string, key: string, revision: number) => Promise<CallingSnapshot>;
  execute: (ctx: CRMContext, location: string, command: CRMCommand) => Promise<unknown>;
  target: (ctx: CRMContext, location: string, call: string) => Promise<CallTarget>;
  hangup: (ctx: CRMContext, location: string, target: CallTarget) => Promise<string>;
  origin: (request: Request) => string;
  limit?: (actor: string) => boolean;
  startVoice?: (ctx: CRMContext, location: string, thread: string, key: string, revision: number, options: Record<string, unknown>) => Promise<unknown>;
  hangupVoice?: (ctx: CRMContext, location: string, call: string) => Promise<string | null>;
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export class CallingError extends Error {
  constructor(message: string, public status = 409, public code = "calling_unavailable") { super(message); }
}
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function id(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new CallingError("Choose a valid contact conversation.", 400, "invalid_request");
  return value;
}
function commandIdentity(body: Record<string, unknown>) {
  if (typeof body.key !== "string" || !/^[A-Za-z0-9_.:-]{8,128}$/.test(body.key) ||
      !Number.isInteger(body.revision) || Number(body.revision) < 0)
    throw new CallingError("Refresh this contact before continuing.", 400, "invalid_request");
  return { key: body.key, revision: Number(body.revision) };
}
/** Fixed operations only: no transcript, model, business tool or arbitrary endpoint. */
export function callingHandlers(deps: CallingDependencies) {
  async function handle(request: Request, write: boolean) {
    try {
      const ctx = await deps.context(request);
      const url = new URL(request.url);
      const location = id(url.searchParams.get("location_id"));
      if (!ctx.locations.some(item => item.id === location)) throw new CallingError("Location not authorized.", 403, "permission_denied");
      if (write && request.headers.get("origin") && request.headers.get("origin") !== deps.origin(request))
        throw new CallingError("Request origin not authorized.", 403, "permission_denied");
      if (!write) {
        const thread = url.searchParams.get("thread_id");
        return reply({ calling: await deps.read(ctx, location, thread ? id(thread) : null) });
      }
      if (deps.limit && !deps.limit(ctx.userId)) throw new CallingError("Too many call requests. Refresh status before trying again.", 429, "rate_limited");
      if (!request.headers.get("content-type")?.includes("application/json")) throw new CallingError("JSON required.", 400, "invalid_request");
      const raw = await request.text();
      if (raw.length > 5000) throw new CallingError("Request too large.", 413, "invalid_request");
      let body: Record<string, unknown>;
      try {
        const value = JSON.parse(raw);
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
        body = value;
      } catch { throw new CallingError("Invalid call request.", 400, "invalid_request"); }
      const thread = id(body.thread_id);
      if (body.action === "start") {
        const identity = commandIdentity(body);
        if(deps.startVoice)return reply(await deps.startVoice(ctx,location,thread,identity.key,identity.revision,{
          method:body.method,mode:body.mode,request_recording:body.request_recording===true,request_transcript:body.request_transcript===true,
        }));
        if (body.mode !== "off") throw new CallingError("Live call assistance is not connected yet. Choose No agent for an ordinary call.", 409, "agent_unavailable");
        if (body.method !== "phone") throw new CallingError("Browser calling is not connected yet. Choose My phone when available.", 409, "browser_unavailable");
        return reply({ calling: await deps.start(ctx, location, thread, identity.key, identity.revision) });
      }
      const current = await deps.read(ctx, location, thread);
      if (body.action === "consent") {
        const identity = commandIdentity(body);
        const evidence = typeof body.evidence === "string" ? body.evidence.trim() : "";
        if (!evidence || evidence.length > 500) throw new CallingError("Describe the voice call permission you have confirmed.", 400, "invalid_request");
        await deps.execute(ctx, location, { kind: "consent", ...identity, thread_id: thread, channel: "voice", text: evidence });
        // Recording, AI and transcription consent are deliberately not implied.
        return reply({ calling: await deps.read(ctx, location, thread) });
      }
      if (body.action !== "cancel" && body.action !== "hangup") throw new CallingError("Unknown call action.", 400, "invalid_request");
      const call = current.calls.find(item => item.id === id(body.call_id) && item.thread_id === thread);
      if (!call?.can_control || call.actor_id !== ctx.userId) throw new CallingError("Call control not authorized.", 403, "permission_denied");
      if (body.action === "cancel") {
        const identity = commandIdentity(body);
        if (call.attempted_at || !["queued", "held", "blocked"].includes(call.status))
          throw new CallingError("This call may already be dialing. Refresh status; do not place another call.", 409, "reconcile");
        await deps.execute(ctx, location, { kind: "cancel_message", ...identity, thread_id: thread, message_id: call.id });
        return reply({ calling: await deps.read(ctx, location, thread) });
      }
      if (!callDisplay(call).active) return reply({ calling: current, notice: "The call has already ended." });
      if(deps.hangupVoice&&current.voice?.session?.id===call.id) {
        const notice=await deps.hangupVoice(ctx,location,call.id);
        if(notice)return reply({calling:await deps.read(ctx,location,thread),notice});
      }
      const target = await deps.target(ctx, location, call.id);
      if (target.thread_id !== thread) throw new CallingError("Call control not authorized.", 403, "permission_denied");
      const notice = await deps.hangup(ctx, location, target);
      return reply({ calling: await deps.read(ctx, location, thread), notice });
    } catch (error) {
      if (error instanceof CallingError) return reply({ error: error.message, code: error.code }, error.status);
      // No SQL, provider response bodies, phone numbers or secrets in errors.
      return reply({ error: "Call status or the request could not be confirmed. Refresh status before dialing again.", code: "reconcile" }, 503);
    }
  }
  return { GET: (request: Request) => handle(request, false), POST: (request: Request) => handle(request, true) };
}
