const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTsModule(relPath) {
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

const enrollActions = loadTsModule("lib/crm/workflow-enrollment-actions.ts");

const sampleWorkflows = [
  { id: "wf-current", name: "Showed But Didn't Close" },
  { id: "wf-offer", name: "$1 Down - Initial Offer" },
  { id: "wf-nurture", name: "Long-term Nurture" },
];

test("Add to Workflow requires a different existing workflow and formats summary", () => {
  const missing = { id: "a1", type: "add_to_workflow", target_workflow_id: "" };
  assert.match(enrollActions.validateWorkflowEnrollmentStep(missing, sampleWorkflows, "wf-current") || "", /Select a workflow/i);

  const selfRef = { id: "a1", type: "add_to_workflow", target_workflow_id: "wf-current" };
  assert.match(enrollActions.validateWorkflowEnrollmentStep(selfRef, sampleWorkflows, "wf-current") || "", /different workflow/i);

  const valid = { id: "a1", type: "add_to_workflow", target_workflow_id: "wf-offer", pass_trigger_params: true };
  assert.equal(enrollActions.validateWorkflowEnrollmentStep(valid, sampleWorkflows, "wf-current"), null);
  assert.equal(
    enrollActions.formatWorkflowEnrollmentSummary(valid, sampleWorkflows),
    'Add to "$1 Down - Initial Offer" · Pass trigger params',
  );
});

test("Remove from Workflow supports all 4 scopes and validates target on another", () => {
  for (const scope of ["current", "all_except_current", "all"]) {
    const step = { id: "r1", type: "remove_from_workflow", remove_workflow_scope: scope };
    assert.equal(enrollActions.validateWorkflowEnrollmentStep(step, sampleWorkflows, "wf-current"), null);
  }

  const missingTarget = { id: "r2", type: "remove_from_workflow", remove_workflow_scope: "another", target_workflow_id: "" };
  assert.match(enrollActions.validateWorkflowEnrollmentStep(missingTarget, sampleWorkflows, "wf-current") || "", /Select which workflow/i);

  const validAnother = { id: "r2", type: "remove_from_workflow", remove_workflow_scope: "another", target_workflow_id: "wf-nurture" };
  assert.equal(enrollActions.validateWorkflowEnrollmentStep(validAnother, sampleWorkflows, "wf-current"), null);
  assert.equal(
    enrollActions.formatWorkflowEnrollmentSummary(validAnother, sampleWorkflows),
    'Remove from "Long-term Nurture"',
  );
});

test("SQL migration supports add_to_workflow and remove_from_workflow validation and runtime execution", () => {
  const sqlPath = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "20261219110000_crm_internal_notification_action.sql",
  );
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /'add_to_workflow'/);
  assert.match(sql, /'remove_from_workflow'/);
  assert.match(sql, /all_except_current/);
  assert.match(sql, /crm_suite_enroll\(p_location, v_target_wf_id, t\.id/);
});
