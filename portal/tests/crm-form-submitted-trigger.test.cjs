const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTs(relPath) {
  const fullPath = path.join(__dirname, "..", relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const formTrigger = loadTs("lib/crm/workflow-form-trigger.ts");

test("Form submitted trigger matches specific form_id and rejects other forms", () => {
  const trigger = {
    id: "t1",
    type: "form_submitted",
    filters: {
      form_filters: [{ id: "f1", kind: "form", form_ids: ["form-perf-eval"] }],
    },
  };
  assert.equal(
    formTrigger.evaluateFormTriggerMatch(trigger, { form_id: "form-perf-eval", form_slug: "new-lead-form" }).matched,
    true
  );
  assert.equal(
    formTrigger.evaluateFormTriggerMatch(trigger, { form_id: "form-other", form_slug: "other" }).matched,
    false
  );
});

test("Form submitted trigger supports Any form plus Tag and Source filters", () => {
  const trigger = {
    id: "t2",
    type: "form_submitted",
    filters: {
      form_filters: [
        { id: "f1", kind: "form", form_ids: [] },
        { id: "f2", kind: "tag", operator: "contains_any", tags: ["vip", "camp"] },
        { id: "f3", kind: "source", value: "web-eval" },
      ],
    },
  };
  assert.equal(
    formTrigger.evaluateFormTriggerMatch(trigger, {
      form_id: "any-form",
      source: "web-eval",
      contact_tags: ["Camp", "New"],
    }).matched,
    true
  );
  assert.equal(
    formTrigger.evaluateFormTriggerMatch(trigger, {
      form_id: "any-form",
      source: "web-lead",
      contact_tags: ["Camp"],
    }).matched,
    false
  );
  assert.equal(
    formTrigger.evaluateFormTriggerMatch(trigger, {
      form_id: "any-form",
      source: "web-eval",
      contact_tags: ["Other"],
    }).matched,
    false
  );
});

test("formatFormTriggerSummary formats single/multi form names and extra filters", () => {
  const forms = [
    { id: "id-1", name: "Performance evaluation", slug: "new-lead-form" },
    { id: "id-2", name: "Plano Free HitTrax Evaluation", slug: "plano-free-evaluation" },
  ];
  const trigger = {
    id: "t3",
    type: "form_submitted",
    filters: {
      form_filters: [
        { id: "f1", kind: "form", form_ids: ["id-1", "id-2"] },
        { id: "f2", kind: "tag", operator: "contains_any", tags: ["hitting"] },
      ],
    },
  };
  assert.equal(
    formTrigger.formatFormTriggerSummary(trigger, forms),
    "Form is Performance evaluation (+1 more) • Tag includes hitting"
  );
});

test("SQL migration wires crm_lead_form_submissions_emit_trigger and form_submitted matching", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase/migrations/20261224190000_crm_form_submitted_trigger.sql"),
    "utf8"
  );
  assert.match(sql, /IF p_event = 'form_submitted' THEN/);
  assert.match(sql, /crm_lead_form_submissions_emit_trigger/);
  assert.match(sql, /AFTER INSERT ON public\.crm_lead_form_submissions/);
  assert.match(sql, /'form_submitted'/);
});
