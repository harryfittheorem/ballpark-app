const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), ts = require("typescript");
require.extensions[".ts"] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file);
const { contactWorkspaceHandlers } = require("../lib/crm/contact-workspace-http.ts");
const L = "20000000-0000-0000-0000-000000000001", T = "70000000-0000-0000-0000-000000000001";
const cid = `thread:${T}`;
function setup(options = {}) {
  const calls = [];
  const api = contactWorkspaceHandlers(async () => ({
    preview: false, userId: T, tenantId: L, role: "coach", locations: options.denied ? [] : [{ id: L }],
    client: { rpc: async (name, args) => {
      calls.push({ name, args });
      if (options.error) return { error: options.error };
      if (name === "crm_workspace_contact_id") return { data: cid };
      if (name === "crm_workspace_activity") return { data: { items: [], next_cursor: null } };
      return { data: { contact: { id: cid, version: 8 }, threads: [], version: 1 } };
    } },
  }));
  return { ...api, calls };
}
function req(query = "", command) {
  return new Request(`https://portal.example.test/api/crm/contact-workspace?location_id=${L}${query}`, command ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ location_id: L, command }),
  } : {});
}
test("Inbox resolves only the exact persisted thread within caller grants", async () => {
  const api = setup(), response = await api.GET(req(`&thread_id=${T}`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(api.calls[0], { name: "crm_workspace_contact_id", args: { p_location: L, p_thread: T } });
  assert.equal(api.calls[1].args.p_contact, cid);
});
test("Recipient saves forward revision, explicit acknowledgement and server validation", async () => {
  const api = setup(), command = { kind: "profile_save", contact_id: cid, version: 7,
    data: { name: "Correction", phone: "+15005550999", email: "crm@example.test", timezone: "America/Chicago" },
    acknowledge_destination_change: true };
  assert.equal((await api.POST(req("", command))).status, 200);
  assert.deepEqual(api.calls[0], { name: "crm_workspace_execute", args: { p_location: L, p_command: command } });
  assert.ok(!api.calls.some(c => /auth|stripe|send|merge/.test(c.name)));
});
test("Activity forwards bounded cursor and date/type/actor filters without broad workspace reads", async () => {
  const api = setup();
  assert.equal((await api.GET(req(`&contact_id=${cid}&type=note&date_from=2026-12-01&date_to=2026-12-07&actor=${T}&cursor=opaque`))).status, 200);
  assert.deepEqual(api.calls[1], { name: "crm_workspace_activity", args: { p_location: L, p_contact: cid,
    p_filters: { type: "note", date_from: "2026-12-01", date_to: "2026-12-07", actor: T, cursor: "opaque" } } });
  assert.ok(!api.calls.some(c => /snapshot/.test(c.name)));
});
test("Location denial and invented contact identifiers never invoke data functions", async () => {
  const api = setup({ denied: true });
  assert.equal((await api.GET(req(`&contact_id=${cid}`))).status, 403);
  assert.deepEqual(api.calls, []);
  const valid = setup();
  assert.equal((await valid.GET(req("&contact_id=phone:+15005550101"))).status, 409);
  assert.deepEqual(valid.calls, []);
});
test("Invalid filters and unsupported actions fail before any mutation", async () => {
  const api = setup(), command = { kind: "profile_save", contact_id: cid };
  assert.equal((await api.POST(req("&date_from=not-a-date", command))).status, 409);
  assert.equal((await api.POST(req("", { ...command, kind: "send" }))).status, 409);
  assert.deepEqual(api.calls, []);
});
test("Missing release and concurrent updates stay explicit instead of falling back to staging", async () => {
  for (const error of [{ code: "PGRST202", message: "missing" }, { code: "P0001", message: "Contact changed; draft kept" }]) {
    const api = setup({ error }), response = await api.GET(req(`&contact_id=${cid}`));
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.match(body.error, /separately approved|Contact changed/);
    if (/Contact changed/.test(body.error)) assert.equal(body.code, "version_conflict");
    assert.equal(api.calls.length, 1);
  }
});
test("Duplicate phone/email and validation errors return distinct error codes instead of version_conflict", async () => {
  const dupApi = setup({ error: { code: "P0001", message: "Shared or duplicate recipient: correct the destination" } });
  const dupRes = await dupApi.POST(req("", { kind: "profile_save", contact_id: cid, version: 1, data: {} }));
  assert.equal(dupRes.status, 409);
  const dupBody = await dupRes.json();
  assert.equal(dupBody.code, "duplicate_recipient");

  const valApi = setup({ error: { code: "P0001", message: "Valid name, CRM email, E.164 phone and IANA timezone required" } });
  const valRes = await valApi.POST(req("", { kind: "profile_save", contact_id: cid, version: 1, data: {} }));
  assert.equal(valRes.status, 409);
  const valBody = await valRes.json();
  assert.equal(valBody.code, "validation_error");
});
