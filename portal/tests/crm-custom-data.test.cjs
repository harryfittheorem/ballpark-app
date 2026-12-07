const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), ts = require("typescript");
require.extensions[".ts"] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file);
const { validateCustomValue, validateCustomDefinition, resolveCustom, compareCustom, customToken, CUSTOM_TYPES, assertResolvedCustomWording } = require("../lib/crm/custom-data.ts");
const { customDataHandlers } = require("../lib/crm/custom-data-http.ts");
const { filterContacts, EMPTY_FILTERS } = require("../lib/crm/contacts-model.ts");
const { emptyAdvanced } = require("../lib/crm/contact-rules.ts");
const id = "90000000-0000-0000-0000-000000000001", L = "20000000-0000-0000-0000-000000000001", C = `thread:${id}`;
const option = { id: "90000000-0000-0000-0000-000000000002", label: "Morning", archived: false };
const definition = (type, scope = "contact") => ({ id, type, scope, key: "preferred", label: "Preferred", options: [], folder_id: null, order: 0, archived: false, version: 1 });
const row = value => ({ definition_id: id, subject_id: C, value, version: 1 });
test("all supported types validate; unsupported controls are excluded", () => {
  for (const [type, value] of [["short_text", ""], ["long_text", "\n"], ["number", 0], ["date", "2028-02-29"], ["boolean", false],
    ["single_select", option.id], ["multi_select", [option.id]], ["email", "a@example.test"], ["phone", "+15005550101"], ["url", "https://example.test/booking"]]) {
    const d = { ...definition(type), options: type.includes("select") ? [option] : [] };
    validateCustomDefinition(d); validateCustomValue(d, value);
  }
  assert.equal(CUSTOM_TYPES.length, 10);
  assert.throws(() => validateCustomDefinition(definition("file")));
  assert.throws(() => validateCustomDefinition({ ...definition("short_text", "location"), key: "api_key" }));
});
test("rejects invalid typed data without coercing false, empty or zero", () => {
  for (const [type, value] of [["number", ""], ["number", "0"], ["number", Infinity], ["boolean", 0], ["boolean", "false"],
    ["date", "2026-02-29"], ["date", "2026-01-32"], ["email", "bad"], ["phone", "555"], ["url", "javascript:alert(1)"],
    ["multi_select", [option.id, option.id]], ["short_text", null]]) {
    assert.throws(() => validateCustomValue({ ...definition(type), options: [option] }, value), `${type}: ${value}`);
  }
});
test("required merge fields distinguish unset/empty from false and zero", () => {
  for (const [type, value, expected] of [["number", 0, "0"], ["boolean", false, "false"], ["short_text", "hi", "hi"]]) {
    assert.deepEqual(resolveCustom(customToken(id), [definition(type)], [row(value)], { contact: C }), { text: expected, errors: [] });
  }
  for (const rows of [[], [row("")]]) assert.ok(resolveCustom(customToken(id), [definition("short_text")], rows, { contact: C }).errors.length);
});
test("merge fails closed for unknown/archived references, options and wrong context", () => {
  for (const [defs, rows, context] of [
    [[], [], {}], [[{ ...definition("short_text"), archived: true }], [row("hello")], { contact: C }],
    [[definition("short_text")], [row("hello")], { contact: "someone else" }],
    [[{ ...definition("single_select"), options: [{ ...option, archived: true }] }], [row(option.id)], { contact: C }],
  ]) assert.ok(resolveCustom(customToken(id), defs, rows, context).errors.length);
});
test("renamed labels preserve UUID references and select values resolve labels", () => {
  const d = { ...definition("multi_select"), label: "Renamed", options: [option] };
  assert.deepEqual(resolveCustom(customToken(id), [d], [row([option.id])], { contact: C }), { text: "Morning", errors: [] });
});
test("merge is single-pass plain text and rejects recursive or malformed references", () => {
  assert.ok(resolveCustom(customToken(id), [definition("short_text")], [row("{{custom.other}}")], { contact: C }).errors.length);
  assert.ok(resolveCustom("Hello {{broken", [], [], {}).errors.length);
  assert.equal(resolveCustom(customToken(id), [definition("short_text")], [row("<script>not executed</script>")], { contact: C }).text, "<script>not executed</script>");
});
test("send boundary rejects unresolved body and subject before touching providers", () => {
  assert.throws(() => assertResolvedCustomWording("Hello {{custom.missing}}"), /block sending/);
  assert.throws(() => assertResolvedCustomWording("Hello", "{{custom.missing}}"), /block sending/);
  assert.doesNotThrow(() => assertResolvedCustomWording("false / 0", "Booking"));
});
test("typed filter comparisons preserve zero/false and fail closed on missing data", () => {
  assert.equal(compareCustom(definition("number"), row(0), "eq", "0"), true);
  assert.equal(compareCustom(definition("boolean"), row(false), "eq", "false"), true);
  assert.equal(compareCustom(definition("number"), undefined, "ne", "0"), false);
  assert.equal(compareCustom({ ...definition("number"), archived: true }, row(5), "ne", "0"), false);
  assert.equal(compareCustom(definition("number"), row(0), "contains", "0"), false);
});
test("Smart Lists reuse current typed values while original filters remain active", () => {
  const contact = { id: C, name: "Test", family_id: null, phone: "", email: "", note: "", owner: "Coach", source: "", version: 0,
    updated_at: null, athletes: [], opportunities: [], custom_definitions: [definition("number")], custom_values: [row(0)] };
  const advanced = { ...emptyAdvanced(), groups: [{ id: "g", join: "AND", rules: [{ id: "r", field: `custom:${id}`, op: "eq", value: "0" }] }] };
  const filters = { ...EMPTY_FILTERS, advanced };
  assert.equal(filterContacts([contact], filters, Date.now()).length, 1);
  assert.equal(filterContacts([contact], { ...filters, owner: "Other" }, Date.now()).length, 0);
  assert.equal(filterContacts([{ ...contact, custom_values: [row(1)] }], filters, Date.now()).length, 0);
});
function api(options = {}) {
  const calls = [];
  const handlers = customDataHandlers(async () => ({ preview: false, locations: options.denied ? [] : [{ id: L }],
    client: { rpc: async (name, args) => { calls.push({ name, args }); return options.error ? { error: options.error } :
      { data: { definitions: [definition("number")], folders: [], values: [row(0)], manage: true } }; } } }));
  return { ...handlers, calls };
}
const request = command => new Request(`https://example.test/api/crm/custom-data?location_id=${L}`, command ? {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ location_id: L, command }),
} : undefined);
test("HTTP authorizes location before invoking persistence; no service role fallback", async () => {
  const a = api({ denied: true });
  assert.equal((await a.GET(request())).status, 403); assert.equal(a.calls.length, 0);
  const b = api({ error: { code: "PGRST202" } }), response = await b.GET(request());
  assert.equal(response.status, 409); assert.match((await response.json()).error, /No staging data/);
});
test("HTTP preview obtains scoped data and returns required-value errors without sending", async () => {
  const a = api();
  const result = await a.POST(request({ kind: "preview", text: customToken(id), contact_id: C }));
  assert.deepEqual((await result.json()).preview, { text: "0", errors: [] });
  assert.deepEqual(a.calls.map(c => c.name), ["crm_custom_snapshot", "crm_custom_snapshot"]);
  const missing = await a.POST(request({ kind: "preview", text: customToken(id) }));
  assert.ok((await missing.json()).preview.errors.length);
});
test("HTTP rejects unsupported actions and reflects version conflicts", async () => {
  const a = api(); assert.equal((await a.POST(request({ kind: "send" }))).status, 409); assert.equal(a.calls.length, 0);
  const b = api({ error: { message: "Value changed; refresh before saving" } });
  assert.equal((await b.POST(request({ kind: "value_save", definition_id: id, subject_id: C, version: 0, value: false }))).status, 409);
});
