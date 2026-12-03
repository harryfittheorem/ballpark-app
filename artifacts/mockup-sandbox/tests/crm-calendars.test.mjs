import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

let server, Calendars;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = () => { throw new Error("Calendar designs must not call a live API"); };
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async () => { throw new Error("Clipboard denied"); } } } });
before(async () => {
  server = await createServer({
    configFile: false, root: fileURLToPath(new URL("../", import.meta.url)),
    cacheDir: fileURLToPath(new URL("../../../generated-artifacts/crm-calendar-preview-cache/", import.meta.url)),
    plugins: [react()], optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom",
  });
  ({ Calendars } = await server.ssrLoadModule("/src/components/mockups/crm-lead-calendars/Calendars.tsx"));
});
after(async () => { await server?.close(); });
const text = n => typeof n === "string" || typeof n === "number" ? String(n) : (n?.children || []).map(text).join("");
const button = (root, label) => {
  const result = root.findAllByType("button").find(n => text(n).trim() === label);
  assert.ok(result, `Missing button: ${label}`); return result;
};
const field = (root, name, type = "input") => {
  const label = root.findAllByType("label").find(n => text(n.children[0]) === name);
  assert.ok(label, `Missing field: ${name}`); return label.findByType(type);
};
const click = node => act(async () => { await node.props.onClick(); });
const change = (node, value) => act(async () => { node.props.onChange({ target: { value } }); });
const rows = root => root.findByType("tbody").findAllByType("tr");
async function preview(screen, run) {
  globalThis.window = {
    location: new URL(`https://prototype.test/?screen=${screen}`),
    history: { replaceState(_state, _title, url) { window.location = new URL(url); } },
    setTimeout: () => 0, confirm: () => true,
  };
  let renderer; await act(async () => { renderer = create(React.createElement(Calendars)); });
  try { await run(renderer.root); } finally { await act(async () => renderer.unmount()); }
}
test("directory filters personal/shared calendars and appointment types locally", () => preview("directory", async root => {
  assert.equal(rows(root).length, 4);
  await change(root.findByProps({ "aria-label": "Filter by calendar ownership" }), "Shared pool");
  assert.equal(rows(root).length, 2);
  await change(root.findByProps({ "aria-label": "Filter by appointment type" }), "Assessment");
  assert.equal(rows(root).length, 1);
  await change(root.findByProps({ "aria-label": "Search calendars" }), "Not a calendar");
  assert.match(text(root), /No calendars found/);
}));
test("new calendar validates, saves and appears in the directory", () => preview("directory", async root => {
  await click(button(root, "New calendar"));
  await click(button(root, "Save changes"));
  assert.match(text(root), /Add a calendar name/);
  await change(field(root, "Calendar name"), "Local reassessment");
  await change(field(root, "Appointment type", "select"), "Reassessment");
  await click(button(root, "Save changes"));
  assert.match(text(root), /Calendar saved in this local preview/);
  await click(button(root, "All calendars"));
  assert.equal(rows(root).length, 5);
  assert.ok(rows(root).some(r => text(r).includes("Local reassessment")));
}));
test("availability rejects reversed windows and supports extra weekly windows", () => preview("availability", async root => {
  await change(root.findByProps({ "aria-label": "Monday end time" }), "13:00");
  await click(button(root, "Save changes"));
  assert.ok(root.findAllByProps({ role: "alert" }).length > 0, "Invalid time window must show an error");
  await change(root.findByProps({ "aria-label": "Monday end time" }), "19:00");
  await click(button(root, "Add window"));
  assert.equal(root.findAllByProps({ "aria-label": "Monday start time" }).length, 2);
}));
test("preview of an unsaved new calendar uses that draft", () => preview("directory", async root => {
  await click(button(root, "New calendar"));
  await change(field(root, "Calendar name"), "Draft evaluation");
  await click(button(root, "Preview booking page"));
  assert.match(text(root), /Draft evaluation/);
  assert.equal(root.findAllByProps({ "aria-label": "CRM navigation" }).length, 0, "Prospects do not see staff navigation");
}));
test("prospect booking validates details, keeps consent optional, and supports cancel/reschedule", () => preview("booking", async root => {
  assert.equal(root.findAllByProps({ "aria-label": "CRM navigation" }).length, 0);
  const slots = () => root.findByProps({ className: "cl-time-slots" }).findAllByType("button");
  assert.ok(slots().some(n => n.props.disabled), "Sample conflict must block a slot");
  await click(slots().find(n => !n.props.disabled));
  await click(button(root, "Review visit"));
  assert.match(text(root), /Add the guardian name/);
  await change(field(root, "Parent / guardian name"), "Avery Example");
  await change(field(root, "Email address"), "avery@example.test");
  await change(field(root, "Athlete name"), "Eli Example");
  await click(button(root, "Review visit"));
  assert.match(text(root), /Not opted in/);
  await click(button(root, "Confirm sample visit"));
  assert.match(text(root), /LOCAL PREVIEW CONFIRMATION/);
  await click(button(root, "Reschedule sample"));
  assert.ok(slots().some(n => !n.props.disabled));
  await click(slots().find(n => !n.props.disabled));
  await click(button(root, "Review visit"));
  await click(button(root, "Confirm sample visit"));
  await click(button(root, "Cancel sample"));
  assert.match(text(root), /Sample booking cancelled/);
}));
test("timezone selection converts displayed slot times instead of relabeling them", () => preview("booking", async root => {
  const slots = () => root.findByProps({ className: "cl-time-slots" }).findAllByType("button");
  const before = text(slots()[0]);
  await change(root.findByProps({ "aria-label": "Booking timezone" }), "America/New_York");
  assert.notEqual(text(slots()[0]), before);
}));
