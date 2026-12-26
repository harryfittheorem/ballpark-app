import { randomUUID } from "node:crypto";
import type { CRMContext } from "./http";
import { applicationOrigin } from "./connections";
import { assertUUID, literal, localExecute, localSnapshot, localSQL } from "./local";
import { explicitMessage, type MessagingChannel } from "./messaging";
import {
  EMPTY_FILTERS,
  filterContacts,
  type CRMContact,
  type ContactFilters,
  type ContactsSnapshot,
} from "./contacts-model";
import type { CustomDefinition, CustomSnapshot, CustomValue } from "./custom-data";
import {
  BULK_EMAIL_MAX_LENGTH,
  BULK_SMS_MAX_LENGTH,
  BULK_SUBJECT_MAX_LENGTH,
  LARGE_BATCH_DRIP_THRESHOLD,
  classifyBulkRecipients,
  computeScheduledTimestamps,
  extractFirstName,
  normalizeBulkEmail,
  normalizeBulkPhone,
  resolveBulkMergeText,
  type BulkBatchSummary,
  type BulkChannel,
  type BulkChannelStatus,
  type BulkDeliveryMode,
  type BulkDndLookup,
  type BulkPreviewResponse,
  type BulkRecipientRecord,
} from "./bulk-messaging-types";

const BULK_MANAGERS = ["owner", "admin", "super_admin"];
const MAX_PREVIEW_SKIPPED = 100;
const MAX_SAMPLE_CONTACTS = 25;
const DEFAULT_PACE_MS = 250;

export type ClaimedBulkRecipient = {
  recipient_id: string;
  batch_id: string;
  tenant_id: string;
  location_id: string;
  contact_id: string;
  family_id: string | null;
  thread_id: string | null;
  contact_name: string;
  endpoint: string | null;
  attempt_key: string;
  channel: BulkChannel;
  actor_id: string;
  subject_template: string | null;
  body_template: string;
  batch_name: string;
  target_workflow_id?: string | null;
  allowed_days?: number[] | null;
};

export type EnsuredThreadResult = {
  thread_id: string | null;
  thread_revision: number | null;
  is_dnd: boolean;
  phone: string | null;
  email: string | null;
};

export type BulkMessagingDeps = {
  loadContactsSnapshot?: (ctx: CRMContext, locationId: string) => Promise<ContactsSnapshot>;
  loadLocationMeta?: (ctx: CRMContext, locationId: string) => Promise<{ name: string; timezone: string }>;
  loadDndLookup?: (ctx: CRMContext, locationId: string) => Promise<BulkDndLookup>;
  loadChannelStatus?: (ctx: CRMContext, locationId: string, channel: BulkChannel) => Promise<BulkChannelStatus>;
  loadCustomData?: (
    ctx: CRMContext,
    locationId: string,
    contactId?: string,
  ) => Promise<{ definitions: CustomDefinition[]; values: CustomValue[] }>;
  createBatch?: (ctx: CRMContext, locationId: string, args: Record<string, unknown>) => Promise<BulkBatchSummary>;
  listBatches?: (
    ctx: CRMContext,
    locationId: string,
    batchId?: string,
  ) => Promise<{ batches?: BulkBatchSummary[]; batch?: BulkBatchSummary; recipients?: BulkRecipientRecord[] }>;
  controlBatch?: (
    ctx: CRMContext,
    locationId: string,
    batchId: string,
    action: "pause" | "resume" | "cancel",
    reason?: string,
  ) => Promise<BulkBatchSummary>;
};

export type BulkDispatchDeps = {
  claimDue?: (locationId: string | null, limit: number, workerId: string, preview: boolean) => Promise<ClaimedBulkRecipient[]>;
  loadChannelStatus?: (locationId: string, channel: BulkChannel, preview: boolean) => Promise<BulkChannelStatus>;
  loadLocationMeta?: (locationId: string, preview: boolean) => Promise<{ name: string; timezone: string }>;
  loadCustomData?: (
    locationId: string,
    contactId: string,
    preview: boolean,
  ) => Promise<{ definitions: CustomDefinition[]; values: CustomValue[] }>;
  ensureThread?: (
    item: ClaimedBulkRecipient,
    preview: boolean,
  ) => Promise<EnsuredThreadResult>;
  sendLive?: (
    ctx: CRMContext,
    locationId: string,
    channel: MessagingChannel,
    body: Record<string, unknown>,
    request: Request,
  ) => Promise<{ status: string; provider_id?: string; provider_thread?: string }>;
  sendPreview?: (
    item: ClaimedBulkRecipient,
    threadId: string,
    threadRevision: number,
    renderedBody: string,
  ) => Promise<{ status: string; provider_id?: string }>;
  enrollWorkflow?: (args: {
    locationId: string;
    workflowId: string;
    threadId: string;
    eventKey: string;
    preview: boolean;
  }) => Promise<{ enrolled: boolean; skipped?: boolean; run_id?: string | null; reason?: string | null }>;
  finishRecipient?: (args: {
    recipientId: string;
    status: "sent" | "skipped" | "skipped_dnd" | "skipped_missing_endpoint" | "failed" | "cancelled";
    threadId?: string | null;
    attemptId?: string | null;
    workflowRunId?: string | null;
    providerId?: string | null;
    reason?: string | null;
    renderedSubject?: string | null;
    renderedBody?: string | null;
    pauseBatchReason?: string | null;
    preview: boolean;
  }) => Promise<unknown>;
  sleep?: (ms: number) => Promise<void>;
};

async function serviceClient() {
  return (await import("../supabase/serviceClient")).createServiceClient();
}

// Only treat an error as "release not installed" when the missing object is one of the bulk
// messaging functions/tables themselves. Errors raised from inside an installed function
// (for example "operator does not exist: text = uuid") are real bugs and must be shown as-is.
export function isReleaseMissingError(code?: string, message?: string): boolean {
  const text = message || "";
  if (!/crm_bulk_/i.test(text)) return false;
  return (
    ["PGRST202", "42P01", "42883"].includes(code || "") ||
    /does not exist|could not find the function/i.test(text)
  );
}

async function defaultLoadContactsSnapshot(ctx: CRMContext, locationId: string): Promise<ContactsSnapshot> {
  if (ctx.preview) {
    return (await localSQL(`SELECT crm_contacts_snapshot('${assertUUID(locationId)}');`, ctx)) as ContactsSnapshot;
  }
  if (!ctx.client) throw new Error("Staff sign-in required.");
  const { data, error } = await ctx.client.rpc("crm_contacts_snapshot", { p_location: locationId });
  if (error) throw new Error(error.message || "Could not load Contacts.");
  if (!data) throw new Error("Contacts service returned no snapshot.");
  return data as ContactsSnapshot;
}

async function defaultLoadLocationMeta(
  locationId: string,
  preview: boolean,
  fallbackName?: string,
): Promise<{ name: string; timezone: string }> {
  const loc = assertUUID(locationId);
  if (preview) {
    try {
      const row = (await localSQL(
        `SELECT jsonb_build_object('name', COALESCE(l.name, 'Location'), 'timezone', COALESCE(cl.timezone, l.timezone, 'UTC'))
         FROM locations l LEFT JOIN crm_locations cl ON cl.location_id = l.id WHERE l.id = '${loc}' LIMIT 1;`,
      )) as { name?: string; timezone?: string } | null;
      return {
        name: row?.name || fallbackName || "Location",
        timezone: row?.timezone || "UTC",
      };
    } catch {
      return { name: fallbackName || "Location", timezone: "UTC" };
    }
  }
  const db = await serviceClient();
  const [locRes, crmLocRes] = await Promise.all([
    db.from("locations").select("name,timezone").eq("id", loc).maybeSingle(),
    db.from("crm_locations").select("timezone").eq("location_id", loc).maybeSingle(),
  ]);
  return {
    name: locRes.data?.name || fallbackName || "Location",
    timezone: crmLocRes.data?.timezone || locRes.data?.timezone || "UTC",
  };
}

async function defaultLoadDndLookup(ctx: CRMContext, locationId: string): Promise<BulkDndLookup> {
  const loc = assertUUID(locationId);
  let raw: { threads?: string[]; phones?: string[]; emails?: string[] } | null = null;
  if (ctx.preview) {
    try {
      raw = (await localSQL(`SELECT crm_bulk_dnd_status('${loc}');`)) as typeof raw;
    } catch {
      // Fallback for preview DBs without crm_bulk_dnd_status yet.
      const snap = await localSnapshot(loc, ctx);
      const dndThreads = snap.threads.filter(t => t.hold === "STOP");
      raw = {
        threads: dndThreads.map(t => t.id),
        phones: dndThreads.map(t => t.phone).filter(Boolean),
        emails: [],
      };
    }
  } else {
    const db = await serviceClient();
    const { data, error } = await db.rpc("crm_bulk_dnd_status", { p_location: loc });
    if (error) {
      if (isReleaseMissingError(error.code, error.message)) {
        const fallback = await db
          .from("crm_threads")
          .select("id,phone,data")
          .eq("location_id", loc);
        const rows = (fallback.data || []).filter(r => (r.data as Record<string, unknown> | null)?.hold === "STOP");
        raw = {
          threads: rows.map(r => String(r.id)),
          phones: rows.map(r => String(r.phone || "")).filter(p => p && !p.startsWith("email:")),
          emails: rows
            .map(r => String((r.data as Record<string, unknown> | null)?.email || "").trim().toLowerCase())
            .filter(Boolean),
        };
      } else {
        throw new Error(error.message);
      }
    } else {
      raw = data as typeof raw;
    }
  }
  return {
    threads: new Set(raw?.threads || []),
    phones: new Set(raw?.phones || []),
    emails: new Set((raw?.emails || []).map(e => e.toLowerCase())),
  };
}

async function defaultLoadChannelStatus(
  locationId: string,
  channel: BulkChannel,
  preview: boolean,
): Promise<BulkChannelStatus> {
  const loc = assertUUID(locationId);
  if (channel === "workflow_enroll") {
    return {
      mode: preview ? "simulated" : "workflow",
      sender: "Workflow engine",
      ready: true,
      reason: null,
      daily_cap: 10000,
      used_today: 0,
      remaining_today: 10000,
    };
  }
  if (preview) {
    return {
      mode: "simulated",
      sender: channel === "sms" ? "+15005550006" : "rehearsal@clubhouse.local",
      ready: true,
      reason: null,
      daily_cap: 500,
      used_today: 0,
      remaining_today: 500,
    };
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_daily_usage", { p_location: loc, p_channel: channel });
  if (error) {
    if (isReleaseMissingError(error.code, error.message)) {
      throw new Error(
        "Bulk messaging requires the prepared database release. Engineering setup is required before launching bulk sends.",
      );
    }
    throw new Error(error.message || "Could not verify channel readiness.");
  }
  const row = (data || {}) as Partial<BulkChannelStatus>;
  return {
    mode: row.mode || "off",
    sender: row.sender || null,
    ready: Boolean(row.ready),
    reason: row.reason || null,
    daily_cap: Number(row.daily_cap ?? 500),
    used_today: Number(row.used_today ?? 0),
    remaining_today: Number(row.remaining_today ?? 0),
  };
}

async function defaultLoadCustomDataForContext(
  ctx: CRMContext,
  locationId: string,
  contactId?: string,
): Promise<{ definitions: CustomDefinition[]; values: CustomValue[] }> {
  const loc = assertUUID(locationId);
  const rpc = async (scope: string, subject: string): Promise<CustomSnapshot | null> => {
    try {
      if (ctx.preview) {
        return (await localSQL(
          `SELECT crm_custom_snapshot('${loc}', ${literal(scope)}#>>'{}', ${literal(subject)}#>>'{}');`,
          ctx,
        )) as CustomSnapshot;
      }
      if (!ctx.client) return null;
      const { data, error } = await ctx.client.rpc("crm_custom_snapshot", {
        p_location: loc,
        p_scope: scope,
        p_subject: subject,
      });
      if (error || !data) return null;
      return data as CustomSnapshot;
    } catch {
      return null;
    }
  };
  const locSnap = await rpc("location", loc);
  if (!locSnap) return { definitions: [], values: [] };
  const definitions = (locSnap.definitions || []).filter(
    d => !d.archived && (d.scope === "contact" || d.scope === "location"),
  );
  const values: CustomValue[] = [...(locSnap.values || [])];
  if (contactId) {
    const contactSnap = await rpc("contact", contactId);
    if (contactSnap?.values?.length) values.push(...contactSnap.values);
  }
  return { definitions, values };
}

async function defaultLoadCustomDataService(
  locationId: string,
  contactId: string,
  preview: boolean,
): Promise<{ definitions: CustomDefinition[]; values: CustomValue[] }> {
  const loc = assertUUID(locationId);
  if (preview) {
    try {
      const defs = (await localSQL(
        `SELECT COALESCE(jsonb_agg(data || jsonb_build_object('id', id, 'version', version)), '[]'::jsonb)
         FROM crm_custom_catalog
         WHERE location_id = '${loc}' AND kind = 'definition' AND data->>'scope' IN ('contact', 'location');`,
      )) as CustomDefinition[];
      const vals = (await localSQL(
        `SELECT COALESCE(jsonb_agg(to_jsonb(v) - 'location_id'), '[]'::jsonb)
         FROM crm_custom_values v
         WHERE v.location_id = '${loc}' AND v.subject_id IN ('${loc}', ${literal(contactId)}#>>'{}');`,
      )) as CustomValue[];
      return { definitions: (defs || []).filter(d => !d.archived), values: vals || [] };
    } catch {
      return { definitions: [], values: [] };
    }
  }
  try {
    const db = await serviceClient();
    const [defRes, valRes] = await Promise.all([
      db
        .from("crm_custom_catalog")
        .select("id,version,data")
        .eq("location_id", loc)
        .eq("kind", "definition"),
      db
        .from("crm_custom_values")
        .select("definition_id,subject_id,value,version")
        .eq("location_id", loc)
        .in("subject_id", [loc, contactId]),
    ]);
    const definitions: CustomDefinition[] = (defRes.data || [])
      .map(row => ({ ...(row.data as Record<string, unknown>), id: row.id, version: row.version }) as CustomDefinition)
      .filter(d => !d.archived && (d.scope === "contact" || d.scope === "location"));
    const values: CustomValue[] = (valRes.data || []) as CustomValue[];
    return { definitions, values };
  } catch {
    return { definitions: [], values: [] };
  }
}

async function defaultCreateBatch(
  ctx: CRMContext,
  locationId: string,
  args: Record<string, unknown>,
): Promise<BulkBatchSummary> {
  const loc = assertUUID(locationId);
  if (ctx.preview) {
    const data = await localSQL(
      `SELECT crm_bulk_create_batch('${assertUUID(ctx.tenantId)}'::uuid, '${assertUUID(ctx.userId)}'::uuid, ${literal(ctx.role)}#>>'{}', '${loc}'::uuid, ${literal(args)});`,
    );
    return data as BulkBatchSummary;
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_create_batch", {
    p_tenant: ctx.tenantId,
    p_actor: ctx.userId,
    p_role: ctx.dbRole ?? ctx.role,
    p_location: loc,
    p_args: args,
  });
  if (error) {
    if (isReleaseMissingError(error.code, error.message)) {
      throw new Error("Bulk messaging requires the prepared database release. Engineering setup is required.");
    }
    throw new Error(error.message || "Could not create bulk messaging batch.");
  }
  return data as BulkBatchSummary;
}

async function defaultListBatches(
  ctx: CRMContext,
  locationId: string,
  batchId?: string,
): Promise<{ batches?: BulkBatchSummary[]; batch?: BulkBatchSummary; recipients?: BulkRecipientRecord[] }> {
  const loc = assertUUID(locationId);
  if (ctx.preview) {
    const bArg = batchId ? `'${assertUUID(batchId)}'::uuid` : "NULL";
    const data = await localSQL(
      `SELECT crm_bulk_list_batches('${assertUUID(ctx.tenantId)}'::uuid, '${assertUUID(ctx.userId)}'::uuid, ${literal(ctx.role)}#>>'{}', '${loc}'::uuid, ${bArg});`,
    );
    return data as { batches?: BulkBatchSummary[]; batch?: BulkBatchSummary; recipients?: BulkRecipientRecord[] };
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_list_batches", {
    p_tenant: ctx.tenantId,
    p_actor: ctx.userId,
    p_role: ctx.dbRole ?? ctx.role,
    p_location: loc,
    p_batch_id: batchId ? assertUUID(batchId) : null,
  });
  if (error) {
    if (isReleaseMissingError(error.code, error.message)) {
      throw new Error("Bulk messaging requires the prepared database release. Engineering setup is required.");
    }
    throw new Error(error.message || "Could not load bulk actions.");
  }
  return data as { batches?: BulkBatchSummary[]; batch?: BulkBatchSummary; recipients?: BulkRecipientRecord[] };
}

async function defaultControlBatch(
  ctx: CRMContext,
  locationId: string,
  batchId: string,
  action: "pause" | "resume" | "cancel",
  reason?: string,
): Promise<BulkBatchSummary> {
  const loc = assertUUID(locationId);
  const bid = assertUUID(batchId);
  if (ctx.preview) {
    const rArg = reason ? `${literal(reason)}#>>'{}'` : "NULL";
    const data = await localSQL(
      `SELECT crm_bulk_control_batch('${assertUUID(ctx.tenantId)}'::uuid, '${assertUUID(ctx.userId)}'::uuid, ${literal(ctx.role)}#>>'{}', '${loc}'::uuid, '${bid}'::uuid, ${literal(action)}#>>'{}', ${rArg});`,
    );
    return data as BulkBatchSummary;
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_control_batch", {
    p_tenant: ctx.tenantId,
    p_actor: ctx.userId,
    p_role: ctx.dbRole ?? ctx.role,
    p_location: loc,
    p_batch_id: bid,
    p_action: action,
    p_reason: reason || null,
  });
  if (error) {
    if (isReleaseMissingError(error.code, error.message)) {
      throw new Error("Bulk messaging requires the prepared database release. Engineering setup is required.");
    }
    throw new Error(error.message || "Could not update bulk action.");
  }
  return data as BulkBatchSummary;
}

function resolveSelectedContacts(
  snapshot: ContactsSnapshot,
  selectionMode: "ids" | "filters",
  contactIds: unknown,
  filters: unknown,
  dnd?: BulkDndLookup,
): CRMContact[] {
  const cutoff = Date.parse(snapshot.generated_at || "") || Date.now();
  const baseContacts = (snapshot.contacts || []).map(c => {
    if (!dnd) return c;
    const phone = normalizeBulkPhone(c.phone);
    const email = normalizeBulkEmail(c.email);
    const tids = [
      ...(c.id.startsWith("thread:") ? [c.id.slice(7)] : []),
      ...(c.opportunities || []).map(o => o.thread_id).filter(Boolean),
    ];
    const isDnd =
      c.dnd === true ||
      String(c.sms_permission || "").toLowerCase() === "stop" ||
      tids.some(tid => dnd.threads.has(tid)) ||
      (phone !== null && dnd.phones.has(phone)) ||
      (email !== null && dnd.emails.has(email));
    return { ...c, dnd: isDnd };
  });
  if (selectionMode === "filters") {
    const merged: ContactFilters = {
      ...EMPTY_FILTERS,
      ...(filters && typeof filters === "object" ? (filters as Partial<ContactFilters>) : {}),
    };
    return filterContacts(baseContacts, merged, cutoff);
  }
  if (!Array.isArray(contactIds) || contactIds.length === 0) {
    throw new Error("Select at least one contact.");
  }
  const wanted = new Set(contactIds.map(id => String(id)));
  return baseContacts.filter(c => wanted.has(c.id));
}

function validateChannel(raw: unknown): BulkChannel {
  if (raw === "sms" || raw === "email" || raw === "workflow_enroll") return raw;
  throw new Error("Choose SMS, Email, or Enroll in Workflow.");
}

function parseAllowedDays(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const cleaned = Array.from(
    new Set(raw.map(n => Number(n)).filter(n => Number.isInteger(n) && n >= 0 && n <= 6)),
  ).sort((a, b) => a - b);
  return cleaned.length > 0 ? cleaned : null;
}

function validateDeliveryConfig(body: Record<string, unknown>, now: Date): {
  delivery_mode: BulkDeliveryMode;
  scheduled_at: Date | null;
  drip_batch_size: number | null;
  drip_interval_minutes: number | null;
} {
  const mode = String(body.delivery_mode || "immediate") as BulkDeliveryMode;
  if (!["immediate", "scheduled", "drip"].includes(mode)) {
    throw new Error("Delivery mode must be immediate, scheduled, or drip.");
  }
  const maxFutureMs = now.getTime() + 90 * 24 * 60 * 60 * 1000;
  let scheduledAt: Date | null = null;
  if (mode === "scheduled") {
    const parsed = new Date(String(body.scheduled_at || ""));
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= now.getTime() || parsed.getTime() > maxFutureMs) {
      throw new Error("Choose a future schedule time within 90 days.");
    }
    scheduledAt = parsed;
  } else if (mode === "drip" && body.scheduled_at) {
    const parsed = new Date(String(body.scheduled_at));
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() > maxFutureMs) {
      throw new Error("Choose a valid drip start time within 90 days.");
    }
    scheduledAt = parsed;
  }

  let dripBatchSize: number | null = null;
  let dripIntervalMinutes: number | null = null;
  if (mode === "drip") {
    const size = Number(body.drip_batch_size);
    const interval = Number(body.drip_interval_minutes);
    if (!Number.isInteger(size) || size < 1 || size > 500) {
      throw new Error("Drip batch size must be a whole number between 1 and 500.");
    }
    if (!Number.isInteger(interval) || interval < 1 || interval > 10080) {
      throw new Error("Drip interval must be between 1 minute and 7 days.");
    }
    dripBatchSize = size;
    dripIntervalMinutes = interval;
  }

  return {
    delivery_mode: mode,
    scheduled_at: scheduledAt,
    drip_batch_size: dripBatchSize,
    drip_interval_minutes: dripIntervalMinutes,
  };
}

export function bulkMessagingHandlers(
  resolve: (request: Request) => Promise<CRMContext>,
  deps: BulkMessagingDeps = {},
) {
  const loadContacts = deps.loadContactsSnapshot || defaultLoadContactsSnapshot;
  const loadDnd = deps.loadDndLookup || defaultLoadDndLookup;
  const loadChannel =
    deps.loadChannelStatus || ((ctx, loc, ch) => defaultLoadChannelStatus(loc, ch, ctx.preview));
  const loadMeta =
    deps.loadLocationMeta ||
    ((ctx, loc) =>
      defaultLoadLocationMeta(loc, ctx.preview, ctx.locations.find(l => l.id === loc)?.name));
  const loadCustom = deps.loadCustomData || defaultLoadCustomDataForContext;
  const createBatch = deps.createBatch || defaultCreateBatch;
  const listBatches = deps.listBatches || defaultListBatches;
  const controlBatch = deps.controlBatch || defaultControlBatch;

  async function handle(request: Request, write: boolean): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (
        write &&
        (request.headers.get("origin") !== applicationOrigin(request) ||
          !request.headers.get("content-type")?.includes("application/json"))
      ) {
        return Response.json(
          { error: "Same-origin JSON request required." },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        );
      }

      const ctx = await resolve(request);
      const locationId = assertUUID(url.searchParams.get("location_id") || "");
      if (!ctx.locations.some(l => l.id === locationId)) {
        return Response.json(
          { error: "Location not authorized." },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        );
      }
      if (!BULK_MANAGERS.includes(ctx.role)) {
        return Response.json(
          { error: "Only Owners and Location Admins can launch or manage bulk messaging." },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        );
      }

      if (!write) {
        const batchId = url.searchParams.get("batch_id") || undefined;
        const result = await listBatches(ctx, locationId, batchId);
        return Response.json(result, { headers: { "Cache-Control": "no-store" } });
      }

      const raw = await request.text();
      if (raw.length > 500_000) {
        return Response.json(
          { error: "Request payload is too large." },
          { status: 413, headers: { "Cache-Control": "no-store" } },
        );
      }
      let body: Record<string, unknown>;
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        return Response.json(
          { error: "Invalid JSON request body." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }

      const action = String(body.action || "");

      if (action === "preview") {
        const channel = validateChannel(body.channel);
        const selectionMode = body.selection_mode === "filters" ? "filters" : "ids";
        const [snapshot, dnd, channelStatus, locationMeta, customData] = await Promise.all([
          loadContacts(ctx, locationId),
          loadDnd(ctx, locationId),
          loadChannel(ctx, locationId, channel),
          loadMeta(ctx, locationId),
          loadCustom(ctx, locationId),
        ]);
        const selectedContacts = resolveSelectedContacts(
          snapshot,
          selectionMode,
          body.contact_ids,
          body.filters,
          dnd,
        );
        const classified = classifyBulkRecipients(selectedContacts, channel, dnd);
        const eligibleIds = new Set(
          classified.recipients.filter(r => r.status === "queued").map(r => r.contact_id),
        );
        const eligibleContacts = selectedContacts.filter(c => eligibleIds.has(c.id));
        const sampleContacts = eligibleContacts.slice(0, MAX_SAMPLE_CONTACTS).map(c => ({
          id: c.id,
          name: c.name,
          first_name: extractFirstName(c.name),
          phone: c.phone || "",
          email: c.email || "",
          custom_values: c.custom_values || [],
        }));

        const response: BulkPreviewResponse = {
          channel,
          location_name: locationMeta.name,
          location_timezone: locationMeta.timezone,
          counts: classified.counts,
          skipped: classified.skipped.slice(0, MAX_PREVIEW_SKIPPED),
          skipped_truncated: classified.skipped.length > MAX_PREVIEW_SKIPPED,
          sample_contacts: sampleContacts,
          custom_definitions: customData.definitions,
          location_custom_values: customData.values,
          channel_status: channelStatus,
          drip_recommended: classified.counts.eligible >= LARGE_BATCH_DRIP_THRESHOLD,
        };

        if (typeof body.body_template === "string" && sampleContacts.length > 0) {
          const previewTarget =
            sampleContacts.find(c => c.id === body.preview_contact_id) || sampleContacts[0];
          const allValues = [...customData.values, ...previewTarget.custom_values];
          const bodyRes = resolveBulkMergeText(body.body_template, {
            contactName: previewTarget.name,
            locationName: locationMeta.name,
            locationId,
            contactId: previewTarget.id,
            definitions: customData.definitions,
            values: allValues,
          });
          const subjectRes =
            channel === "email" && typeof body.subject_template === "string"
              ? resolveBulkMergeText(body.subject_template, {
                  contactName: previewTarget.name,
                  locationName: locationMeta.name,
                  locationId,
                  contactId: previewTarget.id,
                  definitions: customData.definitions,
                  values: allValues,
                })
              : { text: "", errors: [] };
          response.preview_rendered = {
            contact_id: previewTarget.id,
            contact_name: previewTarget.name,
            subject: subjectRes.text,
            body: bodyRes.text,
            errors: [...subjectRes.errors, ...bodyRes.errors],
          };
        }

        return Response.json(response, { headers: { "Cache-Control": "no-store" } });
      }

      if (action === "create") {
        if (body.confirm_send !== true || body.source === "agent") {
          return Response.json(
            { error: "Explicit staff confirmation is required to launch a bulk message." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
        const channel = validateChannel(body.channel);
        const name = String(body.name || "").trim();
        if (!name || name.length > 120) {
          return Response.json(
            { error: "Enter an action name (1 to 120 characters)." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
        const targetWorkflowId =
          channel === "workflow_enroll" ? assertUUID(String(body.target_workflow_id || "")) : null;
        const allowedDays = parseAllowedDays(body.allowed_days);

        const bodyTemplate =
          channel === "workflow_enroll"
            ? String(body.body_template || "").trim() || `Workflow enrollment (${name})`
            : String(body.body_template || "").trim();
        const maxLen = channel === "sms" ? BULK_SMS_MAX_LENGTH : BULK_EMAIL_MAX_LENGTH;
        if (channel !== "workflow_enroll" && (!bodyTemplate || bodyTemplate.length > maxLen)) {
          return Response.json(
            {
              error:
                channel === "sms"
                  ? `SMS message must be between 1 and ${BULK_SMS_MAX_LENGTH} characters.`
                  : `Email body must be between 1 and ${BULK_EMAIL_MAX_LENGTH} characters.`,
            },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
        const subjectTemplate =
          channel === "email" ? String(body.subject_template || "").trim() : null;
        if (
          channel === "email" &&
          (!subjectTemplate ||
            subjectTemplate.length > BULK_SUBJECT_MAX_LENGTH ||
            /[\r\n]/.test(subjectTemplate))
        ) {
          return Response.json(
            { error: "Email subject is required, single-line, and 200 characters or fewer." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const now = new Date();
        const delivery = validateDeliveryConfig(body, now);
        const actionKey = body.action_key ? assertUUID(String(body.action_key)) : randomUUID();
        const selectionMode = body.selection_mode === "filters" ? "filters" : "ids";

        const [snapshot, dnd, channelStatus, locationMeta] = await Promise.all([
          loadContacts(ctx, locationId),
          loadDnd(ctx, locationId),
          loadChannel(ctx, locationId, channel),
          loadMeta(ctx, locationId),
        ]);

        if (!channelStatus.ready && channelStatus.reason !== "Location channel daily limit reached") {
          return Response.json(
            {
              error:
                channelStatus.reason ||
                `${channel === "sms" ? "Twilio SMS" : "Gmail"} is not enabled for this location.`,
            },
            { status: 409, headers: { "Cache-Control": "no-store" } },
          );
        }

        const selectedContacts = resolveSelectedContacts(
          snapshot,
          selectionMode,
          body.contact_ids,
          body.filters,
          dnd,
        );
        const classified = classifyBulkRecipients(selectedContacts, channel, dnd);
        if (classified.counts.eligible === 0) {
          return Response.json(
            {
              error:
                "No eligible recipients remain after skipping DND (STOP) and contacts missing a valid destination.",
            },
            { status: 409, headers: { "Cache-Control": "no-store" } },
          );
        }

        const scheduleTimes = computeScheduledTimestamps(
          classified.counts.eligible,
          delivery.delivery_mode,
          {
            now,
            scheduledAt: delivery.scheduled_at,
            dripBatchSize: delivery.drip_batch_size || undefined,
            dripIntervalMinutes: delivery.drip_interval_minutes || undefined,
            allowedDays,
            timeZone: locationMeta.timezone,
          },
        );

        let eligibleIdx = 0;
        const recipientPayload = classified.recipients.map(r => ({
          contact_id: r.contact_id,
          family_id: r.family_id,
          thread_id: r.thread_id,
          contact_name: r.contact_name,
          endpoint: r.endpoint,
          status: r.status,
          reason: r.reason,
          scheduled_for:
            r.status === "queued"
              ? scheduleTimes[eligibleIdx++] || now.toISOString()
              : now.toISOString(),
        }));

        const selectionSummary =
          String(body.selection_summary || "").trim().slice(0, 200) ||
          (selectionMode === "filters"
            ? `${selectedContacts.length} matching contacts`
            : `${selectedContacts.length} selected contacts`);

        const batch = await createBatch(ctx, locationId, {
          action_key: actionKey,
          name,
          channel,
          delivery_mode: delivery.delivery_mode,
          subject_template: subjectTemplate,
          body_template: bodyTemplate,
          location_timezone: locationMeta.timezone,
          scheduled_at: delivery.scheduled_at ? delivery.scheduled_at.toISOString() : null,
          drip_batch_size: delivery.drip_batch_size,
          drip_interval_minutes: delivery.drip_interval_minutes,
          target_workflow_id: targetWorkflowId,
          allowed_days: allowedDays,
          selection_mode: selectionMode,
          selection_summary: selectionSummary,
          recipients: recipientPayload,
        });

        return Response.json(
          { batch, channel_status: channelStatus },
          { status: 201, headers: { "Cache-Control": "no-store" } },
        );
      }

      if (action === "pause" || action === "resume" || action === "cancel") {
        const batchId = assertUUID(String(body.batch_id || ""));
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 200) : undefined;
        const batch = await controlBatch(ctx, locationId, batchId, action, reason);
        return Response.json({ batch }, { headers: { "Cache-Control": "no-store" } });
      }

      return Response.json(
        { error: "Unsupported bulk messaging action." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    } catch (failure) {
      const rawMessage = failure instanceof Error ? failure.message : "Bulk messaging request failed.";
      const safe = !/psql|SQL|cipher|token|postgres|supabase/i.test(rawMessage)
        ? rawMessage.slice(0, 400)
        : "Bulk messaging could not be completed. Refresh and try again.";
      const status = /sign-in|not authorized|permission|Owner or Location Admin/i.test(safe)
        ? 403
        : 409;
      return Response.json({ error: safe }, { status, headers: { "Cache-Control": "no-store" } });
    }
  }

  return {
    GET: (request: Request) => handle(request, false),
    POST: (request: Request) => handle(request, true),
  };
}

// ============================================================================
// Background paced dispatcher (Step 3)
// ============================================================================

async function defaultClaimDue(
  locationId: string | null,
  limit: number,
  workerId: string,
  preview: boolean,
): Promise<ClaimedBulkRecipient[]> {
  if (preview) {
    const locArg = locationId ? `'${assertUUID(locationId)}'::uuid` : "NULL";
    const data = await localSQL(
      `SELECT crm_bulk_claim_due(${locArg}, ${Math.max(1, Math.min(50, limit))}, ${literal(workerId)}#>>'{}');`,
    );
    return (Array.isArray(data) ? data : []) as ClaimedBulkRecipient[];
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_claim_due", {
    p_location: locationId ? assertUUID(locationId) : null,
    p_limit: Math.max(1, Math.min(50, limit)),
    p_worker_id: workerId,
  });
  if (error) {
    if (isReleaseMissingError(error.code, error.message)) return [];
    throw new Error(error.message);
  }
  return (Array.isArray(data) ? data : []) as ClaimedBulkRecipient[];
}

async function defaultEnsureThread(
  item: ClaimedBulkRecipient,
  preview: boolean,
): Promise<EnsuredThreadResult> {
  const phone = item.channel === "sms" ? item.endpoint : null;
  const email = item.channel === "email" ? item.endpoint : null;
  if (preview) {
    const data = await localSQL(
      `SELECT crm_bulk_ensure_thread(
        '${assertUUID(item.tenant_id)}'::uuid,
        '${assertUUID(item.location_id)}'::uuid,
        ${literal(item.contact_id)}#>>'{}',
        ${item.family_id ? `'${assertUUID(item.family_id)}'::uuid` : "NULL"},
        ${literal(item.contact_name)}#>>'{}',
        ${phone ? `${literal(phone)}#>>'{}'` : "NULL"},
        ${email ? `${literal(email)}#>>'{}'` : "NULL"}
      );`,
    );
    return data as EnsuredThreadResult;
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_ensure_thread", {
    p_tenant: item.tenant_id,
    p_location: item.location_id,
    p_contact_id: item.contact_id,
    p_family_id: item.family_id,
    p_name: item.contact_name,
    p_phone: phone,
    p_email: email,
  });
  if (error) throw new Error(error.message || "Could not prepare conversation thread.");
  return data as EnsuredThreadResult;
}

async function defaultEnrollWorkflow(args: {
  locationId: string;
  workflowId: string;
  threadId: string;
  eventKey: string;
  preview: boolean;
}): Promise<{ enrolled: boolean; skipped?: boolean; run_id?: string | null; reason?: string | null }> {
  if (args.preview) {
    try {
      const data = await localSQL(
        `SELECT crm_bulk_enroll_workflow('${assertUUID(args.locationId)}'::uuid,'${assertUUID(args.workflowId)}'::uuid,'${assertUUID(args.threadId)}'::uuid,${literal(args.eventKey)}#>>'{}');`,
      );
      return (data || { enrolled: false, skipped: true, reason: "Enrollment returned empty" }) as {
        enrolled: boolean;
        skipped?: boolean;
        run_id?: string | null;
        reason?: string | null;
      };
    } catch (err) {
      return {
        enrolled: false,
        skipped: true,
        reason: err instanceof Error ? err.message : "Could not enroll contact in workflow",
      };
    }
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_enroll_workflow", {
    p_location: args.locationId,
    p_workflow_id: args.workflowId,
    p_thread_id: args.threadId,
    p_event_key: args.eventKey,
  });
  if (error) throw new Error(error.message);
  return (data || { enrolled: false, skipped: true, reason: "Enrollment returned empty" }) as {
    enrolled: boolean;
    skipped?: boolean;
    run_id?: string | null;
    reason?: string | null;
  };
}

async function defaultFinishRecipient(args: {
  recipientId: string;
  status: "sent" | "skipped" | "skipped_dnd" | "skipped_missing_endpoint" | "failed" | "cancelled";
  threadId?: string | null;
  attemptId?: string | null;
  workflowRunId?: string | null;
  providerId?: string | null;
  reason?: string | null;
  renderedSubject?: string | null;
  renderedBody?: string | null;
  pauseBatchReason?: string | null;
  preview: boolean;
}) {
  if (args.preview) {
    return localSQL(
      `SELECT crm_bulk_finish_recipient(
        '${assertUUID(args.recipientId)}'::uuid,
        ${literal(args.status)}#>>'{}',
        ${args.threadId ? `'${assertUUID(args.threadId)}'::uuid` : "NULL"},
        ${args.attemptId ? `'${assertUUID(args.attemptId)}'::uuid` : "NULL"},
        ${args.providerId ? `${literal(args.providerId)}#>>'{}'` : "NULL"},
        ${args.reason ? `${literal(args.reason)}#>>'{}'` : "NULL"},
        ${args.renderedSubject ? `${literal(args.renderedSubject)}#>>'{}'` : "NULL"},
        ${args.renderedBody ? `${literal(args.renderedBody)}#>>'{}'` : "NULL"},
        ${args.pauseBatchReason ? `${literal(args.pauseBatchReason)}#>>'{}'` : "NULL"},
        ${args.workflowRunId ? `'${assertUUID(args.workflowRunId)}'::uuid` : "NULL"}
      );`,
    );
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_bulk_finish_recipient", {
    p_recipient_id: args.recipientId,
    p_status: args.status,
    p_thread_id: args.threadId || null,
    p_attempt_id: args.attemptId || null,
    p_provider_id: args.providerId || null,
    p_reason: args.reason || null,
    p_rendered_subject: args.renderedSubject || null,
    p_rendered_body: args.renderedBody || null,
    p_pause_batch_reason: args.pauseBatchReason || null,
    ...(args.workflowRunId ? { p_workflow_run_id: args.workflowRunId } : {}),
  });
  if (error) throw new Error(error.message);
  return data;
}

async function defaultSendPreview(
  item: ClaimedBulkRecipient,
  threadId: string,
  threadRevision: number,
  renderedBody: string,
): Promise<{ status: string; provider_id?: string }> {
  const ctx: CRMContext = {
    preview: true,
    userId: item.actor_id,
    role: "owner",
    tenantId: item.tenant_id,
    locations: [{ id: item.location_id, name: "Rehearsal" }],
  };
  if (item.channel === "sms") {
    try {
      await localExecute(
        item.location_id,
        {
          kind: "send",
          key: item.attempt_key,
          thread_id: threadId,
          revision: threadRevision,
          text: renderedBody,
        },
        ctx,
      );
    } catch {
      // Fallback: record simulated event on thread directly if outbox rules differ in preview.
    }
  }
  return { status: "accepted", provider_id: `sim_${item.attempt_key.slice(0, 12)}` };
}

function isBatchPauseReason(message: string): boolean {
  return /Location channel daily limit reached|Messaging is off or paused|Messaging is paused|Connection changed|Testing expired|Reconcile uncertain sends/i.test(
    message,
  );
}

export type DispatchBulkOptions = {
  locationId?: string | null;
  limit?: number;
  workerId?: string;
  preview?: boolean;
  paceMs?: number;
  origin?: string;
};

export type DispatchBulkSummary = {
  claimed: number;
  sent: number;
  skipped: number;
  skipped_dnd: number;
  skipped_missing_endpoint: number;
  failed: number;
  paused_batches: number;
};

export async function dispatchDueBulkRecipients(
  opts: DispatchBulkOptions = {},
  deps: BulkDispatchDeps = {},
): Promise<DispatchBulkSummary> {
  const preview = Boolean(opts.preview);
  const limit = Math.max(1, Math.min(50, opts.limit ?? 10));
  const workerId = opts.workerId || `bulk-worker:${randomUUID().slice(0, 8)}`;
  const paceMs = opts.paceMs ?? (preview ? 0 : DEFAULT_PACE_MS);
  const origin = opts.origin || process.env.NEXT_PUBLIC_APP_URL || "https://ih.fittcoaching.ai";

  const claimDue = deps.claimDue || defaultClaimDue;
  const loadChannel = deps.loadChannelStatus || defaultLoadChannelStatus;
  const loadMeta = deps.loadLocationMeta || ((loc, prev) => defaultLoadLocationMeta(loc, prev));
  const loadCustom = deps.loadCustomData || defaultLoadCustomDataService;
  const ensureThread = deps.ensureThread || defaultEnsureThread;
  const enrollWorkflow = deps.enrollWorkflow || defaultEnrollWorkflow;
  const sendLive = deps.sendLive || explicitMessage;
  const sendPreview = deps.sendPreview || defaultSendPreview;
  const finishRecipient = deps.finishRecipient || defaultFinishRecipient;
  const sleep = deps.sleep || (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));

  const claimed = await claimDue(opts.locationId ?? null, limit, workerId, preview);
  const summary: DispatchBulkSummary = {
    claimed: claimed.length,
    sent: 0,
    skipped: 0,
    skipped_dnd: 0,
    skipped_missing_endpoint: 0,
    failed: 0,
    paused_batches: 0,
  };

  if (claimed.length === 0) return summary;

  const metaCache = new Map<string, { name: string; timezone: string }>();
  const pausedBatches = new Set<string>();

  for (let i = 0; i < claimed.length; i++) {
    const item = claimed[i];

    // If an earlier recipient in this tick already paused this batch (e.g. daily cap hit),
    // release remaining claimed recipients from the same batch cleanly back to queued.
    if (pausedBatches.has(item.batch_id)) {
      await finishRecipient({
        recipientId: item.recipient_id,
        status: "failed",
        pauseBatchReason: "Batch paused while processing queue",
        preview,
      });
      continue;
    }

    try {
      // 1. Live channel readiness & daily cap check.
      const channelStatus = await loadChannel(item.location_id, item.channel, preview);
      if (!channelStatus.ready) {
        const pauseReason = channelStatus.reason || "Messaging channel is not ready";
        pausedBatches.add(item.batch_id);
        summary.paused_batches += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "failed",
          pauseBatchReason: pauseReason,
          preview,
        });
        continue;
      }

      // 2. Ensure contact-only thread exists and re-check live DND (STOP).
      const ensured = await ensureThread(item, preview);
      if (ensured.is_dnd) {
        summary.skipped_dnd += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "skipped_dnd",
          threadId: ensured.thread_id,
          reason: "Contact is on DND (replied STOP)",
          preview,
        });
        continue;
      }

      // 2b. Workflow enrollment channel: enroll into target Published workflow via crm_suite_enroll.
      if (item.channel === "workflow_enroll") {
        if (!ensured.thread_id || !item.target_workflow_id) {
          summary.skipped_missing_endpoint += 1;
          await finishRecipient({
            recipientId: item.recipient_id,
            status: "skipped_missing_endpoint",
            threadId: ensured.thread_id,
            reason: !item.target_workflow_id
              ? "Target workflow is missing on this batch"
              : "Missing conversation thread for workflow enrollment",
            preview,
          });
          continue;
        }
        const enrollRes = await enrollWorkflow({
          locationId: item.location_id,
          workflowId: item.target_workflow_id,
          threadId: ensured.thread_id,
          eventKey: `bulk:${item.batch_id}:${item.recipient_id}`,
          preview,
        });
        if (enrollRes.enrolled) {
          summary.sent += 1;
          await finishRecipient({
            recipientId: item.recipient_id,
            status: "sent",
            threadId: ensured.thread_id,
            workflowRunId: enrollRes.run_id || null,
            reason: "Enrolled in workflow",
            preview,
          });
        } else {
          summary.skipped += 1;
          await finishRecipient({
            recipientId: item.recipient_id,
            status: "skipped",
            threadId: ensured.thread_id,
            reason: enrollRes.reason || "Skipped by workflow re-entry or filter rules",
            preview,
          });
        }
        continue;
      }

      const liveEndpoint =
        item.channel === "sms"
          ? normalizeBulkPhone(ensured.phone || item.endpoint)
          : normalizeBulkEmail(ensured.email || item.endpoint);

      if (!ensured.thread_id || !liveEndpoint) {
        summary.skipped_missing_endpoint += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "skipped_missing_endpoint",
          threadId: ensured.thread_id,
          reason:
            item.channel === "sms"
              ? "Missing valid phone number"
              : "Missing valid email address",
          preview,
        });
        continue;
      }

      // 3. Resolve merge fields safely with live contact & location custom data.
      let meta = metaCache.get(item.location_id);
      if (!meta) {
        meta = await loadMeta(item.location_id, preview);
        metaCache.set(item.location_id, meta);
      }
      const custom = await loadCustom(item.location_id, item.contact_id, preview);
      const mergeCtx = {
        contactName: item.contact_name,
        locationName: meta.name,
        locationId: item.location_id,
        contactId: item.contact_id,
        definitions: custom.definitions,
        values: custom.values,
      };
      const bodyResult = resolveBulkMergeText(item.body_template, mergeCtx);
      const subjectResult =
        item.channel === "email"
          ? resolveBulkMergeText(item.subject_template || "Clubhouse message", mergeCtx)
          : { text: "", errors: [] };

      const mergeErrors = [...subjectResult.errors, ...bodyResult.errors];
      if (mergeErrors.length > 0) {
        summary.failed += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "failed",
          threadId: ensured.thread_id,
          reason: `Unresolved merge field: ${mergeErrors[0]}`,
          preview,
        });
        continue;
      }

      // 4. Dispatch via existing Twilio SMS / Gmail pipeline with idempotent attempt_key.
      let result: { status: string; provider_id?: string; provider_thread?: string };
      if (preview) {
        result = await sendPreview(
          item,
          ensured.thread_id,
          ensured.thread_revision ?? 1,
          bodyResult.text,
        );
      } else {
        const workerCtx: CRMContext = {
          preview: false,
          userId: item.actor_id,
          role: "owner",
          tenantId: item.tenant_id,
          locations: [{ id: item.location_id, name: meta.name }],
        };
        const syntheticRequest = new Request(`${origin}/api/crm/bulk-messaging/dispatch`, {
          method: "POST",
          headers: { origin },
        });
        result = await sendLive(
          workerCtx,
          item.location_id,
          item.channel,
          {
            confirm_send: true,
            key: item.attempt_key,
            thread_id: ensured.thread_id,
            bulk_batch_id: item.batch_id,
            thread_revision: ensured.thread_revision ?? 1,
            text: bodyResult.text,
            ...(item.channel === "email" ? { subject: subjectResult.text } : {}),
          },
          syntheticRequest,
        );
      }

      if (result.status === "accepted" || result.status === "delivered") {
        summary.sent += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "sent",
          threadId: ensured.thread_id,
          attemptId: preview ? null : item.attempt_key,
          providerId: result.provider_id || null,
          renderedSubject: item.channel === "email" ? subjectResult.text : null,
          renderedBody: bodyResult.text,
          preview,
        });
      } else {
        summary.failed += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "failed",
          threadId: ensured.thread_id,
          attemptId: preview ? null : item.attempt_key,
          providerId: result.provider_id || null,
          reason: `Provider returned status: ${result.status}`,
          renderedSubject: item.channel === "email" ? subjectResult.text : null,
          renderedBody: bodyResult.text,
          preview,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Dispatch failed";
      if (/Contact is on DND/i.test(msg)) {
        summary.skipped_dnd += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "skipped_dnd",
          reason: "Contact is on DND (replied STOP)",
          preview,
        });
      } else if (isBatchPauseReason(msg)) {
        pausedBatches.add(item.batch_id);
        summary.paused_batches += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "failed",
          pauseBatchReason: msg,
          preview,
        });
      } else {
        summary.failed += 1;
        await finishRecipient({
          recipientId: item.recipient_id,
          status: "failed",
          reason: msg.slice(0, 280),
          preview,
        });
      }
    }

    // Pace between messages to stay within carrier/provider throughput limits.
    if (paceMs > 0 && i < claimed.length - 1) {
      await sleep(paceMs);
    }
  }

  return summary;
}
