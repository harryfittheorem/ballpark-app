/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createJiti } = require("jiti");

const jiti = createJiti(__filename, { interopDefault: true });
const reply = jiti(path.resolve(__dirname, "../lib/crm/reply-match.ts"));
const wait = jiti(path.resolve(__dirname, "../lib/crm/appointment-wait.ts"));
const layout = jiti(path.resolve(__dirname, "../lib/crm/workflow-layout.ts"));
const condition = jiti(path.resolve(__dirname, "../lib/crm/workflow-condition.ts"));
const runner = jiti(path.resolve(__dirname, "../lib/crm/workflow-runner.ts"));
const appointment = jiti(path.resolve(__dirname, "../lib/crm/workflow-appointment-trigger.ts"));

test("fuzzy reply keywords ignore case, punctuation, and a one-character typo", () => {
  assert.equal(reply.fuzzyKeywordHit("YES!", "yes"), true);
  assert.equal(reply.fuzzyKeywordHit("Yes, please.", "yes"), true);
  assert.equal(reply.fuzzyKeywordHit("yess", "yes"), true);
  assert.equal(reply.fuzzyKeywordHit("not interested!!", "not interested"), true);
  assert.equal(reply.fuzzyKeywordHit("hello there", "yes"), false);
});

test("customer replied matches multiple keywords and positive versus negative intent", () => {
  assert.equal(runner.evaluateCustomerRepliedTrigger({
    positive_keywords: ["book me", "yes"],
    negative_keywords: ["no thanks"],
    reply_intent: "positive",
  }, { messageBody: "Yes!! Book me." }), true);

  assert.equal(runner.evaluateCustomerRepliedTrigger({
    positive_keywords: ["book me", "yes"],
    negative_keywords: ["no thanks"],
    reply_intent: "negative",
  }, { messageBody: "No thanks" }), true);

  assert.equal(runner.evaluateCustomerRepliedTrigger({
    positive_keywords: ["book me"],
    reply_intent: "positive",
  }, { messageBody: "maybe later" }), false);

  assert.equal(runner.evaluateCustomerRepliedTrigger({}, { messageBody: "yes" }), true);
});

test("appointment wait is an offset from the start and skips or proceeds when that time has passed", () => {
  const starts = new Date("2026-12-20T15:00:00.000Z");
  const before = wait.appointmentWaitTarget({
    startsAt: starts,
    offset: 2,
    unit: "hours",
    when: "before",
    ifPassed: "proceed",
    now: new Date("2026-12-20T10:00:00.000Z"),
  });
  assert.equal(before.action, "wait");
  assert.equal(before.at.toISOString(), "2026-12-20T13:00:00.000Z");

  const passed = wait.appointmentWaitTarget({
    startsAt: starts,
    offset: 2,
    unit: "hours",
    when: "before",
    ifPassed: "skip",
    now: new Date("2026-12-20T14:00:00.000Z"),
  });
  assert.equal(passed.action, "skip");

  const proceed = wait.appointmentWaitTarget({
    startsAt: starts,
    offset: 1,
    unit: "days",
    when: "after",
    ifPassed: "proceed",
    now: new Date("2026-12-22T16:00:00.000Z"),
    timezone: "UTC",
  });
  assert.equal(proceed.action, "proceed");
  assert.equal(wait.validateAppointmentWait({
    wait_mode: "appointment",
    appointment_offset: 2,
    appointment_offset_unit: "hours",
    appointment_offset_when: "before",
    appointment_if_passed: "proceed",
  }), null);
});

test("appointment wait presets and already-passed offsets continue immediately", () => {
  assert.deepEqual(wait.APPOINTMENT_WAIT_PRESETS.map(item => item.label), [
    "1 day before",
    "6 hours before",
    "2 hours before",
  ]);
  const starts = new Date("2026-12-20T18:00:00.000Z");
  for (const preset of wait.APPOINTMENT_WAIT_PRESETS) {
    const future = wait.appointmentWaitTarget({
      startsAt: starts,
      offset: preset.offset,
      unit: preset.unit,
      when: "before",
      ifPassed: "proceed",
      now: new Date("2026-12-18T12:00:00.000Z"),
      timezone: "America/Chicago",
    });
    assert.equal(future.action, "wait");
    const passed = wait.appointmentWaitTarget({
      startsAt: starts,
      offset: preset.offset,
      unit: preset.unit,
      when: "before",
      ifPassed: "proceed",
      now: new Date("2026-12-20T17:30:00.000Z"),
      timezone: "America/Chicago",
    });
    assert.equal(passed.action, "proceed");
  }
});

test("one day before keeps the appointment local clock time across DST", () => {
  // 2026-03-08 10:00 America/Chicago is already CDT. One calendar day earlier is
  // 2026-03-07 10:00 CST, which is 23 elapsed hours rather than 24.
  const starts = new Date("2026-03-08T15:00:00.000Z");
  const target = wait.appointmentWaitInstant({
    startsAt: starts,
    offset: 1,
    unit: "days",
    when: "before",
    timezone: "America/Chicago",
  });
  assert.equal(target.toISOString(), "2026-03-07T16:00:00.000Z");
  const elapsedHours = (starts.getTime() - target.getTime()) / 3_600_000;
  assert.equal(elapsedHours, 23);

  const sixHours = wait.appointmentWaitInstant({
    startsAt: starts,
    offset: 6,
    unit: "hours",
    when: "before",
    timezone: "America/Chicago",
  });
  assert.equal(sixHours.toISOString(), "2026-03-08T09:00:00.000Z");
});

test("condition recipes keep downstream targets and build-your-own can restore the saved branches", () => {
  const saved = {
    id: "cond-1",
    type: "branch",
    label: "Hours",
    branches: [{
      id: "saved-branch",
      name: "Tagged",
      segments: [{ id: "seg", combinator: "and", rules: [{ id: "rule", field: "tags", operator: "includes", tags: ["vip"] }] }],
      target: "sms-1",
    }],
    none_target: "task-1",
    next: "after-condition",
  };
  const applied = condition.applyConditionRecipe(saved, condition.createOutsideBusinessHoursRecipe());
  assert.equal(applied.branches[0].target, "sms-1");
  assert.equal(applied.none_target, "task-1");
  assert.equal(applied.next, "after-condition");
  assert.notEqual(applied.branches[0].name, "Tagged");
  assert.equal(applied.branches.length, 2);
  assert.equal(condition.validateConditionStep(saved, [
    saved,
    { id: "sms-1", type: "sms", text: "Hi" },
    { id: "task-1", type: "task", text: "Call" },
  ]), null);
});

test("canvas drag positions stay inside the board", () => {
  const step = { id: "s", type: "sms", text: "Hi" };
  const moved = layout.withCanvasPoint(step, 480.4, -80);
  assert.equal(moved.canvas_x, 480);
  assert.equal(moved.canvas_y, -40);
});

test("appointment status UI is single-select while a saved multi-status row still matches", () => {
  assert.equal(appointment.APPOINTMENT_ENROLL_TARGETS.map(item => item.value).join(","), "contact_only");
  assert.equal(appointment.primaryAppointmentStatus(["confirmed"]), "confirmed");
  assert.equal(appointment.primaryAppointmentStatus(["confirmed", "completed"]), "");
  const legacy = {
    id: "t",
    type: "appointment_status",
    filters: {
      appointment_filters: [{ id: "s", kind: "status", operator: "is", statuses: ["completed", "no_show", "cancelled"] }],
    },
  };
  assert.equal(appointment.evaluateAppointmentTriggerMatch(legacy, {
    id: "a", calendar_id: "cal", calendar_name: "Cal", kind: "Normal", status: "no_show",
  }).matched, true);
  assert.equal(appointment.validateAppointmentTriggerFilters(legacy.filters.appointment_filters, []).fieldErrors.s, undefined);
});

test("unset custom fields use the inline fallback and do not leave braces behind", () => {
  const resolved = runner.resolveWorkflowMessageText(
    "Hi {{contact.first_name|there}}. Note: {{custom.coach_name|our coach}}.",
    {
      contactName: "",
      locationName: "Plano",
      locationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      contactId: "family:cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      definitions: [{
        id: "11111111-1111-4111-8111-111111111111",
        version: 1,
        key: "coach_name",
        label: "Coach Name",
        scope: "contact",
        type: "short_text",
        folder_id: null,
        order: 1,
        options: [],
        archived: false,
      }],
      values: [],
    },
  );
  assert.equal(resolved.ok, true);
  assert.equal(resolved.text, "Hi there. Note: our coach.");
  assert.equal(resolved.text.includes("{{"), false);
});

test("migration files cover trigger fixes and voice schema without applying them", () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261229000000_crm_workflow_trigger_wait_reply_fixes.sql"), "utf8");
  const voice = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261229010000_crm_voice_calling.sql"), "utf8");
  assert.match(workflow, /crm_messaging_receive/);
  assert.match(workflow, /p_status IS DISTINCT FROM 'received'/);
  assert.match(workflow, /crm_workflow_appointment_wait_plan/);
  const latestWait = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/20270110000000_crm_appointment_wait_before.sql"), "utf8");
  assert.match(latestWait, /crm_booking_emit_appointment_status_insert_trg/);
  assert.match(latestWait, /wait_mode/);
  assert.match(latestWait, /AT TIME ZONE v_tz/);
  assert.match(latestWait, /Appointment cancelled/);
  assert.match(workflow, /crm_sales_opportunity_emit_stage_changed/);
  assert.match(workflow, /entry_appointment_status/);
  assert.match(voice, /crm_voice_snapshot/);
  assert.match(voice, /crm_voice_admin/);
  assert.match(voice, /crm_contact_call_status/);
  assert.match(voice, /ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(voice, /INSERT INTO crm_voice_config\([^)]+\) VALUES\([^)]+\)\s*;/i);
});
