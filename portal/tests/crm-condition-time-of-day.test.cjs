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

const cond = loadTs("lib/crm/workflow-condition.ts");

test("Outside Business Hours recipe routes 11 PM to Evening, 4:30 AM to Early Morning, and 2 PM to During Business Hours", () => {
  const recipe = cond.createOutsideBusinessHoursRecipe();
  const step = {
    id: "cond-1",
    type: "branch",
    label: recipe.label,
    branches: recipe.branches,
    none_label: recipe.none_label,
    none_target: "",
  };
  assert.equal(cond.validateConditionStep(step, [step]), null);

  // 11:00 PM (23*60 = 1380) -> After Hours (Evening)
  const lateNight = cond.evaluateConditionStep(step, [], 23 * 60);
  assert.equal(lateNight.routeLabel, "After Hours (Evening)");

  // 4:30 AM (4*60 + 30 = 270) -> After Hours (Early Morning)
  const earlyMorning = cond.evaluateConditionStep(step, [], 4 * 60 + 30);
  assert.equal(earlyMorning.routeLabel, "After Hours (Early Morning)");

  // 2:00 PM (14*60 = 840) -> During Business Hours (None branch)
  const bizHours = cond.evaluateConditionStep(step, [], 14 * 60);
  assert.equal(bizHours.routeLabel, "During Business Hours");
});

test("Time of the day 'between' operator handles both daytime and overnight ranges", () => {
  const daytimeRule = { id: "r1", field: "time_of_day", operator: "between", time: "09:00", end_time: "20:00" };
  assert.equal(cond.evaluateConditionRule(daytimeRule, [], 10 * 60), true);
  assert.equal(cond.evaluateConditionRule(daytimeRule, [], 22 * 60), false);

  const overnightRule = { id: "r2", field: "time_of_day", operator: "between", time: "20:00", end_time: "09:00" };
  assert.equal(cond.evaluateConditionRule(overnightRule, [], 23 * 60), true);
  assert.equal(cond.evaluateConditionRule(overnightRule, [], 5 * 60), true);
  assert.equal(cond.evaluateConditionRule(overnightRule, [], 13 * 60), false);
});

test("formatConditionRuleSummary formats Time of the day rules in 12-hour format", () => {
  assert.equal(
    cond.formatConditionRuleSummary({ id: "r1", field: "time_of_day", operator: "on_or_after", time: "20:00" }),
    'If "Time of the day" is on or after "08:00 PM"'
  );
  assert.equal(
    cond.formatConditionRuleSummary({ id: "r2", field: "time_of_day", operator: "on_or_before", time: "09:00" }),
    'If "Time of the day" is on or before "09:00 AM"'
  );
  assert.equal(
    cond.formatConditionRuleSummary({ id: "r3", field: "time_of_day", operator: "between", time: "09:00", end_time: "20:00" }),
    'If "Time of the day" is between "09:00 AM" and "08:00 PM"'
  );
});

test("SQL migration evaluates time_of_day in location timezone", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase/migrations/20261224200000_crm_condition_time_of_day.sql"),
    "utf8"
  );
  assert.match(sql, /IF v_field = 'time_of_day' THEN/);
  assert.match(sql, /now\(\) AT TIME ZONE v_tz/);
  assert.match(sql, /v_op = 'on_or_before'/);
  assert.match(sql, /v_op = 'between'/);
});
