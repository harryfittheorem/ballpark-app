import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

// No browser or network: exercise the rendered prototype and its actual state.
let server, Proposed, Current;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.HTMLElement = class {};
globalThis.window = { setTimeout: () => 0 };
globalThis.document = {
  activeElement: null, querySelectorAll: () => [], querySelector: () => null,
  addEventListener() {}, removeEventListener() {},
};
globalThis.fetch = () => { throw new Error("A design preview must not contact an API"); };
before(async () => {
  server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("../", import.meta.url)),
    cacheDir: fileURLToPath(new URL("../../../generated-artifacts/crm-smart-preview-cache/", import.meta.url)),
    plugins: [react()], optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom",
  });
  ({ Proposed } = await server.ssrLoadModule("/src/components/mockups/crm-contact-smartlists/Proposed.tsx"));
  ({ Current } = await server.ssrLoadModule("/src/components/mockups/crm-contact-smartlists/Current.tsx"));
});
after(async () => { await server?.close(); });
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : (node?.children ?? []).map(text).join("");
const button = (root, label) => {
  const match = root.findAllByType("button").find(n => text(n).trim() === label);
  assert.ok(match, `Missing button: ${label}`); return match;
};
const startsButton = (root, prefix) => {
  const match = root.findAllByType("button").find(n => text(n).trim().startsWith(prefix));
  assert.ok(match, `Missing button starting with: ${prefix}`); return match;
};
const label = (root, value) => root.findByProps({ "aria-label": value });
const click = async node => act(async () => { node.props.onClick(); });
const change = async (node, value) => act(async () => { node.props.onChange({ target: { value } }); });
const rows = root => root.findByType("tbody").findAllByType("tr");
const all = async root => click(startsButton(root, "All contacts"));
async function mount(Component = Proposed) {
  let renderer; await act(async () => { renderer = create(React.createElement(Component)); });
  return renderer;
}
async function withPreview(fn, Component) {
  const r = await mount(Component);
  try { await fn(r.root); } finally { await act(async () => r.unmount()); }
}

test("extracted current Contacts uses its local adapter, not a live API", () => withPreview(async root => {
  assert.equal(rows(root).length, 6);
  assert.ok(text(root).includes("Taylor Bennett"));
}, Current));

test("reactivation example recalculates and all contacts restores eight samples", () => withPreview(async root => {
  assert.equal(rows(root).length, 8);
  await click(startsButton(root, "Reactivation · expired packages"));
  assert.equal(rows(root).length, 2);
  assert.ok(text(rows(root)[0]).includes("Casey Reed"));
  await all(root); assert.equal(rows(root).length, 8);
}));

test("all original status tabs and quick filters remain directly available", () => withPreview(async root => {
  const expected = [
    ["All contacts",8],["Leads only",1],["Paying customers",4],
    ["Autopay members",2],["Active packages",2],["Former / expired",2],["Needs review",1],
  ];
  for (const [name,count] of expected) {
    await click(startsButton(root, name));
    assert.equal(rows(root).length, count, name);
  }
  await all(root);
  await change(label(root, "Filter contacts by owner"), "Maya Chen");
  assert.equal(rows(root).length, 4);
  await change(label(root, "Filter contacts by source"), "Referral");
  assert.equal(rows(root).length, 3);
  await change(label(root, "Filter contacts by stage"), "Enrolled");
  assert.equal(rows(root).length, 1);
  await change(label(root, "Filter contacts by plan"), "10-session hitting package");
  assert.equal(rows(root).length, 1);
  await change(label(root, "Sort contacts"), "name");
  assert.ok(text(rows(root)[0]).includes("Taylor Bennett"));
  assert.equal(root.findAllByProps({ "aria-label": "Filter field" }).length, 0, "Advanced filters stay optional");
}));

test("saved Smart Lists restore the built-in status, quick filters and sorting too", () => withPreview(async root => {
  await click(startsButton(root, "Active packages"));
  await change(label(root, "Filter contacts by source"), "Referral");
  await change(label(root, "Sort contacts"), "name");
  await click(button(root, "Save current filters"));
  await change(root.findByProps({ placeholder: "e.g. Packages to reactivate" }), "Package referrals");
  await click(button(root, "Save Smart List"));
  await all(root);
  await click(startsButton(root, "Package referrals"));
  assert.equal(rows(root).length, 1);
  assert.equal(label(root, "Filter contacts by source").props.value, "Referral");
  assert.equal(label(root, "Sort contacts").props.value, "name");
  assert.equal(root.findAllByProps({ "aria-label": "Filter field" }).length, 0);
}));

test("contact dates are visible and all date filters use real date inputs", () => withPreview(async root => {
  assert.equal(rows(root)[0].findAllByType("time").length, 3);
  await click(button(root, "Advanced filters"));
  await click(button(root, "Add nested group"));
  for (const [field,cutoff,count] of [
    ["Date created","2026-09-01",4],
    ["Updated date","2026-11-29",4],
    ["Last activity date","2026-11-01",1],
    ["Expiry","2026-12-01",2],
  ]) {
    await change(label(root, "Filter field"), field);
    assert.equal(label(root, "Filter value").props.type, "date", field);
    await change(label(root, "Filter operator"), "before");
    await change(label(root, "Filter value"), cutoff);
    assert.equal(rows(root).length, count, field);
  }
}));

test("create, apply, remove and bulk-apply contact tags locally", () => withPreview(async root => {
  await all(root);
  await click(label(root, "Edit tags for Casey Reed"));
  await click(button(root, "Create new tag"));
  await change(root.findByProps({ placeholder: "e.g. Summer clinic" }), "Winter demo");
  await click(button(root, "Create tag"));
  await click(button(root, "Winter demoAdd"));
  assert.ok(button(root, "Winter demoAdded"));
  await click(button(root, "Winter demoAdded"));
  assert.ok(button(root, "Winter demoAdd"));
  await click(label(root, "Close contact"));
  await change(label(root, "Select Casey Reed"), "");
  await change(label(root, "Choose bulk tag"), "Winter demo");
  await click(button(root, "Add tag"));
  await click(label(root, "Edit tags for Casey Reed"));
  assert.ok(button(root, "Winter demoAdded"));
}));

test("Smart Lists save search, reopen, rename, update and delete without deleting contacts", () => withPreview(async root => {
  await all(root);
  await change(label(root, "Search contacts"), "Riley");
  assert.equal(rows(root).length, 1);
  await click(button(root, "Save as Smart List"));
  await change(root.findByProps({ placeholder: "e.g. Packages to reactivate" }), "Riley follow-up");
  await click(button(root, "Save Smart List"));
  await all(root);
  assert.equal(label(root, "Search contacts").props.value, "");
  await click(startsButton(root, "Riley follow-up"));
  assert.equal(label(root, "Search contacts").props.value, "Riley");
  assert.equal(rows(root).length, 1);
  await click(button(root, "Rename / update"));
  await change(root.findByProps({ placeholder: "e.g. Packages to reactivate" }), "Riley review");
  await click(button(root, "Update list"));
  await change(label(root, "Search contacts"), "Taylor");
  assert.ok(text(root).includes("Unsaved criteria or search changes"));
  await click(button(root, "Update list"));
  await click(button(root.findAllByProps({ role: "dialog" }).at(-1), "Update list"));
  await all(root);
  await click(startsButton(root, "Riley review"));
  assert.equal(label(root, "Search contacts").props.value, "Taylor");
  assert.equal(rows(root).length, 1);
  await click(button(root, "Delete list"));
  await click(button(root, "Delete Smart List"));
  await all(root);
  assert.equal(rows(root).length, 8);
  assert.equal(root.findAllByType("button").filter(n => text(n).startsWith("Riley review")).length, 0);
}));

test("nested AND/OR rules change actual matching rows and clear hidden selections", () => withPreview(async root => {
  await all(root);
  await change(label(root, "Select visible contacts"), "");
  assert.equal(label(root, "Select visible contacts").props.checked, true);
  await click(button(root, "Advanced filters"));
  await click(button(root, "Add nested group"));
  assert.equal(rows(root).length, 3); // Referral
  assert.equal(label(root, "Select visible contacts").props.checked, false);
  await click(button(root, "Add condition")); // OR New inquiry
  assert.equal(rows(root).length, 4);
  await change(label(root, "Rule group match mode"), "AND");
  assert.equal(rows(root).length, 1); // Referral AND New inquiry
  await change(label(root, "Rule group match mode"), "OR");
  assert.equal(rows(root).length, 4);
}));

test("athlete tags and membership rules cannot combine different siblings", () => withPreview(async root => {
  await all(root);
  await click(label(root, "Edit tags for Taylor Bennett"));
  await change(root.findAllByType("select").find(n => n.props.value === "Contact / household"), "Athlete");
  await change(root.findAllByType("select").find(n => n.props.value === "a3"), "a3b");
  await click(button(root, "Call backAdd"));
  await click(label(root, "Close contact"));
  await click(button(root, "Advanced filters"));
  await click(button(root, "Add nested group"));
  await change(label(root, "Filter field"), "Customer status");
  await change(label(root, "Filter value"), "Active package");
  await change(label(root, "Tag filter scope"), "Athlete");
  const tagChoice = root.findAllByType("label").find(n => text(n) === "Call back").findByType("input");
  await act(async () => tagChoice.props.onChange({ target: { checked: true } }));
  assert.equal(rows(root).length, 0); // Avery's package is not Miles's tag.
  await change(label(root, "Filter value"), "Lead");
  assert.equal(rows(root).length, 1);
  assert.ok(text(rows(root)[0]).includes("Taylor Bennett"));
}));
