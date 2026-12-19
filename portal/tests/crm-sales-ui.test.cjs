const { test } = require("node:test");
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
require.extensions[".tsx"] = load;
require.extensions[".ts"] = load;
require.extensions[".css"] = m => { m.exports = {}; };
const Pipeline = require("../components/crm/CRMConfigurablePipeline.tsx").default;
const {
  computePipelineMetrics,
  getReferenceDate,
  matchesDateRange,
  matchesTimeframe,
} = require("../lib/crm/pipeline-metrics.ts");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test("ordinary staff can create deals and switch contact modes without removing controls", async () => {
  const writes = [];
  const data = { manage: false, generated_at: "2026-12-07T12:00:00Z",
    pipelines: [{ id: "p", name: "Sales", position: 0, archived: false, version: 1, is_default: false }],
    stages: [{ id: "s", pipeline_id: "p", name: "Interested", position: 0, archived: false, version: 1, semantic: null }],
    opportunities: [{ id: "d", name: "Known deal", contact_id: "sales:c", pipeline_id: "p", stage_id: "s",
      owner_id: null, status: "Open", source: "", value: "125.50", currency: "USD", due_at: null, next_action: "",
      created_at: "2026-12-07T10:00:00Z", updated_at: "2026-12-07T10:00:00Z" }],
    contacts: [{ id: "sales:c", name: "Existing", phone: "", athletes: [], threads: [] }], owners: [] };
  globalThis.fetch = async (url, options) => {
    if (options?.method === "POST") writes.push(JSON.parse(options.body).command);
    return { ok: true, json: async () => ({ data }) };
  };
  let tree;
  await act(async () => { tree = create(React.createElement(Pipeline, { locationId: "location", preview: true, locationName: "Test", onOpenThread() {} })); });
  const buttons = () => tree.root.findAllByType("button");
  const button = text => buttons().find(b => b.children.some(child => child === text));
  assert.match(JSON.stringify(tree.toJSON()), /\$125\.50/, "estimates must retain cents in the board");
  assert.match(fs.readFileSync(path.join(__dirname, "../components/crm/CRMConfigurablePipeline.css"), "utf8"),
    /\[hidden\]\s*\{\s*display:\s*none\s*!important/, "form display rules must not override hidden controls");
  assert.equal(button("Manage pipeline"), undefined, "staff must not configure pipelines");
  await act(async () => button(" Add opportunity").props.onClick());
  const field = label => tree.root.findByProps({ "aria-label": label });
  assert.ok(field("Primary contact name"), "existing contact selector should render");
  await act(async () => field("Choose existing or new contact").props.onChange({ target: { value: "new" } }));
  const input = label => tree.root.findAllByType("label").find(node => node.children[0] === label).findByType("input");
  await act(async () => {
    input("Opportunity name *").props.onChange({ target: { value: "Repeat deal" } });
  });
  await act(async () => input("Primary contact name *").props.onChange({ target: { value: "New contact" } }));
  await act(async () => input("Value").props.onChange({ target: { value: "125.50" } }));
  await act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].kind, "opportunity_save");
  assert.deepEqual(writes[0].new_contact, { name: "New contact", phone: "", email: "" });
  assert.equal(writes[0].value, "125.50");
  assert.equal(writes[0].thread_id, null);
  assert.equal(writes[0].kid_id, null);
  assert.equal(tree.root.findAllByProps({ "aria-modal": "true" }).length, 0, "successful create closes the drawer");
  await act(async () => tree.unmount());
});

test("pipeline metrics and timeframe helpers compute Today, This week, and This month accurately", () => {
  // Thursday, Dec 17, 2026 15:00 local time
  const ref = new Date(2026, 11, 17, 15, 0, 0, 0);
  const iso = (y, m, d, h = 10) => new Date(y, m - 1, d, h, 0, 0, 0).toISOString();
  const opps = [
    { id: "1", status: "Open", created_at: iso(2026, 12, 17, 9), updated_at: iso(2026, 12, 17, 11), expected_close: "2026-12-20", due_at: null },
    { id: "2", status: "Won", created_at: iso(2026, 12, 15, 9), updated_at: iso(2026, 12, 17, 12), expected_close: "2026-12-18", due_at: null },
    { id: "3", status: "Lost", created_at: iso(2026, 12, 14, 9), updated_at: iso(2026, 12, 15, 10), expected_close: null, due_at: null },
    { id: "4", status: "Abandoned", created_at: iso(2026, 12, 3, 9), updated_at: iso(2026, 12, 4, 10), expected_close: null, due_at: null },
    { id: "5", status: "Open", created_at: iso(2026, 11, 10, 9), updated_at: iso(2026, 11, 12, 10), expected_close: null, due_at: null },
  ];

  assert.equal(matchesTimeframe(opps[0], "today", ref, "activity"), true);
  assert.equal(matchesTimeframe(opps[1], "today", ref, "activity"), true);
  assert.equal(matchesTimeframe(opps[1], "today", ref, "created"), false);
  assert.equal(matchesTimeframe(opps[2], "week", ref, "activity"), true);
  assert.equal(matchesTimeframe(opps[3], "week", ref, "activity"), false);
  assert.equal(matchesTimeframe(opps[3], "month", ref, "activity"), true);
  assert.equal(matchesTimeframe(opps[4], "month", ref, "activity"), false);
  assert.equal(matchesTimeframe(opps[4], "all", ref, "activity"), true);

  assert.equal(matchesDateRange(opps[0], "created_at", "2026-12-16", "2026-12-17"), true);
  assert.equal(matchesDateRange(opps[1], "created_at", "2026-12-16", "2026-12-17"), false);
  assert.equal(matchesDateRange(opps[1], "updated_at", "2026-12-17", "2026-12-17"), true);
  assert.equal(matchesDateRange(opps[0], "expected_close", "2026-12-19", "2026-12-21"), true);

  const allMetrics = computePipelineMetrics(opps, opps, "all", ref);
  assert.equal(allMetrics.leads.total, 5);
  assert.equal(allMetrics.leads.newThisMonth, 4);
  assert.deepEqual(allMetrics.status, { Open: 2, Won: 1, Lost: 1, Abandoned: 1 });
  assert.deepEqual(allMetrics.activity, { today: 2, week: 3, month: 4 });

  const todayVisible = opps.filter(o => matchesTimeframe(o, "today", ref, "activity"));
  const todayMetrics = computePipelineMetrics(opps, todayVisible, "today", ref);
  assert.equal(todayMetrics.leads.total, 2);
  assert.equal(todayMetrics.leads.newInPeriod, 1);
  assert.deepEqual(todayMetrics.status, { Open: 1, Won: 1, Lost: 0, Abandoned: 0 });
  assert.deepEqual(todayMetrics.activity, { today: 2, week: 3, month: 4 });
  assert.equal(getReferenceDate("2026-12-17T12:00:00Z").toISOString(), "2026-12-17T12:00:00.000Z");
});

test("activity timeframe pills, summary metrics, date field options, and scrollable stages work together", async () => {
  const ref = new Date(2026, 11, 17, 15, 0, 0, 0);
  const iso = (y, m, d, h = 10) => new Date(y, m - 1, d, h, 0, 0, 0).toISOString();
  const data = {
    manage: false,
    generated_at: ref.toISOString(),
    pipelines: [{ id: "p1", name: "Sales", position: 0, archived: false, version: 1, is_default: true }],
    stages: [
      { id: "s1", pipeline_id: "p1", name: "New", position: 0, archived: false, version: 1, semantic: null },
      { id: "s2", pipeline_id: "p1", name: "Qualified", position: 1, archived: false, version: 1, semantic: null },
    ],
    opportunities: [
      { id: "o1", name: "Today Lead", contact_id: "c1", kid_id: null, thread_id: null, pipeline_id: "p1", stage_id: "s1",
        status: "Open", owner_id: null, source: "Web", value: "200.00", currency: "USD", expected_close: "2026-12-20",
        next_action: "", due_at: null, loss_reason: "", version: 1, legacy: false,
        created_at: iso(2026, 12, 17, 9), updated_at: iso(2026, 12, 17, 11) },
      { id: "o2", name: "Week Deal", contact_id: "c1", kid_id: null, thread_id: null, pipeline_id: "p1", stage_id: "s2",
        status: "Won", owner_id: null, source: "Referral", value: "350.00", currency: "USD", expected_close: "2026-12-19",
        next_action: "", due_at: null, loss_reason: "", version: 1, legacy: false,
        created_at: iso(2026, 12, 14, 9), updated_at: iso(2026, 12, 15, 11) },
      { id: "o3", name: "Older Deal", contact_id: "c1", kid_id: null, thread_id: null, pipeline_id: "p1", stage_id: "s2",
        status: "Lost", owner_id: null, source: "Web", value: "100.00", currency: "USD", expected_close: null,
        next_action: "", due_at: null, loss_reason: "Budget", version: 1, legacy: false,
        created_at: iso(2026, 11, 2, 9), updated_at: iso(2026, 11, 5, 11) },
    ],
    contacts: [{ id: "c1", name: "Alex", phone: "", athletes: [], threads: [] }],
    owners: [],
  };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ data }) });

  let tree;
  await act(async () => {
    tree = create(React.createElement(Pipeline, { locationId: "loc", preview: true, locationName: "Clubhouse", onOpenThread() {} }));
  });

  // Verify date field options include Created (new leads) and Last activity
  const dateSelect = tree.root.findByProps({ "aria-label": "Date field to filter" });
  const optionValues = dateSelect.findAllByType("option").map(o => o.props.value);
  assert.deepEqual(optionValues, ["created_at", "updated_at", "expected_close", "due_at"]);

  // Verify summary cards render Leads, Status, Pipeline activity, and Estimated pipeline
  assert.ok(tree.root.findByProps({ "aria-label": "Leads summary" }));
  assert.ok(tree.root.findByProps({ "aria-label": "Status breakdown" }));
  const activityCard = tree.root.findByProps({ "aria-label": "Pipeline activity" });
  assert.ok(tree.root.findByProps({ "aria-label": "Estimated opportunity values" }));

  // Verify scrollable stage structure (fixed header + scrollable stage list)
  const stageLists = tree.root.findAllByProps({ className: "cp-stage-list" });
  assert.equal(stageLists.length, 2, "each stage renders an independently scrollable card list");
  const stageHeaders = tree.root.findAllByProps({ className: "cp-stage-head" });
  assert.equal(stageHeaders.length, 2, "each stage renders a fixed header");

  // Initially all 3 opportunities are visible
  assert.equal(tree.root.findAllByType("article").length, 3);

  // Click "Today" inside Pipeline activity card -> filters down to 1 opportunity
  const todayActivityBtn = activityCard.findAllByType("button").find(b => b.findByType("span").children.includes("Today"));
  await act(async () => todayActivityBtn.props.onClick());
  assert.equal(tree.root.findAllByType("article").length, 1);
  assert.match(JSON.stringify(tree.toJSON()), /Today Lead/);

  // Click "This week" timeframe pill -> filters to 2 opportunities (Today Lead + Week Deal)
  const timeframeGroup = tree.root.findByProps({ "aria-label": "Activity timeframe" });
  const weekPill = timeframeGroup.findAllByType("button").find(b => b.children.includes("This week"));
  await act(async () => weekPill.props.onClick());
  assert.equal(tree.root.findAllByType("article").length, 2);

  // Switch date field to Created (new leads) and filter by explicit date range
  await act(async () => dateSelect.props.onChange({ target: { value: "created_at" } }));
  const dateFromInput = tree.root.findByProps({ "aria-label": "Date from" });
  await act(async () => dateFromInput.props.onChange({ target: { value: "2026-12-17" } }));
  assert.equal(tree.root.findAllByType("article").length, 1);

  // Verify CSS enforces 5 equal desktop columns, fixed board height, and per-stage vertical scroll
  const css = fs.readFileSync(path.join(__dirname, "../components/crm/CRMConfigurablePipeline.css"), "utf8");
  assert.match(css, /grid-auto-columns:\s*calc\(\(100%\s*-\s*48px\)\s*\/\s*5\)/, "desktop board fits 5 equal stages per viewport");
  assert.match(css, /\.cp-stage-list\{[^}]*overflow-y:\s*auto/, "each stage list scrolls independently");
  assert.match(css, /\.cp-board\{[^}]*overflow-y:\s*hidden/, "board constrains outer vertical height");

  await act(async () => tree.unmount());
});
