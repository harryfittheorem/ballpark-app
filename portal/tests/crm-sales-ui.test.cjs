const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), { createRequire } = require("node:module");
const ts = require("typescript");
const sandbox = createRequire(path.resolve(__dirname, "../../artifacts/mockup-sandbox/package.json"));
const React = sandbox("react"), { act, create } = sandbox("react-test-renderer");
function load(module, file) {
  const original = module.require.bind(module);
  module.require = id => id === "react" || id.startsWith("react/") || id === "lucide-react" ? sandbox(id)
    : original(id.startsWith("@/") ? path.resolve(__dirname, "..", id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, file);
}
require.extensions[".tsx"] = load;
require.extensions[".ts"] = load;
require.extensions[".css"] = m => { m.exports = {}; };
const Pipeline = require("../components/crm/CRMConfigurablePipeline.tsx").default;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
test("ordinary staff can create deals and switch contact modes without removing controls", async () => {
  const writes = [];
  const data = { manage: false, generated_at: "2026-12-07T12:00:00Z",
    pipelines: [{ id: "p", name: "Sales", position: 0, archived: false, version: 1, is_default: false }],
    stages: [{ id: "s", pipeline_id: "p", name: "Interested", position: 0, archived: false, version: 1, semantic: null }],
    opportunities: [{ id: "d", name: "Known deal", contact_id: "sales:c", pipeline_id: "p", stage_id: "s",
      owner_id: null, status: "Open", source: "", value: "125.50", currency: "USD", due_at: null, next_action: "" }],
    contacts: [{ id: "sales:c", name: "Existing", phone: "", athletes: [], threads: [] }], owners: [] };
  globalThis.fetch = async (url, options) => {
    if (options?.method === "POST") writes.push(JSON.parse(options.body).command);
    return { ok: true, json: async () => ({ data }) };
  };
  let tree;
  await act(async () => { tree = create(React.createElement(Pipeline, { locationId: "location", preview: true, locationName: "Test", onOpenThread() {} })); });
  const buttons = () => tree.root.findAllByType("button");
  const button = text => buttons().find(b => b.children.some(child => child === text));
  assert.match(JSON.stringify(tree.toJSON()), /\$125\.50/, "estimates must retain cents in the board");
  assert.match(fs.readFileSync(path.join(__dirname, "../components/crm/CRMConfigurablePipeline.css"), "utf8"),
    /\[hidden\]\s*\{\s*display:\s*none\s*!important/, "form display rules must not override hidden controls");
  assert.equal(button("Manage pipeline"), undefined, "staff must not configure pipelines");
  await act(async () => button(" Add opportunity").props.onClick());
  const field = label => tree.root.findByProps({ "aria-label": label });
  const existingControl = field("Contact");
  await act(async () => field("Choose existing or new contact").props.onChange({ target: { value: "new" } }));
  assert.equal(field("Contact"), existingControl, "keep the mounted select stable when switching modes");
  assert.equal(field("Contact").props.disabled, true);
  assert.equal(field("Contact").props.required, false);
  const input = label => tree.root.findAllByType("label").find(node => node.children[0] === label).findByType("input");
  await act(async () => {
    input("Opportunity name").props.onChange({ target: { value: "Repeat deal" } });
  });
  await act(async () => input("New contact name").props.onChange({ target: { value: "New contact" } }));
  await act(async () => input("Estimated value").props.onChange({ target: { value: "125.50" } }));
  await act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].kind, "opportunity_save");
  assert.deepEqual(writes[0].new_contact, { name: "New contact", phone: "", email: "" });
  assert.equal(writes[0].value, "125.50");
  assert.equal(writes[0].thread_id, null);
  assert.equal(writes[0].kid_id, null);
  assert.equal(tree.root.findAllByProps({ "aria-modal": "true" }).length, 0, "successful create closes the drawer");
  await act(async () => tree.unmount());
});
