import { randomBytes, randomUUID } from "node:crypto";
import type { HierarchyAdRow } from "./attribution";
import { applicationOrigin } from "./connections";
import { openCredential, sealCredential, vaultReady } from "./credentialVault";
import type { LeadFormRouting } from "./forms-types";
import type { CRMContext } from "./http";
import { assertUUID } from "./local";
import {
  buildMetaOAuthUrl,
  MetaGraphClient,
  readMetaOAuthConfig,
  type MetaGraphTransport,
  type MetaOAuthConfig,
} from "./meta-graph";
import {
  autoMapMetaQuestions,
  buildMetaLeadIntake,
  computeMetaFormMappingStatus,
} from "./meta-lead-ads-mapping";
import {
  defaultMetaLeadAdsStore,
  toPublicConnectionView,
  type MetaLeadAdsStore,
  type StoredMetaPageConnection,
  type StoredMetaWebhookLog,
} from "./meta-lead-ads-store";
import type {
  MetaAppReviewChecklistItem,
  MetaFieldMapping,
  MetaGraphLeadDetail,
  MetaLeadAdsSetupInfo,
  MetaLeadAdsSnapshot,
  MetaLeadForm,
} from "./meta-lead-ads-types";

const NO_STORE = { "Cache-Control": "no-store" };

export const metaUserScope = (tenantId: string, locationId: string) =>
  `crm:meta:user:${tenantId}:${locationId}`;
export const metaPageScope = (tenantId: string, locationId: string) =>
  `crm:meta:page:${tenantId}:${locationId}`;

interface SealedUserBundle {
  user_token: string;
  page_tokens: Record<string, string>;
}

interface SealedPageBundle {
  page_id: string;
  page_token: string;
}

export interface MetaLeadAdsDeps {
  store?: MetaLeadAdsStore;
  graph?: MetaGraphClient;
  transport?: MetaGraphTransport;
  oauthConfig?: (redirectUri: string) => MetaOAuthConfig | null;
}

export function buildMetaSetupInfo(request: Request, preview: boolean, isVaultReady: boolean): MetaLeadAdsSetupInfo {
  const origin = applicationOrigin(request);
  const webhookUrl = `${origin}/api/crm/ingress/meta`;
  const oauthCallbackUrl = `${origin}/api/crm/meta-lead-ads/callback${preview ? "?preview=1" : ""}`;
  const appIdConfigured = Boolean((process.env.CRM_META_APP_ID || process.env.META_APP_ID || "").trim());
  const appSecretConfigured = Boolean((process.env.CRM_META_APP_SECRET || process.env.META_APP_SECRET || "").trim());
  const verifyTokenConfigured = Boolean((process.env.CRM_META_VERIFY_TOKEN || "").trim());
  const systemUserTokenConfigured = Boolean((process.env.META_SYSTEM_USER_TOKEN || "").trim());

  const checklist: MetaAppReviewChecklistItem[] = [
    {
      key: "webhook_endpoint",
      label: "Meta Webhook Callback & Verify Token",
      required: true,
      description: `Configure ${webhookUrl} in Meta Developer App → Webhooks (Page object, leadgen field) with CRM_META_VERIFY_TOKEN.`,
      status: verifyTokenConfigured && appSecretConfigured ? "ready" : "required",
    },
    {
      key: "oauth_client",
      label: "Meta App ID, App Secret & OAuth Redirect URI",
      required: true,
      description: `Set CRM_META_APP_ID and CRM_META_APP_SECRET, and add ${oauthCallbackUrl} to Valid OAuth Redirect URIs.`,
      status: appIdConfigured && appSecretConfigured ? "ready" : "required",
    },
    {
      key: "credential_vault",
      label: "Encrypted Page Token Vault",
      required: true,
      description: "AES-256-GCM location-scoped credential vault (CRM_CONNECTION_KEY) protects every Page access token.",
      status: isVaultReady ? "ready" : "required",
    },
    {
      key: "leads_retrieval",
      label: "leads_retrieval + pages_manage_metadata",
      required: true,
      description: "Required Meta App Review permissions to subscribe Pages to leadgen webhooks and read submitted lead answers.",
      status: "verify_in_meta",
    },
    {
      key: "pages_read_ads",
      label: "pages_show_list + pages_read_engagement + ads_read",
      required: true,
      description: "Lists facility Pages during OAuth, reads Lead Ad forms, and ties ad/adset/campaign IDs to Ads Manager.",
      status: "verify_in_meta",
    },
  ];

  return {
    webhook_url: webhookUrl,
    oauth_callback_url: oauthCallbackUrl,
    app_id_configured: appIdConfigured,
    app_secret_configured: appSecretConfigured,
    verify_token_configured: verifyTokenConfigured,
    system_user_token_configured: systemUserTokenConfigured,
    vault_ready: isVaultReady,
    checklist,
  };
}

function buildDemoPreviewForms(pageId: string) {
  return [
    {
      id: "91010",
      name: "Spring Velocity Eval · Meta Instant Form",
      status: "ACTIVE",
      locale: "en_US",
      leads_count: 14,
      questions: [
        { key: "full_name", label: "Parent Full Name", type: "FULL_NAME" },
        { key: "phone_number", label: "Phone Number", type: "PHONE" },
        { key: "email", label: "Email", type: "EMAIL" },
        { key: "athlete_name", label: "Athlete Name", type: "CUSTOM" },
        { key: "what_is_your_athletes_age", label: "What is your athlete's age?", type: "CUSTOM" },
        { key: "primary_goal", label: "Primary Training Goal", type: "CUSTOM" },
      ],
    },
    {
      id: "91011",
      name: "Pitching Lab Assessment · IG Lead Form",
      status: "ACTIVE",
      locale: "en_US",
      leads_count: 6,
      questions: [
        { key: "full_name", label: "Parent / Guardian Name", type: "FULL_NAME" },
        { key: "phone_number", label: "Mobile Phone", type: "PHONE" },
        { key: "email", label: "Email Address", type: "EMAIL" },
        { key: "athlete_age", label: "Athlete Age", type: "CUSTOM" },
      ],
    },
  ].map((f) => ({ ...f, page_id: pageId }));
}

function sanitizeMappings(raw: unknown): MetaFieldMapping[] {
  if (!Array.isArray(raw)) throw new Error("Field mappings must be an array");
  return raw.slice(0, 60).map((item) => {
    const obj = item as Record<string, unknown>;
    const fbKey = String(obj.fb_key || "").trim();
    const fbLabel = String(obj.fb_label || fbKey).trim();
    const targetKind = String(obj.target_kind || "ignore");
    if (!fbKey || !["standard", "custom", "ignore"].includes(targetKind)) {
      throw new Error("Invalid field mapping entry");
    }
    const targetKey = String(obj.target_key || "").trim();
    const customDefId =
      targetKind === "custom" && obj.custom_definition_id ? String(obj.custom_definition_id).trim() : null;
    const confidence = ["auto", "review", "manual"].includes(String(obj.confidence || ""))
      ? (String(obj.confidence) as MetaFieldMapping["confidence"])
      : "manual";
    return {
      fb_key: fbKey.slice(0, 120),
      fb_label: fbLabel.slice(0, 160),
      target_kind: targetKind as MetaFieldMapping["target_kind"],
      target_key: targetKey.slice(0, 120),
      custom_definition_id: customDefId,
      confidence,
    };
  });
}

function sanitizeRouting(raw: unknown, fallbackFormName: string): LeadFormRouting {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const tags = Array.isArray(obj.tag_names)
    ? [...new Set(obj.tag_names.map((t) => String(t).trim()).filter(Boolean))].slice(0, 20)
    : [];
  return {
    pipeline_id: obj.pipeline_id ? String(obj.pipeline_id) : null,
    stage_id: obj.stage_id ? String(obj.stage_id) : null,
    stage_name: String(obj.stage_name || "New inquiry").trim().slice(0, 80) || "New inquiry",
    tag_names: tags,
    owner_id: obj.owner_id ? String(obj.owner_id) : null,
    workflow_id: obj.workflow_id ? String(obj.workflow_id) : null,
    source_label:
      String(obj.source_label || `Facebook Lead Ad · ${fallbackFormName}`).trim().slice(0, 80),
    program_default: String(obj.program_default || "Evaluation").trim().slice(0, 80),
  };
}

async function loadLocationSavedHierarchyRows(locationId: string, preview: boolean): Promise<HierarchyAdRow[]> {
  if (preview) return [];
  try {
    const [{ loadScopedReportingMap }, { accountForLocation }, { createServiceClient }, { savedReportKey }] = await Promise.all([
      import("../marketing/adAccountLinkStore"),
      import("../marketing/accounts"),
      import("../supabase/serviceClient"),
      import("../marketing/meta/savedReports"),
    ]);
    const parsed = await loadScopedReportingMap([locationId]);
    const accountId = accountForLocation(locationId, parsed.map);
    if (!accountId) return [];
    const { data } = await createServiceClient()
      .from("marketing_report_snapshots")
      .select("payload")
      .eq("cache_key", savedReportKey(accountId, "ads-daily"))
      .maybeSingle();
    const rows = (data as { payload?: { value?: { rows?: HierarchyAdRow[] } } } | null)?.payload?.value?.rows;
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/**
 * Processes a single Meta `leadgen` webhook change using per-location encrypted Page tokens,
 * saved form mappings, unified `crm_lead_intake_commit`, and replayable error logging.
 */
export async function processMetaLeadgenChange(params: {
  pageId: string;
  metaFormId: string;
  leadgenId: string;
  rawWebhook: Record<string, unknown>;
  adId?: string | null;
  adgroupId?: string | null;
  preview: boolean;
  store?: MetaLeadAdsStore;
  graph?: MetaGraphClient;
  existingLog?: StoredMetaWebhookLog | null;
  prefetchedLead?: MetaGraphLeadDetail | null;
  savedHierarchyRows?: HierarchyAdRow[] | null;
}): Promise<{
  status: StoredMetaWebhookLog["status"];
  log: StoredMetaWebhookLog;
  contact_id?: string | null;
  thread_id?: string | null;
  submission_id?: string | null;
  duplicate?: boolean;
}> {
  const store = params.store || defaultMetaLeadAdsStore;
  const graph = params.graph || new MetaGraphClient();
  const { pageId, metaFormId, leadgenId, preview } = params;

  const recordResult = async (
    patch: Parameters<MetaLeadAdsStore["insertWebhookLog"]>[0]
  ): Promise<StoredMetaWebhookLog> => {
    if (params.existingLog) {
      const updated = await store.updateWebhookLog(
        params.existingLog.id,
        {
          status: patch.status,
          error_message: patch.error_message ?? null,
          ad_id: patch.ad_id ?? params.existingLog.ad_id,
          adset_id: patch.adset_id ?? params.existingLog.adset_id,
          campaign_id: patch.campaign_id ?? params.existingLog.campaign_id,
          ad_name: patch.ad_name ?? params.existingLog.ad_name,
          adset_name: patch.adset_name ?? params.existingLog.adset_name,
          campaign_name: patch.campaign_name ?? params.existingLog.campaign_name,
          raw_lead: patch.raw_lead ?? params.existingLog.raw_lead,
          submission_id: patch.submission_id ?? params.existingLog.submission_id,
          contact_id: patch.contact_id ?? params.existingLog.contact_id,
          thread_id: patch.thread_id ?? params.existingLog.thread_id,
          attempts: (params.existingLog.attempts || 1) + 1,
          replayed_at: new Date().toISOString(),
        },
        preview
      );
      return updated || params.existingLog;
    }
    return store.insertWebhookLog(patch, preview);
  };

  // 1. Resolve location connection by Page ID
  const conn = await store.getConnectionByPageId(pageId, preview);
  if (!conn || !conn.encrypted_page_token) {
    const log = await recordResult({
      tenant_id: conn?.tenant_id ?? null,
      location_id: conn?.location_id ?? null,
      page_id: pageId,
      meta_form_id: metaFormId || null,
      leadgen_id: leadgenId,
      status: "unmapped",
      error_message: `No connected facility Page found for Page ID ${pageId}. Connect this Page in Clubhouse to replay.`,
      ad_id: params.adId ?? null,
      adset_id: null,
      raw_webhook: params.rawWebhook,
    });
    return { status: "unmapped", log };
  }

  // 2. Look up cached form & verify it is active
  const form = metaFormId
    ? await store.getFormByMetaId(conn.location_id, pageId, metaFormId, preview)
    : null;

  if (!form) {
    const log = await recordResult({
      tenant_id: conn.tenant_id,
      location_id: conn.location_id,
      page_id: pageId,
      meta_form_id: metaFormId || null,
      leadgen_id: leadgenId,
      status: "unmapped",
      error_message: `Lead form ${metaFormId || "(unknown)"} is not cached yet. Click Refresh Forms, review field mappings, and replay.`,
      ad_id: params.adId ?? null,
      adset_id: null,
      raw_webhook: params.rawWebhook,
    });
    return { status: "unmapped", log };
  }

  if (!form.active) {
    const log = await recordResult({
      tenant_id: conn.tenant_id,
      location_id: conn.location_id,
      page_id: pageId,
      meta_form_id: metaFormId,
      leadgen_id: leadgenId,
      status: "paused",
      error_message: `Form "${form.name}" is paused. Toggle it Active and click Replay to ingest this lead.`,
      ad_id: params.adId ?? null,
      adset_id: null,
      raw_webhook: params.rawWebhook,
    });
    return { status: "paused", log };
  }

  // 3. Decrypt location-scoped Page access token and fetch lead details from Meta Graph API
  let leadDetail: MetaGraphLeadDetail | null = params.prefetchedLead ?? null;
  if (!leadDetail) {
    try {
      const sealed = JSON.parse(
        await openCredential(
          conn.encrypted_page_token,
          metaPageScope(conn.tenant_id, conn.location_id),
          preview
        )
      ) as SealedPageBundle;
      if (!sealed.page_token || sealed.page_id !== pageId) {
        throw new Error("Stored Page token does not match Page ID");
      }
      leadDetail = await graph.fetchLeadDetails(leadgenId, sealed.page_token);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not fetch lead details from Meta Graph API";
      const log = await recordResult({
        tenant_id: conn.tenant_id,
        location_id: conn.location_id,
        page_id: pageId,
        meta_form_id: metaFormId,
        leadgen_id: leadgenId,
        status: "failed",
        error_message: message.slice(0, 350),
        ad_id: params.adId ?? null,
        adset_id: null,
        raw_webhook: params.rawWebhook,
      });
      return { status: "failed", log };
    }
  }

  // 4. Map Facebook fields -> Clubhouse standard & custom fields + attribution, then commit
  try {
    const [customDefs, savedHierarchyRows] = await Promise.all([
      store.getLocationCustomDefinitions(conn.location_id, preview),
      params.savedHierarchyRows !== undefined
        ? Promise.resolve(params.savedHierarchyRows ?? [])
        : loadLocationSavedHierarchyRows(conn.location_id, preview),
    ]);
    const { intake, sample } = buildMetaLeadIntake({
      lead: {
        ...leadDetail,
        ad_id: leadDetail.ad_id || params.adId || undefined,
      },
      mappings: form.field_mappings,
      customDefinitions: customDefs,
      routing: form.routing,
      pageId,
      pageName: conn.page_name,
      metaFormId: form.meta_form_id,
      formName: form.name,
      webhookAdgroupId: params.adgroupId ?? null,
      savedHierarchyRows,
    });

    const result = await store.commitLeadIntake(
      conn.location_id,
      intake as unknown as Record<string, unknown>,
      preview
    );

    const nextStatus: StoredMetaWebhookLog["status"] = params.existingLog
      ? "replayed"
      : result.duplicate
        ? "duplicate"
        : "committed";

    const log = await recordResult({
      tenant_id: conn.tenant_id,
      location_id: conn.location_id,
      page_id: pageId,
      meta_form_id: form.meta_form_id,
      leadgen_id: leadgenId,
      status: nextStatus,
      error_message: null,
      ad_id: intake.attribution.fb_ad_id || leadDetail.ad_id || params.adId || null,
      adset_id: intake.attribution.fb_adset_id || leadDetail.adset_id || null,
      campaign_id: intake.attribution.fb_campaign_id || leadDetail.campaign_id || null,
      ad_name: intake.attribution.fb_ad || leadDetail.ad_name || null,
      adset_name: intake.attribution.fb_adset || leadDetail.adset_name || null,
      campaign_name: intake.attribution.fb_campaign || leadDetail.campaign_name || null,
      raw_webhook: params.rawWebhook,
      raw_lead: leadDetail as unknown as Record<string, unknown>,
      submission_id: result.submission_id,
      contact_id: result.contact_id,
      thread_id: result.thread_id,
    });

    const now = new Date().toISOString();
    await store.updateFormConfig(
      conn.location_id,
      form.id,
      {
        sample_payload: { ...sample, dedupe_action: result.dedupe_action },
        leads_count: result.duplicate ? form.leads_count : (form.leads_count || 0) + 1,
        last_lead_at: now,
      },
      preview
    );
    await store.upsertConnection(
      conn.location_id,
      conn.tenant_id,
      { last_webhook_at: now, last_error: null },
      preview
    );

    return {
      status: nextStatus,
      log,
      contact_id: result.contact_id,
      thread_id: result.thread_id,
      submission_id: result.submission_id,
      duplicate: result.duplicate,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to map or commit Meta lead";
    const log = await recordResult({
      tenant_id: conn.tenant_id,
      location_id: conn.location_id,
      page_id: pageId,
      meta_form_id: form.meta_form_id,
      leadgen_id: leadgenId,
      status: "failed",
      error_message: message.slice(0, 350),
      ad_id: leadDetail.ad_id || params.adId || null,
      adset_id: leadDetail.adset_id || null,
      campaign_id: leadDetail.campaign_id || null,
      ad_name: leadDetail.ad_name || null,
      adset_name: leadDetail.adset_name || null,
      campaign_name: leadDetail.campaign_name || null,
      raw_webhook: params.rawWebhook,
      raw_lead: leadDetail as unknown as Record<string, unknown>,
    });
    return { status: "failed", log };
  }
}

export function metaLeadAdsHandlers(
  resolve: (request: Request) => Promise<CRMContext>,
  deps: MetaLeadAdsDeps = {}
) {
  const store = deps.store || defaultMetaLeadAdsStore;
  const graph = deps.graph || new MetaGraphClient(deps.transport);

  async function buildSnapshot(ctx: CRMContext, locationId: string, request: Request): Promise<MetaLeadAdsSnapshot> {
    const [meta, conn, forms, logs, isVaultReady] = await Promise.all([
      store.getStaffContextMeta(ctx, locationId),
      store.getConnectionByLocation(locationId, ctx.preview),
      store.listForms(locationId, ctx.preview),
      store.listWebhookLogs(locationId, 40, ctx.preview),
      vaultReady(ctx.preview),
    ]);

    return {
      manage: meta.manage,
      preview: ctx.preview,
      location: { id: locationId, name: meta.location_name },
      connection: toPublicConnectionView(conn),
      forms: forms.map((f) => ({
        ...f,
        mapping_summary: computeMetaFormMappingStatus(f.questions, f.field_mappings),
      })),
      logs: logs.map((l) => ({
        id: l.id,
        location_id: l.location_id,
        page_id: l.page_id,
        meta_form_id: l.meta_form_id,
        leadgen_id: l.leadgen_id,
        status: l.status,
        error_message: l.error_message,
        ad_id: l.ad_id,
        adset_id: l.adset_id,
        campaign_id: l.campaign_id,
        ad_name: l.ad_name,
        adset_name: l.adset_name,
        campaign_name: l.campaign_name,
        submission_id: l.submission_id,
        contact_id: l.contact_id,
        thread_id: l.thread_id,
        attempts: l.attempts,
        replayed_at: l.replayed_at,
        created_at: l.created_at,
        updated_at: l.updated_at,
      })),
      setup: buildMetaSetupInfo(request, ctx.preview, isVaultReady),
      custom_definitions: meta.custom_definitions,
      pipelines: meta.pipelines,
      stages: meta.stages,
      tags: meta.tags,
      workflows: meta.workflows,
      owners: meta.owners,
    };
  }

  async function syncPageForms(params: {
    ctx: CRMContext;
    locationId: string;
    meta: Awaited<ReturnType<MetaLeadAdsStore["getStaffContextMeta"]>>;
    pageId: string;
    pageToken: string;
  }): Promise<number> {
    const { ctx, locationId, meta, pageId, pageToken } = params;
    const remoteForms = ctx.preview
      ? buildDemoPreviewForms(pageId)
      : await graph.fetchPageLeadgenForms(pageId, pageToken);

    const existingForms = await store.listForms(locationId, ctx.preview);
    const existingByMetaId = new Map(
      existingForms.filter((f) => f.page_id === pageId).map((f) => [f.meta_form_id, f])
    );
    const now = new Date().toISOString();

    for (const rf of remoteForms) {
      const existing = existingByMetaId.get(rf.id);
      const mappings = autoMapMetaQuestions(
        rf.questions,
        meta.custom_definitions,
        existing?.field_mappings || []
      );
      const routing: LeadFormRouting = existing?.routing || {
        pipeline_id: meta.pipelines.find((p) => p.is_default)?.id ?? meta.pipelines[0]?.id ?? null,
        stage_id: null,
        stage_name: "New inquiry",
        tag_names: ["fb-lead"],
        owner_id: null,
        workflow_id: null,
        source_label: `Facebook Lead Ad · ${rf.name}`.slice(0, 80),
        program_default: "Evaluation",
      };
      await store.upsertForm(
        ctx.tenantId,
        locationId,
        {
          page_id: pageId,
          meta_form_id: rf.id,
          name: rf.name,
          meta_status: rf.status || "ACTIVE",
          active: existing ? existing.active : false,
          locale: rf.locale ?? null,
          questions: rf.questions,
          field_mappings: mappings,
          routing,
          leads_count: rf.leads_count ?? 0,
          last_synced_at: now,
        },
        ctx.preview
      );
    }

    await store.upsertConnection(
      locationId,
      ctx.tenantId,
      { last_forms_synced_at: now, last_error: null },
      ctx.preview
    );

    return remoteForms.length;
  }

  async function diagnoseSyncError(
    err: unknown,
    conn: StoredMetaPageConnection,
    ctx: CRMContext,
    locationId: string
  ): Promise<{ message: string; diagnostics: Awaited<ReturnType<MetaGraphClient["inspectTokenPermissions"]>> }> {
    const rawMessage = err instanceof Error ? err.message : "Could not fetch Lead Ad forms from Facebook";
    if (!ctx.preview && conn.encrypted_user_token) {
      try {
        const bundle = JSON.parse(
          await openCredential(conn.encrypted_user_token, metaUserScope(ctx.tenantId, locationId), false)
        ) as SealedUserBundle;
        if (bundle.user_token) {
          const usingSystemUser = Boolean(conn.fb_user_name?.includes("Shared Integration"));
          const diagnostics = await graph.inspectTokenPermissions(bundle.user_token, { usingSystemUser });
          if (diagnostics?.guidance) {
            return { message: `${rawMessage}. ${diagnostics.guidance}`, diagnostics };
          }
          return { message: rawMessage, diagnostics };
        }
      } catch {
        // Fall through to raw error message.
      }
    }
    return { message: rawMessage, diagnostics: null };
  }

  return {
    async GET(request: Request) {
      try {
        const ctx = await resolve(request);
        const locationId = new URL(request.url).searchParams.get("location_id") || "";
        if (!locationId || !ctx.locations.some((l) => l.id === locationId)) {
          return Response.json({ error: "Location not authorized" }, { status: 403, headers: NO_STORE });
        }
        assertUUID(locationId);
        const data = await buildSnapshot(ctx, locationId, request);
        return Response.json({ data }, { headers: NO_STORE });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not load Facebook Lead Ads settings";
        const status = /authorized|sign-in|permission/i.test(message) ? 403 : 409;
        return Response.json({ error: message.slice(0, 350) }, { status, headers: NO_STORE });
      }
    },

    async POST(request: Request) {
      try {
        const ctx = await resolve(request);
        if (!request.headers.get("content-type")?.includes("application/json")) {
          return Response.json({ error: "JSON required" }, { status: 415, headers: NO_STORE });
        }
        const rawText = await request.text();
        if (rawText.length > 100_000) {
          return Response.json({ error: "Payload too large" }, { status: 413, headers: NO_STORE });
        }
        const body = JSON.parse(rawText) as Record<string, unknown>;
        const locationId = String(body.location_id || new URL(request.url).searchParams.get("location_id") || "");
        if (!locationId || !ctx.locations.some((l) => l.id === locationId)) {
          return Response.json({ error: "Location not authorized" }, { status: 403, headers: NO_STORE });
        }
        assertUUID(locationId);

        const meta = await store.getStaffContextMeta(ctx, locationId);
        if (!meta.manage) {
          return Response.json(
            { error: "Facility manager permission required to manage Facebook Lead Ads." },
            { status: 403, headers: NO_STORE }
          );
        }

        const action = String(body.action || "");
        const origin = applicationOrigin(request);
        const redirectUri = `${origin}/api/crm/meta-lead-ads/callback${ctx.preview ? "?preview=1" : ""}`;
        const config = (deps.oauthConfig || readMetaOAuthConfig)(redirectUri);

        if (action === "connect_oauth") {
          if (!(await vaultReady(ctx.preview))) {
            throw new Error("Encrypted credential vault is not provisioned (CRM_CONNECTION_KEY required).");
          }
          if (!config) {
            throw new Error(
              "Meta OAuth is not configured yet. Set CRM_META_APP_ID and CRM_META_APP_SECRET in workspace secrets."
            );
          }
          const nonce = randomBytes(24).toString("hex");
          const rawReturnView = String(body.return_view || "forms");
          const returnView =
            rawReturnView === "settings" ||
            rawReturnView === "owner_settings" ||
            rawReturnView === "owner_ad_account"
              ? rawReturnView
              : "forms";
          const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
          await store.upsertConnection(
            locationId,
            ctx.tenantId,
            {
              state: "oauth_pending",
              oauth_state: { nonce, user_id: ctx.userId, expires_at: expiresAt, return_view: returnView },
              last_error: null,
            },
            ctx.preview
          );
          const stateParam = Buffer.from(
            JSON.stringify({ l: locationId, n: nonce, v: returnView }),
            "utf8"
          ).toString("base64url");
          const authorizationUrl = buildMetaOAuthUrl({
            appId: config.appId,
            redirectUri,
            state: stateParam,
            configId: config.configId,
          });
          return Response.json(
            { authorization_url: authorizationUrl, data: await buildSnapshot(ctx, locationId, request) },
            { headers: NO_STORE }
          );
        }

        if (action === "connect_token" || action === "connect_system_user") {
          if (!(await vaultReady(ctx.preview))) {
            throw new Error("Encrypted credential vault is not provisioned (CRM_CONNECTION_KEY required).");
          }
          const usingSystemUser = action === "connect_system_user";
          const rawToken = usingSystemUser
            ? String(process.env.META_SYSTEM_USER_TOKEN || "").trim()
            : String(body.access_token || "").trim();
          if (!rawToken || rawToken.length < 20) {
            throw new Error(
              usingSystemUser
                ? "META_SYSTEM_USER_TOKEN is not configured in workspace secrets."
                : "Paste a valid Meta System User Access Token or Page Access Token."
            );
          }
          const [{ user, pages }, diagnostics] = await Promise.all([
            graph.resolvePagesFromAccessToken(rawToken),
            graph.inspectTokenPermissions(rawToken, { usingSystemUser }),
          ]);
          if (pages.length === 0) {
            if (diagnostics?.guidance) {
              throw new Error(diagnostics.guidance);
            }
            if (diagnostics && diagnostics.has_all_lead_scopes) {
              throw new Error(
                usingSystemUser
                  ? "META_SYSTEM_USER_TOKEN has the required Lead Form permissions, but 0 Facebook Pages were returned. Assign your facility's Facebook Page as an asset to this System User in Meta Business Settings."
                  : "Token has the required Lead Form permissions, but 0 Facebook Pages were returned. Assign your facility's Facebook Page to this account or System User in Meta Business Settings."
              );
            }
            throw new Error(
              usingSystemUser
                ? "Your connected META_SYSTEM_USER_TOKEN works for Marketing (ads_read), but returned 0 Facebook Pages. Regenerate the System User token with ads_read, pages_show_list, pages_read_engagement, leads_retrieval, and pages_manage_metadata, assign your Facebook Page, and update META_SYSTEM_USER_TOKEN in Replit Secrets."
                : "Token is valid, but no Facebook Pages were returned. Assign your Facebook Page to this System User (or paste a Page Access Token) with pages_show_list, pages_read_engagement, leads_retrieval, and pages_manage_metadata."
            );
          }
          const sealedUser = await sealCredential(
            JSON.stringify({
              user_token: rawToken,
              page_tokens: Object.fromEntries(pages.map((p) => [p.id, p.access_token])),
            } satisfies SealedUserBundle),
            metaUserScope(ctx.tenantId, locationId),
            ctx.preview
          );
          await store.upsertConnection(
            locationId,
            ctx.tenantId,
            {
              state: "authorized",
              fb_user_id: user.id || "token_user",
              fb_user_name: usingSystemUser
                ? `${user.name || "Meta Business System User"} (Shared Integration)`
                : user.name || "Meta Access Token",
              available_pages: pages.map((p) => ({
                id: p.id,
                name: p.name,
                ...(p.category ? { category: p.category } : {}),
              })),
              encrypted_user_token: sealedUser,
              oauth_state: null,
              last_error: diagnostics?.guidance ?? null,
            },
            ctx.preview
          );
          return Response.json(
            {
              permission_diagnostics: diagnostics,
              data: await buildSnapshot(ctx, locationId, request),
            },
            { headers: NO_STORE }
          );
        }

        if (action === "connect_preview") {
          if (!ctx.preview) {
            throw new Error("Simulated Page connection is only available in isolated rehearsal mode.");
          }
          const demoPages = [
            { id: "1084920194812", name: `${meta.location_name} Facebook Page`, category: "Sports & Recreation" },
            { id: "1084920194999", name: `${meta.location_name} Youth Academy`, category: "Youth Sports" },
          ];
          const sealedUser = await sealCredential(
            JSON.stringify({
              user_token: "preview_user_token",
              page_tokens: Object.fromEntries(demoPages.map((p) => [p.id, `preview_page_token_${p.id}`])),
            } satisfies SealedUserBundle),
            metaUserScope(ctx.tenantId, locationId),
            true
          );
          await store.upsertConnection(
            locationId,
            ctx.tenantId,
            {
              state: "authorized",
              fb_user_id: "preview_user",
              fb_user_name: "Facility Owner (Staging)",
              available_pages: demoPages,
              encrypted_user_token: sealedUser,
              last_error: null,
            },
            true
          );
          return Response.json({ data: await buildSnapshot(ctx, locationId, request) }, { headers: NO_STORE });
        }

        if (action === "select_page") {
          const pageId = String(body.page_id || "").trim();
          if (!pageId) throw new Error("Choose a Facebook Page to connect.");
          const conn = await store.getConnectionByLocation(locationId, ctx.preview);
          if (!conn || !conn.encrypted_user_token) {
            throw new Error("Connect your Facebook account first.");
          }
          const pageMeta = (conn.available_pages || []).find((p) => p.id === pageId);
          if (!pageMeta) {
            throw new Error("Selected Facebook Page was not found in your authorized Pages list.");
          }
          if (await store.isPageClaimedByOtherLocation(pageId, locationId, ctx.preview)) {
            throw new Error("This Facebook Page is already connected to another facility location.");
          }
          const bundle = JSON.parse(
            await openCredential(
              conn.encrypted_user_token,
              metaUserScope(ctx.tenantId, locationId),
              ctx.preview
            )
          ) as SealedUserBundle;
          const pageToken = bundle.page_tokens?.[pageId];
          if (!pageToken) {
            throw new Error("Page access token unavailable; reconnect your Facebook account.");
          }
          const sealedPage = await sealCredential(
            JSON.stringify({ page_id: pageId, page_token: pageToken } satisfies SealedPageBundle),
            metaPageScope(ctx.tenantId, locationId),
            ctx.preview
          );
          const savedConn = await store.upsertConnection(
            locationId,
            ctx.tenantId,
            {
              state: "page_selected",
              page_id: pageMeta.id,
              page_name: pageMeta.name,
              page_category: pageMeta.category ?? null,
              webhook_subscribed: false,
              webhook_subscribed_at: null,
              encrypted_page_token: sealedPage,
              last_error: null,
            },
            ctx.preview
          );

          // Automatically sync Lead Ad forms for the selected Page; keep Page selection even if sync hits a permission error.
          let syncedCount = 0;
          let autoSynced = false;
          let syncError: string | null = null;
          let permissionDiagnostics: Awaited<ReturnType<MetaGraphClient["inspectTokenPermissions"]>> = null;
          try {
            syncedCount = await syncPageForms({
              ctx,
              locationId,
              meta,
              pageId: pageMeta.id,
              pageToken,
            });
            autoSynced = true;
          } catch (syncErr) {
            const diag = await diagnoseSyncError(syncErr, savedConn, ctx, locationId);
            syncError = diag.message.slice(0, 400);
            permissionDiagnostics = diag.diagnostics;
            await store.upsertConnection(
              locationId,
              ctx.tenantId,
              { last_error: syncError },
              ctx.preview
            );
          }

          return Response.json(
            {
              synced_count: syncedCount,
              auto_synced: autoSynced,
              ...(syncError ? { sync_error: syncError } : {}),
              ...(permissionDiagnostics ? { permission_diagnostics: permissionDiagnostics } : {}),
              data: await buildSnapshot(ctx, locationId, request),
            },
            { headers: NO_STORE }
          );
        }

        if (action === "subscribe_webhook" || action === "unsubscribe_webhook") {
          const conn = await store.getConnectionByLocation(locationId, ctx.preview);
          if (!conn || !conn.page_id || !conn.encrypted_page_token) {
            throw new Error("Select a Facebook Page before managing webhook subscriptions.");
          }
          const sealed = JSON.parse(
            await openCredential(
              conn.encrypted_page_token,
              metaPageScope(ctx.tenantId, locationId),
              ctx.preview
            )
          ) as SealedPageBundle;

          if (action === "subscribe_webhook") {
            if (!ctx.preview) {
              const ok = await graph.subscribePageLeadgen(conn.page_id, sealed.page_token);
              if (!ok) throw new Error("Meta did not confirm the leadgen webhook subscription.");
            }
            await store.upsertConnection(
              locationId,
              ctx.tenantId,
              {
                state: "subscribed",
                webhook_subscribed: true,
                webhook_subscribed_at: new Date().toISOString(),
                last_error: null,
              },
              ctx.preview
            );
          } else {
            if (!ctx.preview) {
              await graph.unsubscribePageLeadgen(conn.page_id, sealed.page_token);
            }
            await store.upsertConnection(
              locationId,
              ctx.tenantId,
              {
                state: "page_selected",
                webhook_subscribed: false,
                last_error: null,
              },
              ctx.preview
            );
          }
          return Response.json({ data: await buildSnapshot(ctx, locationId, request) }, { headers: NO_STORE });
        }

        if (action === "refresh_forms") {
          const conn = await store.getConnectionByLocation(locationId, ctx.preview);
          if (!conn || !conn.page_id || !conn.encrypted_page_token) {
            throw new Error("Select a Facebook Page before refreshing Lead Ad forms.");
          }
          const sealed = JSON.parse(
            await openCredential(
              conn.encrypted_page_token,
              metaPageScope(ctx.tenantId, locationId),
              ctx.preview
            )
          ) as SealedPageBundle;

          try {
            const syncedCount = await syncPageForms({
              ctx,
              locationId,
              meta,
              pageId: conn.page_id,
              pageToken: sealed.page_token,
            });
            return Response.json(
              { synced_count: syncedCount, data: await buildSnapshot(ctx, locationId, request) },
              { headers: NO_STORE }
            );
          } catch (syncErr) {
            const diag = await diagnoseSyncError(syncErr, conn, ctx, locationId);
            await store.upsertConnection(
              locationId,
              ctx.tenantId,
              { last_error: diag.message.slice(0, 400) },
              ctx.preview
            );
            throw new Error(diag.message);
          }
        }

        if (action === "save_form") {
          const formId = String(body.form_id || "").trim();
          assertUUID(formId);
          const existing = await store.getFormById(locationId, formId, ctx.preview);
          if (!existing) throw new Error("Facebook Lead Ad form not found.");

          const patch: Parameters<MetaLeadAdsStore["updateFormConfig"]>[2] = {};
          if (typeof body.active === "boolean") patch.active = body.active;
          if (body.field_mappings !== undefined) patch.field_mappings = sanitizeMappings(body.field_mappings);
          if (body.routing !== undefined) patch.routing = sanitizeRouting(body.routing, existing.name);

          await store.updateFormConfig(locationId, formId, patch, ctx.preview);
          return Response.json({ data: await buildSnapshot(ctx, locationId, request) }, { headers: NO_STORE });
        }

        if (action === "send_test_lead") {
          const formId = String(body.form_id || "").trim();
          assertUUID(formId);
          const form = await store.getFormById(locationId, formId, ctx.preview);
          if (!form) throw new Error("Select a cached Facebook Lead Ad form to test.");
          const conn = await store.getConnectionByLocation(locationId, ctx.preview);
          if (!conn || !conn.page_id) throw new Error("Connect a Facebook Page first.");

          const customById = new Map(meta.custom_definitions.map((d) => [d.id, d]));
          const testId = `test_${Date.now()}_${randomUUID().slice(0, 6)}`;
          const fieldData = form.field_mappings
            .filter((m) => m.target_kind !== "ignore")
            .map((m) => {
              if (m.target_kind === "standard") {
                const sampleByStd: Record<string, string> = {
                  adult_name: "Jessica Carter (Test Lead)",
                  phone: "+12145550148",
                  email: "jcarter.test@example.com",
                  athlete_name: "Ethan Carter",
                  age: "13U",
                  program: form.routing.program_default || "Hitting Evaluation",
                  notes: "Submitted via Clubhouse Facebook Lead Ads test verification",
                };
                return { name: m.fb_key, values: [sampleByStd[m.target_key] || "Sample Value"] };
              }
              const def = m.custom_definition_id ? customById.get(m.custom_definition_id) : undefined;
              let val = "Exit Velo + Swing Path";
              if (def?.type === "number") val = "68";
              else if (def?.type === "boolean") val = "true";
              else if (def?.type === "date") val = "2026-06-15";
              else if (def?.type === "email") val = "jcarter.test@example.com";
              else if (def?.type === "phone") val = "+12145550148";
              else if (def?.type === "url") val = "https://example.com";
              else if ((def?.type === "single_select" || def?.type === "multi_select") && def.options.length > 0) {
                const firstOpt = def.options.find((o) => !o.archived);
                if (firstOpt) val = firstOpt.label;
              }
              return { name: m.fb_key, values: [val] };
            });

          const syntheticLead: MetaGraphLeadDetail = {
            id: testId,
            created_time: new Date().toISOString(),
            form_id: form.meta_form_id,
            ad_id: "ad_test_001",
            ad_name: "HitTrax_BeforeAfter_Reel_Test",
            adset_id: "adset_test_001",
            adset_name: "Parents_Local_10mi",
            campaign_id: "camp_test_001",
            campaign_name: `${meta.location_name}_Velocity_Eval`,
            platform: "facebook",
            field_data: fieldData,
          };

          const { intake, sample } = buildMetaLeadIntake({
            lead: syntheticLead,
            mappings: form.field_mappings,
            customDefinitions: meta.custom_definitions,
            routing: form.routing,
            pageId: conn.page_id,
            pageName: conn.page_name,
            metaFormId: form.meta_form_id,
            formName: form.name,
            isTest: true,
          });

          const committed = await store.commitLeadIntake(
            locationId,
            intake as unknown as Record<string, unknown>,
            ctx.preview
          );

          await store.insertWebhookLog(
            {
              tenant_id: ctx.tenantId,
              location_id: locationId,
              page_id: conn.page_id,
              meta_form_id: form.meta_form_id,
              leadgen_id: testId,
              status: "test",
              ad_id: syntheticLead.ad_id,
              adset_id: syntheticLead.adset_id,
              campaign_id: syntheticLead.campaign_id,
              ad_name: syntheticLead.ad_name,
              adset_name: syntheticLead.adset_name,
              campaign_name: syntheticLead.campaign_name,
              raw_webhook: { test: true, form_id: form.meta_form_id, page_id: conn.page_id },
              raw_lead: syntheticLead as unknown as Record<string, unknown>,
              submission_id: committed.submission_id,
              contact_id: committed.contact_id,
              thread_id: committed.thread_id,
            },
            ctx.preview
          );

          await store.updateFormConfig(
            locationId,
            form.id,
            {
              sample_payload: { ...sample, dedupe_action: committed.dedupe_action },
              last_lead_at: new Date().toISOString(),
            },
            ctx.preview
          );

          return Response.json(
            {
              test_result: committed,
              data: await buildSnapshot(ctx, locationId, request),
            },
            { headers: NO_STORE }
          );
        }

        if (action === "replay_webhook") {
          const logId = String(body.log_id || "").trim();
          assertUUID(logId);
          const logEntry = await store.getWebhookLogById(locationId, logId, ctx.preview);
          if (!logEntry) throw new Error("Webhook log entry not found.");

          const rawWebhookVal = (logEntry.raw_webhook as { value?: { adgroup_id?: string } } | null)?.value;
          const replayed = await processMetaLeadgenChange({
            pageId: logEntry.page_id,
            metaFormId: logEntry.meta_form_id || "",
            leadgenId: logEntry.leadgen_id,
            rawWebhook: logEntry.raw_webhook || {},
            adId: logEntry.ad_id,
            adgroupId: rawWebhookVal?.adgroup_id ? String(rawWebhookVal.adgroup_id) : null,
            preview: ctx.preview,
            store,
            graph,
            existingLog: logEntry,
            prefetchedLead: logEntry.raw_lead
              ? (logEntry.raw_lead as unknown as MetaGraphLeadDetail)
              : null,
          });

          return Response.json(
            {
              replay_status: replayed.status,
              data: await buildSnapshot(ctx, locationId, request),
            },
            { headers: NO_STORE }
          );
        }

        if (action === "disconnect") {
          const conn = await store.getConnectionByLocation(locationId, ctx.preview);
          if (conn && conn.page_id && conn.encrypted_page_token && conn.webhook_subscribed && !ctx.preview) {
            try {
              const sealed = JSON.parse(
                await openCredential(
                  conn.encrypted_page_token,
                  metaPageScope(ctx.tenantId, locationId),
                  false
                )
              ) as SealedPageBundle;
              await graph.unsubscribePageLeadgen(conn.page_id, sealed.page_token);
            } catch {
              // Best-effort unsubscribe on disconnect.
            }
          }
          await store.upsertConnection(
            locationId,
            ctx.tenantId,
            {
              state: "disconnected",
              fb_user_id: null,
              fb_user_name: null,
              page_id: null,
              page_name: null,
              page_category: null,
              webhook_subscribed: false,
              webhook_subscribed_at: null,
              available_pages: [],
              encrypted_user_token: null,
              encrypted_page_token: null,
              token_expires_at: null,
              oauth_state: null,
              last_error: null,
            },
            ctx.preview
          );
          return Response.json({ data: await buildSnapshot(ctx, locationId, request) }, { headers: NO_STORE });
        }

        return Response.json({ error: "Unsupported Facebook Lead Ads action" }, { status: 400, headers: NO_STORE });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Facebook Lead Ads action failed";
        const status = /authorized|sign-in|permission/i.test(message) ? 403 : 409;
        return Response.json({ error: message.slice(0, 350) }, { status, headers: NO_STORE });
      }
    },
  };
}

export function metaOAuthCallbackHandler(
  resolve: (request: Request) => Promise<CRMContext>,
  deps: MetaLeadAdsDeps = {}
) {
  const store = deps.store || defaultMetaLeadAdsStore;
  const graph = deps.graph || new MetaGraphClient(deps.transport);

  return async function GET(request: Request) {
    const origin = applicationOrigin(request);
    const url = new URL(request.url);
    const preview = url.searchParams.get("preview") === "1";
    const redirectBase = (view: string, locationId?: string, status?: string, reason?: string) => {
      let targetPath = preview ? "/crm-staging" : "/owner/crm";
      if (!preview && view === "owner_settings") {
        targetPath = "/owner/settings";
      } else if (!preview && view === "owner_ad_account") {
        targetPath = "/owner/settings/ad-account";
      }
      const target = new URL(`${origin}${targetPath}`);
      if (targetPath === "/owner/crm" || targetPath === "/crm-staging") {
        target.searchParams.set("view", view === "settings" ? "settings" : "forms");
        if (view !== "settings") target.searchParams.set("tab", "facebook");
      }
      if (locationId) target.searchParams.set("location_id", locationId);
      if (status) target.searchParams.set("meta", status);
      if (reason) target.searchParams.set("meta_error", reason.slice(0, 180));
      return Response.redirect(target.toString(), 302);
    };

    try {
      const ctx = await resolve(request);
      const oauthError = url.searchParams.get("error") || url.searchParams.get("error_description");
      const rawState = url.searchParams.get("state") || "";
      const code = url.searchParams.get("code") || "";

      let parsedState: { l?: string; n?: string; v?: string } = {};
      try {
        parsedState = JSON.parse(Buffer.from(rawState, "base64url").toString("utf8"));
      } catch {
        return redirectBase("forms", undefined, "error", "Invalid Meta OAuth state");
      }

      const locationId = parsedState.l || "";
      const nonce = parsedState.n || "";
      const returnView =
        parsedState.v === "settings" ||
        parsedState.v === "owner_settings" ||
        parsedState.v === "owner_ad_account"
          ? parsedState.v
          : "forms";

      if (!locationId || !ctx.locations.some((l) => l.id === locationId)) {
        return redirectBase(returnView, undefined, "error", "Location not authorized");
      }
      assertUUID(locationId);

      if (oauthError) {
        return redirectBase(returnView, locationId, "cancelled", oauthError);
      }

      const conn = await store.getConnectionByLocation(locationId, ctx.preview);
      if (
        !conn?.oauth_state ||
        conn.oauth_state.nonce !== nonce ||
        conn.oauth_state.user_id !== ctx.userId ||
        Date.parse(conn.oauth_state.expires_at) <= Date.now()
      ) {
        return redirectBase(returnView, locationId, "error", "Meta OAuth session expired. Please try connecting again.");
      }

      const redirectUri = `${origin}/api/crm/meta-lead-ads/callback${ctx.preview ? "?preview=1" : ""}`;
      const config = (deps.oauthConfig || readMetaOAuthConfig)(redirectUri);
      if (!config || !code) {
        return redirectBase(returnView, locationId, "error", "Meta OAuth configuration or authorization code missing.");
      }

      const tokenResult = await graph.exchangeCodeForLongLivedUserToken(config, code);
      const { user, pages } = await graph.fetchUserProfileAndPages(tokenResult.access_token);

      const sealedUser = await sealCredential(
        JSON.stringify({
          user_token: tokenResult.access_token,
          page_tokens: Object.fromEntries(pages.map((p) => [p.id, p.access_token])),
        } satisfies SealedUserBundle),
        metaUserScope(ctx.tenantId, locationId),
        ctx.preview
      );

      const expiresAt = tokenResult.expires_in
        ? new Date(Date.now() + tokenResult.expires_in * 1000).toISOString()
        : null;

      await store.upsertConnection(
        locationId,
        ctx.tenantId,
        {
          state: "authorized",
          fb_user_id: user.id,
          fb_user_name: user.name,
          available_pages: pages.map((p) => ({
            id: p.id,
            name: p.name,
            ...(p.category ? { category: p.category } : {}),
          })),
          encrypted_user_token: sealedUser,
          token_expires_at: expiresAt,
          oauth_state: null,
          last_error: null,
        },
        ctx.preview
      );

      return redirectBase(returnView, locationId, "connected");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Facebook connection failed";
      return redirectBase("forms", undefined, "error", msg);
    }
  };
}
