const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const ts = require("typescript");
const sandbox = createRequire(path.resolve(__dirname, "../../artifacts/mockup-sandbox/package.json"));
const React = sandbox("react");
const { act, create } = sandbox("react-test-renderer");
const { renderToStaticMarkup } = sandbox("react-dom/server");
// Use the existing test renderer and its matching React without changing portal dependencies.
function loadComponent(module, file) {
  const original = module.require.bind(module);
  module.require = id => id === "react" || id.startsWith("react/") || id === "lucide-react"
    ? sandbox(id) : original(id.startsWith("@/") ? path.resolve(__dirname, "..", id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, file);
}
require.extensions[".tsx"] = loadComponent;
require.extensions[".ts"] = loadComponent;
require.extensions[".css"] = module => { module.exports = {}; };
const Suite = require("../components/crm/CRMSuitePanel.tsx").default;
const Pipeline = require("../components/crm/CRMPipelineExperience.tsx").default;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { setTimeout, clearTimeout };
const memory = new Map();
globalThis.sessionStorage = {
  getItem: key => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: key => memory.delete(key),
};
const state = {
  location: { id: "test-location", name: "Synthetic facility", timezone: "America/Chicago", sender: "", connection: "simulated", simulated: true },
  workflow: { version: 1, enabled: false, delay_minutes: 30, wording: "Test wording", authority: "draft", knowledge: "", history: [] },
  slots: [],
  threads: [{ id: "test-thread", parent: "Synthetic parent", athlete: "Synthetic athlete", age: 10, phone: "+15005550101", stage: "New inquiry", revision: 1, consent: false, verified: false, hold: null, owner: null, events: [], nurture: { status: "paused" } }],
};
let snapshot, commands, rejectMoves, transportPreview;
beforeEach(() => {
  transportPreview = true;
  memory.clear(); commands = []; rejectMoves = false;
  snapshot = {
    capabilities: { manage: true, corporate: false, export: false },
    stages: ["New inquiry", "In follow-up", "Evaluation booked", "Evaluated", "Decision pending", "Enrolled", "Lost"],
    opportunities: [{ id: "opp-one", thread_id: "test-thread", adult: "Synthetic parent", athlete: "Synthetic athlete", phone: "+15005550101", program: "Evaluation", source: "Test form", stage: "New inquiry", owner: null, next_action: "Review inquiry", due_at: null, booking_id: null, appointment_outcome: "", enrollment_id: null, reconciliation: "" }],
    workflows: [], records: [], reports: [], generated_at: "2026-11-28T12:00:00Z", timezone: "America/Chicago",
  };
  globalThis.fetch = async (url, options = {}) => {
    assert.match(String(url), /^\/api\/crm\/suite\?/);
    assert.equal(new URL(url, "https://portal.example.test").searchParams.get("preview"), transportPreview ? "1" : null);
    assert.match(String(url), /location_id=test-location/);
    if (options.method === "POST") {
      const { command } = JSON.parse(options.body);
      commands.push(command);
      assert.ok(["move_stage", "workflow_save", "workflow_simulate"].includes(command.kind), `Unexpected command: ${command.kind}`);
      if (command.kind === "move_stage") {
        if (rejectMoves) return { ok: false, status: 400, json: async () => ({ error: "Authoritative confirmed booking required" }) };
        snapshot.opportunities[0] = { ...snapshot.opportunities[0], stage: command.stage };
      }
      if (command.kind === "workflow_save") {
        const previous = snapshot.workflows.find(w => w.id === command.id);
        const saved = { ...previous, ...command, id: command.id || "created-workflow", status: "draft", version: 1, pause_new: true, pause_outbound: previous?.pause_outbound ?? true, published_steps: previous?.published_steps || [] };
        snapshot.workflows = [saved];
        snapshot.records = [{ id: saved.id, kind: "workflow", data: { ...saved } }];
      }
      if (command.kind === "workflow_simulate") {
        snapshot.simulation = { steps: [{ id: "step-one", type: "draft", result: "Server simulation: wording preview only", at: "2026-11-28T12:00:00Z" }], side_effects: false };
      }
    }
    return { ok: true, status: 200, json: async () => ({ suite: structuredClone(snapshot) }) };
  };
});
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : (node?.children || []).map(text).join("");
function button(root, label) {
  const found = root.findAllByType("button").find(n => text(n).trim() === label);
  assert.ok(found, `Missing button: ${label}`); return found;
}
async function perform(fn) { await act(async () => { await fn(); await new Promise(resolve => setTimeout(resolve, 10)); }); }
async function mount(experience) {
  let renderer;
  await perform(() => { renderer = create(React.createElement(Suite, {
    view: experience === "pipeline" ? "contacts" : "journeys", experience, state,
    locationId: "test-location", actorId: "test-manager", preview: transportPreview,
    onRefresh() {}, onOpenThread() {}, onOpenLocationWorkflow() {},
  })); });
  return renderer;
}
test("pipeline mounts without writes and persists only a user-requested stage change", async () => {
  const r = await mount("pipeline");
  try {
    assert.equal(commands.length, 0);
    const select = () => r.root.findByProps({ "aria-label": "Move Synthetic parent to stage" });
    await perform(() => select().props.onChange({ target: { value: "In follow-up" } }));
    assert.equal(commands.length, 1);
    assert.equal(commands[0].kind, "move_stage");
    assert.equal(commands[0].thread_id, "test-thread");
    assert.equal(commands[0].stage, "In follow-up");
    assert.match(commands[0].reason, /New inquiry to In follow-up/);
    assert.equal(select().props.value, "In follow-up");
    rejectMoves = true;
    await perform(() => select().props.onChange({ target: { value: "Evaluation booked" } }));
    assert.equal(select().props.value, "In follow-up", "Rejected move must not appear saved");
    assert.match(text(r.root), /Authoritative confirmed booking required/);
  } finally { await perform(() => r.unmount()); }
});
test("approved pipeline uses live suite requests without changing stages on mount", async () => {
  transportPreview = false;
  const r = await mount("pipeline");
  try {
    assert.equal(commands.length, 0);
    const select = () => r.root.findByProps({ "aria-label": "Move Synthetic parent to stage" });
    await perform(() => select().props.onChange({ target: { value: "In follow-up" } }));
    assert.deepEqual(commands.map(command => command.kind), ["move_stage"]);
    assert.equal(select().props.value, "In follow-up");
  } finally { await perform(() => r.unmount()); }
});
test("approved workflow editor uses live requests but creates only the explicitly saved draft", async () => {
  transportPreview = false;
  const r = await mount("workflows");
  try {
    assert.equal(commands.length, 0);
    await perform(() => button(r.root, "Create workflow").props.onClick());
    await perform(() => r.root.findByProps({ "aria-label": "Workflow name" }).props.onChange({ target: { value: "Live-interface draft test" } }));
    await perform(() => r.root.findByProps({ "aria-label": "Add first action" }).props.onClick());
    await perform(() => button(r.root, "Message draft").props.onClick());
    await perform(() => r.root.findByProps({ "aria-label": "Step 1 wording" }).props.onChange({ target: { value: "Draft only" } }));
    await perform(() => button(r.root, "Save draft").props.onClick());
    assert.deepEqual(commands.map(command => command.kind), ["workflow_save"]);
    assert.equal(snapshot.workflows[0].status, "draft");
    assert.equal(state.workflow.enabled, false);
  } finally { await perform(() => r.unmount()); }
});
test("Lost transitions open the real audited editor without silently saving a made-up loss reason", async () => {
  const r = await mount("pipeline");
  try {
    await perform(() => r.root.findByProps({ "aria-label": "Move Synthetic parent to stage" }).props.onChange({ target: { value: "Lost" } }));
    assert.equal(commands.length, 0);
    assert.ok(r.root.findByProps({ role: "dialog" }));
    assert.equal(button(r.root, "Save stage & next action").props.disabled, true);
    assert.equal(r.root.findByProps({ "aria-label": "Reason for stage change" }).props.value, "");
  } finally { await perform(() => r.unmount()); }
});
test("new draft survives navigation, saves once, and server simulation never publishes or sends", async () => {
  const r = await mount("workflows");
  try {
    await perform(() => button(r.root, "Create workflow").props.onClick());
    await perform(() => r.root.findByProps({ "aria-label": "Workflow name" }).props.onChange({ target: { value: "Synthetic workflow" } }));
    await perform(() => r.root.findByProps({ "aria-label": "Add first action" }).props.onClick());
    await perform(() => button(r.root, "Message draft").props.onClick());
    await perform(() => r.root.findByProps({ "aria-label": "Step 1 wording" }).props.onChange({ target: { value: "Draft text only" } }));
    await perform(() => button(r.root, "Workflows list").props.onClick());
    await perform(() => button(r.root, "Create workflow").props.onClick());
    assert.equal(r.root.findByProps({ "aria-label": "Workflow name" }).props.value, "Synthetic workflow");
    assert.equal(commands.length, 0);
    await perform(() => button(r.root, "Save draft").props.onClick());
    assert.equal(commands.length, 1);
    assert.equal(commands[0].kind, "workflow_save");
    assert.equal(commands[0].steps[0].text, "Draft text only");
    assert.equal(button(r.root, "Save draft").props.disabled, true, "Confirmed save must leave the new workflow selected");
    assert.equal(button(r.root, "Publish").props.disabled, true);
    await perform(() => button(r.root, "Test workflow").props.onClick());
    await perform(() => r.root.findByProps({ "aria-label": "Test conversation" }).props.onChange({ target: { value: "test-thread" } }));
    await perform(() => button(r.root, "Run simulation").props.onClick());
    assert.deepEqual(commands.map(c => c.kind), ["workflow_save", "workflow_simulate"]);
    assert.match(text(r.root), /Server simulation: wording preview only/);
    assert.equal(state.workflow.enabled, false);
  } finally { await perform(() => r.unmount()); }
});
test("editing a published workflow preserves saved authority, SMS approval and intent", async () => {
  snapshot.workflows = [{ id: "existing-workflow", name: "Existing workflow", trigger: "lead_created", version: 2, status: "published", steps: [{ id: "wait-one", type: "wait", minutes: 30 }], published_steps: [], pause_new: false, pause_outbound: false, reentry: "never", authority: "delegated", approved_sms: true, intent: "inquiry" }];
  const r = await mount("workflows");
  try {
    await perform(() => button(r.root, "Open builder").props.onClick());
    await perform(() => r.root.findByProps({ "aria-label": "Step 1 wait minutes" }).props.onChange({ target: { value: "45" } }));
    await perform(() => button(r.root, "Save draft").props.onClick());
    assert.equal(commands[0].id, "existing-workflow");
    assert.equal(commands[0].authority, "delegated");
    assert.equal(commands[0].approved_sms, true);
    assert.equal(commands[0].intent, "inquiry");
    assert.equal(snapshot.workflows[0].pause_outbound, false);
    assert.deepEqual(commands.map(c => c.kind), ["workflow_save"]);
  } finally { await perform(() => r.unmount()); }
});
test("corporate pipeline hides private contacts and offers no intake", async () => {
  snapshot.capabilities.corporate = true;
  const r = await mount("pipeline");
  try {
    assert.doesNotMatch(text(r.root), /Synthetic parent|Synthetic athlete/);
    assert.equal(button(r.root, "Add opportunity").props.disabled, true);
    assert.equal(commands.length, 0);
  } finally { await perform(() => r.unmount()); }
});
test("actual pipeline renders approved readable names without invented monetary values", () => {
  const html = renderToStaticMarkup(React.createElement(Pipeline, {
    opportunities: snapshot.opportunities, stages: snapshot.stages, busy: false, privateAccess: false, locationName: "Synthetic facility",
    detail: null, intake: null, onSelect() {}, onMove: async () => false,
  }));
  assert.match(html, /class="cg-person"/);
  assert.match(html, /Synthetic parent/);
  assert.doesNotMatch(html, /\$145|\$220|Proposed sample|Morgan family/);
  const css = fs.readFileSync(path.resolve(__dirname, "../components/crm/ghl-experience.css"), "utf8");
  assert.match(css, /\.clubhouse-crm\.crm-integrated \.crm-ghl-live/);
  assert.match(css, /\.cg-person\{[^}]*color:var\(--ui-text\)/);
});
