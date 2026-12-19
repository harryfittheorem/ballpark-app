const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTsModule(relPath, cache = new Map()) {
  const fullPath = path.join(__dirname, "..", relPath);
  if (cache.has(fullPath)) return cache.get(fullPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  cache.set(fullPath, mod.exports);
  const localRequire = (id) => {
    if (id.startsWith(".")) {
      const resolved = path.resolve(path.dirname(fullPath), id);
      const tsPath = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
      return loadTsModule(path.relative(path.join(__dirname, ".."), tsPath), cache);
    }
    return require(id);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, localRequire, mod);
  return mod.exports;
}

const cond = loadTsModule("lib/crm/workflow-condition.ts");
const logs = loadTsModule("lib/crm/workflow-pathway-logs.ts");
const waitWin = loadTsModule("lib/crm/wait-window.ts");

test("validateReplyOrTimeoutStep allows empty and __end__ branches, rejects deleted step targets", () => {
  const emptyRot = {
    id: "rot-empty",
    type: "reply_or_timeout",
    label: "Wait for Reply",
    minutes: 30,
    yes: "",
    no: "",
  };
  assert.equal(cond.validateReplyOrTimeoutStep(emptyRot, [emptyRot]), null);
  assert.equal(waitWin.validateWaitStep(emptyRot), null);

  const endRot = { ...emptyRot, yes: cond.END_SENTINEL, no: cond.END_SENTINEL };
  assert.equal(cond.validateReplyOrTimeoutStep(endRot, [endRot]), null);

  const validTarget = { id: "sms-1", type: "sms", label: "Send SMS", text: "Thanks!" };
  const partialRot = { ...emptyRot, yes: "sms-1", no: "" };
  assert.equal(cond.validateReplyOrTimeoutStep(partialRot, [partialRot, validTarget]), null);

  const deletedYes = { ...emptyRot, yes: "missing-step" };
  assert.match(cond.validateReplyOrTimeoutStep(deletedYes, [deletedYes]) || "", /Replied branch points to a deleted step/);

  const deletedNo = { ...emptyRot, no: "missing-step" };
  assert.match(cond.validateReplyOrTimeoutStep(deletedNo, [deletedNo]) || "", /Timed out branch points to a deleted step/);
});

test("Nested Reply or timeout inside Condition branches wires, persists, and isolates duplicate step names by unique ID", () => {
  const morningEvening = {
    id: "cond-tod",
    type: "branch",
    label: "Morning / Afternoon / Evening",
    branches: [
      {
        id: "br-morning",
        name: "Morning",
        segments: [{ id: "s1", combinator: "and", rules: [{ id: "r1", field: "current_hour", operator: "between", time: "07:00", end_time: "11:00" }] }],
        target: "",
      },
      {
        id: "br-afternoon",
        name: "Afternoon",
        segments: [{ id: "s2", combinator: "and", rules: [{ id: "r2", field: "current_hour", operator: "between", time: "12:00", end_time: "17:00" }] }],
        target: "",
      },
    ],
    none_label: "After-hours",
    none_target: "",
  };

  // Duplicate step labels across Morning and Afternoon sibling branches
  const morningSms = { id: "m-sms", type: "sms", label: "Send SMS", text: "Good morning!" };
  const morningRot = { id: "m-rot", type: "reply_or_timeout", label: "Reply or timeout", minutes: 60, yes: "", no: "" };
  const morningReplied = { id: "m-replied-sms", type: "sms", label: "Follow up", text: "Morning replied!" };
  const morningTimedOut = { id: "m-timeout-sms", type: "sms", label: "Follow up", text: "Morning timed out!" };
  const morningTimedOutTag = { id: "m-timeout-tag", type: "tag", label: "Add Tag", tags: ["no-reply-am"] };

  const afternoonSms = { id: "a-sms", type: "sms", label: "Send SMS", text: "Good afternoon!" };
  const afternoonRot = { id: "a-rot", type: "reply_or_timeout", label: "Reply or timeout", minutes: 45, yes: "", no: "" };
  const afternoonReplied = { id: "a-replied-sms", type: "sms", label: "Follow up", text: "Afternoon replied!" };

  let steps = [morningEvening];
  // Wire Morning branch: SMS -> Reply or timeout -> Replied (SMS) / Timed out (SMS -> Tag)
  steps = cond.wireStepIntoBranch(steps, { condStepId: "cond-tod", branchKey: { kind: "branch", branchId: "br-morning" }, afterStepId: null }, morningSms);
  steps = cond.wireStepIntoBranch(steps, { condStepId: "cond-tod", branchKey: { kind: "branch", branchId: "br-morning" }, afterStepId: "m-sms" }, morningRot);
  steps = cond.wireStepIntoBranch(steps, { condStepId: "m-rot", branchKey: { kind: "reply" }, afterStepId: null }, morningReplied);
  steps = cond.wireStepIntoBranch(steps, { condStepId: "m-rot", branchKey: { kind: "timeout" }, afterStepId: null }, morningTimedOut);
  steps = cond.wireStepIntoBranch(steps, { condStepId: "m-rot", branchKey: { kind: "timeout" }, afterStepId: "m-timeout-sms" }, morningTimedOutTag);

  // Wire Afternoon branch: SMS -> Reply or timeout -> Replied (SMS) / Timed out (empty -> END)
  steps = cond.wireStepIntoBranch(steps, { condStepId: "cond-tod", branchKey: { kind: "branch", branchId: "br-afternoon" }, afterStepId: null }, afternoonSms);
  steps = cond.wireStepIntoBranch(steps, { condStepId: "cond-tod", branchKey: { kind: "branch", branchId: "br-afternoon" }, afterStepId: "a-sms" }, afternoonRot);
  steps = cond.wireStepIntoBranch(steps, { condStepId: "a-rot", branchKey: { kind: "reply" }, afterStepId: null }, afternoonReplied);

  // Simulate save + publish + hard-refresh JSON round-trip
  const reloaded = JSON.parse(JSON.stringify(steps));
  const byId = new Map(reloaded.map(s => [s.id, s]));

  // Trunk only owns cond-tod; all nested steps (including inside reply_or_timeout) are branch-owned
  const owned = cond.getBranchOwnedStepIds(reloaded);
  assert.equal(owned.has("cond-tod"), false);
  for (const id of ["m-sms", "m-rot", "m-replied-sms", "m-timeout-sms", "m-timeout-tag", "a-sms", "a-rot", "a-replied-sms"]) {
    assert.equal(owned.has(id), true, `Expected ${id} to be branch-owned`);
  }

  // Morning linear chain stops at m-rot (fork)
  const morningChain = cond.collectBranchChain(byId.get("cond-tod").branches[0].target, byId);
  assert.deepEqual(morningChain.map(s => s.id), ["m-sms", "m-rot"]);

  // Morning Replied & Timed out chains are completely isolated
  assert.deepEqual(cond.collectBranchChain(byId.get("m-rot").yes, byId).map(s => s.id), ["m-replied-sms"]);
  assert.deepEqual(cond.collectBranchChain(byId.get("m-rot").no, byId).map(s => s.id), ["m-timeout-sms", "m-timeout-tag"]);
  assert.equal(byId.get("m-replied-sms").next, cond.END_SENTINEL);
  assert.equal(byId.get("m-timeout-tag").next, cond.END_SENTINEL);

  // Afternoon Replied has its own step and Timed out is empty
  assert.deepEqual(cond.collectBranchChain(byId.get("a-rot").yes, byId).map(s => s.id), ["a-replied-sms"]);
  assert.deepEqual(cond.collectBranchChain(byId.get("a-rot").no, byId), []);
  assert.equal(byId.get("a-replied-sms").next, cond.END_SENTINEL);

  // Deleting m-timeout-sms relinks m-rot.no directly to m-timeout-tag without affecting Afternoon
  const afterDelete = cond.removeStepFromBranchGraph(reloaded, "m-timeout-sms");
  const afterById = new Map(afterDelete.map(s => [s.id, s]));
  assert.equal(afterById.get("m-rot").no, "m-timeout-tag");
  assert.equal(afterById.get("a-rot").yes, "a-replied-sms");
  assert.equal(afterById.get("a-rot").no, "");
});

test("Legacy reply_or_timeout workflows with existing yes/no step IDs load and render without crashing", () => {
  const legacySteps = [
    { id: "rot-legacy", type: "reply_or_timeout", minutes: 30, text: "legacy note", yes: "step-yes", no: "step-no" },
    { id: "step-yes", type: "tag", tags: ["replied"], next: cond.END_SENTINEL },
    { id: "step-no", type: "task", text: "Call lead", next: cond.END_SENTINEL },
  ];
  assert.equal(cond.validateReplyOrTimeoutStep(legacySteps[0], legacySteps), null);
  const owned = cond.getBranchOwnedStepIds(legacySteps);
  assert.equal(owned.has("rot-legacy"), false);
  assert.equal(owned.has("step-yes"), true);
  assert.equal(owned.has("step-no"), true);
  const byId = new Map(legacySteps.map(s => [s.id, s]));
  assert.deepEqual(cond.collectBranchChain(legacySteps[0].yes, byId).map(s => s.id), ["step-yes"]);
  assert.deepEqual(cond.collectBranchChain(legacySteps[0].no, byId).map(s => s.id), ["step-no"]);
});

test("Execution logs show Replied / Timed out branch name and step ID for every executed step", () => {
  const workflow = {
    id: "wf-1",
    name: "Follow-up",
    steps: [
      { id: "rot-1", type: "reply_or_timeout", label: "Wait for Reply", minutes: 30, yes: "sms-replied", no: "sms-timeout" },
      { id: "sms-replied", type: "sms", label: "Send SMS", text: "Glad you replied!", next: cond.END_SENTINEL },
      { id: "sms-timeout", type: "sms", label: "Send SMS", text: "Checking back in!", next: cond.END_SENTINEL },
    ],
  };

  const repliedRun = {
    id: "run-replied",
    created_at: "2026-12-17T10:00:00Z",
    updated_at: "2026-12-17T10:05:00Z",
    data: {
      workflow_id: "wf-1",
      thread_id: "th-1",
      contact_name: "Alex Parent",
      status: "completed",
      snapshot: { published_steps: workflow.steps },
      history: [
        {
          id: "rot-1",
          step: "rot-1",
          type: "reply_or_timeout",
          label: "Wait for Reply",
          status: "waiting",
          result: "Waiting for reply or timeout (30 minutes)",
          at: "2026-12-17T10:00:01Z",
        },
        {
          id: "rot-1",
          step: "rot-1",
          type: "reply_or_timeout",
          label: "Wait for Reply",
          branch_name: "Replied",
          status: "wait_finished",
          result: "Contact replied; routed to Replied branch",
          details: { outcome: "replied", branch_name: "Replied", step_id: "rot-1", target_step_id: "sms-replied" },
          at: "2026-12-17T10:02:00Z",
        },
        {
          id: "sms-replied",
          step: "sms-replied",
          type: "sms",
          label: "Send SMS",
          status: "executed",
          result: "SMS dispatched",
          at: "2026-12-17T10:02:05Z",
        },
      ],
    },
  };

  const timedOutRun = {
    id: "run-timeout",
    created_at: "2026-12-17T11:00:00Z",
    updated_at: "2026-12-17T11:30:00Z",
    data: {
      workflow_id: "wf-1",
      thread_id: "th-2",
      contact_name: "Jordan Parent",
      status: "completed",
      snapshot: { published_steps: workflow.steps },
      history: [
        {
          id: "rot-1",
          step: "rot-1",
          type: "reply_or_timeout",
          label: "Wait for Reply",
          status: "wait_finished",
          result: "Wait expired; timeout path",
          details: { outcome: "timeout", target_step_id: "sms-timeout" },
          at: "2026-12-17T11:30:00Z",
        },
      ],
    },
  };

  const contactDirectory = logs.buildContactDirectory({ runs: [repliedRun, timedOutRun] });
  const rows = logs.buildExecutionLogRows({
    runs: [repliedRun, timedOutRun],
    workflow,
    liveSteps: workflow.steps,
    contactDirectory,
  });

  const repliedRow = rows.find(r => r.runId === "run-replied" && r.status === "Wait Finished");
  assert.ok(repliedRow);
  assert.equal(repliedRow.branchName, "Replied");
  assert.equal(repliedRow.stepId, "rot-1");

  const smsRow = rows.find(r => r.runId === "run-replied" && r.stepId === "sms-replied");
  assert.ok(smsRow);
  assert.equal(smsRow.stepId, "sms-replied");

  const timeoutRow = rows.find(r => r.runId === "run-timeout" && r.status === "Wait Finished");
  assert.ok(timeoutRow);
  assert.equal(timeoutRow.branchName, "Timed out");
  assert.equal(timeoutRow.stepId, "rot-1");
});

test("Workflow Builder drawer removes MESSAGE WORDING and flat target dropdowns for reply_or_timeout", () => {
  const uiPath = path.join(__dirname, "..", "components", "crm", "CRMWorkflowExperience.tsx");
  const uiSrc = fs.readFileSync(uiPath, "utf8");

  // No MESSAGE WORDING textarea for reply_or_timeout
  assert.doesNotMatch(uiSrc, /\["task",\s*"draft",\s*"sms",\s*"reply_or_timeout"\]\.includes\(draftStep\.type\)/);
  // No flat "If contact replies" / "If time expires" target dropdowns
  assert.doesNotMatch(uiSrc, /If contact replies/);
  assert.doesNotMatch(uiSrc, /If time expires/);
  // Renders nested Replied and Timed out branch columns
  assert.match(uiSrc, /data-wf-fork="reply_or_timeout"/);
  assert.match(uiSrc, /data-wf-branch="replied"/);
  assert.match(uiSrc, /data-wf-branch="timed_out"/);
  // validTargets allows reply_or_timeout without flat target dropdowns
  assert.match(uiSrc, /if \(isStructuredConditionStep\(step\) \|\| isReplyOrTimeoutStep\(step\)\) return true;/);
});

test("SQL migration implements tree/step-ID resolution, empty-branch validation, and inbound reply resumption", () => {
  const sqlPath = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "20261230000000_crm_reply_or_timeout_branches.sql",
  );
  const sql = fs.readFileSync(sqlPath, "utf8");

  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_workflow_resolve_next_cursor/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_suite_validate/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_suite_advance/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_workflow_finish_sms/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_workflow_finish_email/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_messaging_receive/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_provider_event/);

  // Reply vs timeout routing and branch logging
  assert.match(sql, /reply_received_step/);
  assert.match(sql, /'Replied'/);
  assert.match(sql, /'Timed out'/);
  // No flat-index fallback in finish_sms / finish_email
  assert.doesNotMatch(sql, /COALESCE\(next_cursor,\s*v_cursor \+ 1\)/);
  assert.doesNotMatch(sql, /COALESCE\(v_next_cursor,\s*v_cursor \+ 1\)/);
});
