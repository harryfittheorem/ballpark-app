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

const { buildEnrollmentHistoryRows, buildExecutionLogRows } = loadTs("lib/crm/workflow-pathway-logs.ts");

test("unmatched inbound reply log rows appear in Execution Logs without polluting Enrollment History", () => {
  const wfId = "3f9abe4b-467f-430d-ae93-731b9fcca0f7";
  const runs = [
    {
      id: "44444444-4444-4444-8444-444444444444",
      kind: "run",
      created_at: "2026-12-18T12:40:00Z",
      updated_at: "2026-12-18T12:40:00Z",
      data: {
        workflow_id: wfId,
        thread_id: "",
        is_reply_log: true,
        enrollment_source: "customer_replied_skipped",
        enrollment_reason: "Inbound reply did not match trigger",
        status: "skipped",
        contact_name: "MCP Test – Do Not Bill",
        contact_phone: "+14253803166",
        entered_at: "2026-12-18T12:40:00Z",
        history: [
          {
            step: "customer_replied",
            type: "customer_replied_skipped",
            label: "Customer Replied (Not Matched)",
            status: "skipped",
            at: "2026-12-18T12:40:00Z",
            result: 'Keyword did not match: reply "maybe later" did not contain any of [yes, start, interested]',
            details: {
              inbound_body: "maybe later",
              skip_reason: 'Keyword did not match: reply "maybe later" did not contain any of [yes, start, interested]',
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
  assert.equal(enrollmentRows.length, 0, "Unmatched reply logs must not pollute Enrollment History");

  const executionRows = buildExecutionLogRows({
    runs,
    workflow: null,
    contactDirectory: new Map(),
  });
  assert.equal(executionRows.length, 1, "Unmatched reply logs must produce one skipped event row without Add to workflow");
  assert.equal(executionRows[0].actionType, "customer_replied_skipped");
  assert.equal(executionRows[0].status, "Skipped");
  assert.match(executionRows[0].result, /Keyword did not match/);
});

test("migration adds workflow attribution columns, fixes crm_messaging_receive signature, and logs unmatched replies", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261231010000_crm_customer_replied_keywords_and_logging.sql"),
    "utf8",
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS workflow_id uuid/);
  assert.match(sql, /p_endpoint text,\s*p_body text,\s*p_status text/);
  assert.match(sql, /crm_suite_customer_replied_eval/);
  assert.match(sql, /inbound_reply_evaluated/);
  assert.match(sql, /is_reply_log/);
});
