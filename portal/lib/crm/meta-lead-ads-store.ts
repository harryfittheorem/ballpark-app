import type { CustomDefinition } from "./custom-data";
import type { LeadFormRouting, LeadIntakeResult } from "./forms-types";
import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL, previewReady } from "./local";
import type {
  MetaAvailablePage,
  MetaConnectionState,
  MetaFieldMapping,
  MetaFormQuestion,
  MetaLeadForm,
  MetaLeadSamplePayload,
  MetaPageConnectionView,
  MetaWebhookLog,
  MetaWebhookLogStatus,
} from "./meta-lead-ads-types";

export interface StoredMetaPageConnection {
  id: string;
  tenant_id: string;
  location_id: string;
  state: MetaConnectionState;
  fb_user_id: string | null;
  fb_user_name: string | null;
  page_id: string | null;
  page_name: string | null;
  page_category: string | null;
  webhook_subscribed: boolean;
  webhook_subscribed_at: string | null;
  available_pages: MetaAvailablePage[];
  encrypted_user_token: string | null;
  encrypted_page_token: string | null;
  token_expires_at: string | null;
  oauth_state: { nonce: string; user_id: string; expires_at: string; return_view?: string } | null;
  last_forms_synced_at: string | null;
  last_webhook_at: string | null;
  last_error: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface StoredMetaWebhookLog extends MetaWebhookLog {
  tenant_id: string | null;
  raw_webhook: Record<string, unknown>;
  raw_lead: Record<string, unknown> | null;
}

export interface MetaLeadAdsContextMeta {
  manage: boolean;
  location_name: string;
  custom_definitions: CustomDefinition[];
  pipelines: { id: string; name: string; position: number; is_default: boolean }[];
  stages: { id: string; pipeline_id: string; name: string; position: number; semantic: string | null }[];
  tags: { id: string; name: string }[];
  workflows: { id: string; name: string; status: string; trigger: string }[];
  owners: { id: string; name: string }[];
}

export interface MetaLeadAdsStore {
  getConnectionByLocation(locationId: string, preview: boolean): Promise<StoredMetaPageConnection | null>;
  getConnectionByPageId(pageId: string, preview: boolean): Promise<StoredMetaPageConnection | null>;
  isPageClaimedByOtherLocation(pageId: string, locationId: string, preview: boolean): Promise<boolean>;
  upsertConnection(
    locationId: string,
    tenantId: string,
    patch: Partial<StoredMetaPageConnection>,
    preview: boolean
  ): Promise<StoredMetaPageConnection>;
  listForms(locationId: string, preview: boolean): Promise<MetaLeadForm[]>;
  getFormByMetaId(
    locationId: string,
    pageId: string,
    metaFormId: string,
    preview: boolean
  ): Promise<MetaLeadForm | null>;
  getFormById(locationId: string, formId: string, preview: boolean): Promise<MetaLeadForm | null>;
  upsertForm(
    tenantId: string,
    locationId: string,
    form: {
      page_id: string;
      meta_form_id: string;
      name: string;
      meta_status: string;
      active: boolean;
      locale: string | null;
      questions: MetaFormQuestion[];
      field_mappings: MetaFieldMapping[];
      routing: LeadFormRouting;
      leads_count: number;
      last_synced_at: string;
    },
    preview: boolean
  ): Promise<MetaLeadForm>;
  updateFormConfig(
    locationId: string,
    formId: string,
    patch: {
      active?: boolean;
      field_mappings?: MetaFieldMapping[];
      routing?: LeadFormRouting;
      sample_payload?: MetaLeadSamplePayload | null;
      leads_count?: number;
      last_lead_at?: string | null;
    },
    preview: boolean
  ): Promise<MetaLeadForm>;
  listWebhookLogs(locationId: string, limit: number, preview: boolean): Promise<StoredMetaWebhookLog[]>;
  getWebhookLogById(locationId: string, logId: string, preview: boolean): Promise<StoredMetaWebhookLog | null>;
  insertWebhookLog(
    entry: {
      tenant_id: string | null;
      location_id: string | null;
      page_id: string;
      meta_form_id: string | null;
      leadgen_id: string;
      status: MetaWebhookLogStatus;
      error_message?: string | null;
      ad_id?: string | null;
      adset_id?: string | null;
      campaign_id?: string | null;
      ad_name?: string | null;
      adset_name?: string | null;
      campaign_name?: string | null;
      raw_webhook?: Record<string, unknown>;
      raw_lead?: Record<string, unknown> | null;
      submission_id?: string | null;
      contact_id?: string | null;
      thread_id?: string | null;
    },
    preview: boolean
  ): Promise<StoredMetaWebhookLog>;
  updateWebhookLog(
    logId: string,
    patch: Partial<StoredMetaWebhookLog>,
    preview: boolean
  ): Promise<StoredMetaWebhookLog | null>;
  getLocationCustomDefinitions(locationId: string, preview: boolean): Promise<CustomDefinition[]>;
  getStaffContextMeta(ctx: CRMContext, locationId: string): Promise<MetaLeadAdsContextMeta>;
  commitLeadIntake(
    locationId: string,
    payload: Record<string, unknown>,
    preview: boolean
  ): Promise<LeadIntakeResult>;
}

export function toPublicConnectionView(
  conn: StoredMetaPageConnection | null
): MetaPageConnectionView | null {
  if (!conn) return null;
  return {
    id: conn.id,
    location_id: conn.location_id,
    state: conn.state,
    fb_user_name: conn.fb_user_name,
    page_id: conn.page_id,
    page_name: conn.page_name,
    page_category: conn.page_category,
    webhook_subscribed: conn.webhook_subscribed,
    webhook_subscribed_at: conn.webhook_subscribed_at,
    available_pages: Array.isArray(conn.available_pages) ? conn.available_pages : [],
    token_expires_at: conn.token_expires_at,
    last_forms_synced_at: conn.last_forms_synced_at,
    last_webhook_at: conn.last_webhook_at,
    last_error: conn.last_error,
    revision: conn.revision,
    updated_at: conn.updated_at,
  };
}

async function serviceClient() {
  const { createServiceClient } = await import("../supabase/serviceClient");
  return createServiceClient();
}

function sqlText(value: string | null | undefined): string {
  return value == null ? "NULL" : `${literal(value)}#>>'{}'`;
}

function sqlJson(value: unknown): string {
  return value == null ? "NULL" : literal(value);
}

export const defaultMetaLeadAdsStore: MetaLeadAdsStore = {
  async getConnectionByLocation(locationId, preview) {
    assertUUID(locationId);
    if (preview) {
      if (!previewReady()) return null;
      return (await localSQL(
        `SELECT to_jsonb(c) FROM public.crm_meta_page_connections c WHERE location_id='${locationId}'::uuid;`
      )) as StoredMetaPageConnection | null;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_page_connections")
      .select("*")
      .eq("location_id", locationId)
      .maybeSingle();
    if (error) throw new Error("Meta Page connection storage unavailable");
    return (data as StoredMetaPageConnection | null) ?? null;
  },

  async getConnectionByPageId(pageId, preview) {
    if (!pageId) return null;
    if (preview) {
      if (!previewReady()) return null;
      return (await localSQL(
        `SELECT to_jsonb(c) FROM public.crm_meta_page_connections c
         WHERE page_id=${sqlText(pageId)} AND state IN ('page_selected','subscribed') LIMIT 1;`
      )) as StoredMetaPageConnection | null;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_page_connections")
      .select("*")
      .eq("page_id", pageId)
      .in("state", ["page_selected", "subscribed"])
      .maybeSingle();
    if (error) throw new Error("Meta Page connection lookup failed");
    return (data as StoredMetaPageConnection | null) ?? null;
  },

  async isPageClaimedByOtherLocation(pageId, locationId, preview) {
    assertUUID(locationId);
    if (preview) {
      if (!previewReady()) return false;
      return Boolean(
        await localSQL(
          `SELECT EXISTS(
             SELECT 1 FROM public.crm_meta_page_connections
             WHERE page_id=${sqlText(pageId)} AND location_id <> '${locationId}'::uuid
               AND state IN ('page_selected','subscribed')
           );`
        )
      );
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_page_connections")
      .select("location_id")
      .eq("page_id", pageId)
      .neq("location_id", locationId)
      .in("state", ["page_selected", "subscribed"])
      .limit(1);
    if (error) throw new Error("Could not verify Facebook Page ownership");
    return Boolean(data && data.length > 0);
  },

  async upsertConnection(locationId, tenantId, patch, preview) {
    assertUUID(locationId);
    assertUUID(tenantId);
    const existing = await this.getConnectionByLocation(locationId, preview);
    const now = new Date().toISOString();
    const next: Omit<StoredMetaPageConnection, "id" | "created_at"> = {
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
      updated_at: now,
    };

    if (preview) {
      return (await localSQL(
        `INSERT INTO public.crm_meta_page_connections (
           tenant_id, location_id, state, fb_user_id, fb_user_name, page_id, page_name, page_category,
           webhook_subscribed, webhook_subscribed_at, available_pages, encrypted_user_token,
           encrypted_page_token, token_expires_at, oauth_state, last_forms_synced_at, last_webhook_at,
           last_error, revision, updated_at
         ) VALUES (
           '${tenantId}'::uuid, '${locationId}'::uuid, ${sqlText(next.state)}, ${sqlText(next.fb_user_id)},
           ${sqlText(next.fb_user_name)}, ${sqlText(next.page_id)}, ${sqlText(next.page_name)},
           ${sqlText(next.page_category)}, ${next.webhook_subscribed ? "true" : "false"},
           ${next.webhook_subscribed_at ? `${sqlText(next.webhook_subscribed_at)}::timestamptz` : "NULL"},
           ${sqlJson(next.available_pages)}, ${sqlText(next.encrypted_user_token)},
           ${sqlText(next.encrypted_page_token)},
           ${next.token_expires_at ? `${sqlText(next.token_expires_at)}::timestamptz` : "NULL"},
           ${sqlJson(next.oauth_state)},
           ${next.last_forms_synced_at ? `${sqlText(next.last_forms_synced_at)}::timestamptz` : "NULL"},
           ${next.last_webhook_at ? `${sqlText(next.last_webhook_at)}::timestamptz` : "NULL"},
           ${sqlText(next.last_error)}, ${next.revision}, now()
         )
         ON CONFLICT (location_id) DO UPDATE SET
           state = EXCLUDED.state,
           fb_user_id = EXCLUDED.fb_user_id,
           fb_user_name = EXCLUDED.fb_user_name,
           page_id = EXCLUDED.page_id,
           page_name = EXCLUDED.page_name,
           page_category = EXCLUDED.page_category,
           webhook_subscribed = EXCLUDED.webhook_subscribed,
           webhook_subscribed_at = EXCLUDED.webhook_subscribed_at,
           available_pages = EXCLUDED.available_pages,
           encrypted_user_token = EXCLUDED.encrypted_user_token,
           encrypted_page_token = EXCLUDED.encrypted_page_token,
           token_expires_at = EXCLUDED.token_expires_at,
           oauth_state = EXCLUDED.oauth_state,
           last_forms_synced_at = EXCLUDED.last_forms_synced_at,
           last_webhook_at = EXCLUDED.last_webhook_at,
           last_error = EXCLUDED.last_error,
           revision = EXCLUDED.revision,
           updated_at = now()
         RETURNING to_jsonb(crm_meta_page_connections.*);`
      )) as StoredMetaPageConnection;
    }

    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_page_connections")
      .upsert(next, { onConflict: "location_id" })
      .select("*")
      .single();
    if (error || !data) throw new Error("Could not save Facebook Page connection");
    return data as StoredMetaPageConnection;
  },

  async listForms(locationId, preview) {
    assertUUID(locationId);
    if (preview) {
      if (!previewReady()) return [];
      const rows = (await localSQL(
        `SELECT COALESCE(jsonb_agg(to_jsonb(f) ORDER BY f.active DESC, f.updated_at DESC), '[]'::jsonb)
         FROM public.crm_meta_lead_forms f WHERE f.location_id='${locationId}'::uuid;`
      )) as MetaLeadForm[];
      return Array.isArray(rows) ? rows : [];
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_lead_forms")
      .select("*")
      .eq("location_id", locationId)
      .order("active", { ascending: false })
      .order("updated_at", { ascending: false });
    if (error) throw new Error("Could not load cached Facebook Lead Ad forms");
    return (data as MetaLeadForm[]) ?? [];
  },

  async getFormByMetaId(locationId, pageId, metaFormId, preview) {
    assertUUID(locationId);
    if (preview) {
      if (!previewReady()) return null;
      return (await localSQL(
        `SELECT to_jsonb(f) FROM public.crm_meta_lead_forms f
         WHERE location_id='${locationId}'::uuid AND page_id=${sqlText(pageId)} AND meta_form_id=${sqlText(metaFormId)} LIMIT 1;`
      )) as MetaLeadForm | null;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_lead_forms")
      .select("*")
      .eq("location_id", locationId)
      .eq("page_id", pageId)
      .eq("meta_form_id", metaFormId)
      .maybeSingle();
    if (error) throw new Error("Could not look up Facebook Lead Ad form");
    return (data as MetaLeadForm | null) ?? null;
  },

  async getFormById(locationId, formId, preview) {
    assertUUID(locationId);
    assertUUID(formId);
    if (preview) {
      if (!previewReady()) return null;
      return (await localSQL(
        `SELECT to_jsonb(f) FROM public.crm_meta_lead_forms f
         WHERE location_id='${locationId}'::uuid AND id='${formId}'::uuid LIMIT 1;`
      )) as MetaLeadForm | null;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_lead_forms")
      .select("*")
      .eq("location_id", locationId)
      .eq("id", formId)
      .maybeSingle();
    if (error) throw new Error("Could not load Facebook Lead Ad form");
    return (data as MetaLeadForm | null) ?? null;
  },

  async upsertForm(tenantId, locationId, form, preview) {
    assertUUID(tenantId);
    assertUUID(locationId);
    if (preview) {
      return (await localSQL(
        `INSERT INTO public.crm_meta_lead_forms (
           tenant_id, location_id, page_id, meta_form_id, name, meta_status, active, locale,
           questions, field_mappings, routing, leads_count, last_synced_at, updated_at
         ) VALUES (
           '${tenantId}'::uuid, '${locationId}'::uuid, ${sqlText(form.page_id)}, ${sqlText(form.meta_form_id)},
           ${sqlText(form.name)}, ${sqlText(form.meta_status)}, ${form.active ? "true" : "false"},
           ${sqlText(form.locale)}, ${sqlJson(form.questions)}, ${sqlJson(form.field_mappings)},
           ${sqlJson(form.routing)}, ${Math.max(0, Math.floor(form.leads_count || 0))},
           ${sqlText(form.last_synced_at)}::timestamptz, now()
         )
         ON CONFLICT (location_id, page_id, meta_form_id) DO UPDATE SET
           name = EXCLUDED.name,
           meta_status = EXCLUDED.meta_status,
           locale = EXCLUDED.locale,
           questions = EXCLUDED.questions,
           field_mappings = EXCLUDED.field_mappings,
           leads_count = GREATEST(crm_meta_lead_forms.leads_count, EXCLUDED.leads_count),
           last_synced_at = EXCLUDED.last_synced_at,
           version = crm_meta_lead_forms.version + 1,
           updated_at = now()
         RETURNING to_jsonb(crm_meta_lead_forms.*);`
      )) as MetaLeadForm;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_lead_forms")
      .upsert(
        {
          tenant_id: tenantId,
          location_id: locationId,
          page_id: form.page_id,
          meta_form_id: form.meta_form_id,
          name: form.name,
          meta_status: form.meta_status,
          active: form.active,
          locale: form.locale,
          questions: form.questions,
          field_mappings: form.field_mappings,
          routing: form.routing,
          leads_count: Math.max(0, Math.floor(form.leads_count || 0)),
          last_synced_at: form.last_synced_at,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "location_id,page_id,meta_form_id" }
      )
      .select("*")
      .single();
    if (error || !data) throw new Error("Could not save Facebook Lead Ad form");
    return data as MetaLeadForm;
  },

  async updateFormConfig(locationId, formId, patch, preview) {
    assertUUID(locationId);
    assertUUID(formId);
    const existing = await this.getFormById(locationId, formId, preview);
    if (!existing) throw new Error("Facebook Lead Ad form not found");

    const nextActive = patch.active !== undefined ? patch.active : existing.active;
    const nextMappings = patch.field_mappings !== undefined ? patch.field_mappings : existing.field_mappings;
    const nextRouting = patch.routing !== undefined ? patch.routing : existing.routing;
    const nextSample = patch.sample_payload !== undefined ? patch.sample_payload : existing.sample_payload;
    const nextCount = patch.leads_count !== undefined ? patch.leads_count : existing.leads_count;
    const nextLastLead = patch.last_lead_at !== undefined ? patch.last_lead_at : existing.last_lead_at;

    if (preview) {
      return (await localSQL(
        `UPDATE public.crm_meta_lead_forms
         SET active = ${nextActive ? "true" : "false"},
             field_mappings = ${sqlJson(nextMappings)},
             routing = ${sqlJson(nextRouting)},
             sample_payload = ${sqlJson(nextSample)},
             leads_count = ${Math.max(0, Math.floor(nextCount || 0))},
             last_lead_at = ${nextLastLead ? `${sqlText(nextLastLead)}::timestamptz` : "NULL"},
             version = version + 1,
             updated_at = now()
         WHERE location_id='${locationId}'::uuid AND id='${formId}'::uuid
         RETURNING to_jsonb(crm_meta_lead_forms.*);`
      )) as MetaLeadForm;
    }

    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_lead_forms")
      .update({
        active: nextActive,
        field_mappings: nextMappings,
        routing: nextRouting,
        sample_payload: nextSample,
        leads_count: Math.max(0, Math.floor(nextCount || 0)),
        last_lead_at: nextLastLead,
        version: existing.version + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("location_id", locationId)
      .eq("id", formId)
      .select("*")
      .single();
    if (error || !data) throw new Error("Could not update Facebook Lead Ad form");
    return data as MetaLeadForm;
  },

  async listWebhookLogs(locationId, limit, preview) {
    assertUUID(locationId);
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    if (preview) {
      if (!previewReady()) return [];
      const rows = (await localSQL(
        `SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC), '[]'::jsonb)
         FROM (
           SELECT * FROM public.crm_meta_webhook_logs
           WHERE location_id='${locationId}'::uuid
           ORDER BY created_at DESC LIMIT ${safeLimit}
         ) l;`
      )) as StoredMetaWebhookLog[];
      return Array.isArray(rows) ? rows : [];
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_webhook_logs")
      .select("*")
      .eq("location_id", locationId)
      .order("created_at", { ascending: false })
      .limit(safeLimit);
    if (error) throw new Error("Could not load Facebook webhook activity");
    return (data as StoredMetaWebhookLog[]) ?? [];
  },

  async getWebhookLogById(locationId, logId, preview) {
    assertUUID(locationId);
    assertUUID(logId);
    if (preview) {
      if (!previewReady()) return null;
      return (await localSQL(
        `SELECT to_jsonb(l) FROM public.crm_meta_webhook_logs l
         WHERE location_id='${locationId}'::uuid AND id='${logId}'::uuid LIMIT 1;`
      )) as StoredMetaWebhookLog | null;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_webhook_logs")
      .select("*")
      .eq("location_id", locationId)
      .eq("id", logId)
      .maybeSingle();
    if (error) throw new Error("Could not load webhook log entry");
    return (data as StoredMetaWebhookLog | null) ?? null;
  },

  async insertWebhookLog(entry, preview) {
    if (entry.location_id) assertUUID(entry.location_id);
    if (entry.tenant_id) assertUUID(entry.tenant_id);
    if (preview) {
      return (await localSQL(
        `INSERT INTO public.crm_meta_webhook_logs (
           tenant_id, location_id, page_id, meta_form_id, leadgen_id, status, error_message,
           ad_id, adset_id, campaign_id, ad_name, adset_name, campaign_name,
           raw_webhook, raw_lead, submission_id, contact_id, thread_id
         ) VALUES (
           ${entry.tenant_id ? `'${entry.tenant_id}'::uuid` : "NULL"},
           ${entry.location_id ? `'${entry.location_id}'::uuid` : "NULL"},
           ${sqlText(entry.page_id)}, ${sqlText(entry.meta_form_id)}, ${sqlText(entry.leadgen_id)},
           ${sqlText(entry.status)}, ${sqlText(entry.error_message)},
           ${sqlText(entry.ad_id)}, ${sqlText(entry.adset_id)}, ${sqlText(entry.campaign_id)},
           ${sqlText(entry.ad_name)}, ${sqlText(entry.adset_name)}, ${sqlText(entry.campaign_name)},
           ${sqlJson(entry.raw_webhook ?? {})}, ${sqlJson(entry.raw_lead ?? null)},
           ${entry.submission_id ? `'${assertUUID(entry.submission_id)}'::uuid` : "NULL"},
           ${sqlText(entry.contact_id)},
           ${entry.thread_id ? `'${assertUUID(entry.thread_id)}'::uuid` : "NULL"}
         ) RETURNING to_jsonb(crm_meta_webhook_logs.*);`
      )) as StoredMetaWebhookLog;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_webhook_logs")
      .insert({
        tenant_id: entry.tenant_id,
        location_id: entry.location_id,
        page_id: entry.page_id,
        meta_form_id: entry.meta_form_id,
        leadgen_id: entry.leadgen_id,
        status: entry.status,
        error_message: entry.error_message ?? null,
        ad_id: entry.ad_id ?? null,
        adset_id: entry.adset_id ?? null,
        campaign_id: entry.campaign_id ?? null,
        ad_name: entry.ad_name ?? null,
        adset_name: entry.adset_name ?? null,
        campaign_name: entry.campaign_name ?? null,
        raw_webhook: entry.raw_webhook ?? {},
        raw_lead: entry.raw_lead ?? null,
        submission_id: entry.submission_id ?? null,
        contact_id: entry.contact_id ?? null,
        thread_id: entry.thread_id ?? null,
      })
      .select("*")
      .single();
    if (error || !data) throw new Error("Could not record Meta webhook log");
    return data as StoredMetaWebhookLog;
  },

  async updateWebhookLog(logId, patch, preview) {
    assertUUID(logId);
    if (preview) {
      const sets: string[] = ["updated_at = now()"];
      if (patch.status) sets.push(`status = ${sqlText(patch.status)}`);
      if (patch.error_message !== undefined) sets.push(`error_message = ${sqlText(patch.error_message)}`);
      if (patch.raw_lead !== undefined) sets.push(`raw_lead = ${sqlJson(patch.raw_lead)}`);
      if (patch.submission_id !== undefined) {
        sets.push(`submission_id = ${patch.submission_id ? `'${assertUUID(patch.submission_id)}'::uuid` : "NULL"}`);
      }
      if (patch.contact_id !== undefined) sets.push(`contact_id = ${sqlText(patch.contact_id)}`);
      if (patch.thread_id !== undefined) {
        sets.push(`thread_id = ${patch.thread_id ? `'${assertUUID(patch.thread_id)}'::uuid` : "NULL"}`);
      }
      if (patch.ad_id !== undefined) sets.push(`ad_id = ${sqlText(patch.ad_id)}`);
      if (patch.adset_id !== undefined) sets.push(`adset_id = ${sqlText(patch.adset_id)}`);
      if (patch.campaign_id !== undefined) sets.push(`campaign_id = ${sqlText(patch.campaign_id)}`);
      if (patch.ad_name !== undefined) sets.push(`ad_name = ${sqlText(patch.ad_name)}`);
      if (patch.adset_name !== undefined) sets.push(`adset_name = ${sqlText(patch.adset_name)}`);
      if (patch.campaign_name !== undefined) sets.push(`campaign_name = ${sqlText(patch.campaign_name)}`);
      if (patch.attempts !== undefined) sets.push(`attempts = ${Math.max(1, Math.floor(patch.attempts))}`);
      if (patch.replayed_at !== undefined) {
        sets.push(`replayed_at = ${patch.replayed_at ? `${sqlText(patch.replayed_at)}::timestamptz` : "NULL"}`);
      }
      return (await localSQL(
        `UPDATE public.crm_meta_webhook_logs SET ${sets.join(", ")} WHERE id='${logId}'::uuid RETURNING to_jsonb(crm_meta_webhook_logs.*);`
      )) as StoredMetaWebhookLog | null;
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_meta_webhook_logs")
      .update({
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.error_message !== undefined ? { error_message: patch.error_message } : {}),
        ...(patch.raw_lead !== undefined ? { raw_lead: patch.raw_lead } : {}),
        ...(patch.submission_id !== undefined ? { submission_id: patch.submission_id } : {}),
        ...(patch.contact_id !== undefined ? { contact_id: patch.contact_id } : {}),
        ...(patch.thread_id !== undefined ? { thread_id: patch.thread_id } : {}),
        ...(patch.ad_id !== undefined ? { ad_id: patch.ad_id } : {}),
        ...(patch.adset_id !== undefined ? { adset_id: patch.adset_id } : {}),
        ...(patch.campaign_id !== undefined ? { campaign_id: patch.campaign_id } : {}),
        ...(patch.ad_name !== undefined ? { ad_name: patch.ad_name } : {}),
        ...(patch.adset_name !== undefined ? { adset_name: patch.adset_name } : {}),
        ...(patch.campaign_name !== undefined ? { campaign_name: patch.campaign_name } : {}),
        ...(patch.attempts !== undefined ? { attempts: patch.attempts } : {}),
        ...(patch.replayed_at !== undefined ? { replayed_at: patch.replayed_at } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", logId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error("Could not update Meta webhook log");
    return (data as StoredMetaWebhookLog | null) ?? null;
  },

  async getLocationCustomDefinitions(locationId, preview) {
    assertUUID(locationId);
    if (preview) {
      if (!previewReady()) return [];
      const defs = (await localSQL(
        `SELECT COALESCE(jsonb_agg(data || jsonb_build_object('id', id, 'version', version) ORDER BY (data->>'order')::int, data->>'label'), '[]'::jsonb)
         FROM public.crm_custom_catalog
         WHERE location_id='${locationId}'::uuid AND kind='definition'
           AND COALESCE((data->>'archived')::boolean, false)=false
           AND data->>'scope' IN ('contact','opportunity');`
      )) as CustomDefinition[];
      return Array.isArray(defs) ? defs : [];
    }
    const client = await serviceClient();
    const { data, error } = await client
      .from("crm_custom_catalog")
      .select("id,version,data")
      .eq("location_id", locationId)
      .eq("kind", "definition");
    if (error || !data) return [];
    return data
      .map((row) => ({ ...(row.data as Record<string, unknown>), id: row.id, version: row.version }) as CustomDefinition)
      .filter((d) => !d.archived && (d.scope === "contact" || d.scope === "opportunity"));
  },

  async getStaffContextMeta(ctx, locationId) {
    assertUUID(locationId);
    const fallbackName = ctx.locations.find((l) => l.id === locationId)?.name || "Facility";
    try {
      let snap: Record<string, unknown> | null = null;
      if (ctx.preview) {
        snap = (await localSQL(
          `SELECT to_jsonb(crm_forms_snapshot(p_location => '${locationId}'::uuid));`,
          ctx
        )) as Record<string, unknown> | null;
      } else if (ctx.client) {
        const { data } = await ctx.client.rpc("crm_forms_snapshot", { p_location: locationId });
        snap = (data as Record<string, unknown> | null) ?? null;
      }
      if (snap) {
        const locObj = snap.location as { name?: string } | undefined;
        return {
          manage: snap.manage === true,
          location_name: locObj?.name || fallbackName,
          custom_definitions: (snap.custom_definitions as CustomDefinition[]) || [],
          pipelines: (snap.pipelines as MetaLeadAdsContextMeta["pipelines"]) || [],
          stages: (snap.stages as MetaLeadAdsContextMeta["stages"]) || [],
          tags: (snap.tags as MetaLeadAdsContextMeta["tags"]) || [],
          workflows: (snap.workflows as MetaLeadAdsContextMeta["workflows"]) || [],
          owners: (snap.owners as MetaLeadAdsContextMeta["owners"]) || [],
        };
      }
    } catch {
      // Fall back to minimal metadata if crm_forms_snapshot is unavailable.
    }
    return {
      manage: ["owner", "admin", "super_admin"].includes(ctx.role),
      location_name: fallbackName,
      custom_definitions: await this.getLocationCustomDefinitions(locationId, ctx.preview),
      pipelines: [],
      stages: [],
      tags: [],
      workflows: [],
      owners: [],
    };
  },

  async commitLeadIntake(locationId, payload, preview) {
    assertUUID(locationId);
    if (preview) {
      if (!previewReady()) throw new Error("Isolated staging unavailable");
      return (await localSQL(
        `SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
         SELECT crm_lead_intake_commit('${locationId}'::uuid, ${literal(payload)});`
      )) as LeadIntakeResult;
    }
    const client = await serviceClient();
    const { data, error } = await client.rpc("crm_lead_intake_commit", {
      p_location: locationId,
      p_input: payload,
    });
    if (error) throw new Error(error.message || "Lead intake could not be committed");
    return data as LeadIntakeResult;
  },
};
