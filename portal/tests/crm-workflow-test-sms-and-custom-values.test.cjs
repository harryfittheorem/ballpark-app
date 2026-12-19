const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadTs(relPath) {
  const fullPath = path.join(__dirname, "..", relPath);
  const loaded = new Map();
  function compile(file) {
    if (loaded.has(file)) return loaded.get(file).exports;
    const mod = { exports: {} };
    loaded.set(file, mod);
    const source = fs.readFileSync(file, "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: file,
    });
    const localRequire = req => {
      if (req.startsWith("@/")) {
        const base = path.join(__dirname, "..", req.slice(2));
        for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
          if (fs.existsSync(candidate)) return compile(candidate);
        }
      }
      if (req.startsWith(".")) {
        const base = path.resolve(path.dirname(file), req);
        for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.js`, path.join(base, "index.ts")]) {
          if (fs.existsSync(candidate)) return compile(candidate);
        }
      }
      return Module.createRequire(file)(req);
    };
    const fn = new Function("require", "module", "exports", "__filename", "__dirname", outputText);
    fn(localRequire, mod, mod.exports, file, path.dirname(file));
    return mod.exports;
  }
  return compile(fullPath);
}

const { resolveWorkflowSmsWithGuard } = loadTs("lib/crm/workflow-merge.ts");
const { buildEnrollmentHistoryRows, buildExecutionLogRows } = loadTs("lib/crm/workflow-pathway-logs.ts");
const { customDataHandlers } = loadTs("lib/crm/custom-data-http.ts");

const LOC = "a1180001-0000-0000-0000-000000000001";
const COACH_ID = "70091185-24e3-4da7-b50f-03851d1a84a8";
const BIZ_ID = "1f912b23-6f14-433b-9512-d0466920ccf3";
const UNSET_ID = "3977ae30-bee3-4581-b0d5-a9a886e66b3c";
const ARCHIVED_ID = "99999999-9999-4999-8999-999999999999";

const defs = [
  { id: COACH_ID, version: 1, key: "coach_name", label: "Coach Name", scope: "location", type: "short_text", folder_id: null, order: 0, options: [], archived: false },
  { id: BIZ_ID, version: 1, key: "business_name", label: "Business Name", scope: "location", type: "short_text", folder_id: null, order: 1, options: [], archived: false },
  { id: UNSET_ID, version: 1, key: "schedule", label: "Schedule", scope: "location", type: "short_text", folder_id: null, order: 2, options: [], archived: false },
  { id: ARCHIVED_ID, version: 1, key: "old_field", label: "Old Field", scope: "location", type: "short_text", folder_id: null, order: 3, options: [], archived: true },
];

const values = [
  { definition_id: COACH_ID, subject_id: LOC, value: "Coach Mike", version: 1 },
  { definition_id: BIZ_ID, subject_id: LOC, value: "Plano Training Center", version: 1 },
];

test("resolveWorkflowSmsWithGuard replaces built-in, UUID, and key tokens cleanly", () => {
  const res = resolveWorkflowSmsWithGuard(
    `Hi {{contact.first_name}}, this is {{custom.${COACH_ID}}} at {{custom.business_name}} ({{location.name}})!`,
    {
      contactName: "Jordan Rivera",
      contactMatched: true,
      recipientPhone: "+14253803166",
      locationName: "Plano Training Center",
      locationId: LOC,
      definitions: defs,
      values,
    },
  );
  assert.equal(res.ok, true);
  assert.equal(res.text, "Hi Jordan, this is Coach Mike at Plano Training Center (Plano Training Center)!");
  assert.equal(res.usedContactFallback, false);
  assert.deepEqual(res.warnings, []);
  assert.equal(/\{\{|\}\}/.test(res.text), false);
});

test("resolveWorkflowSmsWithGuard uses 'there' fallback when no contact matches and logs warning", () => {
  const res = resolveWorkflowSmsWithGuard(
    `Hi {{contact.first_name}}, welcome to {{custom.${BIZ_ID}}}! Schedule: {{custom.${UNSET_ID}}}`,
    {
      contactName: "",
      contactMatched: false,
      recipientPhone: "+14253803166",
      locationName: "Plano Training Center",
      locationId: LOC,
      definitions: defs,
      values,
    },
  );
  assert.equal(res.ok, true);
  assert.equal(res.usedContactFallback, true);
  assert.match(res.text, /^Hi there, welcome to Plano Training Center!/);
  assert.equal(/\{\{|\}\}/.test(res.text), false);
  assert.ok(res.warnings.some(w => w.includes('used "there"')));
  assert.ok(res.warnings.some(w => w.includes("Schedule")));
});

test("resolveWorkflowSmsWithGuard blocks unknown, archived, malformed, and nested tokens with exact names", () => {
  const unknownRes = resolveWorkflowSmsWithGuard("Hi {{contact.first_name}}, {{custom.does_not_exist}}", {
    contactName: "Alex",
    contactMatched: true,
    locationName: "Plano Training Center",
    locationId: LOC,
    definitions: defs,
    values,
  });
  assert.equal(unknownRes.ok, false);
  assert.ok(unknownRes.errors.some(e => e.includes("custom.does_not_exist")));

  const archivedRes = resolveWorkflowSmsWithGuard(`Test {{custom.${ARCHIVED_ID}}}`, {
    contactName: "Alex",
    contactMatched: true,
    locationName: "Plano Training Center",
    locationId: LOC,
    definitions: defs,
    values,
  });
  assert.equal(archivedRes.ok, false);
  assert.ok(archivedRes.errors.some(e => e.includes("Old Field")));

  const malformedRes = resolveWorkflowSmsWithGuard("Hi {{contact.first_name", {
    contactName: "Alex",
    contactMatched: true,
    locationName: "Plano Training Center",
    locationId: LOC,
    definitions: defs,
    values,
  });
  assert.equal(malformedRes.ok, false);
  assert.ok(malformedRes.errors.some(e => /malformed|unclosed/i.test(e)));

  const nestedRes = resolveWorkflowSmsWithGuard(`Hi {{custom.${COACH_ID}}}`, {
    contactName: "Alex",
    contactMatched: true,
    locationName: "Plano Training Center",
    locationId: LOC,
    definitions: defs,
    values: [{ definition_id: COACH_ID, subject_id: LOC, value: "Bad {{token}}", version: 2 }],
  });
  assert.equal(nestedRes.ok, false);
  assert.ok(nestedRes.errors.some(e => e.includes("Coach Name")));
});

test("test SMS runs appear in Execution Logs without synthetic Add-to-workflow rows or Enrollment History pollution", () => {
  const wfId = "11111111-1111-4111-8111-111111111111";
  const runs = [
    {
      id: "22222222-2222-4222-8222-222222222222",
      kind: "run",
      created_at: "2026-12-18T12:00:00Z",
      updated_at: "2026-12-18T12:00:00Z",
      data: {
        workflow_id: wfId,
        thread_id: "",
        is_test_sms: true,
        enrollment_source: "test_sms",
        enrollment_reason: "Test SMS send",
        status: "completed",
        contact_name: "Jordan Rivera",
        contact_phone: "+14253803166",
        entered_at: "2026-12-18T12:00:00Z",
        history: [
          {
            step: "step-sms-1",
            type: "test_sms",
            label: "Welcome SMS",
            status: "executed",
            at: "2026-12-18T12:00:00Z",
            result: "Test SMS sent to +14253803166 (Matched contact: Jordan Rivera).",
            rendered_body: "Hi Jordan, welcome to Plano Training Center!",
            details: {
              recipient_phone: "+14253803166",
              matched_contact: "Jordan Rivera",
              contact_fallback: false,
              delivery_status: "sent",
              provider_sid: "SM00000000000000000000000000000001",
            },
          },
        ],
      },
    },
  ];

  const enrollmentRows = buildEnrollmentHistoryRows({
    runs,
    workflow: null,
    contactDirectory: new Map(),
  });
  assert.equal(enrollmentRows.length, 0, "Test SMS must not appear in Enrollment History");

  const executionRows = buildExecutionLogRows({
    runs,
    workflow: null,
    contactDirectory: new Map(),
  });
  assert.equal(executionRows.length, 1, "Test SMS must produce only its single event row (no synthetic Add to workflow)");
  assert.equal(executionRows[0].actionType, "test_sms");
  assert.equal(executionRows[0].contactName, "Jordan Rivera");
  assert.equal(executionRows[0].details.recipient_phone, "+14253803166");
  assert.equal(executionRows[0].details.rendered_body, "Hi Jordan, welcome to Plano Training Center!");
});

test("customDataHandlers supports location_value_usage and location_value_delete", async () => {
  const calls = [];
  const handlers = customDataHandlers(async () => ({
    preview: false,
    locations: [{ id: LOC, name: "Plano Training Center" }],
    client: {
      rpc: async (name, args) => {
        calls.push({ name, args });
        if (name === "crm_custom_location_usage") {
          return {
            data: {
              definition_id: COACH_ID,
              key: "coach_name",
              label: "Coach Name",
              scope: "location",
              has_stored_value: true,
              workflows: [{ id: "wf-1", name: "Welcome Series", status: "published" }],
              templates: 0,
              smart_lists: 0,
            },
          };
        }
        return { data: { definitions: [], folders: [], values: [], manage: true } };
      },
    },
  }));

  const usageRes = await handlers.POST(
    new Request(`https://example.test/api/crm/custom-data?location_id=${LOC}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location_id: LOC,
        command: { kind: "location_value_usage", definition_id: COACH_ID },
      }),
    }),
  );
  assert.equal(usageRes.status, 200);
  const usageJson = await usageRes.json();
  assert.equal(usageJson.usage.workflows.length, 1);
  assert.equal(calls[0].name, "crm_custom_location_usage");

  const delRes = await handlers.POST(
    new Request(`https://example.test/api/crm/custom-data?location_id=${LOC}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location_id: LOC,
        command: { kind: "location_value_delete", definition_id: COACH_ID, version: 1, confirm: true },
      }),
    }),
  );
  assert.equal(delRes.status, 200);
  assert.equal(calls[1].name, "crm_custom_execute");
  assert.equal(calls[1].args.p_command.kind, "location_value_delete");
});

test("migration and rehearsal fixture both define location_value_delete and crm_custom_location_usage", () => {
  const migrationSql = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261231000000_crm_location_custom_values_management.sql"),
    "utf8",
  );
  const fixtureSql = fs.readFileSync(
    path.join(__dirname, "../../scripts/fixtures/crm-custom-data.sql"),
    "utf8",
  );
  for (const sql of [migrationSql, fixtureSql]) {
    assert.match(sql, /crm_custom_location_usage/);
    assert.match(sql, /location_value_delete/);
    assert.match(sql, /crm_suite_manager/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION .*crm_custom_location_usage.* TO authenticated/);
  }
});
