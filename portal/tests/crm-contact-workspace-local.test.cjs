// Opt-in real-handler tests against the private socket. No remote client or credentials.
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), ts = require("typescript");
require.extensions[".ts"] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const { contactWorkspaceHandlers } = require("../lib/crm/contact-workspace-http.ts");
const { localSQL, rehearsalBase } = require("../lib/crm/local.ts");
const path = require("node:path");
const L = "20000000-0000-0000-0000-000000000001", T = "70000000-0000-0000-0000-000000000001";
const manager = { preview: true, userId: "90000000-0000-0000-0000-000000000010", role: "coach",
  tenantId: "10000000-0000-0000-0000-000000000001", locations: [{ id: L }] };
const enabled = process.env.CRM_REHEARSAL_PROFILE === "staging";
test("Private exact-thread GET serializes text IDs as JSON and matches direct contact GET", { skip: !enabled }, async () => {
  assert.equal(path.resolve(await localSQL("SELECT to_jsonb(current_setting('data_directory'));")), path.join(rehearsalBase, "data"));
  const api = contactWorkspaceHandlers(async () => manager);
  const response = await api.GET(new Request(`https://private.test/api/crm/contact-workspace?preview=1&location_id=${L}&thread_id=${T}`));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(body.workspace.contact.id.startsWith("thread:") || body.workspace.contact.id.startsWith("family:"));
  const direct = await api.GET(new Request(`https://private.test/api/crm/contact-workspace?preview=1&location_id=${L}&contact_id=${encodeURIComponent(body.workspace.contact.id)}`));
  assert.equal(direct.status, 200);
  assert.deepEqual((await direct.json()).workspace.contact, body.workspace.contact);
});
test("Private corporate sessions cannot read through the exact-thread navigation path", { skip: !enabled }, async () => {
  const api = contactWorkspaceHandlers(async () => ({ ...manager, userId: "90000000-0000-0000-0000-000000000013" }));
  const response = await api.GET(new Request(`https://private.test/api/crm/contact-workspace?preview=1&location_id=${L}&thread_id=${T}`));
  assert.notEqual(response.status, 200);
  assert.ok(!(await response.json()).workspace);
});
