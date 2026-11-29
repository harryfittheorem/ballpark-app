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
const Contacts = require("../components/crm/CRMContactsExperience.tsx").default;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { confirm: () => false };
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
test("plan and stage conditions cannot accidentally match different siblings", () => {
  const c = contact({ athletes: [{ id: "kid1", name: "Paid athlete", memberships: [member({})] }, { id: "kid2", name: "Lead athlete", memberships: [] }],
    opportunities: [...contact({}).opportunities, { ...contact({}).opportunities[0], thread_id: "t2", kid_id: "kid2", stage: "New inquiry" }] });
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, plan: "Ten lessons", stage: "New inquiry" }, now).length, 0);
  assert.equal(model.filterContacts([c], { ...model.EMPTY_FILTERS, plan: "Ten lessons", stage: "Enrolled" }, now).length, 1);
});
let data, writes, fail;
beforeEach(() => {
  data = { contacts: [contact({})], lists: [], generated_at: new Date(now).toISOString() }; writes = []; fail = false;
  globalThis.fetch = async (url, options = {}) => {
    assert.match(url, /^\/api\/crm\/contacts\?preview=1&location_id=test-location$/);
    if (options.method === "POST") {
      const body = JSON.parse(options.body); assert.equal(body.location_id, "test-location"); const c = body.command; writes.push(c);
      if (fail) return { ok: false, json: async () => ({ error: "Contact changed; refresh before saving" }) };
      if (c.kind === "list_save") {
        const old = data.lists.find(l => l.id === c.id);
        data.lists = [...data.lists.filter(l => l.id !== c.id), { ...c, version: (old?.version || 0) + 1 }];
      } else if (c.kind === "list_delete") data.lists = data.lists.filter(l => l.id !== c.id);
      else if (c.kind === "contact_save") data.contacts[0] = { ...data.contacts[0], ...c.data, version: 1 };
      else if (c.kind === "contact_create") data.contacts.push(contact({ id: `thread:${c.id}`, family_id: null, name: c.name, phone: c.phone, athletes: [], opportunities: [] }));
      else assert.fail("Unexpected command " + c.kind);
    }
    return { ok: true, json: async () => ({ data: structuredClone(data) }) };
  };
});
const text = n => typeof n === "string" || typeof n === "number" ? String(n) : (n?.children || []).map(text).join("");
const button = (r, label) => { const b = r.root.findAllByType("button").find(b => text(b).trim() === label); assert.ok(b, `Missing ${label}`); return b; };
async function perform(fn) { await act(async () => { await fn(); await new Promise(resolve => setTimeout(resolve, 0)); }); }
async function mount(privateAccess = false) {
  let r; await perform(() => { r = create(React.createElement(Contacts, {
    locationId: "test-location", locationName: "Test facility", refreshToken: "one", busy: false, privateAccess,
    intake: React.createElement("p", null, "Existing intake"), detail: React.createElement("p", null, "Existing audited stage form"),
    feedback: null, onOpenThread() {}, onEditOpportunity() {},
  })); }); return r;
}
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
  await perform(() => button(r, "Package customersSaved list").props.onClick());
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
test("contact save rejects errors without losing edits and changes only profile data after success", async () => {
  const r = await mount();
  await perform(() => button(r, "Test parentNative family linked").props.onClick());
  const input = () => r.root.findByProps({ "aria-label": "Contact details" }).findAllByType("input").find(i => i.props.maxLength === 120);
  await perform(() => input().props.onChange({ target: { value: "Changed name" } }));
  fail = true;
  await perform(() => r.root.findByProps({ "aria-label": "Contact details" }).findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(input().props.value, "Changed name"); assert.match(text(r.toJSON()), /Contact changed/);
  assert.equal(data.contacts[0].name, "Test parent");
  fail = false;
  await perform(() => r.root.findByProps({ "aria-label": "Contact details" }).findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(data.contacts[0].name, "Changed name"); assert.equal(data.contacts[0].phone, "+15005550101");
  assert.ok(!("phone" in writes[1].data)); assert.equal(writes[1].version, 0);
  await perform(() => r.unmount());
});
test("corporate context never fetches private contacts", async () => {
  let requested = false; globalThis.fetch = async () => { requested = true; throw Error("Denied"); };
  const r = await mount(true); assert.equal(requested, false); assert.match(text(r.toJSON()), /Corporate context cannot inspect/);
  await perform(() => r.unmount());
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
  assert.match(css, /\.clubhouse-crm\.crm-integrated \.crm-ghl-contacts \.ghc-person-name\{[^}]*color:#293830/);
  assert.doesNotMatch(css, /(?:^|})\s*\.ghc-/);
});
