import { randomUUID } from "node:crypto";
import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";
import { explicitMessage } from "./messaging";
import { resolveCustom, type CustomDefinition, type CustomValue } from "./custom-data";
import { resolveBulkMergeText, type BulkMergeContext } from "./bulk-messaging-types";
import type { WorkflowTimeWindow } from "./suite-types";

export type ClaimedWorkflowSms = {
  run_id: string;
  tenant_id: string;
  location_id: string;
  workflow_id: string;
  workflow_name: string;
  thread_id: string;
  cursor: number;
  step_id: string;
  text: string;
  attempt_key: string;
  actor_id: string | null;
  contact_id: string;
  contact_name: string;
  thread_revision: number;
  location_name: string;
  location_timezone: string;
};

export type ClaimedWorkflowEmail = {
  run_id: string;
  tenant_id: string;
  location_id: string;
  workflow_id: string;
  workflow_name: string;
  thread_id: string;
  cursor: number;
  step_id: string;
  subject: string;
  text: string;
  attempt_key: string;
  actor_id: string | null;
  contact_id: string;
  contact_name: string;
  thread_revision: number;
  location_name: string;
  location_timezone: string;
};

export type AdvanceWorkflowsOptions = {
  locationId?: string | null;
  limit?: number;
  workerId?: string;
  preview?: boolean;
  origin?: string;
};

export type AdvanceWorkflowsSummary = {
  locations_processed: number;
  pending_sms_claimed: number;
  pending_email_claimed: number;
  sent: number;
  failed: number;
};

const SAFE_BUILTINS = new Set(["contact.name", "contact.first_name", "location.name"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Validate workflow template wording for safe merge tokens (mirrors crm_suite_validate_tokens). */
export function validateWorkflowMergeTokens(
  text: string,
  definitions?: CustomDefinition[],
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (/\[[^\]]*\]/.test(text)) {
    errors.push("Bracket placeholders are not allowed; use safe merge tokens.");
  }
  const stripped = text.replace(/\{\{[^{}]+\}\}/g, "");
  if (/\{\{|\}\}/.test(stripped)) {
    errors.push("Malformed, unclosed, or nested merge token.");
  }
  const re = /\{\{([^{}]+)\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const ref = match[1].trim();
    if (SAFE_BUILTINS.has(ref)) continue;
    if (ref.startsWith("custom.")) {
      const customRef = ref.slice(7);
      if (!UUID_RE.test(customRef) && !KEY_RE.test(customRef)) {
        errors.push(`Invalid custom merge token: ${ref}`);
        continue;
      }
      if (definitions) {
        const found = definitions.find(
          d => !d.archived && (d.id === customRef || d.key === customRef),
        );
        if (!found) errors.push(`Unknown or archived custom field: ${ref}`);
      }
      continue;
    }
    errors.push(`Unknown merge token: ${ref}`);
  }
  return { valid: errors.length === 0, errors };
}

/** Resolve merge tokens for a workflow message in contact/opportunity/location context. Fails closed. */
export function resolveWorkflowMessageText(
  template: string,
  ctx: BulkMergeContext & { opportunityId?: string },
): { ok: boolean; text: string; errors: string[] } {
  if (!template) return { ok: false, text: "", errors: ["Message wording is empty."] };
  const base = resolveBulkMergeText(template, ctx);
  let text = base.text;
  const errors = [...base.errors];

  // If opportunity-scoped tokens remain (or to handle opportunity context explicitly), resolve them too.
  if (ctx.opportunityId && /\{\{custom\.[^}]+\}\}/.test(text)) {
    const opp = resolveCustom(text, ctx.definitions ?? [], ctx.values ?? [], {
      location: ctx.locationId,
      contact: ctx.contactId,
      opportunity: ctx.opportunityId,
    });
    text = opp.text;
    errors.length = 0;
    errors.push(...opp.errors);
  }

  if (/\{\{|\}\}/.test(text)) {
    if (!errors.length) errors.push("Unresolved merge token remained after rendering.");
    return { ok: false, text: "", errors };
  }
  if (errors.length > 0) {
    return { ok: false, text: "", errors };
  }
  return { ok: true, text, errors: [] };
}

function localWallParts(date: Date, timezone: string) {
  const tz = timezone || "America/Chicago";
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    dow: dowMap[get("weekday")] ?? 0,
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    second: Number(get("second")),
  };
}

function wallTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timezone: string): Date {
  const desired = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = desired;
  for (let i = 0; i < 4; i++) {
    const p = localWallParts(new Date(guess), timezone);
    const actual = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = desired - actual;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/**
 * Pure mirror of PostgreSQL crm_workflow_next_window_start(p_now, p_tz, p_window).
 * Returns null if `now` is inside the window (or window is disabled).
 * Otherwise returns the next valid window start Date in UTC for the given IANA timezone.
 */
export function nextWorkflowWindowStart(
  now: Date,
  timezone: string,
  window?: WorkflowTimeWindow | null,
): Date | null {
  if (!window || !window.enabled) return null;
  const startMatch = TIME_RE.exec(window.start_time || "");
  const endMatch = TIME_RE.exec(window.end_time || "");
  if (!startMatch || !endMatch) return null;
  const startMin = Number(startMatch[1]) * 60 + Number(startMatch[2]);
  const endMin = Number(endMatch[1]) * 60 + Number(endMatch[2]);
  if (startMin >= endMin) return null;
  const days = new Set((window.days || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6));
  if (days.size === 0) return null;

  let tz = timezone || "America/Chicago";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "America/Chicago";
  }

  const local = localWallParts(now, tz);
  const nowMin = local.hour * 60 + local.minute;

  if (days.has(local.dow) && nowMin >= startMin && nowMin < endMin) {
    return null;
  }

  for (let offset = 0; offset <= 7; offset++) {
    const baseUtc = new Date(Date.UTC(local.year, local.month - 1, local.day + offset, 12, 0, 0));
    const candYear = baseUtc.getUTCFullYear();
    const candMonth = baseUtc.getUTCMonth() + 1;
    const candDay = baseUtc.getUTCDate();
    const candDow = baseUtc.getUTCDay();
    if (days.has(candDow) && (offset > 0 || nowMin < startMin)) {
      return wallTimeToUtc(candYear, candMonth, candDay, Number(startMatch[1]), Number(startMatch[2]), tz);
    }
  }
  return null;
}

export type WorkflowRunnerDeps = {
  advanceAll?: (locationId: string | null, preview: boolean) => Promise<{ locations_processed: number; pending_sms_count: number }>;
  claimPendingSms?: (locationId: string | null, limit: number, workerId: string, preview: boolean) => Promise<ClaimedWorkflowSms[]>;
  claimPendingEmail?: (locationId: string | null, limit: number, workerId: string, preview: boolean) => Promise<ClaimedWorkflowEmail[]>;
  loadCustomData?: (locationId: string, contactId: string, threadId: string, preview: boolean) => Promise<{ definitions: CustomDefinition[]; values: CustomValue[] }>;
  sendLive?: typeof explicitMessage;
  finishSms?: (args: { runId: string; ok: boolean; reason?: string; renderedBody?: string; attemptId?: string; preview: boolean }) => Promise<void>;
  finishEmail?: (args: { runId: string; ok: boolean; reason?: string; renderedSubject?: string; renderedBody?: string; attemptId?: string; preview: boolean }) => Promise<void>;
};

/** Pure mirror of crm_suite_trigger_matches for customer_replied trigger evaluation. */
export function evaluateCustomerRepliedTrigger(
  filters: {
    replied_to_workflow_id?: string | null;
    contains_phrases?: string[];
    contact_has_tags?: string[];
  } | undefined,
  inbound: {
    messageBody: string;
    repliedToWorkflowId?: string | null;
    enrolledWorkflowIds?: string[];
    contactTagNames?: string[];
  },
): boolean {
  const f = filters || {};
  const reqWf = String(f.replied_to_workflow_id || "").trim();
  if (reqWf) {
    const repliedMatch = String(inbound.repliedToWorkflowId || "").trim() === reqWf;
    const enrolledMatch = (inbound.enrolledWorkflowIds || []).some(id => String(id || "").trim() === reqWf);
    if (!repliedMatch && !enrolledMatch) {
      return false;
    }
  }
  const phrases = (f.contains_phrases || []).map(p => p.trim().toLowerCase()).filter(Boolean);
  if (phrases.length > 0) {
    const bodyLower = String(inbound.messageBody || "").toLowerCase();
    if (!phrases.some(p => bodyLower.includes(p))) {
      return false;
    }
  }
  const reqTags = (f.contact_has_tags || []).map(t => t.trim().toLowerCase()).filter(Boolean);
  if (reqTags.length > 0) {
    const activeTags = new Set((inbound.contactTagNames || []).map(t => t.trim().toLowerCase()));
    if (!reqTags.every(t => activeTags.has(t))) {
      return false;
    }
  }
  return true;
}

/** Pure mirror of Phase 2 branch evaluation (contact_tag, opportunity_found, opportunity_status). */
export function evaluatePhase2BranchStep(
  step: {
    field?: string;
    operator?: "includes_any" | "excludes_all";
    tags?: string[];
    equals?: string;
    yes?: string;
    no?: string;
    unknown?: string;
  },
  ctx: {
    contactTagNames: string[];
    lastOpportunity?: { found: boolean; status?: string | null } | null;
  },
): { branch: "yes" | "no" | "unknown"; target: string | undefined } {
  if (step.field === "contact_tag") {
    const active = new Set(ctx.contactTagNames.map(t => t.trim().toLowerCase()));
    const wanted = (step.tags || []).map(t => t.trim().toLowerCase()).filter(Boolean);
    const hasAny = wanted.some(t => active.has(t));
    const matched = step.operator === "excludes_all" ? !hasAny : hasAny;
    return matched ? { branch: "yes", target: step.yes } : { branch: "no", target: step.no };
  }
  if (step.field === "opportunity_found") {
    const found = Boolean(ctx.lastOpportunity?.found);
    const expected = String(step.equals ?? "true").toLowerCase() === "true";
    return found === expected ? { branch: "yes", target: step.yes } : { branch: "no", target: step.no };
  }
  if (step.field === "opportunity_status") {
    const actual = String(ctx.lastOpportunity?.status || "").toLowerCase();
    const expected = String(step.equals || "").toLowerCase();
    return actual === expected ? { branch: "yes", target: step.yes } : { branch: "no", target: step.no };
  }
  return { branch: "unknown", target: step.unknown };
}

async function serviceClient() {
  return (await import("../supabase/serviceClient")).createServiceClient();
}

async function defaultAdvanceAll(locationId: string | null, preview: boolean) {
  if (preview) {
    const data = await localSQL(
      `SELECT crm_suite_advance_all(${locationId ? `'${assertUUID(locationId)}'::uuid` : "NULL"});`,
    );
    const res = (data || {}) as { locations_processed?: number; pending_sms_count?: number };
    return {
      locations_processed: Number(res.locations_processed || 0),
      pending_sms_count: Number(res.pending_sms_count || 0),
    };
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_suite_advance_all", { p_location: locationId });
  if (error) {
    if (["PGRST202", "42883"].includes(error.code || "")) {
      return { locations_processed: 0, pending_sms_count: 0 };
    }
    throw new Error(error.message);
  }
  const res = (data || {}) as { locations_processed?: number; pending_sms_count?: number };
  return {
    locations_processed: Number(res.locations_processed || 0),
    pending_sms_count: Number(res.pending_sms_count || 0),
  };
}

async function defaultClaimPendingSms(
  locationId: string | null,
  limit: number,
  workerId: string,
  preview: boolean,
): Promise<ClaimedWorkflowSms[]> {
  if (preview) {
    const data = await localSQL(
      `SELECT crm_workflow_claim_pending_sms(${locationId ? `'${assertUUID(locationId)}'::uuid` : "NULL"}, ${limit}, ${literal(workerId)}#>>'{}');`,
    );
    return Array.isArray(data) ? (data as ClaimedWorkflowSms[]) : [];
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_workflow_claim_pending_sms", {
    p_location: locationId,
    p_limit: limit,
    p_worker_id: workerId,
  });
  if (error) {
    if (["PGRST202", "42883"].includes(error.code || "")) return [];
    throw new Error(error.message);
  }
  return Array.isArray(data) ? (data as ClaimedWorkflowSms[]) : [];
}

async function defaultLoadCustomData(
  locationId: string,
  contactId: string,
  threadId: string,
  preview: boolean,
): Promise<{ definitions: CustomDefinition[]; values: CustomValue[] }> {
  if (preview) {
    const raw = await localSQL(
      `SELECT jsonb_build_object(
        'definitions', COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'version',version)) FROM crm_custom_catalog WHERE location_id='${assertUUID(locationId)}'::uuid AND kind='definition'), '[]'::jsonb),
        'values', COALESCE((SELECT jsonb_agg(to_jsonb(v)-'location_id') FROM crm_custom_values v WHERE v.location_id='${assertUUID(locationId)}'::uuid AND v.subject_id IN (${literal(locationId)}#>>'{}', ${literal(contactId)}#>>'{}', ${literal(threadId)}#>>'{}')), '[]'::jsonb)
      );`,
    );
    const obj = (raw || {}) as { definitions?: CustomDefinition[]; values?: CustomValue[] };
    return { definitions: obj.definitions || [], values: obj.values || [] };
  }
  const db = await serviceClient();
  const [defsRes, valsRes] = await Promise.all([
    db.from("crm_custom_catalog").select("id, version, data").eq("location_id", locationId).eq("kind", "definition"),
    db
      .from("crm_custom_values")
      .select("definition_id, subject_id, value, version")
      .eq("location_id", locationId)
      .in("subject_id", [locationId, contactId, threadId]),
  ]);
  const definitions: CustomDefinition[] = (defsRes.data || []).map(row => ({
    ...(row.data as Record<string, unknown>),
    id: row.id as string,
    version: row.version as number,
  })) as CustomDefinition[];
  const values: CustomValue[] = (valsRes.data || []) as CustomValue[];
  return { definitions, values };
}

async function defaultFinishSms(args: {
  runId: string;
  ok: boolean;
  reason?: string;
  renderedBody?: string;
  attemptId?: string;
  preview: boolean;
}) {
  if (args.preview) {
    await localSQL(
      `SELECT crm_workflow_finish_sms(
        '${assertUUID(args.runId)}'::uuid,
        ${args.ok ? "true" : "false"},
        ${args.reason ? `${literal(args.reason)}#>>'{}'` : "NULL"},
        ${args.renderedBody ? `${literal(args.renderedBody)}#>>'{}'` : "NULL"},
        ${args.attemptId ? `'${assertUUID(args.attemptId)}'::uuid` : "NULL"}
      );`,
    );
    return;
  }
  const db = await serviceClient();
  const { error } = await db.rpc("crm_workflow_finish_sms", {
    p_run_id: args.runId,
    p_ok: args.ok,
    p_reason: args.reason || null,
    p_rendered_body: args.renderedBody || null,
    p_attempt_id: args.attemptId || null,
  });
  if (error) throw new Error(error.message);
}

async function defaultClaimPendingEmail(
  locationId: string | null,
  limit: number,
  workerId: string,
  preview: boolean,
): Promise<ClaimedWorkflowEmail[]> {
  if (preview) {
    try {
      const data = await localSQL(
        `SELECT crm_workflow_claim_pending_email(${locationId ? `'${assertUUID(locationId)}'::uuid` : "NULL"}, ${limit}, ${literal(workerId)}#>>'{}');`,
      );
      return Array.isArray(data) ? (data as ClaimedWorkflowEmail[]) : [];
    } catch {
      return [];
    }
  }
  const db = await serviceClient();
  const { data, error } = await db.rpc("crm_workflow_claim_pending_email", {
    p_location: locationId,
    p_limit: limit,
    p_worker_id: workerId,
  });
  if (error) {
    if (["PGRST202", "42883"].includes(error.code || "")) return [];
    throw new Error(error.message);
  }
  return Array.isArray(data) ? (data as ClaimedWorkflowEmail[]) : [];
}

async function defaultFinishEmail(args: {
  runId: string;
  ok: boolean;
  reason?: string;
  renderedSubject?: string;
  renderedBody?: string;
  attemptId?: string;
  preview: boolean;
}) {
  if (args.preview) {
    await localSQL(
      `SELECT crm_workflow_finish_email(
        '${assertUUID(args.runId)}'::uuid,
        ${args.ok ? "true" : "false"},
        ${args.reason ? `${literal(args.reason)}#>>'{}'` : "NULL"},
        ${args.renderedSubject ? `${literal(args.renderedSubject)}#>>'{}'` : "NULL"},
        ${args.renderedBody ? `${literal(args.renderedBody)}#>>'{}'` : "NULL"},
        ${args.attemptId ? `'${assertUUID(args.attemptId)}'::uuid` : "NULL"}
      );`,
    );
    return;
  }
  const db = await serviceClient();
  const { error } = await db.rpc("crm_workflow_finish_email", {
    p_run_id: args.runId,
    p_ok: args.ok,
    p_reason: args.reason || null,
    p_rendered_subject: args.renderedSubject || null,
    p_rendered_body: args.renderedBody || null,
    p_attempt_id: args.attemptId || null,
  });
  if (error) throw new Error(error.message);
}

/** Advance due workflow runs across all active locations (or one location) and dispatch pending SMS & Email steps. */
export async function advanceWorkflowsAcrossLocations(
  opts: AdvanceWorkflowsOptions = {},
  deps: WorkflowRunnerDeps = {},
): Promise<AdvanceWorkflowsSummary> {
  const preview = Boolean(opts.preview);
  const locationId = opts.locationId ? assertUUID(opts.locationId) : null;
  const limit = Math.max(1, Math.min(50, opts.limit ?? 20));
  const workerId = opts.workerId || `wf-worker:${randomUUID().slice(0, 8)}`;
  const origin = opts.origin || process.env.NEXT_PUBLIC_APP_URL || "https://ih.fittcoaching.ai";

  const advanceAll = deps.advanceAll || defaultAdvanceAll;
  const claimPendingSms = deps.claimPendingSms || defaultClaimPendingSms;
  const claimPendingEmail =
    deps.claimPendingEmail || (deps.claimPendingSms ? async () => [] : defaultClaimPendingEmail);
  const loadCustomData = deps.loadCustomData || defaultLoadCustomData;
  const sendLive = deps.sendLive || explicitMessage;
  const finishSms = deps.finishSms || defaultFinishSms;
  const finishEmail = deps.finishEmail || defaultFinishEmail;

  const advanced = await advanceAll(locationId, preview);
  const claimed = await claimPendingSms(locationId, limit, workerId, preview);
  const claimedEmails = await claimPendingEmail(locationId, limit, workerId, preview);

  const summary: AdvanceWorkflowsSummary = {
    locations_processed: advanced.locations_processed,
    pending_sms_claimed: claimed.length,
    pending_email_claimed: claimedEmails.length,
    sent: 0,
    failed: 0,
  };

  for (const item of claimed) {
    try {
      const custom = await loadCustomData(item.location_id, item.contact_id, item.thread_id, preview);
      const rendered = resolveWorkflowMessageText(item.text, {
        contactName: item.contact_name,
        locationName: item.location_name,
        locationId: item.location_id,
        contactId: item.contact_id,
        opportunityId: item.thread_id,
        definitions: custom.definitions,
        values: custom.values,
      });

      if (!rendered.ok) {
        summary.failed += 1;
        await finishSms({
          runId: item.run_id,
          ok: false,
          reason: `Unresolved merge token: ${rendered.errors[0] || "missing required value"}`,
          preview,
        });
        continue;
      }

      if (preview) {
        summary.sent += 1;
        await finishSms({
          runId: item.run_id,
          ok: true,
          reason: "Simulated workflow SMS dispatched",
          renderedBody: rendered.text,
          attemptId: item.attempt_key,
          preview: true,
        });
        continue;
      }

      if (!item.actor_id) {
        summary.failed += 1;
        await finishSms({
          runId: item.run_id,
          ok: false,
          reason: "No authorized location staff actor found for workflow SMS dispatch",
          preview,
        });
        continue;
      }

      const workerCtx: CRMContext = {
        preview: false,
        userId: item.actor_id,
        role: "owner",
        tenantId: item.tenant_id,
        locations: [{ id: item.location_id, name: item.location_name }],
      };
      const syntheticRequest = new Request(`${origin}/api/crm/workflows/advance`, {
        method: "POST",
        headers: { origin },
      });
      const result = await sendLive(
        workerCtx,
        item.location_id,
        "sms",
        {
          confirm_send: true,
          key: item.attempt_key,
          thread_id: item.thread_id,
          thread_revision: item.thread_revision,
          text: rendered.text,
          workflow_id: item.workflow_id,
          workflow_run_id: item.run_id,
        },
        syntheticRequest,
      );

      if (result.status === "failed") {
        summary.failed += 1;
        await finishSms({
          runId: item.run_id,
          ok: false,
          reason: "SMS provider rejected workflow message",
          renderedBody: rendered.text,
          attemptId: item.attempt_key,
          preview,
        });
      } else {
        summary.sent += 1;
        await finishSms({
          runId: item.run_id,
          ok: true,
          reason: `Workflow SMS ${result.status}`,
          renderedBody: rendered.text,
          attemptId: item.attempt_key,
          preview,
        });
      }
    } catch (error) {
      summary.failed += 1;
      const reason = error instanceof Error ? error.message.slice(0, 240) : "Workflow SMS dispatch failed";
      await finishSms({
        runId: item.run_id,
        ok: false,
        reason,
        preview,
      }).catch(() => undefined);
    }
  }

  // Dispatch claimed workflow email steps via location's connected Google Workspace / Gmail OAuth service.
  for (const item of claimedEmails) {
    try {
      const custom = await loadCustomData(item.location_id, item.contact_id, item.thread_id, preview);
      const mergeCtx = {
        contactName: item.contact_name,
        locationName: item.location_name,
        locationId: item.location_id,
        contactId: item.contact_id,
        opportunityId: item.thread_id,
        definitions: custom.definitions,
        values: custom.values,
      };
      const renderedSubject = resolveWorkflowMessageText(item.subject, mergeCtx);
      const renderedBody = resolveWorkflowMessageText(item.text, mergeCtx);

      if (!renderedSubject.ok || !renderedBody.ok) {
        summary.failed += 1;
        const firstErr = renderedSubject.errors[0] || renderedBody.errors[0] || "missing required value";
        await finishEmail({
          runId: item.run_id,
          ok: false,
          reason: `Unresolved merge token: ${firstErr}`,
          preview,
        });
        continue;
      }

      if (preview) {
        summary.sent += 1;
        await finishEmail({
          runId: item.run_id,
          ok: true,
          reason: "Simulated workflow email dispatched",
          renderedSubject: renderedSubject.text,
          renderedBody: renderedBody.text,
          attemptId: item.attempt_key,
          preview: true,
        });
        continue;
      }

      if (!item.actor_id) {
        summary.failed += 1;
        await finishEmail({
          runId: item.run_id,
          ok: false,
          reason: "No authorized location staff actor found for workflow email dispatch",
          preview,
        });
        continue;
      }

      const workerCtx: CRMContext = {
        preview: false,
        userId: item.actor_id,
        role: "owner",
        tenantId: item.tenant_id,
        locations: [{ id: item.location_id, name: item.location_name }],
      };
      const syntheticRequest = new Request(`${origin}/api/crm/workflows/advance`, {
        method: "POST",
        headers: { origin },
      });
      const result = await sendLive(
        workerCtx,
        item.location_id,
        "email",
        {
          confirm_send: true,
          key: item.attempt_key,
          thread_id: item.thread_id,
          thread_revision: item.thread_revision,
          subject: renderedSubject.text,
          text: renderedBody.text,
          workflow_id: item.workflow_id,
          workflow_run_id: item.run_id,
        },
        syntheticRequest,
      );

      if (result.status === "failed") {
        summary.failed += 1;
        await finishEmail({
          runId: item.run_id,
          ok: false,
          reason: "Gmail provider rejected workflow email",
          renderedSubject: renderedSubject.text,
          renderedBody: renderedBody.text,
          attemptId: item.attempt_key,
          preview,
        });
      } else {
        summary.sent += 1;
        await finishEmail({
          runId: item.run_id,
          ok: true,
          reason: `Workflow email ${result.status}`,
          renderedSubject: renderedSubject.text,
          renderedBody: renderedBody.text,
          attemptId: item.attempt_key,
          preview,
        });
      }
    } catch (error) {
      summary.failed += 1;
      const reason = error instanceof Error ? error.message.slice(0, 240) : "Workflow email dispatch failed";
      await finishEmail({
        runId: item.run_id,
        ok: false,
        reason,
        preview,
      }).catch(() => undefined);
    }
  }

  return summary;
}
