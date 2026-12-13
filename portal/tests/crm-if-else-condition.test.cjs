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

const cond = loadTsModule("lib/crm/workflow-condition.ts");

test("Tags Includes: true when contact has all selected tags, false (None) otherwise", () => {
  const step = {
    id: "step-cond-1",
    type: "branch",
    label: "Condition",
    branches: [
      {
        id: "br-1",
        name: "Branch",
        segments: [
          {
            id: "seg-1",
            combinator: "and",
            rules: [{ id: "r-1", field: "tags", operator: "includes", tags: ["2 years old"] }],
          },
        ],
        target: "step-yes",
      },
    ],
    none_label: "None",
    none_target: "step-no",
  };

  assert.equal(cond.formatConditionBranchSummary(step.branches[0]), 'If "Tags" includes "2 years old"');

  const hit = cond.evaluateConditionStep(step, ["2 years old", "VIP"]);
  assert.equal(hit.matchedBranch?.id, "br-1");
  assert.equal(hit.routeLabel, "Branch");
  assert.equal(hit.target, "step-yes");

  const miss = cond.evaluateConditionStep(step, ["1 year old"]);
  assert.equal(miss.matchedBranch, null);
  assert.equal(miss.routeLabel, "None");
  assert.equal(miss.target, "step-no");

  // Multiple selected tags: ALL must be present
  const multiStep = {
    ...step,
    branches: [
      {
        ...step.branches[0],
        segments: [
          {
            id: "seg-1",
            combinator: "and",
            rules: [{ id: "r-1", field: "tags", operator: "includes", tags: ["2 years old", "VIP"] }],
          },
        ],
      },
    ],
  };
  assert.equal(cond.evaluateConditionStep(multiStep, ["2 years old"]).matchedBranch, null);
  assert.equal(cond.evaluateConditionStep(multiStep, ["2 years old", "vip"]).matchedBranch?.id, "br-1");
});

test("Tags Does not include: true when any selected tag is missing, false (None) when contact includes all", () => {
  const step = {
    id: "step-cond-2",
    type: "branch",
    label: "Condition",
    branches: [
      {
        id: "br-1",
        name: "Branch",
        segments: [
          {
            id: "seg-1",
            combinator: "and",
            rules: [{ id: "r-1", field: "tags", operator: "does_not_include", tags: ["1 year old"] }],
          },
        ],
        target: "step-true",
      },
    ],
    none_label: "None",
    none_target: "step-false",
  };

  assert.equal(cond.formatConditionBranchSummary(step.branches[0]), 'If "Tags" does not include "1 year old"');

  // Does not include "1 year old" -> TRUE -> Branch
  const hit = cond.evaluateConditionStep(step, ["2 years old"]);
  assert.equal(hit.matchedBranch?.id, "br-1");
  assert.equal(hit.target, "step-true");

  // Does include "1 year old" -> FALSE -> None
  const miss = cond.evaluateConditionStep(step, ["1 year old"]);
  assert.equal(miss.matchedBranch, null);
  assert.equal(miss.routeLabel, "None");
  assert.equal(miss.target, "step-false");
});

test("validateConditionStep allows empty target (END) and catches missing tags or deleted target steps", () => {
  const step = {
    id: "step-cond-3",
    type: "branch",
    label: "Condition",
    branches: [
      {
        id: "br-1",
        name: "Branch",
        segments: [{ id: "s1", combinator: "and", rules: [{ id: "r1", field: "tags", operator: "includes", tags: ["2 years old"] }] }],
        target: "",
      },
    ],
    none_label: "None",
    none_target: "",
  };
  assert.equal(cond.validateConditionStep(step, [step]), null);

  const missingTag = {
    ...step,
    branches: [{ ...step.branches[0], segments: [{ id: "s1", combinator: "and", rules: [{ id: "r1", field: "tags", operator: "includes", tags: [] }] }] }],
  };
  assert.match(cond.validateConditionStep(missingTag, [missingTag]) || "", /Select at least one tag/);

  const badTarget = {
    ...step,
    branches: [{ ...step.branches[0], target: "nonexistent-step" }],
  };
  assert.match(cond.validateConditionStep(badTarget, [badTarget]) || "", /deleted step/);
});

test("SQL migration defines crm_workflow_eval_condition_branches and structured branch validation/execution", () => {
  const sqlPath = path.join(__dirname, "..", "..", "supabase", "migrations", "20261219100000_crm_if_else_tag_conditions.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_workflow_eval_condition_branches/);
  assert.match(sql, /does_not_include/);
  assert.match(sql, /NOT \(v_contact_tags @> v_rule_tags\)/);
  assert.match(sql, /v_contact_tags @> v_rule_tags/);
  assert.match(sql, /jsonb_typeof\(s->'branches'\) = 'array'/);
});
