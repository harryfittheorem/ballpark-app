const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { createRequire } = require("node:module"), ts = require("typescript");
const sandbox = createRequire(path.resolve(__dirname, "../../artifacts/mockup-sandbox/package.json"));
const React = sandbox("react"), { act, create } = sandbox("react-test-renderer");
function load(m, file) {
  const original = m.require.bind(m);
  m.require = id => id === "react" || id.startsWith("react/") || id === "lucide-react" ? sandbox(id)
    : original(id.startsWith("@/") ? path.resolve(__dirname, "..", id.slice(2)) : id);
  m._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, file);
}
require.extensions[".ts"] = require.extensions[".tsx"] = load;
require.extensions[".css"] = m => { m.exports = {}; };
const { CRMCallingProvider, CRMContactCalling } = require("../components/crm/CRMContactCalling.tsx");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const A = "90000000-0000-0000-0000-000000000004", L = "60000000-0000-0000-0000-000000000001";
const T = "70000000-0000-0000-0000-000000000001", OTHER = "70000000-0000-0000-0000-000000000002";
let stored, posts, calls, r, failedStart;
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : (node?.children || []).map(text).join("");
const ready = { ready: true, reason: null }, unavailable = { ready: false, reason: "Not connected yet." };
const state = thread => ({ actor_id: A, location_id: L, caller: "+15005550006",
  thread: thread ? { id: thread, revision: 2, voice_consent: true } : null,
  calls: structuredClone(calls.filter(c => !thread || c.thread_id === thread)), methods: { phone: ready, browser: unavailable }, agent: unavailable });
const tree = (thread = T) => React.createElement(CRMCallingProvider, { actorId: A, locationId: L, locationName: "Synthetic facility", preview: true },
  React.createElement(CRMContactCalling, { threadId: thread, contactName: thread === T ? "Synthetic contact" : "Other contact", phone: "+15005550101" }));
async function perform(fn) { await act(async () => { await fn(); await new Promise(resolve => setTimeout(resolve, 0)); }); }
const callButton = () => r.root.findAllByType("button").find(b => b.props["aria-label"]?.startsWith("Call "));
beforeEach(() => {
  stored = new Map(); posts = []; calls = []; failedStart = false;
  globalThis.sessionStorage = { getItem: key => stored.get(key) || null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) };
  globalThis.window = { setInterval: () => 1, clearInterval() {} };
  globalThis.fetch = async (url, options = {}) => {
    const thread = new URL(url, "https://portal.example").searchParams.get("thread_id");
    if (options.method === "POST") {
      const command = JSON.parse(options.body); posts.push(command);
      if (failedStart) return Response.json({ error: "Call result unknown.", code: "reconcile" }, { status: 503 });
      if (command.action === "start") calls.push({ id: crypto.randomUUID(), thread_id: command.thread_id, operation_key: command.key,
        actor_id: A, contact_name: "Synthetic contact", phone: "+15005550101", status: "queued", can_control: true,
        created_at: new Date().toISOString(), attempted_at: null, simulated: false, staff: null, recipient: null });
    }
    return Response.json({ calling: state(thread) });
  };
});
afterEach(async () => { if (r) { await perform(() => r.unmount()); r = null; } });
test("contact defaults to No agent; unsupported speech and browser options are unavailable", async () => {
  await perform(() => { r = create(tree()); });
  assert.equal(callButton().props.disabled, false);
  const selector = r.root.findAllByType("select")[0];
  assert.equal(selector.props.value, "off");
  for (const option of selector.findAllByType("option").filter(o => o.props.value !== "off")) assert.equal(option.props.disabled, true);
  assert.equal(posts.length, 0);
});
test("rapid clicks queue exactly once, and the bound original call survives selecting another contact", async () => {
  await perform(() => { r = create(tree()); });
  const click = callButton().props.onClick;
  await perform(() => { click(); click(); });
  assert.equal(posts.length, 1); assert.equal(posts[0].mode, "off"); assert.equal(posts[0].method, "phone");
  assert.equal(posts[0].thread_id, T);
  await perform(() => r.update(tree(OTHER)));
  assert.equal(callButton().props.disabled, true);
  const panel = r.root.findByProps({ "aria-label": "Current call" });
  assert.match(text(panel), /Synthetic contact/);
  assert.equal(posts.length, 1);
});
test("ambiguous start keeps the exact operation across remount and never automatically retries", async () => {
  failedStart = true;
  await perform(() => { r = create(tree()); });
  await perform(() => callButton().props.onClick());
  assert.equal(posts.length, 1);
  const original = posts[0], pendingJSON = [...stored.values()].find(value => value.includes(original.key));
  assert.ok(pendingJSON); assert.deepEqual(JSON.parse(pendingJSON).payload, original);
  await perform(() => r.unmount());
  await perform(() => { r = create(tree()); });
  assert.equal(posts.length, 1); assert.equal(callButton().props.disabled, true);
  // A different operation on the same contact must NOT resolve this request.
  calls = [{ id: crypto.randomUUID(), thread_id: T, operation_key: "different-operation", actor_id: A,
    contact_name: "Other operation", status: "suppressed", created_at: new Date().toISOString(), attempted_at: null, simulated: false, can_control: true }];
  await perform(() => r.root.findAllByType("button").find(b => text(b) === "Refresh status").props.onClick());
  assert.equal(callButton().props.disabled, true); assert.equal(posts.length, 1);
  calls[0].operation_key = original.key;
  await perform(() => r.root.findAllByType("button").find(b => text(b) === "Refresh status").props.onClick());
  assert.equal(callButton().props.disabled, false); assert.equal(posts.length, 1);
});
