const { test } = require("node:test");
const assert = require("node:assert/strict");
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

const {
  FORM_TEMPLATES,
  STANDARD_FIELD_CATALOG,
  slugifyFormName,
} = require("../lib/crm/forms-types.ts");
const {
  normalizePhoneE164,
  isHoneypotTripped,
  normalizeAndValidateLeadIntake,
  buildPostSubmitRedirect,
  escapeCsvCell,
  submissionsToCsv,
  resetPublicFormRateLimitForTests,
} = require("../lib/crm/forms-intake.ts");
const { formsStaffHandlers, publicFormHandlers } = require("../lib/crm/forms-http.ts");
const { generateQrSvg, encodeQrMatrix } = require("../lib/crm/qr-svg.ts");

const LOC = "20000000-0000-0000-0000-000000000001";
const TENANT = "10000000-0000-0000-0000-000000000001";
const DEF_SELECT = "90000000-0000-0000-0000-000000000010";
const DEF_NUM = "90000000-0000-0000-0000-000000000011";
const DEF_ARCHIVED = "90000000-0000-0000-0000-000000000012";
const OPT_A = "90000000-0000-0000-0000-000000000020";

const CUSTOM_DEFS = [
  {
    id: DEF_SELECT,
    version: 1,
    key: "primary_focus",
    label: "Primary Focus",
    scope: "contact",
    type: "single_select",
    folder_id: null,
    order: 0,
    archived: false,
    options: [{ id: OPT_A, label: "Exit Velocity", archived: false }],
  },
  {
    id: DEF_NUM,
    version: 1,
    key: "exit_velo",
    label: "Current Exit Velo",
    scope: "contact",
    type: "number",
    folder_id: null,
    order: 1,
    archived: false,
    options: [],
  },
  {
    id: DEF_ARCHIVED,
    version: 1,
    key: "old_field",
    label: "Old Field",
    scope: "contact",
    type: "short_text",
    folder_id: null,
    order: 2,
    archived: true,
    options: [],
  },
];

const SAMPLE_FIELDS = [
  ...STANDARD_FIELD_CATALOG.map((f) => ({ ...f, enabled: f.target_key !== "notes" })),
  {
    id: `custom_${DEF_SELECT}`,
    kind: "custom",
    target_key: "primary_focus",
    custom_definition_id: DEF_SELECT,
    label: "Primary Focus",
    placeholder: "Choose focus",
    type: "select",
    required: true,
    half_width: false,
    enabled: true,
    order: 10,
  },
  {
    id: `custom_${DEF_NUM}`,
    kind: "custom",
    target_key: "exit_velo",
    custom_definition_id: DEF_NUM,
    label: "Current Exit Velo",
    placeholder: "68",
    type: "number",
    required: false,
    half_width: true,
    enabled: true,
    order: 11,
  },
];

const SAMPLE_PUBLIC_FORM = {
  id: "30000000-0000-0000-0000-000000000001",
  location_id: LOC,
  tenant_id: TENANT,
  name: "Free HitTrax Evaluation",
  slug: "free-evaluation",
  status: "published",
  headline: "BOOK YOUR FREE HITTRAX EVALUATION",
  subheadline: "30-minute swing assessment",
  submit_label: "Continue to Pick Evaluation Time",
  fields: SAMPLE_FIELDS,
  styling: { surface: "gold-glass", show_powered_by: true },
  post_submit: {
    mode: "book_calendar",
    calendar_slug: "frisco-eval",
    thank_you_title: "Thanks!",
    thank_you_message: "See you soon.",
  },
  routing: {
    pipeline_id: "40000000-0000-0000-0000-000000000001",
    stage_id: "40000000-0000-0000-0000-000000000002",
    stage_name: "New inquiry",
    tag_names: ["web-eval", "hittrax"],
    owner_id: null,
    workflow_id: null,
    source_label: "Website Evaluation Form",
    program_default: "Hitting Evaluation",
  },
  location_name: "Frisco Academy",
  timezone: "America/Chicago",
  tenant_slug: "infinite-hitting",
  tenant_name: "Infinite Hitting",
  custom_definitions: CUSTOM_DEFS,
};

test("starter templates include required facility presets and valid slugs", () => {
  const keys = FORM_TEMPLATES.map((t) => t.key);
  assert.deepEqual(keys, ["free_evaluation", "general_contact", "camp_clinic", "cage_rental", "blank"]);
  assert.equal(slugifyFormName("  Free HitTrax Evaluation! "), "free-hittrax-evaluation");
});

test("phone normalization converts US and international inputs to E.164", () => {
  assert.equal(normalizePhoneE164("(469) 555-0192"), "+14695550192");
  assert.equal(normalizePhoneE164("1-469-555-0192"), "+14695550192");
  assert.equal(normalizePhoneE164("+44 20 7946 0958"), "+442079460958");
  assert.equal(normalizePhoneE164("not-a-phone"), "");
});

test("unified intake validates standard & custom fields and preserves routing + UTMs", () => {
  const normalized = normalizeAndValidateLeadIntake({
    source_kind: "website_form",
    idempotency_key: "sub-001",
    form_id: SAMPLE_PUBLIC_FORM.id,
    values: {
      std_adult_name: "Sarah Rivera",
      std_phone: "(469) 555-0192",
      std_email: "SARAH@Example.com",
      std_athlete_name: "Marcus Rivera",
      std_age: "14",
      std_program: "Hitting Evaluation",
      [`custom_${DEF_SELECT}`]: OPT_A,
      [`custom_${DEF_NUM}`]: "72",
    },
    attribution: {
      utm_source: "instagram",
      utm_campaign: "spring_eval",
    },
    routing: SAMPLE_PUBLIC_FORM.routing,
    fields: SAMPLE_FIELDS,
    custom_definitions: CUSTOM_DEFS,
  });

  assert.equal(normalized.normalized_fields.phone, "+14695550192");
  assert.equal(normalized.normalized_fields.email, "sarah@example.com");
  assert.equal(normalized.normalized_fields.age, 14);
  assert.equal(normalized.custom_values[DEF_SELECT], OPT_A);
  assert.equal(normalized.custom_values[DEF_NUM], 72);
  assert.deepEqual(normalized.routing.tag_names, ["web-eval", "hittrax"]);
  assert.equal(normalized.attribution.utm_source, "instagram");
});

test("unified intake rejects invalid custom field options, bad numbers, and missing contact info", () => {
  assert.throws(() =>
    normalizeAndValidateLeadIntake({
      source_kind: "facebook_lead_ad",
      idempotency_key: "fb-001",
      values: {
        std_adult_name: "Sarah",
        std_phone: "(469) 555-0192",
        std_email: "sarah@example.com",
        std_athlete_name: "Marcus",
        std_age: "14",
        [`custom_${DEF_SELECT}`]: "non-existent-option",
      },
      fields: SAMPLE_FIELDS,
      custom_definitions: CUSTOM_DEFS,
    })
  );

  assert.throws(() =>
    normalizeAndValidateLeadIntake({
      source_kind: "website_form",
      idempotency_key: "sub-002",
      values: {
        std_adult_name: "No Contact",
      },
      fields: [{ ...STANDARD_FIELD_CATALOG[0], enabled: true }],
      custom_definitions: [],
    }),
    /phone number or email/i
  );
});

test("post-submit redirect pre-fills /book-lead/[slug] and rejects unsafe protocols", () => {
  const url = buildPostSubmitRedirect(
    { mode: "book_calendar", calendar_slug: "frisco-eval" },
    {
      adult_name: "Sarah Rivera",
      phone: "+14695550192",
      email: "sarah@example.com",
      athlete_name: "Marcus Rivera",
      age: 14,
      program: "Hitting",
      notes: "",
    },
    "infinite-hitting"
  );
  assert.ok(url.startsWith("/book-lead/frisco-eval?"));
  assert.match(url, /adult_name=Sarah\+Rivera/);
  assert.match(url, /phone=%2B14695550192/);
  assert.match(url, /age=14/);

  const unsafe = buildPostSubmitRedirect(
    { mode: "redirect_url", redirect_url: "javascript:alert(1)" },
    { adult_name: "", phone: "", email: "", athlete_name: "", age: null, program: "", notes: "" }
  );
  assert.equal(unsafe, null);
});

test("staff HTTP handler enforces location authorization and rejects unsupported commands", async () => {
  const calls = [];
  const denied = formsStaffHandlers(async () => ({
    preview: false,
    userId: "u1",
    role: "admin",
    tenantId: TENANT,
    locations: [],
    client: { rpc: async (name, args) => { calls.push({ name, args }); return { data: {}, error: null }; } },
  }));
  const res403 = await denied.GET(new Request(`https://example.test/api/crm/forms?location_id=${LOC}`));
  assert.equal(res403.status, 403);
  assert.equal(calls.length, 0);

  const allowed = formsStaffHandlers(async () => ({
    preview: false,
    userId: "u1",
    role: "owner",
    tenantId: TENANT,
    locations: [{ id: LOC, name: "Frisco" }],
    client: { rpc: async (name, args) => { calls.push({ name, args }); return { data: { manage: true, forms: [] }, error: null }; } },
  }));

  const badCmd = await allowed.POST(
    new Request("https://example.test/api/crm/forms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ location_id: LOC, command: { kind: "drop_table" } }),
    })
  );
  assert.equal(badCmd.status, 409);
  assert.equal(calls.length, 0);

  const okCmd = await allowed.POST(
    new Request("https://example.test/api/crm/forms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ location_id: LOC, command: { kind: "set_status", id: SAMPLE_PUBLIC_FORM.id, status: "published" } }),
    })
  );
  assert.equal(okCmd.status, 200);
  assert.equal(calls[0].name, "crm_forms_execute");
});

test("public form handler enforces honeypot, idempotency, deduplication response, and rate limits", async () => {
  resetPublicFormRateLimitForTests();
  const committedPayloads = [];
  const handlers = publicFormHandlers({
    async getBySlug(slug) {
      return slug === "free-evaluation" ? SAMPLE_PUBLIC_FORM : null;
    },
    async commitIntake(locationId, payload) {
      committedPayloads.push({ locationId, payload });
      return {
        committed: true,
        duplicate: committedPayloads.length > 1,
        submission_id: "50000000-0000-0000-0000-000000000001",
        thread_id: "60000000-0000-0000-0000-000000000001",
        contact_id: "thread:60000000-0000-0000-0000-000000000001",
        opportunity_id: "70000000-0000-0000-0000-000000000001",
        dedupe_action: committedPayloads.length > 1 ? "duplicate_event" : "created",
        applied_tags: ["web-eval", "hittrax"],
        applied_stage: "New inquiry",
      };
    },
  });

  // 1. Honeypot tripped -> silent 200 without writing to CRM
  assert.equal(isHoneypotTripped({ company_website: "https://spam.example" }), true);
  const hpRes = await handlers.POST(
    new Request("https://example.test/api/crm/forms/public/free-evaluation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.1" },
      body: JSON.stringify({ idempotency_key: "bot-1", company_website: "http://bot.test", values: {} }),
    }),
    "free-evaluation"
  );
  assert.equal(hpRes.status, 200);
  assert.equal((await hpRes.json()).spam_filtered, true);
  assert.equal(committedPayloads.length, 0);

  // 2. Valid public submission -> commits and returns pre-filled /book-lead redirect
  const validBody = JSON.stringify({
    idempotency_key: "lead-key-123",
    values: {
      std_adult_name: "Sarah Rivera",
      std_phone: "(469) 555-0192",
      std_email: "sarah@example.com",
      std_athlete_name: "Marcus Rivera",
      std_age: "14",
      [`custom_${DEF_SELECT}`]: OPT_A,
    },
    attribution: { utm_source: "google", utm_campaign: "brand" },
  });
  const okRes = await handlers.POST(
    new Request("https://example.test/api/crm/forms/public/free-evaluation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.2" },
      body: validBody,
    }),
    "free-evaluation"
  );
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.committed, true);
  assert.ok(okJson.redirect_url.startsWith("/book-lead/frisco-eval?"));
  assert.equal(committedPayloads.length, 1);

  // 3. Rate limit triggers 429 on flood from same IP
  let saw429 = false;
  for (let i = 0; i < 35; i++) {
    const r = await handlers.POST(
      new Request("https://example.test/api/crm/forms/public/free-evaluation", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.99" },
        body: validBody,
      }),
      "free-evaluation"
    );
    if (r.status === 429) {
      saw429 = true;
      break;
    }
  }
  assert.equal(saw429, true);
});

test("CSV export neutralizes formula injection and QR generator outputs valid SVG", () => {
  assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  const csv = submissionsToCsv([
    {
      id: "1",
      form_id: "f1",
      form_name: "Eval Form",
      form_slug: "eval",
      source_kind: "website_form",
      status: "committed",
      dedupe_action: "created",
      contact_id: "thread:1",
      thread_id: "1",
      opportunity_id: null,
      normalized_fields: { adult_name: "+Evil", phone: "+14695550192", email: "a@b.com" },
      custom_values: {},
      attribution: { utm_source: "meta" },
      applied_tags: ["web-eval"],
      applied_stage: "New inquiry",
      created_at: "2026-12-09T00:00:00Z",
    },
  ]);
  assert.match(csv, /'\+Evil/);

  const matrix = encodeQrMatrix("https://ih.fittcoaching.ai/forms/free-evaluation");
  assert.ok(matrix.length >= 21);
  const svg = generateQrSvg("https://ih.fittcoaching.ai/forms/free-evaluation");
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("</svg>"));
});

test("public embed framing headers and middleware bypass are configured", () => {
  const nextConfig = fs.readFileSync(path.join(__dirname, "../next.config.mjs"), "utf8");
  assert.match(nextConfig, /source:\s*['"]\/forms\/:path\*['"]/);
  assert.match(nextConfig, /frame-ancestors \*/);

  const middleware = fs.readFileSync(path.join(__dirname, "../middleware.ts"), "utf8");
  assert.match(middleware, /path\.startsWith\("\/forms"\)/);
  assert.match(middleware, /\/api\/crm\/forms\/public/);
});

test("intake SQL matches CRM suite tag/workflow contracts and SSR page strips internal routing", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261214000000_crm_lead_forms.sql"),
    "utf8"
  );
  assert.match(migration, /lower\('adult:' \|\| left\(v_tag_name, 80\)\)/);
  assert.match(migration, /'entity_type', 'adult'/);
  assert.match(migration, /'removed', false/);
  assert.match(migration, /crm_suite_enroll\(p_location, v_workflow_id, v_tid/);
  assert.match(migration, /COALESCE\(v_opp_id, v_tid\)::text/);
  assert.doesNotMatch(migration, /\+10000000000/);

  const pageSrc = fs.readFileSync(path.join(__dirname, "../app/forms/[slug]/page.tsx"), "utf8");
  assert.match(pageSrc, /const safeForm =/);
  assert.doesNotMatch(pageSrc, /form=\{form\}/);
});
