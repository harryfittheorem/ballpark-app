const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTs(relPath) {
  const full = path.join(__dirname, "..", relPath);
  const src = fs.readFileSync(full, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function("require", "module", "exports", outputText);
  fn(require, mod, mod.exports);
  return mod.exports;
}

const fb = loadTs("lib/crm/workflow-facebook-trigger.ts");

const pages = [
  { id: "page-plano", name: "Infinite Hitting Plano" },
  { id: "page-frisco", name: "Infinite Hitting Frisco" },
];

const forms = [
  { id: "f1", meta_form_id: "mf-1", page_id: "page-plano", name: "Spring Eval Form" },
  { id: "f2", meta_form_id: "mf-2", page_id: "page-plano", name: "Summer Camp Form" },
  { id: "f3", meta_form_id: "mf-3", page_id: "page-plano", name: "Private Lesson Lead" },
  { id: "f4", meta_form_id: "mf-4", page_id: "page-frisco", name: "Frisco Eval Form" },
];

test("Any page and Any form matches every Facebook lead form submission", () => {
  const trigger = {
    id: "t1",
    type: "facebook_lead_form_submitted",
    filters: {
      facebook_filters: [
        { id: "r1", kind: "page", page_id: "" },
        { id: "r2", kind: "form", form_ids: [] },
      ],
    },
  };
  assert.equal(fb.evaluateFacebookTriggerMatch(trigger, { page_id: "page-plano", meta_form_id: "mf-1" }).matched, true);
  assert.equal(fb.evaluateFacebookTriggerMatch(trigger, { page_id: "page-frisco", meta_form_id: "mf-4" }).matched, true);
  assert.equal(fb.formatFacebookTriggerSummary(trigger, pages, forms), "Page is Any • Form is Any");
});

test("Specific page + multiple specific forms matches only those forms on that page", () => {
  const trigger = {
    id: "t2",
    type: "facebook_lead_form_submitted",
    filters: {
      facebook_filters: [
        { id: "r1", kind: "page", page_id: "page-plano" },
        { id: "r2", kind: "form", form_ids: ["mf-1", "mf-2", "mf-3"] },
      ],
    },
  };
  assert.equal(fb.evaluateFacebookTriggerMatch(trigger, { page_id: "page-plano", meta_form_id: "mf-2" }).matched, true);
  assert.equal(fb.evaluateFacebookTriggerMatch(trigger, { page_id: "page-plano", meta_form_id: "mf-3" }).matched, true);
  assert.equal(fb.evaluateFacebookTriggerMatch(trigger, { page_id: "page-plano", meta_form_id: "mf-99" }).matched, false);
  assert.equal(fb.evaluateFacebookTriggerMatch(trigger, { page_id: "page-frisco", meta_form_id: "mf-1" }).matched, false);
  assert.equal(
    fb.formatFacebookTriggerSummary(trigger, pages, forms),
    "Page is Infinite Hitting Plano • Form is Spring Eval Form (+2 more)",
  );
});

test("Changing selected page prunes forms from other pages while keeping Any intact", () => {
  const rows = [
    { id: "r1", kind: "page", page_id: "page-frisco" },
    { id: "r2", kind: "form", form_ids: ["mf-1", "mf-4"] },
  ];
  const pruned = fb.pruneFormsForFacebookPage(rows, "page-frisco", forms);
  assert.deepEqual(pruned[1].form_ids, ["mf-4"]);

  const allForms = fb.getFormsForFacebookPage(forms, "");
  assert.equal(allForms.length, 4);
  const planoForms = fb.getFormsForFacebookPage(forms, "page-plano");
  assert.equal(planoForms.length, 3);
});

test("SQL migration defines facebook_lead_form_submitted matching and webhook trigger", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261219080000_crm_facebook_lead_form_trigger.sql"),
    "utf8",
  );
  assert.match(sql, /IF p_event = 'facebook_lead_form_submitted' THEN/);
  assert.match(sql, /crm_meta_webhook_emit_fb_form_trg/);
  assert.match(sql, /'facebook_lead_form_submitted'/);
});
