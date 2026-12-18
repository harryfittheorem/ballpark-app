const { test, beforeEach } = require("node:test");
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
require.extensions[".ts"] = load; require.extensions[".tsx"] = load;
require.extensions[".css"] = m => { m.exports = {}; };
const model = require("../lib/crm/contacts-model.ts");
const rules = require("../lib/crm/contact-rules.ts");
const Contacts = require("../components/crm/CRMContactsExperience.tsx").default;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { confirm: () => false, addEventListener: () => {}, removeEventListener: () => {} };
const now = Date.parse("2026-11-29T12:00:00Z");
const member = changes => ({ id: "m1", plan: "Ten lessons", type: "otc", status: "active", remaining: 4, expires_at: null, expiry_known: true, started_at: "2026-11-01T00:00:00Z", subscription: false, ending: false, ...changes });
const contact = changes => ({
  id: "family:one", family_id: "one", name: "Test parent", email: "", note: "", owner: "", source: "", phone: "+15005550101",
  version: 0, updated_at: "2026-11-28T00:00:00Z", athletes: [{ id: "kid1", name: "Test athlete", memberships: [member({})] }],
  opportunities: [{ thread_id: "thread1", kid_id: "kid1", athlete: "Test athlete", stage: "Enrolled", owner: null, source: "referral", program: "Lessons", next_action: "Review", updated_at: null }],
  ...changes,
});
test("package requires sessions AND valid expiry; missing expiry schema is unknown, not unlimited", () => {
  for (const [patch, expected] of [
    [{}, "package"], [{ remaining: 0, expires_at: "2027-01-01" }, "former"],
    [{ remaining: 5, expires_at: "2026-01-01" }, "former"],
    [{ expiry_known: false }, "review"], [{ remaining: null }, "review"],
    [{ expires_at: "invalid" }, "review"], [{ status: "paused" }, "review"],
    [{ status: "cancelled" }, "former"], [{ started_at: "2027-01-01" }, "review"],
  ]) assert.equal(model.membershipKind(member(patch), now), expected);
});
test("active autopay requires recurring plan, subscription evidence and no ending flag", () => {
  assert.equal(model.membershipKind(member({ type: "eft", subscription: true }), now), "autopay");
  assert.equal(model.membershipKind(member({ type: "eft" }), now), "review");
  assert.equal(model.membershipKind(member({ type: "eft", subscription: true, ending: true }), now), "review");
});
test("mixed households retain athlete status, paid tabs overlap, unlinked identity is never lead-only", () => {
  const c = contact({ athletes: [{ id: "kid1", name: "Paid athlete", memberships: [member({})] }, { id: "kid2", name: "Lead athlete", memberships: [] }] });
  assert.deepEqual([...model.contactKinds(c, now)].sort(), ["lead", "package"]);
  assert.equal(model.inContactSegment(c, "paying", now), true);
  assert.equal(model.inContactSegment(c, "package", now), true);
  assert.equal(model.inContactSegment(c, "lead", now), false);
  assert.equal(model.inContactSegment(contact({ family_id: null, athletes: [] }), "lead", now), false);
  assert.equal(model.inContactSegment(contact({ family_id: null, athletes: [] }), "review", now), true);
});
test("stable stage IDs and historical names survive opportunity stage renames", () => {
  const c = contact({});
  c.opportunities[0] = { ...c.opportunities[0], stage_id: "stable-stage-id", stage: "New display label",
    stage_keys: ["stable-stage-id", "New display label", "Enrolled", "Old display label"] };
  for (const stage of ["stable-stage-id", "Old display label", "Enrolled"]) {
    assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, stage }, now).length, 1);
  }
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, stage: "Unrelated" }, now).length, 0);
});
test("plan and stage conditions cannot accidentally match different siblings", () => {
  const c = contact({ athletes: [{ id: "kid1", name: "Paid athlete", memberships: [member({})] }, { id: "kid2", name: "Lead athlete", memberships: [] }],
    opportunities: [...contact({}).opportunities, { ...contact({}).opportunities[0], thread_id: "t2", kid_id: "kid2", stage: "New inquiry" }] });
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, plan: "Ten lessons", stage: "New inquiry" }, now).length, 0);
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, plan: "Ten lessons", stage: "Enrolled" }, now).length, 1);
});
const advanced = (conditions, changes = {}) => ({ ...rules.emptyAdvanced(), groups: [
  { id: "group", join: "AND", rules: conditions.map(([field, op, value], i) => ({ id: `r${i}`, field, op, value })) },
], ...changes });
test("advanced rules bind tags, plans and balances to the same athlete and membership", () => {
  const c = contact({ athletes: [
    { id: "kid1", name: "Paid athlete", memberships: [member({ plan: "Current" }), member({ id: "old", plan: "Old", status: "expired", remaining: 0 })], tags: [] },
    { id: "kid2", name: "Lead athlete", memberships: [], tags: [{ id: "clinic", name: "Clinic", entity: "athlete" }] },
  ] });
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, advanced: advanced([["status", "eq", "package"]], { tagScope: "athlete", tagIds: ["clinic"] }) }, now).length, 0);
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, advanced: advanced([["status", "eq", "lead"]], { tagScope: "athlete", tagIds: ["clinic"] }) }, now).length, 1);
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, advanced: advanced([["plan", "eq", "Old"], ["remaining", "gt", "0"]]) }, now).length, 0);
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, plan: "Old", advanced: advanced([["status", "eq", "package"]]) }, now).length, 0);
});
test("date rules use real UTC dates and unknown values never satisfy negative comparisons", () => {
  const c = contact({ created_at: "2026-11-28T23:00:00-06:00", last_activity_at: null, sms_permission: "unknown",
    athletes: [{ id: "kid1", name: "Unknown", memberships: [member({ remaining: null, expiry_known: false })] }] });
  assert.equal(rules.matchesContactRules(c, advanced([["created", "eq", "2026-11-29"]]), now), true);
  assert.equal(rules.matchesContactRules(c, advanced([["activity", "before", "2026-11-29"]]), now), false);
  assert.equal(rules.matchesContactRules(c, advanced([["remaining", "ne", "0"]]), now), false);
  assert.equal(rules.matchesContactRules(c, advanced([["status", "ne", "former"]]), now), false);
  assert.equal(rules.matchesContactRules(c, advanced([["permission", "ne", "recorded"]]), now), false);
});
test("nested OR, tag any/all/none and text search evaluate current records", () => {
  const c = contact({ tags: [{ id: "one", name: "Winter reactivation", entity: "family" }] });
  const query = advanced([["name", "eq", "Nobody"]]);
  query.groups.push({ id: "other", join: "AND", rules: [{ id: "other-rule", field: "status", op: "eq", value: "package" }] });
  query.join = "OR";
  assert.equal(rules.matchesContactRules(c, query, now), true);
  assert.equal(rules.matchesContactRules(c, { ...query, tagIds: ["one"], tagMode: "all" }, now), true);
  assert.equal(rules.matchesContactRules(c, { ...query, tagIds: ["one"], tagMode: "none" }, now), false);
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, query: "winter" }, now).length, 1);
  const unlinked = contact({ family_id: null, athletes: [] });
  query.groups[0].rules[0].value = unlinked.name;
  assert.equal(rules.matchesContactRules(unlinked, query, now), true, "A contact condition in an OR group does not require an athlete");
  assert.equal(rules.matchesContactRules(unlinked, { ...query, tagScope: "athlete", tagMode: "none", tagIds: ["one"] }, now), false);
});
let data, writes, fail, transportPreview;
beforeEach(() => {
  transportPreview = true;
  data = { contacts: [contact({})], lists: [], generated_at: new Date(now).toISOString() }; writes = []; fail = false;
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url, "https://portal.example.test");
    assert.ok(["/api/crm/contacts", "/api/crm/contact-workspace"].includes(parsed.pathname));
    assert.equal(parsed.searchParams.get("preview"), transportPreview ? "1" : null);
    assert.equal(parsed.searchParams.get("location_id"), "test-location");
    if (parsed.pathname === "/api/crm/contact-workspace") {
      const row = data.contacts[0];
      const workspace = () => ({ contact: { ...structuredClone(row), timezone: row.timezone || "America/Chicago" },
        threads: row.opportunities.map(o => ({ id: o.thread_id, ...o, parent: row.name, phone: row.phone })),
        version: 1, activity: { items: [], next_cursor: null } });
      if (options.method === "POST") {
        const c = JSON.parse(options.body).command; writes.push(c);
        if (fail) return jsonResponse({ error: "Contact service unavailable; draft kept" }, false, 503);
        assert.equal(c.kind, "profile_save");
        Object.assign(row, c.data, { version: row.version + 1 });
      }
      return jsonResponse({ workspace: workspace() });
    }
    if (options.method === "POST") {
      const body = JSON.parse(options.body); assert.equal(body.location_id, "test-location"); const c = body.command; writes.push(c);
      if (fail) return jsonResponse({ error: "Contact changed; refresh before saving" }, false, 503);
      if (c.kind === "list_save") {
        const old = data.lists.find(l => l.id === c.id);
        data.lists = [...data.lists.filter(l => l.id !== c.id), { ...c, version: (old?.version || 0) + 1 }];
      } else if (c.kind === "list_delete") data.lists = data.lists.filter(l => l.id !== c.id);
      else if (c.kind === "contact_save") data.contacts[0] = { ...data.contacts[0], ...c.data, version: 1 };
      else if (c.kind === "contact_create") data.contacts.push(contact({ id: `thread:${c.id}`, family_id: null, name: c.name, phone: c.phone, athletes: [], opportunities: [] }));
      else if (c.kind === "tag_define") data.tags.push({ id: crypto.randomUUID(), name: c.name, entity: c.entity });
      else if (c.kind === "tag_update") {
        const tag = data.tags.find(tag => tag.id === c.tag_id);
        data.contacts = data.contacts.map(row => c.targets.some(target => target.contact_id === row.id)
          ? { ...row, tags: c.operation === "add" ? [...(row.tags || []).filter(t => t.id !== tag.id), tag] : (row.tags || []).filter(t => t.id !== tag.id) } : row);
      } else if (c.kind === "filter_preview") data.matching_ids = model.filterContacts(data.contacts, c.filters, now).map(c => c.id);
      else assert.fail("Unexpected command " + c.kind);
    }
    return jsonResponse({ data: structuredClone(data) });
  };
});
function jsonResponse(body, ok = true, status = ok ? 200 : 503) {
  const raw = JSON.stringify(body);
  return {
    ok,
    status,
    headers: { get: () => "application/json" },
    text: async () => raw,
    json: async () => JSON.parse(raw),
  };
}
const text = n => typeof n === "string" || typeof n === "number" ? String(n) : (n?.children || []).map(text).join("");
const button = (r, label) => { const b = r.root.findAllByType("button").find(b => text(b).trim() === label); assert.ok(b, `Missing ${label}`); return b; };
async function perform(fn) { await act(async () => { await fn(); await new Promise(resolve => setTimeout(resolve, 0)); }); }
async function mount(privateAccess = false) {
  let r; await perform(() => { r = create(React.createElement(Contacts, {
    preview: transportPreview,
    locationId: "test-location", locationName: "Test facility", refreshToken: "one", busy: false, privateAccess,
    intake: React.createElement("p", null, "Existing intake"), detail: React.createElement("p", null, "Existing audited stage form"),
    feedback: null, onOpenThread() {}, onEditOpportunity() {},
    CallControl: props => React.createElement("span", { "data-call-thread": props.threadId }, "Call " + props.contactName),
  })); }); return r;
}
test("contact calls require the exact linked conversation when multiple athletes have opportunities", async () => {
  data.contacts[0].opportunities.push({ ...data.contacts[0].opportunities[0], thread_id: "thread2", athlete: "Second athlete" });
  const r = await mount();
  await perform(() => button(r, "Test parentNative family linked").props.onClick());
  assert.equal(r.root.findAll(n => n.props["data-call-thread"]).length, 0);
  const select = r.root.findAllByType("select").find(s => s.findAllByType("option").some(o => o.props.value === "thread2"));
  assert.ok(select);
  await perform(() => select.props.onChange({ target: { value: "thread2" } }));
  assert.equal(r.root.findAll(n => n.props["data-call-thread"])[0].props["data-call-thread"], "thread2");
  assert.equal(writes.length, 0);
  await perform(() => r.unmount());
});
test("saved lists persist through remount, restore plan/search, support rename and delete without contacting a provider", async () => {
  let r = await mount();
  assert.equal(writes.length, 0);
  await perform(() => r.root.findByProps({ "aria-label": "Filter contacts by plan" }).props.onChange({ target: { value: "Ten lessons" } }));
  await perform(() => button(r, "Save current filters").props.onClick());
  const dialog = r.root.findByProps({ "aria-label": "Save contact list" });
  await perform(() => dialog.findByType("input").props.onChange({ target: { value: "Package customers" } }));
  await perform(() => dialog.findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(writes[0].filters.plan, "Ten lessons");
  const savedId = writes[0].id;
  await perform(() => r.unmount()); r = await mount();
  await perform(() => r.root.findByProps({ "aria-label": "Saved Smart Lists" }).findAllByType("button").find(b => text(b).startsWith("Package customers")).props.onClick());
  assert.equal(r.root.findByProps({ "aria-label": "Filter contacts by plan" }).props.value, "Ten lessons");
  await perform(() => button(r, "Update / rename list").props.onClick());
  await perform(() => r.root.findByProps({ "aria-label": "Save contact list" }).findByType("input").props.onChange({ target: { value: "Lesson packs" } }));
  await perform(() => r.root.findByProps({ "aria-label": "Save contact list" }).findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(writes[1].id, savedId); assert.equal(writes[1].version, 1);
  await perform(() => button(r, "Delete list").props.onClick());
  await perform(() => r.root.findByProps({ "aria-label": "Delete saved list" }).findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(data.lists.length, 0); assert.equal(data.contacts.length, 1);
  await perform(() => r.unmount());
});
test("advanced date filters save with existing filters and manager sharing", async () => {
  data.permissions = { manage_tags: true, bulk_tags: true, share_lists: true };
  data.contacts[0].created_at = "2026-11-20T12:00:00Z";
  const r = await mount();
  await perform(() => button(r, "Advanced filters").props.onClick());
  await perform(() => button(r, "Add nested group").props.onClick());
  for (const field of ["updated", "activity", "expiry", "created"]) {
    await perform(() => r.root.findByProps({ "aria-label": "Group 1 condition 1 field" }).props.onChange({ target: { value: field } }));
    const dateInput = r.root.findByProps({ "aria-label": "Group 1 condition 1 value" });
    assert.equal(dateInput.props.type, "date");
    await perform(() => dateInput.props.onChange({ target: { value: "2026-11-20" } }));
  }
  await perform(() => button(r, "Apply advanced filters").props.onClick());
  assert.equal(writes[0].kind, "filter_preview");
  await perform(() => button(r, "Save current filters").props.onClick());
  const dialog = r.root.findByProps({ "aria-label": "Save contact list" });
  await perform(() => dialog.findByType("input").props.onChange({ target: { value: "Created on date" } }));
  await perform(() => r.root.findByProps({ "aria-label": "Smart List visibility" }).props.onChange({ target: { value: "location" } }));
  await perform(() => dialog.findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(writes[1].scope, "location");
  assert.equal(writes[1].filters.advanced.groups[0].rules[0].field, "created");
  assert.equal(writes[1].filters.advanced.groups[0].rules[0].value, "2026-11-20");
  await perform(() => r.unmount());
});
test("individual and bulk tags call only non-sending Contacts actions", async () => {
  data.tags = [];
  data.permissions = { manage_tags: true, bulk_tags: true, share_lists: true };
  const r = await mount();
  await perform(() => r.root.findByProps({ "aria-label": "Edit tags for Test parent" }).props.onClick());
  await perform(() => r.root.findByProps({ "aria-label": "New tag name" }).props.onChange({ target: { value: "Winter reactivation" } }));
  await perform(() => r.root.findByProps({ "aria-label": "Contact details" }).findByType("form").props.onSubmit({ preventDefault() {} }));
  await perform(() => button(r, "Winter reactivationAdd").props.onClick());
  assert.equal(data.contacts[0].tags[0].name, "Winter reactivation");
  await perform(() => button(r, "Winter reactivationAdded · remove").props.onClick());
  assert.equal(data.contacts[0].tags.length, 0);
  await perform(() => r.root.findByProps({ "aria-label": "Close contact details" }).props.onClick());
  await perform(() => r.root.findByProps({ "aria-label": "Select Test parent" }).props.onChange({ target: { checked: true } }));
  await perform(() => r.root.findByProps({ "aria-label": "Choose bulk tag" }).props.onChange({ target: { value: data.tags[0].id } }));
  await perform(() => button(r, "Add tag").props.onClick());
  assert.equal(data.contacts[0].tags.length, 1);
  assert.deepEqual(writes.map(c => c.kind), ["tag_define", "tag_update", "tag_update", "tag_update"]);
  assert.ok(writes.every(c => c.key && !c.recipient && !c.body));
  await perform(() => r.unmount());
});
test("shared contact save retains edits on failure and uses the recipient-aware contract", async () => {
  const r = await mount();
  await perform(() => button(r, "Test parentNative family linked").props.onClick());
  const input = () => r.root.findByProps({ "aria-label": "Contact details" }).findAllByType("input").find(i => i.props.maxLength === 120);
  await perform(() => input().props.onChange({ target: { value: "Changed name" } }));
  fail = true;
  await perform(() => r.root.findByProps({ "aria-label": "Contact details" }).findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(input().props.value, "Changed name"); assert.match(text(r.toJSON()), /Contact service unavailable/);
  assert.equal(data.contacts[0].name, "Test parent");
  fail = false;
  await perform(() => r.root.findByProps({ "aria-label": "Contact details" }).findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(data.contacts[0].name, "Changed name"); assert.equal(data.contacts[0].phone, "+15005550101");
  assert.equal(writes[1].kind, "profile_save");
  assert.equal(writes[1].data.phone, "+15005550101"); assert.equal(writes[1].version, 0);
  await perform(() => r.unmount());
});
test("corporate context never fetches private contacts", async () => {
  let requested = false; globalThis.fetch = async () => { requested = true; throw Error("Denied"); };
  const r = await mount(true); assert.equal(requested, false); assert.match(text(r.toJSON()), /Corporate context cannot inspect/);
  await perform(() => r.unmount());
});
test("live Contacts retains original filters and persists explicit Smart List edits without staging requests", async () => {
  transportPreview = false;
  const r = await mount();
  try {
    assert.equal(writes.length, 0);
    await perform(() => r.root.findByProps({ "aria-label": "Filter contacts by plan" }).props.onChange({ target: { value: "Ten lessons" } }));
    await perform(() => button(r, "Save current filters").props.onClick());
    const dialog = r.root.findByProps({ "aria-label": "Save contact list" });
    await perform(() => dialog.findByType("input").props.onChange({ target: { value: "Live-interface test list" } }));
    await perform(() => dialog.findByType("form").props.onSubmit({ preventDefault() {} }));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].kind, "list_save");
    assert.equal(writes[0].filters.plan, "Ten lessons");
  } finally { await perform(() => r.unmount()); }
});
test("contact-only creation needs no athlete and retains its retry identity", async () => {
  const r = await mount();
  await perform(() => button(r, "Add contact").props.onClick());
  const dialog = () => r.root.findByProps({ "aria-label": "Add contact" });
  await perform(() => dialog().findAllByType("input")[0].props.onChange({ target: { value: "Contact only" } }));
  await perform(() => dialog().findAllByType("input")[1].props.onChange({ target: { value: "+15005550199" } }));
  fail = true;
  await perform(() => dialog().findByType("form").props.onSubmit({ preventDefault() {} }));
  const id = writes[0].id;
  assert.equal(dialog().findAllByType("input")[0].props.value, "Contact only");
  fail = false;
  await perform(() => dialog().findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(writes[1].id, id); assert.equal(writes[1].kind, "contact_create");
  assert.ok(!("athlete" in writes[1])); assert.equal(data.contacts.length, 2);
  await perform(() => r.unmount());
});
test("Contacts theme is scoped and explicitly sets the name foreground", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../components/crm/contacts-experience.css"), "utf8");
  assert.match(css, /\.clubhouse-crm\.crm-integrated \.crm-ghl-contacts \.ghc-person-name\{[^}]*color:var\(--ui-text\)/);
  assert.doesNotMatch(css, /(?:^|})\s*\.ghc-/);
});
