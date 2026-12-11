const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("../node_modules/typescript");

require.extensions[".ts"] = (m, filename) => {
  const src = fs.readFileSync(filename, "utf8");
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  m._compile(out, filename);
};

const mod = require("../lib/crm/workflow-appointment-trigger.ts");

const calendars = [
  { id: "cal-1", slug: "eval", name: "Website Transformation Program", kind: "Assessment", mode: "Shared pool", active: true, description: "", timezone: "UTC", duration: 30, before: 0, after: 0, notice: 0, horizon: 14, hosts: [], service_id: "", cage: "", weekly: [], exceptions: [] },
  { id: "cal-2", slug: "follow", name: "Reassessment Calendar", kind: "Reassessment", mode: "Personal", active: true, description: "", timezone: "UTC", duration: 30, before: 0, after: 0, notice: 0, horizon: 14, hosts: [], service_id: "", cage: "", weekly: [], exceptions: [] },
];

test("formatAppointmentTriggerSummary shows up to 2 filters and +N more", () => {
  const trig = {
    id: "t1",
    type: "appointment_status",
    filters: {
      who_to_enroll: "contact_only",
      appointment_filters: [
        { id: "f1", kind: "event_type", event_type: "Normal" },
        { id: "f2", kind: "status", operator: "is", statuses: ["confirmed"] },
        { id: "f3", kind: "calendar", calendar_ids: ["cal-1"] },
      ],
    },
  };
  assert.equal(
    mod.formatAppointmentTriggerSummary(trig, calendars),
    "Event type is Normal • Status is Confirmed • +1 more",
  );
  assert.equal(
    mod.formatAppointmentTriggerSummary({ id: "t0", type: "appointment_status", filters: {} }, calendars),
    "No filters: fires on any appointment status change",
  );
});

test("validateAppointmentTriggerFilters catches invalid status rows and deleted calendars", () => {
  const res = mod.validateAppointmentTriggerFilters(
    [
      { id: "f1", kind: "status", operator: "is", statuses: [] },
      { id: "f2", kind: "calendar", calendar_ids: ["cal-deleted"] },
    ],
    calendars,
    { loaded: true },
  );
  assert.ok(res.fieldErrors["f1"], "empty status list must produce field error");
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /deleted/i);
});

test("evaluateAppointmentTriggerMatch enforces ALL filters by calendar ID and stored status", () => {
  const trig = {
    id: "t1",
    type: "appointment_status",
    filters: {
      who_to_enroll: "contact_only",
      appointment_filters: [
        { id: "f1", kind: "event_type", event_type: "Normal" },
        { id: "f2", kind: "status", operator: "is", statuses: ["confirmed", "completed"] },
        { id: "f3", kind: "calendar", calendar_ids: ["cal-1"] },
      ],
    },
  };

  // Matching appointment (even if calendar was renamed!)
  const match = mod.evaluateAppointmentTriggerMatch(
    trig,
    { id: "a1", calendar_id: "cal-1", calendar_name: "Renamed Calendar", kind: "Assessment", status: "confirmed" },
    calendars,
  );
  assert.equal(match.matched, true);
  assert.equal(match.failedFilters.length, 0);

  // Wrong calendar + wrong status -> reports both failures
  const mismatch = mod.evaluateAppointmentTriggerMatch(
    trig,
    { id: "a2", calendar_id: "cal-2", calendar_name: "Reassessment Calendar", kind: "Reassessment", status: "cancelled" },
    calendars,
  );
  assert.equal(mismatch.matched, false);
  assert.equal(mismatch.failedFilters.length, 2);
  assert.match(mismatch.failedFilters[0], /Appointment status/);
  assert.match(mismatch.failedFilters[1], /In calendar/);

  // Is not operator
  const isNotTrig = {
    id: "t2",
    type: "appointment_status",
    filters: {
      appointment_filters: [{ id: "f1", kind: "status", operator: "is_not", statuses: ["cancelled"] }],
    },
  };
  assert.equal(
    mod.evaluateAppointmentTriggerMatch(isNotTrig, { id: "a1", calendar_id: "cal-1", calendar_name: "Cal", kind: "Assessment", status: "confirmed" }, calendars).matched,
    true,
  );
  assert.equal(
    mod.evaluateAppointmentTriggerMatch(isNotTrig, { id: "a2", calendar_id: "cal-1", calendar_name: "Cal", kind: "Assessment", status: "cancelled" }, calendars).matched,
    false,
  );

  // Empty calendar list matches any calendar
  const anyCalTrig = {
    id: "t3",
    type: "appointment_status",
    filters: {
      appointment_filters: [{ id: "f1", kind: "calendar", calendar_ids: [] }],
    },
  };
  assert.equal(
    mod.evaluateAppointmentTriggerMatch(anyCalTrig, { id: "a2", calendar_id: "cal-2", calendar_name: "Cal 2", kind: "Custom", status: "no_show" }, calendars).matched,
    true,
  );
});

test("migration SQL defines appointment_status matching, insert/update triggers, and no-op status guard", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261219060000_crm_appointment_status_trigger.sql"),
    "utf8",
  );
  assert.match(sql, /IF p_event = 'appointment_status' THEN/);
  assert.match(sql, /crm_lead_appointment_emit_status_trg/);
  assert.match(sql, /crm_booking_emit_appointment_status_trg/);
  assert.match(sql, /NEW\.status IS NOT DISTINCT FROM OLD\.status/);
  assert.match(sql, /entry_booking_id/);
});
