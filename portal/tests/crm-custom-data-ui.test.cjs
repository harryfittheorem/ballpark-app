const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), { createRequire } = require("node:module");
const ts = require("typescript"), sandbox = createRequire(path.resolve(__dirname, "../../artifacts/mockup-sandbox/package.json"));
const React = sandbox("react"), { act, create } = sandbox("react-test-renderer");
function load(module, file) {
  const original = module.require.bind(module);
  module.require = id => id === "react" || id.startsWith("react/") || id === "lucide-react" ? sandbox(id)
    : original(id.startsWith("@/") ? path.resolve(__dirname, "..", id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, file);
}
require.extensions[".ts"] = load; require.extensions[".tsx"] = load; require.extensions[".css"] = m => { m.exports = {}; };
const Fields = require("../components/crm/CRMCustomFields.tsx").default;
const Merge = require("../components/crm/CRMCustomMerge.tsx").default;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { dispatchEvent: () => true };
globalThis.CustomEvent = class { constructor(type, props) { this.type = type; this.detail = props.detail; } };
const L = "20000000-0000-0000-0000-000000000001", id = "97000000-0000-0000-0000-000000000002", C = `thread:${id}`;
const def = type => ({ id, type, key: "preferred", label: "Preferred", scope: "contact", version: 1, order: 0, folder_id: null, options: [], archived: false });
const button = (tree, text) => tree.root.findAllByType("button").find(b => b.children.join("") === text);
const renderText = tree => JSON.stringify(tree.toJSON());
const pause = () => new Promise(resolve => setImmediate(resolve));
test("field editor persists false distinctly from unset and routes rehearsal writes correctly", async () => {
  let value, version = 0; const posts = [];
  globalThis.fetch = async (url, options) => {
    if (options?.method === "POST") {
      const c = JSON.parse(options.body).command; posts.push({ url, c });
      assert.equal(c.version, version);
      if (c.unset) { value = undefined; version = 0; } else { value = c.value; version++; }
    }
    return { ok: true, status: 200, json: async () => ({ data: { definitions: [def("boolean")], folders: [], manage: true,
      values: version ? [{ definition_id: id, subject_id: C, value, version }] : [] } }) };
  };
  let tree;
  await act(async () => { tree = create(React.createElement(Fields, { locationId: L, preview: true, scope: "contact", subjectId: C })); await pause(); });
  await act(async () => button(tree, "Set value").props.onClick());
  await act(async () => { button(tree, "Save").props.onClick(); await pause(); });
  assert.equal(posts[0].c.value, false); assert.match(posts[0].url, /preview=1/);
  assert.match(renderText(tree), /False/);
  await act(async () => button(tree, "Unset").props.onClick());
  await act(async () => { button(tree, "Save").props.onClick(); await pause(); });
  assert.equal(posts[1].c.unset, true); assert.equal(posts[1].c.version, 1);
  assert.equal(value, undefined);
  await act(async () => tree.unmount());
});
test("conflict keeps the typed draft instead of overwriting it", async () => {
  globalThis.fetch = async (_url, options) => options?.method === "POST"
    ? { ok: false, status: 409, json: async () => ({ error: "Value changed; refresh before saving" }) }
    : { ok: true, status: 200, json: async () => ({ data: { definitions: [def("short_text")], folders: [], manage: true,
      values: [{ definition_id: id, subject_id: C, value: "Original", version: 1 }] } }) };
  let tree;
  await act(async () => { tree = create(React.createElement(Fields, { locationId: L, preview: true, scope: "contact", subjectId: C })); await pause(); });
  await act(async () => tree.root.findByProps({ "aria-label": "Preferred" }).props.onChange({ target: { value: "Keep my draft" } }));
  await act(async () => { button(tree, "Save").props.onClick(); await pause(); });
  assert.equal(tree.root.findByProps({ "aria-label": "Preferred" }).props.value, "Keep my draft");
  assert.match(renderText(tree), /Concurrent edit detected/); assert.equal(button(tree, "Save").props.disabled, true);
  await act(async () => tree.unmount());
});
test("merge picker previews location-only content and displays errors; stale wording invalidates preview", async () => {
  let sent;
  globalThis.fetch = async (_url, options) => {
    if (options?.method === "POST") { sent = JSON.parse(options.body).command; return { ok: true, json: async () => ({ preview: { text: "{{missing}}", errors: ["Required value is unset"] } }) }; }
    return { ok: true, json: async () => ({ data: { definitions: [], folders: [], values: [], manage: true } }) };
  };
  let tree; const props = { locationId: L, preview: true, text: "Hello {{missing}}", onChange: () => {} };
  await act(async () => { tree = create(React.createElement(Merge, props)); await pause(); });
  assert.equal(button(tree, "Preview wording").props.disabled, false);
  await act(async () => { button(tree, "Preview wording").props.onClick(); await pause(); });
  assert.equal(sent.kind, "preview"); assert.match(renderText(tree), /Required value is unset/);
  await act(async () => tree.update(React.createElement(Merge, { ...props, text: "Changed" })));
  assert.doesNotMatch(renderText(tree), /Required value is unset/);
  await act(async () => tree.unmount());
});
