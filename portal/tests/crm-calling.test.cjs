const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), ts = require("typescript");
require.extensions[".ts"] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const { callingHandlers } = require("../lib/crm/calling.ts");
const { callDisplay,callExplanation,mergeCallEvidence } = require("../lib/crm/calling-types.ts");
const { hangupContactCall } = require("../lib/crm/callingStore.ts");
test("stale contact reads cannot turn a rejected call back into waiting or erase human terminal evidence",()=>{
 const failed=call({status:"failed",reason:"Voice dispatch rejected (HTTP 403, code 10005)."});
 const merged=mergeCallEvidence(failed,call({status:"queued",attempted_at:null}));
 assert.equal(callDisplay(merged).label,"Call failed");assert.equal(callDisplay(merged).active,false);
 const ended=call({staff:{status:"completed",at:"",duration_seconds:2}});
 assert.equal(mergeCallEvidence(ended,call({staff:{status:"ringing",at:"",duration_seconds:null}})).staff.status,"completed");
});
const L = "10000000-0000-0000-0000-000000000001", T = "20000000-0000-0000-0000-000000000001";
const C = "30000000-0000-0000-0000-000000000001", A = "40000000-0000-0000-0000-000000000001";
const call = changes => ({ id: C, operation_key: "stable-call-operation", thread_id: T, actor_id: A, status: "accepted",
  attempted_at: "2026-12-05T12:00:00Z", staff: null, recipient: null, can_control: true, ...changes });
const ctx = { userId: A, role: "admin", tenantId: L, locations: [{ id: L }], preview: true };
const snapshot = changes => ({ actor_id: A, location_id: L, calls: [call({})], thread: { id: T, revision: 1 }, ...changes });
function harness(changes = {}) {
  const effects = [];
  const deps = {
    context: async () => ctx, read: async (...args) => { effects.push(["read", ...args]); return snapshot({}); },
    start: async (...args) => { effects.push(["start", ...args]); return snapshot({}); },
    execute: async (...args) => { effects.push(["execute", ...args]); },
    target: async () => ({ thread_id: T }), hangup: async () => { effects.push(["hangup"]); return "Requested"; },
    origin: () => "https://portal.example", ...changes,
  };
  const handlers = callingHandlers(deps);
  const post = async body => handlers.POST(new Request(`https://portal.example/api/crm/calls?location_id=${L}`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://portal.example" }, body: JSON.stringify(body),
  }));
  return { post, handlers, effects };
}
const start = { action: "start", thread_id: T, revision: 1, key: "stable-call-operation", method: "phone", mode: "off" };
test("Off invokes only the existing durable human-call start", async () => {
  const h = harness(), response = await h.post(start);
  assert.equal(response.status, 200);
  assert.deepEqual(h.effects.map(e => e[0]), ["start"]);
  assert.deepEqual(h.effects[0].slice(2), [L, T, start.key, 1]);
});
test("unsupported agent modes and browser never silently dial as ordinary calls", async () => {
  for (const patch of [{ mode: "listen" }, { mode: "speak" }, { mode: "unrestricted" }, { method: "browser" }]) {
    const h = harness();
    assert.equal((await h.post({ ...start, ...patch })).status, 409);
    assert.equal(h.effects.length, 0);
  }
});
test("location access, request identity and origin are validated before dispatch", async () => {
  const denied = harness({ context: async () => ({ ...ctx, locations: [] }) });
  assert.equal((await denied.post(start)).status, 403);
  const h = harness();
  assert.equal((await h.post({ ...start, thread_id: "untrusted-name" })).status, 400);
  assert.equal((await h.post({ ...start, revision: -1 })).status, 400);
  assert.equal((await h.handlers.POST(new Request(`https://portal.example/api/crm/calls?location_id=${L}`, {
    method: "POST", headers: { Origin: "https://attacker.example", "Content-Type": "application/json" }, body: JSON.stringify(start),
  }))).status, 403);
  assert.equal(h.effects.length, 0);
});
test("voice permission is a separate existing command and never starts a call or grants AI/recording consent", async () => {
  const h = harness();
  assert.equal((await h.post({ action: "consent", thread_id: T, revision: 1, key: "voice-consent-key", evidence: "Staff confirmed voice permission." })).status, 200);
  const command = h.effects.find(e => e[0] === "execute")[3];
  assert.equal(command.kind, "consent"); assert.equal(command.channel, "voice");
  assert.equal(command.text, "Staff confirmed voice permission.");
  assert.equal(h.effects.some(e => e[0] === "start" || e[0] === "hangup"), false);
});
test("other staff and mismatched conversations cannot control a call", async () => {
  for (const item of [call({ actor_id: T }), call({ can_control: false }), call({ thread_id: C })]) {
    const h = harness({ read: async () => snapshot({ calls: [item] }) });
    assert.equal((await h.post({ action: "hangup", thread_id: T, call_id: C })).status, 403);
    assert.equal(h.effects.length, 0);
  }
});
test("attempted or uncertain calls cannot be cancelled as unattempted queue items", async () => {
  const h = harness();
  assert.equal((await h.post({ action: "cancel", thread_id: T, call_id: C, key: "cancel-call-key", revision: 1 })).status, 409);
  assert.equal(h.effects.some(e => e[0] === "execute"), false);
});
test("queue cancellation reuses existing authorized cancellation without another call", async () => {
  const h = harness({ read: async () => snapshot({ calls: [call({ attempted_at: null, status: "queued" })] }) });
  assert.equal((await h.post({ action: "cancel", thread_id: T, call_id: C, key: "cancel-call-key", revision: 1 })).status, 200);
  assert.equal(h.effects.find(e => e[0] === "execute")[3].kind, "cancel_message");
  assert.equal(h.effects.some(e => e[0] === "start"), false);
});
test("provider/model/SQL error bodies never become public errors or a success claim", async () => {
  const h = harness({ start: async () => { throw new Error("private-credential-and-row"); } });
  const response = await h.post(start), body = await response.json();
  assert.equal(response.status, 503); assert.equal(body.code, "reconcile");
  assert.doesNotMatch(JSON.stringify(body), /private-credential-and-row/);
});
test("staff answer is not customer answer; ending one leg does not permit another dial before staff ends", () => {
  assert.match(callDisplay(call({ staff: { status: "in-progress" } })).label, /customer not yet answered/);
  assert.match(callDisplay(call({ recipient: { status: "in-progress" } })).label, /Customer line answered/);
  assert.equal(callDisplay(call({ recipient: { status: "busy" } })).active, true);
  assert.equal(callDisplay(call({ staff: { status: "completed" } })).active, false);
  assert.equal(callDisplay(call({ status: "unknown" })).uncertain, true);
});
const account = "AC" + "a".repeat(32), staffSid = "CA" + "b".repeat(32), childSid = "CA" + "c".repeat(32);
const target = { thread_id: T, account, staff_sid: staffSid, recipient_sid: childSid,
  sender: "+15005550006", staff_handset: "+15005550115", recipient: "+15005550101", simulated: false };
const credential = async () => ({ account, token: "synthetic-unit-token" });
function provider({ wrongChild = false, failPost = false } = {}) {
  const requests = [];
  const request = async (url, options) => {
    requests.push({ url, method: options.method || "GET" });
    const sid = url.includes(childSid) ? childSid : staffSid;
    if (options.method === "POST") return Response.json({}, { status: failPost ? 500 : 200 });
    return Response.json({ sid, account_sid: account, from: target.sender,
      to: sid === childSid ? target.recipient : target.staff_handset,
      parent_call_sid: wrongChild ? "CA" + "d".repeat(32) : sid === childSid ? staffSid : null, status: "in-progress" });
  };
  return { request, requests };
}
test("hangup verifies exact account, numbers and child parent before completing existing legs only", async () => {
  const p = provider();
  const notice = await hangupContactCall(ctx, L, target, p.request, credential);
  assert.match(notice, /requested/);
  assert.deepEqual(p.requests.map(r => r.method), ["GET", "GET", "POST", "POST"]);
  assert.equal(p.requests.every(r => /\/Calls\/CA[a-f0-9]{32}\.json$/.test(r.url)), true);
  const mismatch = provider({ wrongChild: true });
  await assert.rejects(hangupContactCall(ctx, L, target, mismatch.request, credential), /not be confirmed/);
  assert.equal(mismatch.requests.some(r => r.method === "POST"), false);
});
test("uncertain hangup never redials or claims success; synthetic calls never contact the provider", async () => {
  const p = provider({ failPost: true });
  await assert.rejects(hangupContactCall(ctx, L, target, p.request, credential), /No new call was placed/);
  assert.equal(p.requests.every(r => r.method !== "POST" || r.url.includes(".json")), true);
  let network = 0;
  await assert.rejects(hangupContactCall(ctx, L, { ...target, simulated: true }, async () => { network++; }, credential), /no real phone call/);
  assert.equal(network, 0);
});
test("a call that was never dialed is a finished result, not a live call that pins the panel or blocks work", () => {
  for (const status of ["held", "blocked"]) {
    const shown = callDisplay(call({ status, attempted_at: null, reason: "Calling is not connected for this location" }));
    assert.equal(shown.active, false);
    assert.equal(shown.uncertain, false);
    assert.equal(shown.label, "Not dialed");
    assert.equal(callExplanation(call({ status, attempted_at: null, reason: "Calling is not connected for this location" })), "Calling is not connected for this location");
  }
  // Anything that may be ringing, or whose outcome is unknown, still counts as live and cannot be dismissed.
  assert.equal(callDisplay(call({ status: "held", attempted_at: "2026-12-24T10:00:00Z" })).active, true);
  assert.equal(callDisplay(call({ status: "unknown" })).active, true);
  assert.equal(callDisplay(call({ status: "unknown" })).uncertain, true);
  assert.equal(callDisplay(call({ status: "unknown" })).label, "Call outcome unknown");
});
test("the call history says why a call ended, in plain words, and the stored reason wins", () => {
  assert.match(callExplanation(call({ status: "failed", reason: null })), /could not be connected/);
  assert.equal(callExplanation(call({ status: "failed", reason: "Twilio: number not verified" })), "Twilio: number not verified");
  assert.match(callExplanation(call({ status: "held", attempted_at: null, reason: null })), /not placed/);
  assert.match(callExplanation(call({ status: "unknown", reason: null })), /not confirmed what happened/);
  assert.equal(callExplanation(call({ status: "busy", reason: null })), "The line was busy.");
  assert.equal(callExplanation(call({ status: "no-answer", reason: null })), "Nobody picked up.");
  assert.equal(callExplanation(call({ status: "queued", attempted_at: null, reason: null })), "", "a call still in progress needs no explanation");
});
