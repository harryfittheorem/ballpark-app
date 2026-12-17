const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

require.extensions[".ts"] = (m, file) =>
  m._compile(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    file
  );

const { metaSignatureValid, metaWebhook } = require("../lib/crm/ingress.ts");
const { sealCredential, openCredential } = require("../lib/crm/credentialVault.ts");
const {
  autoMapMetaQuestions,
  buildMetaLeadIntake,
  computeMetaFormMappingStatus,
} = require("../lib/crm/meta-lead-ads-mapping.ts");
const { MetaGraphClient } = require("../lib/crm/meta-graph.ts");
const {
  metaLeadAdsHandlers,
  metaOAuthCallbackHandler,
  metaPageScope,
} = require("../lib/crm/meta-lead-ads.ts");

const TENANT_1 = "10000000-0000-0000-0000-000000000001";
const LOC_FRISCO = "20000000-0000-0000-0000-000000000001";
const LOC_CLEARWATER = "20000000-0000-0000-0000-000000000002";
const USER_OWNER = "90000000-0000-0000-0000-000000000010";
const DEF_GOAL = "90000000-0000-0000-0000-000000000101";
const OPT_VELO = "90000000-0000-0000-0000-000000000201";
const OPT_PITCH = "90000000-0000-0000-0000-000000000202";
const DEF_VELO = "90000000-0000-0000-0000-000000000102";

const CUSTOM_DEFS = [
  {
    id: DEF_GOAL,
    version: 1,
    key: "primary_training_goal",
    label: "Primary Training Goal",
    scope: "contact",
    type: "single_select",
    folder_id: null,
    order: 0,
    archived: false,
    options: [
      { id: OPT_VELO, label: "Exit Velo + Swing Path", archived: false },
      { id: OPT_PITCH, label: "Pitching Velocity", archived: false },
    ],
  },
  {
    id: DEF_VELO,
    version: 1,
    key: "current_exit_velo",
    label: "Current Exit Velo",
    scope: "contact",
    type: "number",
    folder_id: null,
    order: 1,
    archived: false,
    options: [],
  },
];

function withVaultKey(fn) {
  const prev = process.env.CRM_CONNECTION_KEY;
  process.env.CRM_CONNECTION_KEY = randomBytes(32).toString("hex");
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prev === undefined) delete process.env.CRM_CONNECTION_KEY;
      else process.env.CRM_CONNECTION_KEY = prev;
    });
}

function createMemoryStore() {
  const connections = new Map();
  const forms = new Map();
  const logs = new Map();
  const committedByKey = new Map();
  const committedPayloads = [];

  return {
    connections,
    forms,
    logs,
    committedPayloads,

    async getConnectionByLocation(locationId) {
      return connections.get(locationId) || null;
    },
    async getConnectionByPageId(pageId) {
      for (const conn of connections.values()) {
        if (conn.page_id === pageId && ["page_selected", "subscribed"].includes(conn.state)) {
          return conn;
        }
      }
      return null;
    },
    async isPageClaimedByOtherLocation(pageId, locationId) {
      for (const conn of connections.values()) {
        if (
          conn.page_id === pageId &&
          conn.location_id !== locationId &&
          ["page_selected", "subscribed"].includes(conn.state)
        ) {
          return true;
        }
      }
      return false;
    },
    async upsertConnection(locationId, tenantId, patch) {
      const existing = connections.get(locationId);
      const now = new Date().toISOString();
      const next = {
        id: existing?.id || randomUUID(),
        tenant_id: tenantId,
        location_id: locationId,
        state: patch.state ?? existing?.state ?? "disconnected",
        fb_user_id: patch.fb_user_id !== undefined ? patch.fb_user_id : (existing?.fb_user_id ?? null),
        fb_user_name: patch.fb_user_name !== undefined ? patch.fb_user_name : (existing?.fb_user_name ?? null),
        page_id: patch.page_id !== undefined ? patch.page_id : (existing?.page_id ?? null),
        page_name: patch.page_name !== undefined ? patch.page_name : (existing?.page_name ?? null),
        page_category: patch.page_category !== undefined ? patch.page_category : (existing?.page_category ?? null),
        webhook_subscribed: patch.webhook_subscribed ?? existing?.webhook_subscribed ?? false,
        webhook_subscribed_at:
          patch.webhook_subscribed_at !== undefined
            ? patch.webhook_subscribed_at
            : (existing?.webhook_subscribed_at ?? null),
        available_pages: patch.available_pages ?? existing?.available_pages ?? [],
        encrypted_user_token:
          patch.encrypted_user_token !== undefined
            ? patch.encrypted_user_token
            : (existing?.encrypted_user_token ?? null),
        encrypted_page_token:
          patch.encrypted_page_token !== undefined
            ? patch.encrypted_page_token
            : (existing?.encrypted_page_token ?? null),
        token_expires_at:
          patch.token_expires_at !== undefined ? patch.token_expires_at : (existing?.token_expires_at ?? null),
        oauth_state: patch.oauth_state !== undefined ? patch.oauth_state : (existing?.oauth_state ?? null),
        last_forms_synced_at:
          patch.last_forms_synced_at !== undefined
            ? patch.last_forms_synced_at
            : (existing?.last_forms_synced_at ?? null),
        last_webhook_at:
          patch.last_webhook_at !== undefined ? patch.last_webhook_at : (existing?.last_webhook_at ?? null),
        last_error: patch.last_error !== undefined ? patch.last_error : (existing?.last_error ?? null),
        revision: (existing?.revision ?? 0) + 1,
        created_at: existing?.created_at || now,
        updated_at: now,
      };
      connections.set(locationId, next);
      return next;
    },
    async listForms(locationId) {
      return [...forms.values()].filter((f) => f.location_id === locationId);
    },
    async getFormByMetaId(locationId, pageId, metaFormId) {
      for (const f of forms.values()) {
        if (f.location_id === locationId && f.page_id === pageId && f.meta_form_id === metaFormId) return f;
      }
      return null;
    },
    async getFormById(locationId, formId) {
      const f = forms.get(formId);
      return f && f.location_id === locationId ? f : null;
    },
    async upsertForm(tenantId, locationId, form) {
      let existing = null;
      for (const f of forms.values()) {
        if (f.location_id === locationId && f.page_id === form.page_id && f.meta_form_id === form.meta_form_id) {
          existing = f;
          break;
        }
      }
      const now = new Date().toISOString();
      const row = {
        id: existing?.id || randomUUID(),
        tenant_id: tenantId,
        location_id: locationId,
        page_id: form.page_id,
        meta_form_id: form.meta_form_id,
        name: form.name,
        meta_status: form.meta_status,
        active: existing ? existing.active : form.active,
        locale: form.locale,
        questions: form.questions,
        field_mappings: form.field_mappings,
        routing: existing?.routing || form.routing,
        sample_payload: existing?.sample_payload ?? null,
        leads_count: Math.max(existing?.leads_count || 0, form.leads_count || 0),
        last_lead_at: existing?.last_lead_at ?? null,
        last_synced_at: form.last_synced_at,
        version: (existing?.version || 0) + 1,
        updated_at: now,
      };
      forms.set(row.id, row);
      return row;
    },
    async updateFormConfig(locationId, formId, patch) {
      const existing = forms.get(formId);
      if (!existing || existing.location_id !== locationId) throw new Error("Form not found");
      const updated = {
        ...existing,
        ...patch,
        version: existing.version + 1,
        updated_at: new Date().toISOString(),
      };
      forms.set(formId, updated);
      return updated;
    },
    async listWebhookLogs(locationId, limit) {
      return [...logs.values()]
        .filter((l) => l.location_id === locationId)
        .slice(-limit)
        .reverse();
    },
    async getWebhookLogById(locationId, logId) {
      const l = logs.get(logId);
      return l && l.location_id === locationId ? l : null;
    },
    async insertWebhookLog(entry) {
      const now = new Date().toISOString();
      const row = {
        id: randomUUID(),
        attempts: 1,
        replayed_at: null,
        error_message: null,
        ad_id: null,
        adset_id: null,
        campaign_id: null,
        ad_name: null,
        adset_name: null,
        campaign_name: null,
        raw_webhook: {},
        raw_lead: null,
        submission_id: null,
        contact_id: null,
        thread_id: null,
        ...entry,
        created_at: now,
        updated_at: now,
      };
      logs.set(row.id, row);
      return row;
    },
    async updateWebhookLog(logId, patch) {
      const existing = logs.get(logId);
      if (!existing) return null;
      const updated = { ...existing, ...patch, updated_at: new Date().toISOString() };
      logs.set(logId, updated);
      return updated;
    },
    async getLocationCustomDefinitions() {
      return CUSTOM_DEFS;
    },
    async getStaffContextMeta(ctx, locationId) {
      return {
        manage: true,
        location_name: locationId === LOC_FRISCO ? "Frisco Academy" : "Clearwater Lab",
        custom_definitions: CUSTOM_DEFS,
        pipelines: [{ id: "40000000-0000-0000-0000-000000000001", name: "Evaluations", position: 0, is_default: true }],
        stages: [
          {
            id: "40000000-0000-0000-0000-000000000002",
            pipeline_id: "40000000-0000-0000-0000-000000000001",
            name: "New inquiry",
            position: 0,
            semantic: "new",
          },
        ],
        tags: [{ id: "50000000-0000-0000-0000-000000000001", name: "fb-lead" }],
        workflows: [],
        owners: [{ id: USER_OWNER, name: "Coach Manager" }],
      };
    },
    async commitLeadIntake(locationId, payload) {
      const key = `${locationId}:${payload.source_kind}:${payload.idempotency_key}`;
      const existing = committedByKey.get(key);
      if (existing) {
        return { ...existing, duplicate: true, dedupe_action: "duplicate_event" };
      }
      const res = {
        committed: true,
        duplicate: false,
        submission_id: randomUUID(),
        thread_id: randomUUID(),
        contact_id: `thread:${randomUUID()}`,
        opportunity_id: randomUUID(),
        dedupe_action: "created",
        applied_tags: payload.routing?.tag_names || [],
        applied_stage: payload.routing?.stage_name || "New inquiry",
      };
      committedByKey.set(key, res);
      committedPayloads.push({ locationId, payload });
      return res;
    },
  };
}

function signMeta(raw, secret) {
  return `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

test("HMAC-SHA256 signature verification accepts valid signatures and rejects tampered/invalid ones", () => {
  const secret = "test_meta_app_secret_123";
  const body = JSON.stringify({ object: "page", entry: [] });
  assert.equal(metaSignatureValid(body, signMeta(body, secret), secret), true);
  assert.equal(metaSignatureValid(body + " ", signMeta(body, secret), secret), false);
  assert.equal(metaSignatureValid(body, "sha256=deadbeef", secret), false);
  assert.equal(metaSignatureValid(body, signMeta(body, secret), ""), false);
});

test("auto-mapper matches standard and custom fields with confidence pills and maps lead payloads + attribution", () => {
  const questions = [
    { key: "full_name", label: "Parent Full Name", type: "FULL_NAME" },
    { key: "phone_number", label: "Phone Number", type: "PHONE" },
    { key: "email", label: "Email", type: "EMAIL" },
    { key: "what_is_your_athletes_age", label: "What is your athlete's age?", type: "CUSTOM" },
    { key: "primary_training_goal", label: "Primary Training Goal", type: "CUSTOM" },
    { key: "current_exit_velo", label: "Current Exit Velo", type: "CUSTOM" },
    { key: "favorite_mlb_team", label: "Favorite MLB Team", type: "CUSTOM" },
  ];

  const mappings = autoMapMetaQuestions(questions, CUSTOM_DEFS);
  assert.equal(mappings.find((m) => m.fb_key === "full_name").target_key, "adult_name");
  assert.equal(mappings.find((m) => m.fb_key === "full_name").confidence, "auto");
  assert.equal(mappings.find((m) => m.fb_key === "what_is_your_athletes_age").target_key, "age");
  assert.equal(mappings.find((m) => m.fb_key === "primary_training_goal").custom_definition_id, DEF_GOAL);
  assert.equal(mappings.find((m) => m.fb_key === "primary_training_goal").confidence, "auto");
  assert.equal(mappings.find((m) => m.fb_key === "current_exit_velo").custom_definition_id, DEF_VELO);
  assert.equal(mappings.find((m) => m.fb_key === "favorite_mlb_team").target_kind, "ignore");
  assert.equal(mappings.find((m) => m.fb_key === "favorite_mlb_team").confidence, "review");

  const { intake } = buildMetaLeadIntake({
    lead: {
      id: "8800112233",
      created_time: "2026-12-09T12:00:00Z",
      form_id: "form_101",
      ad_id: "ad_555",
      ad_name: "HitTrax_Reel_v3",
      adset_id: "adset_444",
      adset_name: "Frisco_Parents_10mi",
      campaign_id: "camp_333",
      campaign_name: "DFW_12U_16U_Eval",
      platform: "ig",
      field_data: [
        { name: "full_name", values: ["Jessica Carter"] },
        { name: "phone_number", values: ["(214) 555-0148"] },
        { name: "email", values: ["JCARTER@example.com"] },
        { name: "what_is_your_athletes_age", values: ["13U"] },
        { name: "primary_training_goal", values: ["Exit Velo + Swing Path"] },
        { name: "current_exit_velo", values: ["71 mph"] },
      ],
    },
    mappings,
    customDefinitions: CUSTOM_DEFS,
    routing: {
      stage_name: "New inquiry",
      tag_names: ["fb-lead", "spring-2026"],
      program_default: "Hitting Evaluation",
    },
    pageId: "page_frisco",
    metaFormId: "form_101",
    formName: "Spring Velocity Eval",
  });

  assert.equal(intake.source_kind, "facebook_lead_ad");
  assert.equal(intake.idempotency_key, "meta:8800112233");
  assert.equal(intake.normalized_fields.adult_name, "Jessica Carter");
  assert.equal(intake.normalized_fields.phone, "+12145550148");
  assert.equal(intake.normalized_fields.email, "jcarter@example.com");
  assert.equal(intake.normalized_fields.age, 13);
  assert.equal(intake.custom_values[DEF_GOAL], OPT_VELO);
  assert.equal(intake.custom_values[DEF_VELO], 71);
  assert.equal(intake.attribution.fb_page_id, "page_frisco");
  assert.equal(intake.attribution.fb_form_id, "form_101");
  assert.equal(intake.attribution.fb_leadgen_id, "8800112233");
  assert.equal(intake.attribution.fb_ad_id, "ad_555");
  assert.equal(intake.attribution.fb_adset_id, "adset_444");
  assert.equal(intake.attribution.fb_campaign_id, "camp_333");
  assert.equal(intake.attribution.fb_campaign, "DFW_12U_16U_Eval");
  assert.equal(intake.attribution.utm_source, "ig");
  assert.deepEqual(intake.routing.tag_names, ["fb-lead", "spring-2026"]);
});

test("multi-location webhook routes by Page ID using location-scoped encrypted tokens and handles duplicates", async () => {
  await withVaultKey(async () => {
    const store = createMemoryStore();
    const secret = "prod_meta_secret_abc";

    // Seal distinct Page tokens for two locations
    const friscoToken = await sealCredential(
      JSON.stringify({ page_id: "111000", page_token: "TOKEN_FRISCO" }),
      metaPageScope(TENANT_1, LOC_FRISCO),
      false
    );
    const clearwaterToken = await sealCredential(
      JSON.stringify({ page_id: "222000", page_token: "TOKEN_CLEARWATER" }),
      metaPageScope(TENANT_1, LOC_CLEARWATER),
      false
    );

    // Cross-location decryption must fail
    await assert.rejects(
      () => openCredential(friscoToken, metaPageScope(TENANT_1, LOC_CLEARWATER), false),
      /Protected credential unavailable/
    );

    await store.upsertConnection(LOC_FRISCO, TENANT_1, {
      state: "subscribed",
      page_id: "111000",
      page_name: "Frisco Page",
      webhook_subscribed: true,
      encrypted_page_token: friscoToken,
    });
    await store.upsertConnection(LOC_CLEARWATER, TENANT_1, {
      state: "subscribed",
      page_id: "222000",
      page_name: "Clearwater Page",
      webhook_subscribed: true,
      encrypted_page_token: clearwaterToken,
    });

    const baseQuestions = [
      { key: "full_name", label: "Full Name", type: "FULL_NAME" },
      { key: "phone_number", label: "Phone", type: "PHONE" },
      { key: "email", label: "Email", type: "EMAIL" },
    ];
    const baseMappings = autoMapMetaQuestions(baseQuestions, CUSTOM_DEFS);

    const f1 = await store.upsertForm(TENANT_1, LOC_FRISCO, {
      page_id: "111000",
      meta_form_id: "5001",
      name: "Frisco Eval",
      meta_status: "ACTIVE",
      active: true,
      locale: "en_US",
      questions: baseQuestions,
      field_mappings: baseMappings,
      routing: { stage_name: "New inquiry", tag_names: ["frisco-fb"], source_label: "Frisco FB", program_default: "Eval" },
      leads_count: 0,
      last_synced_at: new Date().toISOString(),
    });
    await store.updateFormConfig(LOC_FRISCO, f1.id, { active: true });

    const f2 = await store.upsertForm(TENANT_1, LOC_CLEARWATER, {
      page_id: "222000",
      meta_form_id: "5002",
      name: "Clearwater Eval",
      meta_status: "ACTIVE",
      active: true,
      locale: "en_US",
      questions: baseQuestions,
      field_mappings: baseMappings,
      routing: { stage_name: "New inquiry", tag_names: ["clearwater-fb"], source_label: "Clearwater FB", program_default: "Eval" },
      leads_count: 0,
      last_synced_at: new Date().toISOString(),
    });
    await store.updateFormConfig(LOC_CLEARWATER, f2.id, { active: true });

    const seenAuthHeaders = [];
    const graph = new MetaGraphClient({
      async fetch(url, init) {
        const auth = init?.headers?.Authorization || "";
        seenAuthHeaders.push({ url, auth });
        if (url.includes("/999001")) {
          assert.equal(auth, "Bearer TOKEN_FRISCO");
          return new Response(
            JSON.stringify({
              id: "999001",
              form_id: "5001",
              ad_id: "ad_f1",
              adset_id: "adset_f1",
              campaign_id: "camp_f1",
              field_data: [
                { name: "full_name", values: ["Frisco Parent"] },
                { name: "phone_number", values: ["+14695550101"] },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/999002")) {
          assert.equal(auth, "Bearer TOKEN_CLEARWATER");
          return new Response(
            JSON.stringify({
              id: "999002",
              form_id: "5002",
              ad_id: "ad_c1",
              campaign_id: "camp_c1",
              field_data: [
                { name: "full_name", values: ["Clearwater Parent"] },
                { name: "email", values: ["cw@example.com"] },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ error: { message: "Not found" } }), { status: 404 });
      },
    });

    const payload = JSON.stringify({
      object: "page",
      entry: [
        { id: "111000", changes: [{ field: "leadgen", value: { leadgen_id: "999001", page_id: "111000", form_id: "5001" } }] },
        { id: "222000", changes: [{ field: "leadgen", value: { leadgen_id: "999002", page_id: "222000", form_id: "5002" } }] },
      ],
    });

    // First delivery commits both leads to their respective locations
    const res1 = await metaWebhook(
      new Request("https://app.example.com/api/crm/ingress/meta", {
        method: "POST",
        headers: { "x-hub-signature-256": signMeta(payload, secret) },
        body: payload,
      }),
      { secret, store, graph }
    );
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.deepEqual(body1.processed, [
      { leadgen_id: "999001", status: "committed" },
      { leadgen_id: "999002", status: "committed" },
    ]);
    assert.equal(store.committedPayloads.length, 2);
    assert.equal(store.committedPayloads[0].locationId, LOC_FRISCO);
    assert.equal(store.committedPayloads[1].locationId, LOC_CLEARWATER);

    // Second identical delivery is idempotent (duplicate) and creates no new contacts
    const res2 = await metaWebhook(
      new Request("https://app.example.com/api/crm/ingress/meta", {
        method: "POST",
        headers: { "x-hub-signature-256": signMeta(payload, secret) },
        body: payload,
      }),
      { secret, store, graph }
    );
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.deepEqual(body2.processed, [
      { leadgen_id: "999001", status: "duplicate" },
      { leadgen_id: "999002", status: "duplicate" },
    ]);
    assert.equal(store.committedPayloads.length, 2);
  });
});

test("unmapped, paused, and failed Meta webhooks are logged and can be replayed cleanly", async () => {
  await withVaultKey(async () => {
    const store = createMemoryStore();
    const secret = "replay_secret";
    const friscoToken = await sealCredential(
      JSON.stringify({ page_id: "111000", page_token: "TOKEN_FRISCO" }),
      metaPageScope(TENANT_1, LOC_FRISCO),
      false
    );
    await store.upsertConnection(LOC_FRISCO, TENANT_1, {
      state: "subscribed",
      page_id: "111000",
      page_name: "Frisco Page",
      webhook_subscribed: true,
      encrypted_page_token: friscoToken,
    });

    let graphShouldFail = true;
    const graph = new MetaGraphClient({
      async fetch(url) {
        if (graphShouldFail) {
          return new Response(JSON.stringify({ error: { message: "Temporary Graph outage" } }), { status: 500 });
        }
        return new Response(
          JSON.stringify({
            id: "777001",
            form_id: "6001",
            ad_id: "ad_777",
            campaign_id: "camp_777",
            field_data: [
              { name: "full_name", values: ["Recovered Parent"] },
              { name: "phone_number", values: ["+14695550199"] },
            ],
          }),
          { status: 200 }
        );
      },
    });

    const raw = JSON.stringify({
      entry: [{ id: "111000", changes: [{ field: "leadgen", value: { leadgen_id: "777001", page_id: "111000", form_id: "6001" } }] }],
    });

    // 1. Form not cached yet -> logged as unmapped
    const unmappedRes = await metaWebhook(
      new Request("https://app.example.com/api/crm/ingress/meta", {
        method: "POST",
        headers: { "x-hub-signature-256": signMeta(raw, secret) },
        body: raw,
      }),
      { secret, store, graph }
    );
    assert.equal(unmappedRes.status, 200);
    assert.equal((await unmappedRes.json()).processed[0].status, "unmapped");

    // 2. Cache form (defaults to paused) -> webhook logged as paused
    const questions = [
      { key: "full_name", label: "Full Name", type: "FULL_NAME" },
      { key: "phone_number", label: "Phone", type: "PHONE" },
    ];
    const form = await store.upsertForm(TENANT_1, LOC_FRISCO, {
      page_id: "111000",
      meta_form_id: "6001",
      name: "Fall Camp Form",
      meta_status: "ACTIVE",
      active: false,
      locale: "en_US",
      questions,
      field_mappings: autoMapMetaQuestions(questions, CUSTOM_DEFS),
      routing: { stage_name: "New inquiry", tag_names: ["fall-camp"], source_label: "Fall Camp FB", program_default: "Camp" },
      leads_count: 0,
      last_synced_at: new Date().toISOString(),
    });

    const pausedRes = await metaWebhook(
      new Request("https://app.example.com/api/crm/ingress/meta", {
        method: "POST",
        headers: { "x-hub-signature-256": signMeta(raw, secret) },
        body: raw,
      }),
      { secret, store, graph }
    );
    assert.equal((await pausedRes.json()).processed[0].status, "paused");

    // 3. Activate form, Graph API fails -> logged as failed
    await store.updateFormConfig(LOC_FRISCO, form.id, { active: true });
    const failedRes = await metaWebhook(
      new Request("https://app.example.com/api/crm/ingress/meta", {
        method: "POST",
        headers: { "x-hub-signature-256": signMeta(raw, secret) },
        body: raw,
      }),
      { secret, store, graph }
    );
    assert.equal((await failedRes.json()).processed[0].status, "failed");

    const failedLog = (await store.listWebhookLogs(LOC_FRISCO, 10)).find((l) => l.status === "failed");
    assert.ok(failedLog);

    // 4. Graph recovers -> staff clicks Replay via API handler -> succeeds & commits lead
    graphShouldFail = false;
    const resolve = async () => ({
      preview: false,
      userId: USER_OWNER,
      role: "owner",
      tenantId: TENANT_1,
      locations: [{ id: LOC_FRISCO, name: "Frisco Academy" }],
    });
    const handlers = metaLeadAdsHandlers(resolve, { store, graph });
    const replayRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_FRISCO, action: "replay_webhook", log_id: failedLog.id }),
      })
    );
    assert.equal(replayRes.status, 200);
    const replayJson = await replayRes.json();
    assert.equal(replayJson.replay_status, "replayed");
    assert.equal(store.committedPayloads.length, 1);
    assert.equal(store.committedPayloads[0].payload.normalized_fields.adult_name, "Recovered Parent");
  });
});

test("full OAuth -> Page select -> Subscribe -> Refresh Forms -> Test Lead -> Disconnect lifecycle", async () => {
  await withVaultKey(async () => {
    const store = createMemoryStore();
    const graph = new MetaGraphClient({
      async fetch(url, init) {
        if (url.includes("/oauth/access_token")) {
          return new Response(JSON.stringify({ access_token: "LONG_LIVED_USER_TOKEN", expires_in: 5184000 }), { status: 200 });
        }
        if (url.includes("/me?fields=id,name")) {
          return new Response(JSON.stringify({ id: "fb_u1", name: "Owner User" }), { status: 200 });
        }
        if (url.includes("/me/accounts")) {
          return new Response(
            JSON.stringify({
              data: [{ id: "page_777", name: "Infinite Hitting Frisco", category: "Sports", access_token: "PAGE_TOK_777" }],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/page_777/subscribed_apps")) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        if (url.includes("/page_777/leadgen_forms")) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: "fb_form_99",
                  name: "Summer Velocity Eval",
                  status: "ACTIVE",
                  locale: "en_US",
                  leads_count: 5,
                  questions: [
                    { key: "full_name", label: "Parent Name", type: "FULL_NAME" },
                    { key: "phone_number", label: "Phone", type: "PHONE" },
                    { key: "email", label: "Email", type: "EMAIL" },
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ error: { message: `Unhandled ${url}` } }), { status: 404 });
      },
    });

    const resolve = async () => ({
      preview: false,
      userId: USER_OWNER,
      role: "owner",
      tenantId: TENANT_1,
      locations: [
        { id: LOC_FRISCO, name: "Frisco Academy" },
        { id: LOC_CLEARWATER, name: "Clearwater Lab" },
      ],
    });
    const oauthConfig = (redirectUri) => ({ appId: "app_123", appSecret: "sec_456", redirectUri });
    const handlers = metaLeadAdsHandlers(resolve, { store, graph, oauthConfig });
    const callback = metaOAuthCallbackHandler(resolve, { store, graph, oauthConfig });

    // 1. Start OAuth
    const startRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_FRISCO, action: "connect_oauth", return_view: "forms" }),
      })
    );
    assert.equal(startRes.status, 200);
    const { authorization_url } = await startRes.json();
    const authUrl = new URL(authorization_url);
    assert.equal(authUrl.searchParams.get("client_id"), "app_123");
    const state = authUrl.searchParams.get("state");

    // 2. Complete OAuth callback
    const cbRes = await callback(
      new Request(`https://app.example.com/api/crm/meta-lead-ads/callback?code=oauth_code_1&state=${encodeURIComponent(state)}`)
    );
    assert.equal(cbRes.status, 302);
    assert.match(cbRes.headers.get("location") || "", /meta=connected/);

    // 3. Select Page
    const selectRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_FRISCO, action: "select_page", page_id: "page_777" }),
      })
    );
    assert.equal(selectRes.status, 200);
    const selectData = (await selectRes.json()).data;
    assert.equal(selectData.connection.page_id, "page_777");
    assert.equal(selectData.connection.webhook_subscribed, false);
    // Ensure encrypted tokens are never leaked to the browser response
    assert.equal(JSON.stringify(selectData).includes("PAGE_TOK_777"), false);
    assert.equal(JSON.stringify(selectData).includes("LONG_LIVED_USER_TOKEN"), false);

    // 4. Subscribe webhook explicitly
    const subRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_FRISCO, action: "subscribe_webhook" }),
      })
    );
    assert.equal(subRes.status, 200);
    assert.equal((await subRes.json()).data.connection.webhook_subscribed, true);

    // 5. Refresh Forms on demand
    const refRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_FRISCO, action: "refresh_forms" }),
      })
    );
    assert.equal(refRes.status, 200);
    const refJson = await refRes.json();
    assert.equal(refJson.synced_count, 1);
    const cachedForm = refJson.data.forms[0];
    assert.equal(cachedForm.active, false);

    // 6. Send Test Lead
    const testRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_FRISCO, action: "send_test_lead", form_id: cachedForm.id }),
      })
    );
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.test_result.committed, true);
    assert.equal(testJson.data.logs[0].status, "test");

    // 7. Disconnect clears tokens and resets state
    const discRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_FRISCO, action: "disconnect" }),
      })
    );
    assert.equal(discRes.status, 200);
    const discJson = await discRes.json();
    assert.equal(discJson.data.connection.state, "disconnected");
    assert.equal((await store.getConnectionByLocation(LOC_FRISCO)).encrypted_page_token, null);
  });
});

test("SQL migration defines per-location tables, unique active Page index, and strict RLS", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261215000000_crm_facebook_lead_ads.sql"),
    "utf8"
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.crm_meta_page_connections/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS crm_meta_page_connections_active_page_uidx/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.crm_meta_lead_forms/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.crm_meta_webhook_logs/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\.crm_meta_page_connections/);
  assert.match(sql, /GRANT ALL ON public\.crm_meta_page_connections[\s\S]*TO service_role/);
});

test("Business Manager discovery and pagination merge /me/accounts, owned_pages, client_pages, and paginated leadgen_forms", async () => {
  const graph = new MetaGraphClient({
    async fetch(url) {
      if (url.includes("/me?fields=id,name")) {
        return new Response(JSON.stringify({ id: "su_1", name: "Clubhouse System User" }), { status: 200 });
      }
      if (url.includes("/me/accounts") && !url.includes("after=p2")) {
        return new Response(
          JSON.stringify({
            data: [{ id: "pg_1", name: "Frisco Main", category: "Sports", access_token: "TOK_1" }],
            paging: { next: "https://graph.facebook.com/v22.0/me/accounts?fields=id,name,category,access_token&after=p2" },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/me/accounts") && url.includes("after=p2")) {
        return new Response(
          JSON.stringify({
            data: [{ id: "pg_2", name: "Clearwater Lab", category: "Sports", access_token: "TOK_2" }],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/me/businesses")) {
        return new Response(JSON.stringify({ data: [{ id: "90001234", name: "Infinite Hitting HQ" }] }), { status: 200 });
      }
      if (url.includes("/90001234/owned_pages")) {
        return new Response(
          JSON.stringify({
            data: [
              { id: "pg_1", name: "Frisco Main", category: "Sports", access_token: "TOK_1" },
              { id: "pg_3", name: "Austin Training", category: "Sports", access_token: "TOK_3" },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/90001234/client_pages")) {
        return new Response(
          JSON.stringify({
            data: [{ id: "pg_4", name: "Partner Academy", category: "Youth Sports", access_token: "TOK_4" }],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/pg_3/leadgen_forms") && !url.includes("after=f2")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "form_a",
                name: "Austin Eval Page 1",
                status: "ACTIVE",
                leads_count: 3,
                questions: [{ key: "full_name", label: "Name", type: "FULL_NAME" }],
              },
            ],
            paging: { next: "https://graph.facebook.com/v22.0/pg_3/leadgen_forms?after=f2" },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/pg_3/leadgen_forms") && url.includes("after=f2")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "form_a",
                name: "Austin Eval Page 1",
                status: "ACTIVE",
                leads_count: 3,
                questions: [{ key: "full_name", label: "Name", type: "FULL_NAME" }],
              },
              {
                id: "form_b",
                name: "Austin Camp Page 2",
                status: "ACTIVE",
                leads_count: 9,
                questions: [
                  { key: "email", label: "Email", type: "EMAIL" },
                  { key: "phone_number", label: "Phone", type: "PHONE" },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: { message: `Unhandled ${url}` } }), { status: 404 });
    },
  });

  const { user, pages } = await graph.fetchUserProfileAndPages("SYS_TOKEN_12345678901234567890");
  assert.equal(user.name, "Clubhouse System User");
  assert.deepEqual(
    pages.map((p) => p.id),
    ["pg_1", "pg_2", "pg_3", "pg_4"]
  );

  const forms = await graph.fetchPageLeadgenForms("pg_3", "TOK_3");
  assert.deepEqual(
    forms.map((f) => f.id),
    ["form_a", "form_b"]
  );
  assert.equal(forms[1].leads_count, 9);
});

test("permission diagnostics report exact missing scopes for META_SYSTEM_USER_TOKEN and preserve Page selection on sync error", async () => {
  await withVaultKey(async () => {
    const prevSysToken = process.env.META_SYSTEM_USER_TOKEN;
    process.env.META_SYSTEM_USER_TOKEN = "EAA_SYSTEM_USER_TEST_TOKEN_1234567890";
    try {
      const store = createMemoryStore();
      let returnPages = false;
      const graph = new MetaGraphClient({
        async fetch(url) {
          if (url.includes("/me/permissions")) {
            return new Response(
              JSON.stringify({
                data: [
                  { permission: "ads_read", status: "granted" },
                  { permission: "pages_show_list", status: returnPages ? "granted" : "declined" },
                ],
              }),
              { status: 200 }
            );
          }
          if (url.includes("/me?fields=id,name")) {
            return new Response(JSON.stringify({ id: "su_99", name: "ClubhouseReporting" }), { status: 200 });
          }
          if (url.includes("/me/accounts")) {
            return new Response(
              JSON.stringify({
                data: returnPages
                  ? [{ id: "pg_perm_1", name: "Frisco Facility", category: "Sports", access_token: "PT_1" }]
                  : [],
              }),
              { status: 200 }
            );
          }
          if (url.includes("/pg_perm_1/leadgen_forms")) {
            return new Response(
              JSON.stringify({ error: { message: "(#200) Requires leads_retrieval permission", code: 200 } }),
              { status: 403 }
            );
          }
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        },
      });

      const resolve = async () => ({
        preview: false,
        userId: USER_OWNER,
        role: "owner",
        tenantId: TENANT_1,
        locations: [{ id: LOC_FRISCO, name: "Frisco Academy" }],
      });
      const handlers = metaLeadAdsHandlers(resolve, { store, graph });

      // 1. 0 pages returned -> returns specific missing scopes guidance
      const failRes = await handlers.POST(
        new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ location_id: LOC_FRISCO, action: "connect_system_user" }),
        })
      );
      assert.equal(failRes.status, 409);
      const failJson = await failRes.json();
      assert.match(failJson.error, /ads_read/);
      assert.match(failJson.error, /leads_retrieval/);
      assert.match(failJson.error, /pages_manage_metadata/);

      // 2. Pages returned, but leads_retrieval still missing -> connect succeeds with diagnostics,
      //    and select_page saves the Page even when auto-sync fails on permissions.
      returnPages = true;
      const okRes = await handlers.POST(
        new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ location_id: LOC_FRISCO, action: "connect_system_user" }),
        })
      );
      assert.equal(okRes.status, 200);
      const okJson = await okRes.json();
      assert.equal(okJson.permission_diagnostics.has_all_lead_scopes, false);
      assert.ok(okJson.permission_diagnostics.missing_required.includes("leads_retrieval"));

      const selRes = await handlers.POST(
        new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ location_id: LOC_FRISCO, action: "select_page", page_id: "pg_perm_1" }),
        })
      );
      assert.equal(selRes.status, 200);
      const selJson = await selRes.json();
      assert.equal(selJson.data.connection.state, "page_selected");
      assert.equal(selJson.data.connection.page_id, "pg_perm_1");
      assert.equal(selJson.auto_synced, false);
      assert.match(selJson.sync_error, /leads_retrieval/);
    } finally {
      if (prevSysToken === undefined) delete process.env.META_SYSTEM_USER_TOKEN;
      else process.env.META_SYSTEM_USER_TOKEN = prevSysToken;
    }
  });
});

test("select_page auto-syncs forms, exposes mapping_summary readiness, and save_form toggles status + updates mappings", async () => {
  await withVaultKey(async () => {
    const store = createMemoryStore();
    const graph = new MetaGraphClient({
      async fetch(url) {
        if (url.includes("/me?fields=id,name")) {
          return new Response(JSON.stringify({ id: "u_auto", name: "Auto Sync Owner" }), { status: 200 });
        }
        if (url.includes("/me/accounts")) {
          return new Response(
            JSON.stringify({
              data: [{ id: "pg_auto", name: "Clearwater Facility", category: "Sports", access_token: "PT_AUTO" }],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/me/permissions")) {
          return new Response(
            JSON.stringify({
              data: [
                { permission: "pages_show_list", status: "granted" },
                { permission: "pages_read_engagement", status: "granted" },
                { permission: "leads_retrieval", status: "granted" },
                { permission: "pages_manage_metadata", status: "granted" },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/pg_auto/leadgen_forms")) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: "f_ready",
                  name: "Ready Eval Form",
                  status: "ACTIVE",
                  leads_count: 2,
                  questions: [
                    { key: "full_name", label: "Parent Name", type: "FULL_NAME" },
                    { key: "phone_number", label: "Phone", type: "PHONE" },
                    { key: "custom_mystery", label: "Favorite Glove Brand", type: "CUSTOM" },
                  ],
                },
                {
                  id: "f_unmapped",
                  name: "Unmapped Survey Form",
                  status: "ACTIVE",
                  leads_count: 0,
                  questions: [{ key: "favorite_color", label: "Favorite Color", type: "CUSTOM" }],
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
    });

    const resolve = async () => ({
      preview: false,
      userId: USER_OWNER,
      role: "owner",
      tenantId: TENANT_1,
      locations: [{ id: LOC_CLEARWATER, name: "Clearwater Lab" }],
    });
    const handlers = metaLeadAdsHandlers(resolve, { store, graph });

    // Connect with token
    const connRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_CLEARWATER}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          location_id: LOC_CLEARWATER,
          action: "connect_token",
          access_token: "EAA_DIRECT_TOKEN_VALUE_1234567890",
        }),
      })
    );
    assert.equal(connRes.status, 200);

    // Select page -> auto-syncs both forms immediately
    const selRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_CLEARWATER}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location_id: LOC_CLEARWATER, action: "select_page", page_id: "pg_auto" }),
      })
    );
    assert.equal(selRes.status, 200);
    const selJson = await selRes.json();
    assert.equal(selJson.auto_synced, true);
    assert.equal(selJson.synced_count, 2);
    assert.equal(selJson.data.forms.length, 2);

    const readyForm = selJson.data.forms.find((f) => f.meta_form_id === "f_ready");
    const unmappedForm = selJson.data.forms.find((f) => f.meta_form_id === "f_unmapped");
    assert.equal(readyForm.mapping_summary.status, "needs_review");
    assert.equal(readyForm.mapping_summary.review_count, 1);
    assert.equal(unmappedForm.mapping_summary.status, "unmapped");
    assert.equal(unmappedForm.mapping_summary.has_contact_identifier, false);

    // Confirm field mappings + activate form via save_form
    const confirmedMappings = readyForm.field_mappings.map((m) =>
      m.fb_key === "custom_mystery"
        ? { ...m, target_kind: "standard", target_key: "notes", confidence: "manual" }
        : { ...m, confidence: m.confidence === "review" ? "manual" : m.confidence }
    );
    const saveRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_CLEARWATER}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          location_id: LOC_CLEARWATER,
          action: "save_form",
          form_id: readyForm.id,
          field_mappings: confirmedMappings,
          active: true,
        }),
      })
    );
    assert.equal(saveRes.status, 200);
    const savedReady = (await saveRes.json()).data.forms.find((f) => f.id === readyForm.id);
    assert.equal(savedReady.active, true);
    assert.equal(savedReady.mapping_summary.status, "mapped");
    assert.equal(savedReady.mapping_summary.mapped_count, 3);

    // Toggle form back to Not Connected (active: false)
    const toggleRes = await handlers.POST(
      new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_CLEARWATER}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          location_id: LOC_CLEARWATER,
          action: "save_form",
          form_id: readyForm.id,
          active: false,
        }),
      })
    );
    assert.equal(toggleRes.status, 200);
    const toggledReady = (await toggleRes.json()).data.forms.find((f) => f.id === readyForm.id);
    assert.equal(toggledReady.active, false);

    // Direct helper check
    const summary = computeMetaFormMappingStatus(readyForm.questions, confirmedMappings);
    assert.equal(summary.status, "mapped");
    assert.equal(summary.has_contact_identifier, true);
  });
});

test("Meta OAuth callback supports returning directly to Owner Settings and Ad Account Settings", async () => {
  await withVaultKey(async () => {
    const store = createMemoryStore();
    const graph = new MetaGraphClient({
      async fetch(url) {
        if (url.includes("/oauth/access_token")) {
          return new Response(JSON.stringify({ access_token: "USER_TOK_SETTINGS" }), { status: 200 });
        }
        if (url.includes("/me?fields=id,name")) {
          return new Response(JSON.stringify({ id: "u_set", name: "Settings Owner" }), { status: 200 });
        }
        if (url.includes("/me/accounts")) {
          return new Response(
            JSON.stringify({ data: [{ id: "pg_set", name: "Settings Page", access_token: "PT_SET" }] }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
    });

    const resolve = async () => ({
      preview: false,
      userId: USER_OWNER,
      role: "owner",
      tenantId: TENANT_1,
      locations: [{ id: LOC_FRISCO, name: "Frisco Academy" }],
    });
    const oauthConfig = (redirectUri) => ({ appId: "app_1", appSecret: "sec_1", redirectUri });
    const handlers = metaLeadAdsHandlers(resolve, { store, graph, oauthConfig });
    const callback = metaOAuthCallbackHandler(resolve, { store, graph, oauthConfig });

    for (const [returnView, expectedPath] of [
      ["owner_settings", "/owner/settings"],
      ["owner_ad_account", "/owner/settings/ad-account"],
    ]) {
      const startRes = await handlers.POST(
        new Request(`https://app.example.com/api/crm/meta-lead-ads?location_id=${LOC_FRISCO}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ location_id: LOC_FRISCO, action: "connect_oauth", return_view: returnView }),
        })
      );
      const { authorization_url } = await startRes.json();
      const state = new URL(authorization_url).searchParams.get("state");
      const cbRes = await callback(
        new Request(`https://app.example.com/api/crm/meta-lead-ads/callback?code=c1&state=${encodeURIComponent(state)}`)
      );
      assert.equal(cbRes.status, 302);
      const locHeader = new URL(cbRes.headers.get("location"));
      assert.equal(locHeader.pathname, expectedPath);
      assert.equal(locHeader.searchParams.get("meta"), "connected");
      assert.equal(locHeader.searchParams.get("location_id"), LOC_FRISCO);
    }
  });
});
