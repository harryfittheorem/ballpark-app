import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import Module, { createRequire } from "node:module";
import fs from "node:fs";
import React from "react";
import { act, create } from "react-test-renderer";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.HTMLElement = class HTMLElement {};
let Calendars, restoreModules;
before(async () => {
  const dependencies = createRequire(new URL("../package.json", import.meta.url));
  const ts = dependencies("typescript");
  const originalResolve = Module._resolveFilename;
  const entries = Object.fromEntries(["react", "react/jsx-runtime", "react/jsx-dev-runtime"].map(name => [name, dependencies.resolve(name)]));
  const extensions = Object.fromEntries([".ts", ".tsx", ".css"].map(ext => [ext, Module._extensions[ext]]));
  Module._resolveFilename = function (request, ...args) { return entries[request] || originalResolve.call(this, request, ...args); };
  const compile = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, file);
  Module._extensions[".ts"] = compile;
  Module._extensions[".tsx"] = compile;
  Module._extensions[".css"] = module => { module.exports = {}; };
  restoreModules = () => {
    Module._resolveFilename = originalResolve;
    for (const [ext, handler] of Object.entries(extensions)) {
      if (handler) Module._extensions[ext] = handler; else delete Module._extensions[ext];
    }
  };
  ({ default: Calendars } = dependencies(fileURLToPath(new URL("../../../portal/components/crm/CRMLeadCalendars.tsx", import.meta.url))));
});
after(() => { restoreModules?.(); });
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : (node?.children ?? []).map(text).join("");
function button(root, label, partial = false) {
  const node = root.findAllByType("button").find(n => partial ? text(n).includes(label) : text(n).trim() === label);
  assert.ok(node, `Missing button: ${label}`); return node;
}
const click = n => act(async () => { await n.props.onClick(); });
const change = (n, value, checked) => act(async () => { n.props.onChange({ target: { value, checked } }); });
const id = (root, name) => root.findByProps({ id: `ccp-${name}` });
const snapshot = () => ({
  viewer_id: "operator-one", timezone: "America/New_York", manage: true, calendars: [], appointments: [],
  hosts: [{ id: "coach-a", name: "Test Coach" }, { id: "coach-b", name: "Second Coach" }],
  services: [{ id: "assessment", name: "Assessment", duration: 45 }], resources: [{ cage: "Cage A" }],
});
async function mount(run, options = {}) {
  const storage = new Map(), posted = [], copied = [];
  const state = snapshot();
  if (options.initial) state.calendars.push(options.initial);
  globalThis.window = {
    location: new URL("https://staging.example.test/crm-staging"), setTimeout: () => 0, clearTimeout() {},
    addEventListener() {}, removeEventListener() {}, confirm: () => true, prompt() {},
    sessionStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => storage.delete(k) },
  };
  globalThis.document = { activeElement: null, querySelector: () => null };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async value => { copied.push(value); } } } });
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /^\/api\/crm\/calendars\?/);
    if (init?.method === "POST") {
      const { command } = JSON.parse(init.body); posted.push(command);
      if (options.failSave) return Response.json({ error: "Calendar changed. Refresh before editing again." }, { status: 409 });
      const saved = { ...command.calendar, id: command.calendar.id || "saved-calendar", revision: (command.calendar.revision || 0) + 1 };
      state.calendars = [...state.calendars.filter(c => c.id !== saved.id), saved];
    }
    return Response.json({ snapshot: state });
  };
  let tree;
  await act(async () => { tree = create(React.createElement(Calendars, { locationId: "location-one", onOpenThread() {} })); });
  try { await run(tree.root, { storage, posted, copied, state, tree }); }
  finally { await act(async () => tree.unmount()); }
}
async function details(root) {
  await click(button(root, "New calendar"));
  await change(id(root, "name"), "Staging assessment");
  await change(id(root, "service_id"), "assessment");
  await click(button(root, "Test Coach", true));
  await change(id(root, "cage"), "Cage A");
  await click(button(root, "Continue to hours"));
}
async function hours(root) {
  await click(button(root, "Mon")); await click(button(root, "Apply"));
  for (const [key, value] of Object.entries({ before: "0", after: "10", notice: "4", horizon: "30" })) await change(id(root, `rule-${key}`), value);
  await click(button(root, "Review calendar"));
}
test("real staging controller creates through API, shows success and preserves directory record", () => mount(async (root, context) => {
  await details(root); await hours(root);
  await click(button(root, "Preview booking page"));
  assert.equal(root.findAllByProps({ role: "dialog" }).length, 1);
  assert.match(text(root), /unsaved details/);
  await click(button(root, "Close preview"));
  assert.equal(context.posted.length, 0);
  await change(id(root, "active"), "active");
  await click(button(root, "Activate calendar"));
  assert.equal(context.posted.length, 1);
  assert.equal(context.posted[0].calendar.timezone, "America/New_York");
  assert.equal(context.posted[0].calendar.duration, 45);
  assert.equal(context.posted[0].calendar.after, 10);
  assert.equal(context.posted[0].calendar.hosts.length, 1);
  assert.match(text(root), /is ready/);
  await click(button(root, "Copy booking link"));
  assert.equal(context.copied.at(-1), "https://staging.example.test/book-lead/staging-assessment");
  await click(button(root, "Calendars"));
  assert.match(text(root), /Staging assessment/);
}));
test("failed save retains editable data and never claims activation succeeded", () => mount(async (root, context) => {
  await details(root); await hours(root); await change(id(root, "active"), "active"); await click(button(root, "Activate calendar"));
  assert.match(text(root), /Calendar changed/);
  assert.doesNotMatch(text(root), /is ready/);
  await click(button(root, "Back")); await click(button(root, "Back"));
  assert.equal(id(root, "name").props.value, "Staging assessment");
  assert.equal(context.posted.length, 1);
}, { failSave: true }));
test("session draft does not publish and survives a controller remount", () => mount(async (root, context) => {
  await click(button(root, "New calendar"));
  await change(id(root, "name"), "Incomplete private draft");
  await click(button(root, "Save or exit"));
  await click(button(root, "Save draft in this tab"));
  assert.equal(context.posted.length, 0);
  assert.equal(context.storage.size, 1);
  await act(async () => context.tree.update(React.createElement(Calendars, { key: "reloaded", locationId: "location-one", onOpenThread() {} })));
  root = context.tree.root;
  await click(button(root, "Resume setup"));
  assert.equal(id(root, "name").props.value, "Incomplete private draft");
}));
test("inactive calendars can be saved without advertising open slots", () => mount(async (root, context) => {
  await details(root);
  for (const [key, value] of Object.entries({ before: "0", after: "0", notice: "0", horizon: "30" })) await change(id(root, `rule-${key}`), value);
  const inactive = root.findAllByType("input").find(n => n.props.type === "checkbox" && text(n.parent).includes("Keep this calendar inactive"));
  assert.ok(inactive); await change(inactive, undefined, true);
  await click(button(root, "Review calendar")); await click(button(root, "Save inactive calendar"));
  assert.equal(context.posted[0].calendar.active, false);
  assert.equal(context.posted[0].calendar.weekly.every(d => d.windows.length === 0), true);
  assert.match(text(root), /was saved as inactive/);
}));
test("editing preserves an existing timezone, link, revision, pool and all scheduling rules", async () => {
  const existing = {
    id: "existing-calendar", slug: "fixed-existing-link", revision: 4, name: "Existing shared calendar",
    kind: "Reassessment", mode: "Shared pool", active: false, description: "Original description",
    timezone: "America/Chicago", duration: 45, before: 2, after: 3, notice: 4, horizon: 25,
    hosts: ["coach-a", "coach-b"], service_id: "assessment", cage: "Cage A",
    weekly: Array.from({ length: 7 }, (_, day) => ({ day, windows: day === 2 ? [{ start: "09:00", end: "12:00" }, { start: "13:00", end: "17:00" }] : [] })),
    exceptions: [{ date: "2030-12-24", host_id: "coach-b", windows: [] }],
  };
  await mount(async (root, context) => {
    await click(root.findByProps({ "aria-label": "Edit Existing shared calendar" }));
    assert.match(text(root), /Existing calendar timezone/);
    await change(id(root, "name"), "Updated shared calendar");
    await click(button(root, "Continue to hours")); await click(button(root, "Review calendar"));
    assert.equal(id(root, "slug").props.readOnly, true);
    assert.equal(id(root, "slug").props.value, existing.slug);
    await click(button(root, "Save changes"));
    assert.deepEqual(context.posted[0].calendar, { ...existing, name: "Updated shared calendar" });
  }, { initial: existing });
});
test("discarding a new attempt does not erase an earlier saved draft", () => mount(async (root, context) => {
  await click(button(root, "New calendar")); await change(id(root, "name"), "Earlier saved draft");
  await click(button(root, "Save or exit")); await click(button(root, "Save draft in this tab"));
  await click(button(root, "New calendar")); await change(id(root, "name"), "Discard this attempt");
  await click(button(root, "Exit setup")); await click(button(root, "Discard current changes"));
  await click(button(root, "Resume setup"));
  assert.equal(id(root, "name").props.value, "Earlier saved draft");
  assert.equal(context.posted.length, 0);
}));
test("browser storage failure is visible in the dialog without discarding current input", () => mount(async root => {
  await click(button(root, "New calendar")); await change(id(root, "name"), "Keep this input");
  window.sessionStorage.setItem = () => { throw new Error("Storage unavailable"); };
  await click(button(root, "Save or exit")); await click(button(root, "Save draft in this tab"));
  assert.equal(root.findAllByProps({ role: "dialog" }).length, 1);
  assert.match(text(root.findByProps({ role: "dialog" })), /Draft storage is unavailable/);
  await click(button(root, "Keep editing")); assert.equal(id(root, "name").props.value, "Keep this input");
}));
test("corrected fields clear their errors immediately without prematurely revealing other errors", () => mount(async root => {
  await click(button(root, "New calendar")); await click(button(root, "Continue to hours"));
  assert.match(text(root), /Enter a calendar name/);
  await change(id(root, "name"), "Corrected name");
  assert.doesNotMatch(text(root), /Enter a calendar name/);
  assert.equal(id(root, "name").props["aria-invalid"], false);
  assert.match(text(root), /Choose an available cage/);
  await change(id(root, "cage"), "Cage A");
  assert.doesNotMatch(text(root), /Choose an available cage/);
  assert.match(text(root), /Choose exactly one available coach/);
}));
