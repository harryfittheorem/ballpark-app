import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

let server, Proposed;
const copied = [];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.HTMLElement = class HTMLElement {};
globalThis.fetch = () => { throw new Error("Calendar previews must not contact an API"); };
Object.defineProperty(globalThis, "navigator", {
  configurable: true, value: { clipboard: { writeText: async value => { copied.push(value); } } },
});
const text = node => typeof node === "string" || typeof node === "number"
  ? String(node) : (node?.children ?? []).map(text).join("");
function button(root, label, partial = false) {
  const result = root.findAllByType("button").find(node =>
    partial ? text(node).includes(label) : text(node).trim() === label);
  assert.ok(result, `Button missing: ${label}`);
  return result;
}
const click = node => act(async () => { await node.props.onClick(); });
const change = (node, value) => act(async () => { node.props.onChange({ target: { value } }); });
const byId = (root, id) => root.findByProps({ id });
before(async () => {
  server = await createServer({
    configFile: false, root: fileURLToPath(new URL("../", import.meta.url)),
    cacheDir: fileURLToPath(new URL("../../../generated-artifacts/crm-calendar-simplify-cache/", import.meta.url)),
    plugins: [react()], optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom",
  });
  ({ Proposed } = await server.ssrLoadModule("/src/components/mockups/crm-calendar-simplify/Proposed.tsx"));
});
after(async () => { await server?.close(); });
async function preview(step, run) {
  const listeners = {};
  globalThis.window = {
    location: new URL(`https://prototype.test/${step ? `?step=${step}` : ""}`),
    setTimeout: () => 0, clearTimeout() {}, scrollTo() {}, confirm: () => true, prompt() {},
    addEventListener(name, handler) { listeners[name] = handler; },
    removeEventListener(name) { delete listeners[name]; },
    __listeners: listeners,
  };
  globalThis.document = {
    querySelector: () => null, activeElement: null,
    addEventListener() {}, removeEventListener() {},
  };
  let renderer;
  await act(async () => { renderer = create(React.createElement(Proposed)); });
  try { await run(renderer.root); } finally { await act(async () => renderer.unmount()); }
}
async function fillDetails(root, name = "Assessment for review") {
  await change(byId(root, "ccp-name"), name);
  await change(byId(root, "ccp-service"), "sample-assessment");
  await change(byId(root, "ccp-cage"), "Cage 1");
  await click(button(root, "Maya Chen", true));
}
test("timezone is account-derived, with no redundant timezone or duration entry", () => preview("", async root => {
  assert.match(text(root), /From account settings/);
  assert.match(text(root), /America\/Chicago/);
  assert.equal(root.findAllByType("select").filter(node => text(node).includes("America/")).length, 0);
  await change(byId(root, "ccp-service"), "sample-reassessment");
  assert.match(text(root), /45 minute visit/);
}));
test("details validation prevents advance and preserves entries across steps", () => preview("", async root => {
  await click(button(root, "Continue to hours"));
  assert.match(text(root), /Add a name families will recognize/);
  await fillDetails(root);
  await click(button(root, "Continue to hours"));
  assert.match(text(root), /Apply the same hours to selected days/);
  await click(button(root, "Back"));
  assert.equal(byId(root, "ccp-name").props.value, "Assessment for review");
  assert.equal(byId(root, "ccp-service").props.value, "sample-assessment");
}));
test("hours apply only to selected days and empty availability cannot advance", () => preview("", async root => {
  await fillDetails(root);
  await click(button(root, "Continue to hours"));
  await click(button(root, "Review calendar"));
  assert.match(text(root), /Add at least one open time/);
  await click(button(root, "Mon"));
  await click(button(root, "Wed"));
  await click(button(root, "Apply"));
  assert.equal(root.findByProps({ "aria-label": "Monday window 1 starts" }).props.value, "09:00");
  assert.equal(root.findByProps({ "aria-label": "Wednesday window 1 ends" }).props.value, "17:00");
  assert.equal(root.findAllByProps({ "aria-label": "Tuesday window 1 starts" }).length, 0);
  await click(button(root, "Review calendar"));
  assert.ok(button(root, "Activate calendar"));
}));
test("overlapping hours and zero booking horizon are rejected", () => preview("hours", async root => {
  await change(root.findByProps({ "aria-label": "Monday window 2 starts" }), "11:00");
  await click(button(root, "Review calendar"));
  assert.match(text(root), /Monday has overlapping hours/);
  await change(root.findByProps({ "aria-label": "Monday window 2 starts" }), "13:00");
  await click(button(root, "Advanced booking rules", true));
  await change(byId(root, "ccp-rule-horizon"), "0");
  await click(button(root, "Review calendar"));
  assert.match(text(root), /Choose at least one day/);
}));
test("saved incomplete draft survives another unsaved creation attempt", () => preview("", async root => {
  await change(byId(root, "ccp-name"), "Saved draft name");
  await click(button(root, "Exit setup"));
  assert.equal(root.findAllByProps({ role: "dialog" }).length, 1);
  await click(button(root, "Keep editing"));
  assert.equal(byId(root, "ccp-name").props.value, "Saved draft name");
  await click(button(root, "Exit setup"));
  await click(button(root, "Save draft · preview only"));
  await click(button(root, "New calendar"));
  await change(byId(root, "ccp-name"), "Unsaved second calendar");
  await click(button(root, "Exit setup"));
  await click(button(root, "Discard current changes"));
  await click(button(root, "Resume setup"));
  assert.equal(byId(root, "ccp-name").props.value, "Saved draft name");
}));
test("visitor preview is separate from activation and activation stays local", () => preview("review", async root => {
  await click(button(root, "Preview booking page"));
  assert.equal(root.findAllByProps({ role: "dialog" }).length, 1);
  assert.match(text(root), /local visitor-page illustration/);
  assert.match(text(root), /without a membership login/);
  assert.match(text(root), /signed-in classes and credits flow/);
  await click(button(root, "Close preview"));
  await click(button(root, "Activate calendar"));
  assert.match(text(root), /Preview activation complete/);
  await click(button(root, "Copy booking link"));
  assert.match(copied.at(-1), /^https:\/\/clubhouse\.example\.test\/book-lead\//);
  await click(button(root, "Calendars"));
  assert.match(text(root), /Hitting assessment · Frisco/);
  await change(root.findByProps({ "aria-label": "Search calendars" }), "Does not exist");
  assert.match(text(root), /No matching calendars/);
}));
test("special dates keep coach-specific multi-window overrides and reject duplicates", () => preview("hours", async root => {
  await click(button(root, "Time off & special hours", true));
  await change(byId(root, "ccp-exception-date"), "2026-12-18");
  await change(byId(root, "ccp-exception-host"), "sample-maya");
  await change(byId(root, "ccp-exception-kind"), "special");
  const extra = root.findAllByType("button").filter(node => text(node).trim() === "Add another time").at(-1);
  await click(extra);
  await change(root.findByProps({ "aria-label": "Special hours window 2 starts" }), "11:00");
  await click(button(root, "Add date"));
  assert.match(text(root), /Special-time windows cannot overlap/);
  await change(root.findByProps({ "aria-label": "Special hours window 2 starts" }), "13:00");
  await click(button(root, "Add date"));
  assert.match(text(root), /2026-12-18/);
  assert.match(text(root), /Maya Chen/);
  await change(byId(root, "ccp-exception-date"), "2026-12-18");
  await change(byId(root, "ccp-exception-host"), "sample-maya");
  await click(button(root, "Add date"));
  assert.match(text(root), /already an entry for this date and coach/);
}));
test("Escape closes the visitor dialog without activating a calendar", () => preview("review", async root => {
  await click(button(root, "Preview booking page"));
  assert.equal(root.findAllByProps({ role: "dialog" }).length, 1);
  await act(async () => { window.__listeners.keydown({ key: "Escape" }); });
  assert.equal(root.findAllByProps({ role: "dialog" }).length, 0);
  assert.ok(button(root, "Activate calendar"));
}));
