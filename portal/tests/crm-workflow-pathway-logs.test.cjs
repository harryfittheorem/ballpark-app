const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, "..", relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const pathway = loadTsModule("lib/crm/workflow-pathway-logs.ts");

const sampleWorkflow = {
  id: "wf-1",
  name: "New Lead Nurture",
  trigger: "lead_created",
  version: 2,
  status: "published",
  steps: [
    { id: "wait-1", type: "wait", label: "Wait 15 minutes", minutes: 15 },
    {
      id: "cond-1",
      type: "branch",
      label: "Check VIP Tag",
      branches: [{ id: "b1", name: "VIP Parent", segments: [], target: "sms-1" }],
      none_label: "None",
      none_target: "email-1",
    },
    { id: "sms-1", type: "sms", label: "VIP Welcome SMS", text: "Hi!" },
    { id: "email-1", type: "email", label: "Standard Welcome Email", subject: "Welcome", text: "Hello!" },
  ],
  published_steps: [
    { id: "wait-1", type: "wait", label: "Wait 15 minutes", minutes: 15 },
    {
      id: "cond-1",
      type: "branch",
      label: "Check VIP Tag",
      branches: [{ id: "b1", name: "VIP Parent", segments: [], target: "sms-1" }],
      none_label: "None",
      none_target: "email-1",
    },
    { id: "sms-1", type: "sms", label: "VIP Welcome SMS", text: "Hi!" },
    { id: "email-1", type: "email", label: "Standard Welcome Email", subject: "Welcome", text: "Hello!" },
  ],
  pause_new: false,
  pause_outbound: false,
  reentry: "never",
};

test("resolves contact names across inbox threads, opportunities, and run snapshots without blanks", () => {
  const dir = pathway.buildContactDirectory({
    threads: [{ id: "t-inbox", parent: "Sarah Miller", athlete: "Jake Miller", phone: "+15551112222" }],
    opportunities: [{ id: "t-opp", thread_id: "t-opp", adult: "David Chen", athlete: "Mia Chen", phone: "+15553334444" }],
    runs: [
      {
        id: "r-snap",
        kind: "run",
        external_key: "k",
        created_at: "2026-12-10T10:00:00Z",
        updated_at: "2026-12-10T10:00:00Z",
        data: {
          thread_id: "t-snap-only",
          contact_name: "Elena Gomez",
          contact_athlete: "Mateo Gomez",
          contact_phone: "+15559990000",
        },
      },
    ],
  });

  const inbox = pathway.resolveContactForThread(dir, "t-inbox");
  assert.equal(inbox.name, "Sarah Miller");
  assert.equal(inbox.subtext, "Jake Miller · +15551112222");

  // Not in inbox threads, but present in snapshot.opportunities
  const opp = pathway.resolveContactForThread(dir, "t-opp");
  assert.equal(opp.name, "David Chen");
  assert.equal(opp.subtext, "Mia Chen · +15553334444");

  // Only present on run.data contact snapshot
  const snap = pathway.resolveContactForThread(dir, "t-snap-only");
  assert.equal(snap.name, "Elena Gomez");
  assert.equal(snap.subtext, "Mateo Gomez · +15559990000");

  // Unknown thread still never returns a blank name
  const unknown = pathway.resolveContactForThread(dir, "12345678-aaaa-bbbb-cccc-000011112222");
  assert.equal(unknown.name, "Contact 11112222");
});

test("maps enrollment history statuses, reasons, current step, next execution, and active flag", () => {
  const runs = [
    {
      id: "run-wait",
      kind: "run",
      external_key: "k1",
      created_at: "2026-12-12T15:00:00Z",
      updated_at: "2026-12-12T15:01:00Z",
      data: {
        workflow_id: "wf-1",
        thread_id: "t-1",
        contact_name: "Alex Rivera",
        status: "waiting",
        enrollment_reason: "Facebook Lead Form Submitted",
        enrollment_source: "trigger",
        entered_at: "2026-12-12T15:00:00Z",
        next_at: "2026-12-12T15:15:00Z",
        current_step_id: "wait-1",
        current_step_label: "Wait 15 minutes",
        current_step_type: "wait",
      },
    },
    {
      id: "run-removed",
      kind: "run",
      external_key: "k2",
      created_at: "2026-12-11T10:00:00Z",
      updated_at: "2026-12-11T12:00:00Z",
      data: {
        workflow_id: "wf-1",
        thread_id: "t-2",
        contact_name: "Jordan Taylor",
        status: "exited",
        reason: 'Removed by workflow "Booked Evaluation"',
        event: "manual:abc123",
        entered_at: "2026-12-11T10:00:00Z",
      },
    },
    {
      id: "run-bulk-done",
      kind: "run",
      external_key: "k3",
      created_at: "2026-12-10T09:00:00Z",
      updated_at: "2026-12-10T09:05:00Z",
      data: {
        workflow_id: "wf-1",
        thread_id: "t-3",
        contact_name: "Casey Park",
        status: "completed",
        event: "bulk:b1:r1",
        entered_at: "2026-12-10T09:00:00Z",
      },
    },
  ];

  const dir = pathway.buildContactDirectory({ runs });
  const rows = pathway.buildEnrollmentHistoryRows({
    runs,
    workflow: sampleWorkflow,
    liveSteps: sampleWorkflow.steps,
    contactDirectory: dir,
  });

  assert.equal(rows.length, 3);
  assert.equal(rows[0].runId, "run-wait");
  assert.equal(rows[0].currentStatus, "Waiting For Time");
  assert.equal(rows[0].enrollmentReason, "Facebook Lead Form Submitted");
  assert.equal(rows[0].currentActionLabel, "Wait 15 minutes");
  assert.equal(rows[0].nextExecutionOn, "2026-12-12T15:15:00Z");
  assert.equal(rows[0].isActive, true);
  assert.equal(rows[0].canJumpToStep, true);

  assert.equal(rows[1].runId, "run-removed");
  assert.equal(rows[1].currentStatus, "Removed");
  assert.equal(rows[1].enrollmentReason, "Manual enrollment");
  assert.equal(rows[1].nextExecutionOn, null);
  assert.equal(rows[1].isActive, false);

  assert.equal(rows[2].runId, "run-bulk-done");
  assert.equal(rows[2].currentStatus, "Finished");
  assert.equal(rows[2].enrollmentReason, "Bulk enrollment");
  assert.equal(rows[2].nextExecutionOn, null);
});

test("flattens structured execution logs including Add to workflow, Wait/Wait Finished, If/Else branch, SMS, and external removal", () => {
  const runs = [
    {
      id: "run-full",
      kind: "run",
      external_key: "k-full",
      created_at: "2026-12-13T10:00:00Z",
      updated_at: "2026-12-13T10:20:00Z",
      data: {
        workflow_id: "wf-1",
        thread_id: "t-full",
        contact_name: "Morgan Lee",
        status: "exited",
        enrollment_reason: "Contact Created",
        entered_at: "2026-12-13T10:00:00Z",
        history: [
          {
            id: "add_to_workflow",
            step: "add_to_workflow",
            type: "add_to_workflow_entry",
            label: "Add to workflow",
            status: "added_to_workflow",
            result: "Contact Created",
            at: "2026-12-13T10:00:00Z",
          },
          {
            id: "wait-1",
            step: "wait-1",
            type: "wait",
            label: "Wait 15 minutes",
            status: "waiting",
            result: "Waiting 15 minutes",
            details: { minutes: 15, resume_at: "2026-12-13T10:15:00Z" },
            at: "2026-12-13T10:00:01Z",
          },
          {
            id: "wait-1",
            step: "wait-1",
            type: "wait",
            label: "Wait 15 minutes",
            status: "wait_finished",
            result: "Wait finished",
            at: "2026-12-13T10:15:00Z",
          },
          {
            id: "cond-1",
            step: "cond-1",
            type: "branch",
            label: "Check VIP Tag",
            branch_name: "VIP Parent",
            status: "executed",
            result: "Condition routed to VIP Parent",
            details: { branch_name: "VIP Parent", contact_tags: ["vip"], evaluation_summary: 'Matched branch "VIP Parent"' },
            at: "2026-12-13T10:15:01Z",
          },
          {
            id: "sms-1",
            step: "sms-1",
            type: "sms",
            label: "VIP Welcome SMS",
            status: "executed",
            result: "Workflow SMS sent",
            details: { rendered_body: "Hi Morgan!" },
            at: "2026-12-13T10:15:05Z",
          },
          {
            id: "removed_by_workflow",
            step: "removed_by_workflow",
            type: "remove_from_workflow",
            label: "Removed by workflow",
            status: "removed",
            result: 'Removed by workflow "Booked Evaluation"',
            details: { source_workflow_name: "Booked Evaluation" },
            at: "2026-12-13T10:20:00Z",
          },
        ],
      },
    },
  ];

  const dir = pathway.buildContactDirectory({ runs });
  const logs = pathway.buildExecutionLogRows({
    runs,
    workflow: sampleWorkflow,
    liveSteps: sampleWorkflow.steps,
    contactDirectory: dir,
  });

  assert.equal(logs.length, 6);
  // Newest first
  assert.equal(logs[0].status, "Removed");
  assert.equal(logs[0].actionLabel, "Removed by workflow");
  assert.equal(logs[1].status, "Executed");
  assert.equal(logs[1].actionLabel, "VIP Welcome SMS");
  assert.equal(logs[2].status, "Executed");
  assert.equal(logs[2].branchName, "VIP Parent");
  assert.equal(logs[3].status, "Wait Finished");
  assert.equal(logs[4].status, "Waiting");
  assert.equal(logs[5].status, "Added To Workflow");
  assert.equal(logs[5].actionLabel, "Add to workflow");
});

test("handles legacy runs cleanly with synthesized Add to workflow, snapshot step labels, and legacy branch parsing", () => {
  const legacyRuns = [
    {
      id: "run-legacy",
      kind: "run",
      external_key: "k-leg",
      created_at: "2026-11-15T08:00:00Z",
      updated_at: "2026-11-15T08:30:00Z",
      data: {
        workflow_id: "wf-1",
        thread_id: "t-leg",
        status: "waiting",
        waiting_step: "wait-1",
        next_at: "2026-11-15T09:00:00Z",
        reason: "Waiting 15 minutes",
        event: "workflow-action:parent-run:s1",
        entered_at: "2026-11-15T08:00:00Z",
        snapshot: {
          name: "New Lead Nurture",
          trigger: "lead_created",
          published_steps: sampleWorkflow.steps,
        },
        history: [
          {
            step: "cond-1",
            type: "branch",
            result: "Condition routed to None",
            at: "2026-11-15T08:05:00Z",
          },
        ],
      },
    },
  ];

  const dir = pathway.buildContactDirectory({
    opportunities: [{ thread_id: "t-leg", adult: "Legacy Contact", athlete: "Sam" }],
    runs: legacyRuns,
  });

  const logs = pathway.buildExecutionLogRows({
    runs: legacyRuns,
    workflow: sampleWorkflow,
    liveSteps: sampleWorkflow.steps,
    contactDirectory: dir,
  });

  // Synthesized legacy-wait + legacy branch + synthesized legacy-add
  assert.equal(logs.length, 3);
  assert.equal(logs[0].status, "Waiting");
  assert.equal(logs[0].actionLabel, "Wait 15 minutes");
  assert.equal(logs[0].isLegacyFallback, true);

  assert.equal(logs[1].actionLabel, "Check VIP Tag");
  assert.equal(logs[1].branchName, "None");
  assert.equal(logs[1].status, "Executed");

  assert.equal(logs[2].status, "Added To Workflow");
  assert.equal(logs[2].result, "Added by another workflow");
  assert.equal(logs[2].contactName, "Legacy Contact");
});

test("filters, paginates, formats timezone-aware timestamps, and builds RFC 4180 CSV export", () => {
  const runs = [
    {
      id: "r1",
      kind: "run",
      external_key: "k1",
      created_at: "2026-12-10T14:00:00Z",
      updated_at: "2026-12-10T14:00:00Z",
      data: {
        workflow_id: "wf-1",
        thread_id: "t1",
        contact_name: 'Smith, "Alex"',
        status: "completed",
        enrollment_reason: "Manual enrollment",
        entered_at: "2026-12-10T14:00:00Z",
        history: [
          {
            id: "add_to_workflow",
            step: "add_to_workflow",
            type: "add_to_workflow_entry",
            label: "Add to workflow",
            status: "added_to_workflow",
            result: "Manual enrollment",
            at: "2026-12-10T14:00:00Z",
          },
          {
            id: "sms-1",
            step: "sms-1",
            type: "sms",
            label: "VIP Welcome SMS",
            status: "skipped",
            result: "SMS skipped: Workflow outbound paused",
            at: "2026-12-10T14:01:00Z",
          },
        ],
      },
    },
  ];

  const dir = pathway.buildContactDirectory({ runs });
  const logs = pathway.buildExecutionLogRows({
    runs,
    workflow: sampleWorkflow,
    liveSteps: sampleWorkflow.steps,
    contactDirectory: dir,
  });

  const onlySkipped = pathway.filterExecutionLogRows(logs, { status: "Skipped" });
  assert.equal(onlySkipped.length, 1);
  assert.equal(onlySkipped[0].actionLabel, "VIP Welcome SMS");

  const byDateOut = pathway.filterExecutionLogRows(logs, { dateFrom: "2026-12-12" });
  assert.equal(byDateOut.length, 0);

  const paged = pathway.paginateRows(logs, 1, 1);
  assert.equal(paged.total, 2);
  assert.equal(paged.totalPages, 2);
  assert.equal(paged.items.length, 1);

  const formatted = pathway.formatPathwayDateTime("2026-12-10T14:01:00Z", "America/Chicago");
  assert.match(formatted, /Dec 10, 2026/);
  assert.equal(pathway.formatPathwayDateTime(null, "America/Chicago"), "Not available");

  const csv = pathway.buildExecutionLogsCsv(logs, "America/Chicago");
  const lines = csv.split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Record,Contact Details,Action,Branch,Status,Executed On,Enrollment Reason,Outcome$/);
  // Properly escapes comma and quotes in contact name
  assert.match(lines[1], /^"Smith, ""Alex""",/);
});

test("SQL migration preserves 4-arg crm_suite_enroll and records structured pathway events", () => {
  const sqlPath = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "20261224000000_crm_workflow_pathway_logs.sql",
  );
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_suite_enroll_with_meta/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_suite_enroll\(\s*p_location uuid,\s*p_workflow uuid,\s*p_thread uuid,\s*p_event text\s*\)/);
  assert.match(sql, /'added_to_workflow'/);
  assert.match(sql, /'wait_finished'/);
  assert.match(sql, /'branch_name'/);
  assert.match(sql, /'removed_by_workflow'/);
  assert.match(sql, /'manual_remove'/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_workflow_finish_sms/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.crm_workflow_finish_email/);
});
