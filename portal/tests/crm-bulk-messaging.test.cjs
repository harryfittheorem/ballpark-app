const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const ts = require("typescript");

function loadTs(module, file) {
  const original = module.require.bind(module);
  module.require = id =>
    original(id.startsWith("@/") ? path.resolve(__dirname, "..", id.slice(2)) : id);
  module._compile(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    file,
  );
}
require.extensions[".ts"] = loadTs;
require.extensions[".tsx"] = loadTs;
require.extensions[".css"] = m => {
  m.exports = {};
};

const types = require("../lib/crm/bulk-messaging-types.ts");
const bulk = require("../lib/crm/bulk-messaging.ts");

const LOC_ID = "20000000-0000-0000-0000-000000000001";
const TENANT_ID = "10000000-0000-0000-0000-000000000001";
const ACTOR_ID = "90000000-0000-0000-0000-000000000001";
const ORIGIN = "https://portal.test";

function makeContact(overrides = {}) {
  const id = overrides.id || `family:${randomUUID()}`;
  return {
    id,
    family_id: id.startsWith("family:") ? id.slice(7) : null,
    name: "Jordan Rivera",
    email: "jordan@example.com",
    phone: "+15005550101",
    note: "",
    owner: "Coach Alex",
    source: "Website",
    sms_permission: "none",
    version: 1,
    updated_at: "2026-12-08T12:00:00Z",
    athletes: [],
    opportunities: [],
    tags: [],
    custom_values: [],
    ...overrides,
  };
}

function makeOwnerCtx(role = "owner") {
  return {
    preview: false,
    userId: ACTOR_ID,
    role,
    tenantId: TENANT_ID,
    locations: [{ id: LOC_ID, name: "Frisco Facility" }],
  };
}

function makeRequest(method, body, query = `location_id=${LOC_ID}`) {
  return new Request(`${ORIGIN}/api/crm/bulk-messaging?${query}`, {
    method,
    headers: {
      origin: ORIGIN,
      host: "portal.test",
      "x-forwarded-proto": "https",
      "content-type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test("classifyBulkRecipients enforces DND-only (STOP) and missing-endpoint skipping without manual consent holds", () => {
  const dndThreadId = randomUUID();
  const contacts = [
    // Eligible even with sms_permission="none" (DND-only policy!)
    makeContact({ id: "family:c1", name: "Alice Able", phone: "+15005550101", email: "alice@example.com", sms_permission: "none" }),
    // Skipped: explicit STOP permission
    makeContact({ id: "family:c2", name: "Bob Stop", phone: "+15005550102", email: "bob@example.com", sms_permission: "stop" }),
    // Skipped: DND thread lookup
    makeContact({
      id: `thread:${dndThreadId}`,
      family_id: null,
      name: "Cara ThreadDnd",
      phone: "+15005550103",
      email: "cara@example.com",
    }),
    // Skipped: DND phone lookup
    makeContact({ id: "family:c4", name: "Dan PhoneDnd", phone: "+15005550104", email: "dan@example.com" }),
    // Skipped: missing phone for SMS
    makeContact({ id: "family:c5", name: "Eva NoPhone", phone: "", email: "eva@example.com" }),
    // Skipped: invalid email for Email
    makeContact({ id: "family:c6", name: "Frank NoEmail", phone: "+15005550106", email: "not-an-email" }),
  ];

  const dnd = {
    threads: new Set([dndThreadId]),
    phones: new Set(["+15005550104"]),
    emails: new Set(),
  };

  const sms = types.classifyBulkRecipients(contacts, "sms", dnd);
  assert.equal(sms.counts.selected, 6);
  assert.equal(sms.counts.eligible, 2); // Alice + Frank
  assert.equal(sms.counts.skipped_dnd, 3); // Bob, Cara, Dan
  assert.equal(sms.counts.skipped_missing_endpoint, 1); // Eva
  assert.deepEqual(
    sms.recipients.filter(r => r.status === "queued").map(r => r.contact_name),
    ["Alice Able", "Frank NoEmail"],
  );

  const email = types.classifyBulkRecipients(contacts, "email", dnd);
  assert.equal(email.counts.selected, 6);
  assert.equal(email.counts.eligible, 2); // Alice + Eva
  assert.equal(email.counts.skipped_dnd, 3); // Bob, Cara, Dan
  assert.equal(email.counts.skipped_missing_endpoint, 1); // Frank
});

test("resolveBulkMergeText resolves built-in and custom merge fields safely and rejects unresolved tokens", () => {
  const customDefId = "30000000-0000-0000-0000-000000000001";
  const locDefId = "30000000-0000-0000-0000-000000000002";
  const defs = [
    { id: customDefId, scope: "contact", label: "Jersey Size", type: "text", version: 1 },
    { id: locDefId, scope: "location", label: "Front Desk Phone", type: "text", version: 1 },
  ];
  const values = [
    { definition_id: customDefId, subject_id: "family:c1", value: "Youth L", version: 1 },
    { definition_id: locDefId, subject_id: LOC_ID, value: "555-0199", version: 1 },
  ];

  const ok = types.resolveBulkMergeText(
    `Hi {{contact.first_name}} ({{contact.name}}), welcome to {{location.name}}! Size: {{custom.${customDefId}}}. Call {{custom.${locDefId}}}.`,
    {
      contactName: "Jordan Rivera",
      locationName: "Frisco Facility",
      locationId: LOC_ID,
      contactId: "family:c1",
      definitions: defs,
      values,
    },
  );
  assert.deepEqual(ok.errors, []);
  assert.equal(
    ok.text,
    "Hi Jordan (Jordan Rivera), welcome to Frisco Facility! Size: Youth L. Call 555-0199.",
  );

  const bad = types.resolveBulkMergeText("Hi {{contact.unknown_field}}!", {
    contactName: "Jordan Rivera",
    locationName: "Frisco Facility",
    locationId: LOC_ID,
  });
  assert.ok(bad.errors.length > 0);
  assert.match(bad.errors[0], /unknown merge field/i);

  const nested = types.resolveBulkMergeText("Hi {{contact.first_name}}", {
    contactName: "{{location.name}} Smith",
    locationName: "Frisco",
    locationId: LOC_ID,
  });
  assert.ok(nested.errors.length > 0);
  assert.match(nested.errors[0], /nested/i);
});

test("calculateSmsSegments handles GSM-7 single, multi-part, extended chars, and UCS-2 unicode", () => {
  assert.deepEqual(types.calculateSmsSegments(""), {
    encoding: "GSM-7",
    characters: 0,
    segments: 0,
    perSegment: 160,
    remainingInSegment: 160,
  });
  const shortMsg = types.calculateSmsSegments("Hello from Clubhouse!");
  assert.equal(shortMsg.encoding, "GSM-7");
  assert.equal(shortMsg.segments, 1);

  const longGsm = types.calculateSmsSegments("a".repeat(161));
  assert.equal(longGsm.encoding, "GSM-7");
  assert.equal(longGsm.segments, 2);

  const unicodeMsg = types.calculateSmsSegments("Great game! ⚾");
  assert.equal(unicodeMsg.encoding, "UCS-2");
  assert.equal(unicodeMsg.segments, 1);
});

test("computeScheduledTimestamps and localDateTimeToUtcIso schedule immediate, scheduled, and drip waves accurately", () => {
  const now = new Date("2026-12-08T15:00:00.000Z");

  // Drip: 5 contacts, batch size 2, every 30 minutes => waves at +0m, +0m, +30m, +30m, +60m
  const drip = types.computeScheduledTimestamps(5, "drip", {
    now,
    dripBatchSize: 2,
    dripIntervalMinutes: 30,
  });
  assert.deepEqual(drip, [
    "2026-12-08T15:00:00.000Z",
    "2026-12-08T15:00:00.000Z",
    "2026-12-08T15:30:00.000Z",
    "2026-12-08T15:30:00.000Z",
    "2026-12-08T16:00:00.000Z",
  ]);

  // America/Chicago in December is CST (UTC-6): 09:30 CST == 15:30 UTC
  const utcIso = types.localDateTimeToUtcIso("2026-12-10", "09:30", "America/Chicago");
  assert.equal(utcIso, "2026-12-10T15:30:00.000Z");
});

test("bulkMessagingHandlers enforces manager role, explicit confirmation, no 100-contact ceiling, and pause/resume/cancel", async () => {
  // Generate 120 contacts to prove there is NO 100-contact ceiling for filter selection!
  const manyContacts = Array.from({ length: 120 }, (_, i) =>
    makeContact({
      id: `family:00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
      name: `Parent ${i + 1}`,
      phone: `+1500555${String(1000 + i)}`,
      email: `parent${i + 1}@example.com`,
    }),
  );

  let createdArgs = null;
  let controlCalls = [];
  const fakeBatch = {
    id: randomUUID(),
    tenant_id: TENANT_ID,
    location_id: LOC_ID,
    actor_id: ACTOR_ID,
    action_key: randomUUID(),
    name: "Spring Eval Blast",
    channel: "sms",
    delivery_mode: "drip",
    status: "queued",
    pause_reason: null,
    subject_template: null,
    body_template: "Hi {{contact.first_name}}",
    location_timezone: "America/Chicago",
    scheduled_at: null,
    drip_batch_size: 25,
    drip_interval_minutes: 15,
    selection_mode: "filters",
    selection_summary: "120 matching contacts",
    total_selected: 120,
    eligible_count: 120,
    skipped_dnd_count: 0,
    skipped_missing_endpoint_count: 0,
    sent_count: 0,
    queued_count: 120,
    failed_count: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    started_at: null,
    completed_at: null,
    cancelled_at: null,
  };

  const deps = {
    loadContactsSnapshot: async () => ({
      generated_at: "2026-12-08T15:00:00Z",
      contacts: manyContacts,
      lists: [],
      tags: [],
      permissions: { bulk_tags: true },
    }),
    loadDndLookup: async () => ({ threads: new Set(), phones: new Set(), emails: new Set() }),
    loadChannelStatus: async () => ({
      mode: "live",
      sender: "+15005550006",
      ready: true,
      reason: null,
      daily_cap: 500,
      used_today: 10,
      remaining_today: 490,
    }),
    loadLocationMeta: async () => ({ name: "Frisco Facility", timezone: "America/Chicago" }),
    loadCustomData: async () => ({ definitions: [], values: [] }),
    createBatch: async (_ctx, _loc, args) => {
      createdArgs = args;
      return fakeBatch;
    },
    controlBatch: async (_ctx, _loc, batchId, action) => {
      controlCalls.push({ batchId, action });
      return { ...fakeBatch, status: action === "pause" ? "paused" : action === "resume" ? "queued" : "cancelled" };
    },
  };

  // Non-manager (front_desk) must be rejected with 403
  const frontDeskApi = bulk.bulkMessagingHandlers(async () => makeOwnerCtx("front_desk"), deps);
  const forbidden = await frontDeskApi.POST(
    makeRequest("POST", { action: "preview", channel: "sms", selection_mode: "filters" }),
  );
  assert.equal(forbidden.status, 403);

  // Owner preview across 120 matching contacts recommends drip mode and includes all 120!
  const ownerApi = bulk.bulkMessagingHandlers(async () => makeOwnerCtx("owner"), deps);
  const previewRes = await ownerApi.POST(
    makeRequest("POST", { action: "preview", channel: "sms", selection_mode: "filters" }),
  );
  assert.equal(previewRes.status, 200);
  const previewJson = await previewRes.json();
  assert.equal(previewJson.counts.selected, 120);
  assert.equal(previewJson.counts.eligible, 120);
  assert.equal(previewJson.drip_recommended, true);

  // Create without explicit confirmation is rejected
  const unconfirmed = await ownerApi.POST(
    makeRequest("POST", {
      action: "create",
      channel: "sms",
      name: "Test",
      body_template: "Hi {{contact.first_name}}",
      selection_mode: "filters",
    }),
  );
  assert.equal(unconfirmed.status, 400);

  // Confirmed create queues all 120 recipients asynchronously (never dispatches synchronously)
  const createRes = await ownerApi.POST(
    makeRequest("POST", {
      action: "create",
      confirm_send: true,
      channel: "sms",
      name: "Spring Eval Blast",
      body_template: "Hi {{contact.first_name}}",
      delivery_mode: "drip",
      drip_batch_size: 25,
      drip_interval_minutes: 15,
      selection_mode: "filters",
    }),
  );
  assert.equal(createRes.status, 201);
  assert.equal(createdArgs.recipients.length, 120);

  // Pause / resume / cancel controls
  for (const act of ["pause", "resume", "cancel"]) {
    const res = await ownerApi.POST(
      makeRequest("POST", { action: act, batch_id: fakeBatch.id }),
    );
    assert.equal(res.status, 200);
  }
  assert.deepEqual(
    controlCalls.map(c => c.action),
    ["pause", "resume", "cancel"],
  );
});

test("dispatchDueBulkRecipients handles idempotent send, live DND re-check, daily-cap pause, and merge errors", async () => {
  const batchId = randomUUID();
  const r1 = {
    recipient_id: randomUUID(),
    batch_id: batchId,
    tenant_id: TENANT_ID,
    location_id: LOC_ID,
    contact_id: "family:c1",
    family_id: randomUUID(),
    thread_id: null,
    contact_name: "Alice Able",
    endpoint: "+15005550101",
    attempt_key: randomUUID(),
    channel: "sms",
    actor_id: ACTOR_ID,
    subject_template: null,
    body_template: "Hi {{contact.first_name}} from {{location.name}}!",
    batch_name: "Test Batch",
  };
  const r2 = {
    ...r1,
    recipient_id: randomUUID(),
    contact_id: "family:c2",
    contact_name: "Bob NewlyStopped",
    endpoint: "+15005550102",
    attempt_key: randomUUID(),
  };
  const r3 = {
    ...r1,
    recipient_id: randomUUID(),
    contact_id: "family:c3",
    contact_name: "Cara CapHit",
    endpoint: "+15005550103",
    attempt_key: randomUUID(),
  };
  const r4 = {
    ...r1,
    recipient_id: randomUUID(),
    contact_id: "family:c4",
    contact_name: "Dan Released",
    endpoint: "+15005550104",
    attempt_key: randomUUID(),
  };

  const sentCalls = [];
  const finishCalls = [];
  let remainingCap = 1;

  const summary = await bulk.dispatchDueBulkRecipients(
    { locationId: LOC_ID, limit: 10, paceMs: 0, preview: false, origin: ORIGIN },
    {
      // Order: r2 (live DND skip, doesn't consume cap), r1 (sends, consumes last cap slot),
      // r3 (hits daily cap -> pauses batch), r4 (released cleanly because batch is paused).
      claimDue: async () => [r2, r1, r3, r4],
      loadChannelStatus: async () =>
        remainingCap > 0
          ? {
              mode: "live",
              sender: "+15005550006",
              ready: true,
              reason: null,
              daily_cap: 1,
              used_today: 0,
              remaining_today: remainingCap,
            }
          : {
              mode: "live",
              sender: "+15005550006",
              ready: false,
              reason: "Location channel daily limit reached",
              daily_cap: 1,
              used_today: 1,
              remaining_today: 0,
            },
      loadLocationMeta: async () => ({ name: "Frisco Facility", timezone: "America/Chicago" }),
      loadCustomData: async () => ({ definitions: [], values: [] }),
      ensureThread: async item => {
        if (item.contact_id === "family:c2") {
          return {
            thread_id: randomUUID(),
            thread_revision: 1,
            is_dnd: true,
            phone: item.endpoint,
            email: null,
          };
        }
        return {
          thread_id: randomUUID(),
          thread_revision: 1,
          is_dnd: false,
          phone: item.endpoint,
          email: null,
        };
      },
      sendLive: async (_ctx, _loc, _ch, body) => {
        sentCalls.push(body);
        remainingCap -= 1;
        return { status: "accepted", provider_id: "SM1234567890abcdef1234567890abcdef" };
      },
      finishRecipient: async args => {
        finishCalls.push(args);
        return { ok: true };
      },
      sleep: async () => {},
    },
  );

  assert.equal(summary.claimed, 4);
  assert.equal(summary.sent, 1);
  assert.equal(summary.skipped_dnd, 1);
  assert.equal(summary.paused_batches, 1);

  // Only r1 was dispatched, with its exact attempt_key and resolved merge text
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0].key, r1.attempt_key);
  assert.equal(sentCalls[0].text, "Hi Alice from Frisco Facility!");

  // r2 skipped for live DND
  const f2 = finishCalls.find(f => f.recipientId === r2.recipient_id);
  assert.equal(f2.status, "skipped_dnd");

  // r3 hit daily cap and paused the batch; r4 was released cleanly without sending
  const f3 = finishCalls.find(f => f.recipientId === r3.recipient_id);
  assert.match(f3.pauseBatchReason, /daily limit reached/i);
  const f4 = finishCalls.find(f => f.recipientId === r4.recipient_id);
  assert.ok(f4.pauseBatchReason);
});

test("migration SQL and bulk-messaging CSS follow DND-only and scoped theme token rules", () => {
  const migrationPath = path.resolve(
    __dirname,
    "../../supabase/migrations/20261213000000_crm_bulk_messaging.sql",
  );
  const sql = fs.readFileSync(migrationPath, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.crm_bulk_batches/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.crm_bulk_recipients/);
  assert.match(sql, /UNIQUE\s*\(location_id, action_key\)/);
  assert.match(sql, /UNIQUE\s*\(attempt_key\)/);
  assert.match(sql, /FOR UPDATE(?: OF r)? SKIP LOCKED/);
  assert.match(sql, /crm_bulk_ensure_thread/);
  assert.doesNotMatch(sql, /Identity link not confirmed|SMS permission required/i);

  const cssPath = path.resolve(__dirname, "../components/crm/bulk-messaging.css");
  const css = fs.readFileSync(cssPath, "utf8");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "bulk-messaging.css must use --ui-* tokens, not raw hex colors");
  for (const line of css.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith(".bm-") || trimmed.startsWith(".ghc-")) {
      assert.fail(`Unscoped selector found in bulk-messaging.css: ${trimmed}`);
    }
  }
});
