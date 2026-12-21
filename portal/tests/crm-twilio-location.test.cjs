const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, filename);
const { pickTwilioLocation } = require("../lib/crm/twilio-location.ts");

const row = (id, sender, connection = "rehearsal") => ({
  location_id: id, tenant_id: "tenant", account_sid: "ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  sender, credential_ref: "CRM_TWILIO_VAULT", connection, webhook_url: null,
});

test("a shared Twilio account resolves by the dialed phone number", () => {
  const plano = row("plano", "+18666424154");
  const frisco = row("frisco", "+18669880304");
  assert.equal(pickTwilioLocation([plano, frisco], "+18666424154", []).location_id, "plano");
  assert.equal(pickTwilioLocation([plano, frisco], "+18669880304", []).location_id, "frisco");
});

test("a shared sender uses the contact's existing location and does not guess", () => {
  const plano = row("plano", "+18666424154");
  const frisco = row("frisco", "+18666424154");
  assert.equal(pickTwilioLocation([plano, frisco], "+18666424154", ["frisco"]).location_id, "frisco");
  assert.equal(pickTwilioLocation([plano, frisco], "+18666424154", ["plano", "frisco"]), null);
  assert.equal(pickTwilioLocation([plano, frisco], "+18666424154", []), null);
});

test("one connected location on the account is the fallback when the phone is not stored yet", () => {
  const only = row("plano", "+18666424154");
  assert.equal(pickTwilioLocation([only, row("old", "+15550001111", "missing")], "+19999999999", []).location_id, "plano");
});

test("a disconnected binding still receives STOP for its own number", () => {
  const paused = row("plano", "+18666424154", "missing");
  assert.equal(pickTwilioLocation([paused], "+18666424154", []).location_id, "plano");
  assert.equal(pickTwilioLocation([paused], "+19999999999", []), null);
});
