import type { CRMContext } from "./http";
import type { CRMCommand } from "./types";
import type { CallingSnapshot } from "./calling-types";
import { CallingError, type CallTarget } from "./calling";
import { assertUUID, literal, localExecute, localSQL } from "./local";
import type { TwilioCredentials } from "./twilioAccount";

async function callRPC(ctx: CRMContext, name: "crm_contact_call_status" | "crm_contact_call_start" | "crm_contact_call_target",
  args: Record<string, unknown>) {
  const location = assertUUID(String(args.p_location));
  if (!ctx.locations.some(item => item.id === location)) throw new CallingError("Location not authorized.", 403, "permission_denied");
  if (ctx.preview) {
    const expression = name === "crm_contact_call_status"
      ? `crm_contact_call_status('${location}',${args.p_thread ? `'${assertUUID(String(args.p_thread))}'` : "NULL"})`
      : name === "crm_contact_call_start"
        ? `crm_contact_call_start('${location}','${assertUUID(String(args.p_thread))}',${literal(args.p_key)}#>>'{}',${Number(args.p_revision)})`
        : `crm_contact_call_target('${location}','${assertUUID(String(args.p_call))}')`;
    try { return await localSQL(`SELECT ${expression};`, ctx); } catch (error) { throw classify(error); }
  }
  if (!ctx.client) throw new CallingError("Staff sign-in required.", 403, "permission_denied");
  const { data, error } = await ctx.client.rpc(name, args);
  if (error) throw classify(error);
  return data;
}
export function classifyCallingError(error: unknown) {
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : "";
  // Fixed public messages only; psql exceptions can include query/row content.
  if (/does not exist|Could not find|PGRST202/.test(message))
    return new CallingError("Contact calling is not available in this workspace yet. Its release setup has not been applied.", 503, "release_required");
  if (/not authorized|sign-in|operator/.test(message))
    return new CallingError("Calling is not enabled for your staff account at this location.", 403, "permission_denied");
  if (/active or uncertain|already pending/.test(message))
    return new CallingError("A call is already pending, active or uncertain. Check its status before dialing again.", 409, "reconcile");
  if (/key.*match|reused/.test(message))
    return new CallingError("The pending call request changed. Check its status before dialing again.", 409, "reconcile");
  if (/Conversation changed/.test(message))
    return new CallingError("This contact changed. Refresh and review before calling.", 409, "contact_changed");
  if (/unattempted|pending messages/.test(message))
    return new CallingError("This call may already be dialing. Refresh its status before another action.", 409, "reconcile");
  if (/callback phone|staff_handset|handset/i.test(message))
    return new CallingError("Add a callback phone on your staff profile before calling from your phone.", 409, "callback_phone_required");
  if (/blocked.*DND|\bDND\b|blocked for this contact/i.test(message))
    return new CallingError("Calling is blocked for this contact (DND).", 409, "contact_dnd");
  if (/valid destination phone/i.test(message))
    return new CallingError("A valid destination phone number is required for this contact.", 409, "invalid_phone");
  if (/paused/i.test(message))
    return new CallingError("Calling is paused for this location.", 409, "location_paused");
  if (/not connected/i.test(message))
    return new CallingError("Calling is not connected for this location.", 409, "location_not_connected");
  if (/calling service|unavailable/i.test(message))
    return new CallingError("The calling service is unavailable right now. Try refreshing shortly.", 503, "service_unavailable");
  if (/not approved/i.test(message))
    return new CallingError("This recipient is not approved for the current calling connection.", 409, "recipient_not_approved");
  if (/permission|blocked/i.test(message))
    return new CallingError("Calling is not ready for this contact. Refresh the contact and check location calling settings.", 409);
  return new CallingError("The call request could not be confirmed. Refresh status before dialing again.", 503, "reconcile");
}
const classify = classifyCallingError;
export const readCalling = (ctx: CRMContext, location: string, thread: string | null): Promise<CallingSnapshot> =>
  callRPC(ctx, "crm_contact_call_status", { p_location: location, p_thread: thread });
export const startContactCall = (ctx: CRMContext, location: string, thread: string, key: string, revision: number): Promise<CallingSnapshot> =>
  callRPC(ctx, "crm_contact_call_start", { p_location: location, p_thread: thread, p_key: key, p_revision: revision });
export const callTarget = (ctx: CRMContext, location: string, call: string): Promise<CallTarget> =>
  callRPC(ctx, "crm_contact_call_target", { p_location: location, p_call: call });
export async function callCommand(ctx: CRMContext, location: string, command: CRMCommand) {
  if (ctx.preview) {
    try { return await localExecute(location, command, ctx); } catch (error) { throw classify(error); }
  }
  if (!ctx.client) throw new CallingError("Staff sign-in required.", 403, "permission_denied");
  const { data, error } = await ctx.client.rpc("crm_execute", { p_location: location, p_command: command });
  if (error) throw classify(error);
  return data;
}
/** Completing an exact existing call is replay-safe; this path never creates a call. */
async function currentCredential(location: string, tenant: string, isolated: boolean, receiveOnly: boolean) {
  const { connectionCredential } = await import("./connections");
  return connectionCredential(location, tenant, isolated, receiveOnly);
}
export async function hangupContactCall(ctx: CRMContext, location: string, target: CallTarget, request: typeof fetch = fetch,
  credentialFor: (location: string, tenant: string, isolated: boolean, receiveOnly: boolean) => Promise<TwilioCredentials> = currentCredential) {
  if (target.simulated) throw new CallingError("This connection placed no real phone call. There is no handset call to hang up.");
  if (!/^AC[a-f0-9]{32}$/i.test(target.account) || !/^CA[a-f0-9]{32}$/i.test(target.staff_sid || "") ||
      (target.recipient_sid && !/^CA[a-f0-9]{32}$/i.test(target.recipient_sid)))
    throw new CallingError("The provider call identity is not confirmed. End the call on your phone and refresh status.", 409, "reconcile");
  let credential: TwilioCredentials;
  try { credential = await credentialFor(location, ctx.tenantId, ctx.preview, true); }
  catch { throw new CallingError("Call controls cannot reach this location's connection. End the call on your phone and refresh status.", 503); }
  if (credential.account !== target.account) throw new CallingError("The location connection changed. End the original call on your phone.", 409, "reconcile");
  const base = `https://api.twilio.com/2010-04-01/Accounts/${target.account}/Calls/`;
  const headers = { Authorization: "Basic " + Buffer.from(`${credential.account}:${credential.token}`).toString("base64") };
  const legs = [
    ...(target.recipient_sid ? [{ sid: target.recipient_sid, to: target.recipient, child: true }] : []),
    { sid: target.staff_sid!, to: target.staff_handset, child: false },
  ];
  try {
    // Read every leg before changing either; a stale or wrong claim never
    // terminates an unrelated call, even on the same facility account.
    const verified: { sid: string; done: boolean }[] = [];
    for (const leg of legs) {
      const response = await request(`${base}${leg.sid}.json`, { headers, redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      const actual = await response.json();
      if (actual.sid !== leg.sid || actual.account_sid !== target.account || actual.from !== target.sender ||
          actual.to !== leg.to || (leg.child && actual.parent_call_sid !== target.staff_sid)) throw new Error();
      verified.push({ sid: leg.sid, done: ["completed", "canceled", "busy", "failed", "no-answer"].includes(actual.status) });
    }
    for (const leg of verified.filter(item => !item.done)) {
      const response = await request(`${base}${leg.sid}.json`, { method: "POST", headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ Status: "completed" }), redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
    }
    return "Hang-up requested. Waiting for confirmed call status; do not redial yet.";
  } catch { throw new CallingError("Hang-up could not be confirmed. End the call on your phone, then refresh status. No new call was placed.", 503, "reconcile"); }
}
