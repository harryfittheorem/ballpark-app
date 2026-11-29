import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

// Actual prototype components, local state only; no browser or provider calls.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { location: { search: "" } };
let server, Pipeline, Workflow;
before(async () => {
  server = await createServer({
    configFile: false, root: fileURLToPath(new URL("../", import.meta.url)),
    cacheDir: fileURLToPath(new URL("../../../generated-artifacts/crm-ghl-vite-test-cache", import.meta.url)),
    optimizeDeps: { noDiscovery: true, entries: [] },
    plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom",
  });
  ({ Pipeline } = await server.ssrLoadModule("/src/components/mockups/crm-ghl/Pipeline.tsx"));
  ({ Workflow } = await server.ssrLoadModule("/src/components/mockups/crm-ghl/Workflow.tsx"));
});
after(async () => { await server?.close(); });
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : (node?.children || []).map(text).join("");
function button(root, label, index = 0) {
  const result = root.findAllByType("button").filter(n => text(n).trim() === label)[index];
  assert.ok(result, `Button required: ${label}`);
  return result;
}
function labeled(root, label) {
  const direct = root.findAll(n => n.props["aria-label"] === label && n.type === "select")[0];
  if (direct) return direct;
  const associated = root.findAllByType("label").find(n => text(n) === label);
  assert.ok(associated?.props.htmlFor, `Associated label required: ${label}`);
  return root.findByProps({ id: associated.props.htmlFor });
}
async function mount(Component, search = "") {
  window.location.search = search;
  let renderer;
  await act(async () => { renderer = create(React.createElement(Component)); });
  return renderer;
}
test("pipeline search, accessible stage moves and actual drop handlers update sample state", async () => {
  const r = await mount(Pipeline);
  try {
    const root = r.root;
    await act(async () => root.findByProps({ "aria-label": "Search opportunities" }).props.onChange({ target: { value: "Morgan" } }));
    assert.equal(root.findAllByType("article").length, 1);
    await act(async () => labeled(root, "Move Morgan family to stage").props.onChange({ target: { value: "In follow-up" } }));
    assert.equal(labeled(root, "Move Morgan family to stage").props.value, "In follow-up");
    const data = new Map();
    const event = { preventDefault() {}, dataTransfer: { setData: (k, v) => data.set(k, v), getData: k => data.get(k), effectAllowed: "" } };
    await act(async () => root.findByProps({ "aria-label": "Opportunity Morgan family" }).props.onDragStart(event));
    await act(async () => root.findByProps({ "aria-label": "Evaluation booked opportunities" }).props.onDrop(event));
    assert.equal(labeled(root, "Move Morgan family to stage").props.value, "Evaluation booked");
    for (const b of root.findAllByType("button")) assert.equal(b.findAllByType("select").length, 0, "No select nested in a button");
  } finally { await act(async () => r.unmount()); }
});
test("opportunity drawer edits are reflected in the board without a server save", async () => {
  const r = await mount(Pipeline);
  try {
    const root = r.root;
    await act(async () => root.findByProps({ "aria-label": "Open opportunity details for Morgan family" }).props.onClick());
    const name = root.findAllByType("input").find(n => n.props.value === "Morgan family");
    assert.ok(name);
    await act(async () => name.props.onChange({ target: { value: "Reviewed sample family" } }));
    await act(async () => button(root, "Save in preview").props.onClick());
    assert.ok(root.findByProps({ "aria-label": "Open opportunity details for Reviewed sample family" }));
    assert.match(text(root), /local preview/);
  } finally { await act(async () => r.unmount()); }
});
test("workflow settings persist across tabs and remain isolated between sample workflows", async () => {
  const r = await mount(Workflow, "?screen=builder");
  try {
    const root = r.root;
    await act(async () => button(root, "Settings").props.onClick());
    await act(async () => root.findByProps({ "aria-label": "Allow re-entry" }).props.onChange({ target: { value: "Yes" } }));
    await act(async () => button(root, "Builder").props.onClick());
    await act(async () => button(root, "Settings").props.onClick());
    assert.equal(root.findByProps({ "aria-label": "Allow re-entry" }).props.value, "Yes");
    await act(async () => button(root, "Workflows list").props.onClick());
    await act(async () => button(root, "Open builder", 1).props.onClick());
    const trigger = root.findByProps({ "aria-label": "Trigger type" });
    assert.equal(trigger.props.value, "Evaluation booking updated");
    assert.ok(trigger.findAllByType("option").some(n => text(n) === trigger.props.value));
    await act(async () => button(root, "Workflows list").props.onClick());
    await act(async () => button(root, "Open builder", 2).props.onClick());
    await act(async () => button(root, "Settings").props.onClick());
    assert.equal(root.findByProps({ "aria-label": "Allow re-entry" }).props.value, "No");
    const hold = root.findByProps({ "aria-label": "Respect manual hold" });
    assert.equal(hold.props.disabled, true);
    await act(async () => hold.props.onChange({ target: { value: "No" } }));
    assert.equal(root.findByProps({ "aria-label": "Respect manual hold" }).props.value, "Yes");
  } finally { await act(async () => r.unmount()); }
});
test("safe workflow plan reflects edited nodes and never claims an action executed", async () => {
  const r = await mount(Workflow, "?screen=builder");
  try {
    const root = r.root;
    const step = root.findByProps({ "aria-label": "Wait before follow-up action name" });
    await act(async () => step.props.onChange({ target: { value: "Review the edited wait" } }));
    await act(async () => button(root, "Test workflow").props.onClick());
    const modal = root.findByProps({ role: "dialog" });
    assert.match(text(modal), /Review the edited wait/);
    assert.match(text(modal), /not sent/);
    assert.match(text(modal), /not evaluated/);
    assert.match(text(modal), /Non-executing plan/);
  } finally { await act(async () => r.unmount()); }
});
