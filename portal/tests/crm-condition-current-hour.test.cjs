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

test("CURRENT_HOUR_OPTIONS provides 24 whole-hour options from 12:00 AM to 11:00 PM", () => {
  assert.equal(cond.CURRENT_HOUR_OPTIONS.length, 24);
  assert.deepEqual(cond.CURRENT_HOUR_OPTIONS[0], { value: "00:00", label: "12:00 AM" });
  assert.deepEqual(cond.CURRENT_HOUR_OPTIONS[7], { value: "07:00", label: "07:00 AM" });
  assert.deepEqual(cond.CURRENT_HOUR_OPTIONS[12], { value: "12:00", label: "12:00 PM" });
  assert.deepEqual(cond.CURRENT_HOUR_OPTIONS[23], { value: "23:00", label: "11:00 PM" });
});

test("formatHourEnd12h and normalizeToWholeHour handle midnight, noon, and non-zero minutes", () => {
  assert.equal(cond.formatHourEnd12h("00:00"), "12:59:59 AM");
  assert.equal(cond.formatHourEnd12h("11:00"), "11:59:59 AM");
  assert.equal(cond.formatHourEnd12h("12:00"), "12:59:59 PM");
  assert.equal(cond.formatHourEnd12h("17:00"), "05:59:59 PM");
  assert.equal(cond.formatHourEnd12h("20:00"), "08:59:59 PM");
  assert.equal(cond.normalizeToWholeHour("09:45"), "09:00");
  assert.equal(cond.normalizeToWholeHour("invalid", "07:00"), "07:00");
});

test("Morning / Afternoon / Evening recipe routes whole hours cleanly with no 59-minute gap", () => {
  const recipe = cond.createMorningAfternoonEveningRecipe();
  assert.equal(recipe.branches.length, 3);
  assert.equal(recipe.none_label, "None");

  const step = {
    id: "cond-mae",
    type: "branch",
    label: recipe.label,
    branches: recipe.branches,
    none_label: recipe.none_label,
    none_target: "",
  };
  assert.equal(cond.validateConditionStep(step, [step]), null);

  // 6:59 AM -> None
  assert.equal(cond.evaluateConditionStep(step, [], 6 * 60 + 59).routeLabel, "None");
  // 7:00 AM -> Morning
  assert.equal(cond.evaluateConditionStep(step, [], 7 * 60).routeLabel, "Morning");
  // 11:59 AM -> Morning (whole hour 11 stays in Morning, no gap before 12:00 PM)
  assert.equal(cond.evaluateConditionStep(step, [], 11 * 60 + 59).routeLabel, "Morning");
  // 12:00 PM -> Afternoon
  assert.equal(cond.evaluateConditionStep(step, [], 12 * 60).routeLabel, "Afternoon");
  // 5:59 PM -> Afternoon
  assert.equal(cond.evaluateConditionStep(step, [], 17 * 60 + 59).routeLabel, "Afternoon");
  // 6:00 PM -> Evening
  assert.equal(cond.evaluateConditionStep(step, [], 18 * 60).routeLabel, "Evening");
  // 8:59 PM -> Evening
  assert.equal(cond.evaluateConditionStep(step, [], 20 * 60 + 59).routeLabel, "Evening");
  // 9:00 PM -> None
  assert.equal(cond.evaluateConditionStep(step, [], 21 * 60).routeLabel, "None");
  // 12:30 AM -> None
  assert.equal(cond.evaluateConditionStep(step, [], 30).routeLabel, "None");
});

test("Current hour 'between' operator handles daytime and overnight whole-hour ranges", () => {
  const daytime = { id: "r1", field: "current_hour", operator: "between", time: "07:00", end_time: "11:00" };
  assert.equal(cond.evaluateConditionRule(daytime, [], 6 * 60 + 59), false);
  assert.equal(cond.evaluateConditionRule(daytime, [], 7 * 60), true);
  assert.equal(cond.evaluateConditionRule(daytime, [], 11 * 60 + 59), true);
  assert.equal(cond.evaluateConditionRule(daytime, [], 12 * 60), false);

  const overnight = { id: "r2", field: "current_hour", operator: "between", time: "21:00", end_time: "06:00" };
  assert.equal(cond.evaluateConditionRule(overnight, [], 20 * 60 + 59), false);
  assert.equal(cond.evaluateConditionRule(overnight, [], 21 * 60), true);
  assert.equal(cond.evaluateConditionRule(overnight, [], 23 * 60 + 59), true);
  assert.equal(cond.evaluateConditionRule(overnight, [], 0), true);
  assert.equal(cond.evaluateConditionRule(overnight, [], 6 * 60 + 59), true);
  assert.equal(cond.evaluateConditionRule(overnight, [], 7 * 60), false);
});

test("formatConditionRuleSummary formats Current hour rules clearly", () => {
  assert.equal(
    cond.formatConditionRuleSummary({ id: "r1", field: "current_hour", operator: "on_or_after", time: "07:00" }),
    'If "Current hour" is on or after "07:00 AM"',
  );
  assert.equal(
    cond.formatConditionRuleSummary({ id: "r2", field: "current_hour", operator: "on_or_before", time: "11:00" }),
    'If "Current hour" is on or before "11:00 AM"',
  );
  assert.equal(
    cond.formatConditionRuleSummary({ id: "r3", field: "current_hour", operator: "between", time: "12:00", end_time: "17:00" }),
    'If "Current hour" is between "12:00 PM" and "05:00 PM"',
  );
});

test("validateConditionStep rejects invalid current_hour operator or malformed time", () => {
  const badOpStep = {
    id: "c1",
    type: "branch",
    branches: [
      {
        id: "b1",
        name: "Morning",
        segments: [{ id: "s1", combinator: "and", rules: [{ id: "r1", field: "current_hour", operator: "includes", time: "07:00" }] }],
      },
    ],
  };
  assert.match(cond.validateConditionStep(badOpStep, [badOpStep]) || "", /Unsupported time operator/);

  const badTimeStep = {
    id: "c2",
    type: "branch",
    branches: [
      {
        id: "b1",
        name: "Morning",
        segments: [{ id: "s1", combinator: "and", rules: [{ id: "r1", field: "current_hour", operator: "on_or_after", time: "25:00" }] }],
      },
    ],
  };
  assert.match(cond.validateConditionStep(badTimeStep, [badTimeStep]) || "", /Select a valid hour/);

  const badEndTimeStep = {
    id: "c3",
    type: "branch",
    branches: [
      {
        id: "b1",
        name: "Morning",
        segments: [{ id: "s1", combinator: "and", rules: [{ id: "r1", field: "current_hour", operator: "between", time: "07:00", end_time: "" }] }],
      },
    ],
  };
  assert.match(cond.validateConditionStep(badEndTimeStep, [badEndTimeStep]) || "", /Select a valid end hour/);
});

test("SQL migration supports current_hour evaluation and validates tags, time_of_day, and current_hour", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase/migrations/20261226100000_crm_condition_current_hour.sql"),
    "utf8",
  );
  assert.match(sql, /v_local_hour := EXTRACT\(HOUR FROM v_local_ts\)::int;/);
  assert.match(sql, /IF v_field = 'current_hour' THEN/);
  assert.match(sql, /ELSIF v_field = 'time_of_day' THEN/);
  assert.match(sql, /v_rule_field NOT IN \('tags', 'time_of_day', 'current_hour'\)/);
  assert.match(sql, /v_rule_op NOT IN \('on_or_after', 'on_or_before', 'between'\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_suite_validate\(p_steps jsonb\)/);
});
