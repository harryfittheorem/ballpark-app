const { test, before } = require("node:test");
const assert = require("node:assert/strict"), fs = require("node:fs");
const { execFileSync } = require("node:child_process"), ts = require("typescript");
// Never reset staging, the default rehearsal, or a shared/live database.
if (process.env.CRM_REHEARSAL_PROFILE !== "call-tests") throw new Error("Run with CRM_REHEARSAL_PROFILE=call-tests only.");
require.extensions[".ts"] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const { localSQL, fixtureLocation: L, fixtureTenant: TENANT, literal } = require("../lib/crm/local.ts");
const A = "90000000-0000-0000-0000-000000000004", OWNER = "90000000-0000-0000-0000-000000000001";
const T = "70000000-0000-0000-0000-000000000001", OTHER = "70000000-0000-0000-0000-000000000002";
const actor = { userId: A, role: "admin", tenantId: TENANT };
const run = (sql, who = actor) => localSQL(sql, who);
const read = thread => run(`SELECT crm_contact_call_status('${L}',${thread ? `'${thread}'` : "NULL"});`);
const start = (thread, key, revision) => run(`SELECT crm_contact_call_start('${L}','${thread}','${key}',${revision});`);
before(async () => {
  execFileSync("python", ["scripts/crm-preview.py", "reset"], { stdio: "pipe", timeout: 120000 });
  await localSQL(`INSERT INTO auth.users(id,raw_user_meta_data) VALUES('${A}','{"app_role":"admin","tenant_slug":"one"}');
    INSERT INTO staff_locations VALUES('${A}','${L}');
    INSERT INTO crm_pilot_config(location_id,operator_id,staff_handset,approved_numbers,approval,active,paused,last_worker_at,updated_by)
    SELECT '${L}','${A}','+15005550115',ARRAY[sender,'+15005550115',
      (SELECT phone FROM crm_threads WHERE id='${T}'),(SELECT phone FROM crm_threads WHERE id='${OTHER}')],
      'Synthetic isolated fixture only',true,false,now(),'${OWNER}' FROM crm_locations WHERE location_id='${L}';
    UPDATE crm_threads SET data=data||'{"voice_consent":true,"hold":null}' WHERE id IN ('${T}','${OTHER}');
    SELECT true;`);
});
test("isolated ledger preserves exact operation identity, actor authorization and both leg evidence", async () => {
  let s = await read(T);
  assert.equal(s.methods.phone.ready, true);
  assert.equal(s.agent.ready, false); assert.equal(s.methods.browser.ready, false);
  const revision = s.thread.revision, key = "isolated-call-once";
  s = await start(T, key, revision);
  assert.equal(s.calls.length, 1); assert.equal(s.calls[0].operation_key, key);
  const call = s.calls[0];
  assert.equal(call.actor_id, A); assert.equal(call.staff, null); assert.equal(call.recipient, null);
  const again = await start(T, key, revision);
  assert.equal(again.calls.length, 1); assert.equal(again.calls[0].id, call.id);
  await assert.rejects(start(T, key, revision + 1), /does not match/);
  const second = await read(OTHER);
  await assert.rejects(start(OTHER, "isolated-second-call", second.thread.revision), /already pending/);
  await assert.rejects(run(`SELECT crm_contact_call_status('${L}','00000000-0000-0000-0000-000000000099');`), /not found/);
  await assert.rejects(run(`SELECT crm_contact_call_status('${L}',NULL);`, { ...actor, userId: "00000000-0000-0000-0000-000000000098" }), /not authorized/);
  await localSQL(`INSERT INTO crm_pilot_attempts(location_id,outbox_id,policy_revision,request,phase)
    VALUES('${L}','${call.id}',1,'{}','attempting'); SELECT true;`);
  const attempt = await localSQL(`SELECT to_jsonb(id) FROM crm_pilot_attempts WHERE outbox_id='${call.id}';`);
  async function event(leg, status, suffix) {
    await localSQL(`INSERT INTO crm_provider_events(tenant_id,location_id,event_key,provider_sid,kind,status,evidence)
      VALUES('${TENANT}','${L}','calling-ledger:${suffix}','CA_SYNTHETIC','call_${leg}_status','${status}',
       ${literal({ attempt_id: attempt, CallDuration: status === "completed" ? "17" : "" })}); SELECT true;`);
  }
  await event("staff", "in-progress", "staff-answered");
  s = await read(T); assert.equal(s.calls[0].staff.status, "in-progress"); assert.equal(s.calls[0].recipient, null);
  await event("recipient", "ringing", "customer-rings");
  s = await read(T); assert.equal(s.calls[0].recipient.status, "ringing");
  await event("staff", "completed", "staff-ended");
  await event("staff", "ringing", "late-staff-ring");
  s = await read(T);
  assert.equal(s.calls[0].staff.status, "completed"); assert.equal(s.calls[0].staff.duration_seconds, 17);
  // After authoritative parent completion, a different contact is eligible.
  const latest = await read(OTHER);
  const next = await start(OTHER, "isolated-next-call", latest.thread.revision);
  assert.equal(next.calls.length, 1);
});
