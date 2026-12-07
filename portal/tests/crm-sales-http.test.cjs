const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("../node_modules/typescript");
const path = require("node:path");
const L = "20000000-0000-0000-0000-000000000001";
function harness({ preview = false, failure, locations = [{ id: L }], data = { pipelines: [] } } = {}) {
  const calls = [];
  const client = { rpc: async (name, args) => { calls.push({ name, args }); return { data, error: failure }; } };
  const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../lib/crm/pipeline-http.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", output)(name => {
    assert.equal(name, "./local");
    return {
      assertUUID: value => { assert.match(value, /^[0-9a-f-]{36}$/); return value; },
      literal: value => `safe_json('${Buffer.from(JSON.stringify(value)).toString("hex")}')`,
      localSQL: async (query, ctx) => { calls.push({ query, ctx }); return data; },
    };
  }, module, module.exports);
  return { calls, handlers: module.exports.pipelineHandlers(async () => ({ preview, client, locations, userId: "staff" })) };
}
const request = (command, location = L) => new Request(`https://portal.test/api/crm/pipelines?location_id=${location}`, command ? {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ location_id: location, command }),
} : {});
test("pipeline GET uses the authenticated target and is not cached", async () => {
  const h = harness();
  const result = await h.handlers.GET(request());
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(h.calls, [{ name: "crm_sales_snapshot", args: { p_location: L } }]);
});
test("writes retain stable retry keys and exact IDs", async () => {
  const h = harness();
  const command = { kind: "opportunity_move", key: "stable", id: "deal", stage_id: "stage", version: 4 };
  assert.equal((await h.handlers.POST(request(command))).status, 200);
  assert.deepEqual(h.calls[0], { name: "crm_sales_execute", args: { p_location: L, p_command: command } });
});
test("no location grant means no RPC", async () => {
  const h = harness({ locations: [] });
  assert.equal((await h.handlers.GET(request())).status, 403);
  assert.equal(h.calls.length, 0);
});
test("shared missing schema fails explicitly without rehearsal fallback", async () => {
  const h = harness({ failure: { code: "PGRST202", message: "missing" } });
  const result = await h.handlers.GET(request());
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /separately approved database setup/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].name, "crm_sales_snapshot");
});
test("preview uses encoded commands on the isolated caller context", async () => {
  const h = harness({ preview: true });
  const command = { kind: "pipeline_save", key: "retry", name: "'; DROP TABLE secrets; --", position: 0 };
  assert.equal((await h.handlers.POST(request(command))).status, 200);
  assert.equal(h.calls[0].ctx.userId, "staff");
  assert.doesNotMatch(h.calls[0].query, /DROP TABLE/);
  assert.match(h.calls[0].query, /crm_sales_execute/);
});
test("missing key and oversized commands never reach storage", async () => {
  const h = harness();
  assert.equal((await h.handlers.POST(request({ kind: "opportunity_save" }))).status, 409);
  assert.equal((await h.handlers.POST(request({ kind: "opportunity_save", key: "a", name: "x".repeat(16001) }))).status, 413);
  assert.equal(h.calls.length, 0);
});
