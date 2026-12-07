const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { createRequire } = require("node:module"), ts = require("typescript");
const sandbox = createRequire(path.resolve(__dirname, "../../artifacts/mockup-sandbox/package.json"));
const React = sandbox("react"), { act, create } = sandbox("react-test-renderer");
require.extensions[".tsx"] = require.extensions[".ts"] = (m, file) => {
  const original = m.require.bind(m);
  m.require = id => id === "react" || id.startsWith("react/") || id === "lucide-react" ? sandbox(id)
    : id.startsWith("@/") ? original(path.resolve(__dirname, "..", id.slice(2))) : original(id);
  m._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText, file);
};
require.extensions[".css"] = m => { m.exports = {}; };
const Editor = require("../components/crm/CRMContactWorkspace.tsx").default;
const L = "20000000-0000-0000-0000-000000000001";
let records, memory, posts, deferSave;
const cid = n => `thread:70000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const data = n => ({ id: cid(n), name: `Contact ${n}`, phone: `+1500555090${n}`, email: "", timezone: "America/Chicago",
  note: "", source: "", owner: "", version: 0, family_id: null, opportunities: [], athletes: [] });
const workspace = contact => ({ contact: structuredClone(contact), threads: [], version: 1, activity: { items: [], next_cursor: null } });
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  records = new Map([[cid(1), data(1)], [cid(2), data(2)]]); memory = new Map(); posts = []; deferSave = null;
  global.sessionStorage = { getItem: k => memory.get(k) || null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  global.fetch = async (url, options = {}) => {
    const query = new URL(url, "https://portal.example.test").searchParams;
    if (options.method === "POST") {
      const command = JSON.parse(options.body).command; posts.push(command);
      if (deferSave) await deferSave;
      const c = records.get(command.contact_id);
      if (command.version !== c.version) return { ok: false, status: 409, json: async () => ({ error: "Contact changed; draft kept" }) };
      Object.assign(c, command.data, { version: c.version + 1 });
      return { ok: true, status: 200, json: async () => ({ workspace: workspace(c) }) };
    }
    return { ok: true, status: 200, json: async () => ({ workspace: workspace(records.get(query.get("contact_id"))) }) };
  };
});
const props = id => ({ locationId: L, actorId: "operator", preview: false, contactId: id });
async function perform(fn) { await act(async () => { await fn(); await new Promise(setImmediate); }); }
const input = (r, name) => r.root.findAllByType("label").find(l => l.children[0] === name).findByType("input");
const text = node => typeof node === "string" ? node : (node?.children || []).map(text).join("");
const button = (r, name) => r.root.findAllByType("button").find(b => text(b).includes(name));
test("An activity refresh cannot silently rebase an unsaved profile over a concurrent edit", async () => {
  let r;
  await perform(() => { r = create(React.createElement(Editor, props(cid(1)))); });
  try {
    await perform(() => input(r, "Name").props.onChange({ target: { value: "My unsaved edit" } }));
    Object.assign(records.get(cid(1)), { name: "Teammate edit", version: 1 });
    await perform(() => r.root.findByProps({ "aria-label": "Filter activity type" }).props.onChange({ target: { value: "note" } }));
    assert.equal(input(r, "Name").props.value, "My unsaved edit");
    assert.equal(button(r, "Save profile").props.disabled, true);
    assert.match(text(r.toJSON()), /Teammate edit/);
    await perform(() => button(r, "Reapply my draft").props.onClick());
    assert.equal(button(r, "Save profile").props.disabled, false);
    await perform(() => r.root.findByType("form").props.onSubmit({ preventDefault() {} }));
    assert.equal(posts[0].version, 1);
    assert.equal(records.get(cid(1)).name, "My unsaved edit");
  } finally { await perform(() => r.unmount()); }
});
test("A delayed save response cannot overwrite another exact contact or its stored draft", async () => {
  let r, release;
  const saved = [];
  await perform(() => { r = create(React.createElement(Editor, { ...props(cid(1)), onProfileSaved: c => saved.push(c) })); });
  try {
    await perform(() => input(r, "Name").props.onChange({ target: { value: "First contact unsaved" } }));
    deferSave = new Promise(resolve => { release = resolve; });
    await perform(() => r.root.findByType("form").props.onSubmit({ preventDefault() {} }));
    await perform(() => r.update(React.createElement(Editor, { ...props(cid(2)), onProfileSaved: c => saved.push(c) })));
    assert.equal(input(r, "Name").props.value, "Contact 2");
    await perform(() => release());
    assert.equal(input(r, "Name").props.value, "Contact 2");
    assert.equal(saved.length, 0);
    for (const [key, value] of memory) if (key.endsWith(cid(2))) assert.doesNotMatch(value, /First contact unsaved/);
  } finally { await perform(() => r.unmount()); }
});
test("A contact without a saved timezone pre-fills the location timezone so Save profile is enabled", async () => {
  records.get(cid(1)).timezone = "";
  const origFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    const res = await origFetch(url, options);
    if (!options.method || options.method === "GET") {
      const payload = await res.json();
      payload.workspace.destination_sync_required = true;
      return { ok: true, status: 200, json: async () => payload };
    }
    return res;
  };
  let r;
  await perform(() => { r = create(React.createElement(Editor, { ...props(cid(1)), locationTimezone: "America/Chicago" })); });
  try {
    assert.equal(input(r, "Timezone").props.value, "America/Chicago");
    assert.equal(button(r, "Save profile").props.disabled, true);
    const ack = r.root.findAllByType("input").find(i => i.props.type === "checkbox");
    await perform(() => ack.props.onChange({ target: { checked: true } }));
    assert.equal(button(r, "Save profile").props.disabled, false);
    await perform(() => r.root.findByType("form").props.onSubmit({ preventDefault() {} }));
    assert.equal(posts[0].data.timezone, "America/Chicago");
  } finally { await perform(() => r.unmount()); }
});
test("Inline profile and activity modes render focused sections without duplicate headers", async () => {
  let r;
  await perform(() => { r = create(React.createElement(Editor, { ...props(cid(1)), sections: "profile", hideHeader: true, compact: true })); });
  try {
    assert.equal(r.root.findAllByProps({ className: "cw-head" }).length, 0);
    assert.equal(r.root.findAllByType("form").length, 1);
    assert.equal(r.root.findAllByProps({ "aria-label": "Filter activity type" }).length, 0);
    await perform(() => r.update(React.createElement(Editor, { ...props(cid(1)), sections: "activity", hideHeader: true, compact: true })));
    assert.equal(r.root.findAllByProps({ className: "cw-head" }).length, 0);
    assert.equal(r.root.findAllByType("form").length, 0);
    assert.equal(r.root.findAllByProps({ "aria-label": "Filter activity type" }).length, 1);
  } finally { await perform(() => r.unmount()); }
});
