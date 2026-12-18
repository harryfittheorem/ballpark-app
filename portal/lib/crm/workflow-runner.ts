import { randomUUID } from "node:crypto";
import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";
import { applyUtmParameters, htmlToPlainText, parseEmailList } from "./workflow-email";
import { explicitMessage } from "./messaging";
import { resolveCustom, type CustomDefinition, type CustomScalar, type CustomValue } from "./custom-data";
import { resolveBulkMergeText, type BulkMergeContext } from "./bulk-messaging-types";
import type { WorkflowSmsAttachment } from "./suite-types";
import { extractMediaUrls } from "./sms-attachments";
import {
  computeWaitResumeAt,
  nextWorkflowWindowStart,
  validateAdvanceWindow,
  validateWaitStep,
} from "./wait-window";
import {
  classifyReplyIntent,
  replyKeywordsMatch,
} from "./reply-match";

export { computeWaitResumeAt, nextWorkflowWindowStart, validateAdvanceWindow, validateWaitStep };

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
  attachments?: WorkflowSmsAttachment[];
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
  body_html?: string | null;
  from_name?: string | null;
  cc?: string | null;
  bcc?: string | null;
  preheader?: string | null;
  utm_tracking?: boolean;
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

function parseTokenRef(rawInner: string): { ref: string; fallback?: string } {
  const pipeIdx = rawInner.indexOf("|");
  if (pipeIdx < 0) return { ref: rawInner.trim() };
  return {
    ref: rawInner.slice(0, pipeIdx).trim(),
    fallback: rawInner.slice(pipeIdx + 1).trim(),
  };
}

function tokenDisplayLabel(ref: string, definitions?: CustomDefinition[]): string {
  if (ref.startsWith("custom.")) {
    const customRef = ref.slice(7);
    const def = (definitions ?? []).find(d => d.id === customRef || d.key === customRef);
    if (def?.label) return def.label;
  }
  return ref;
}

function formatMergeWarnings(warnings: string[]): string {
  if (!warnings.length) return "";
  const unique = [...new Set(warnings)];
  return `Warning: unset merge token(s): ${unique.join(", ")}`;
}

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
    const { ref } = parseTokenRef(match[1]);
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

/**
 * Resolve merge tokens for a workflow message in contact/opportunity/location context.
 * Supports optional inline fallback values via `{{token|default value}}`.
 * Unset, empty, or unknown merge tokens substitute their fallback (or empty string)
 * and emit a run warning instead of blocking workflow SMS/email delivery.
 */
export function resolveWorkflowMessageText(
  template: string,
  ctx: BulkMergeContext & { opportunityId?: string; threadId?: string },
): { ok: boolean; text: string; errors: string[]; warnings: string[] } {
  if (!template) return { ok: false, text: "", errors: ["Message wording is empty."], warnings: [] };
  const warnings: string[] = [];

  const replaced = template.replace(/\{\{([^{}]+)\}\}/g, (_full, rawInner: string) => {
    const { ref, fallback } = parseTokenRef(rawInner);
    if (ref.startsWith("custom.")) {
      const custom = resolveWorkflowCustomToken(ref, ctx);
      const label = custom.label;
      if (!custom.known || custom.text === "") {
        if (fallback) {
          warnings.push(`${label} (used fallback)`);
          return fallback;
        }
        warnings.push(`${label} (blanked)`);
        return "";
      }
      return custom.text;
    }
    const bareToken = `{{${ref}}}`;
    let resolved = resolveBulkMergeText(bareToken, ctx);

    if (
      (resolved.errors.length > 0 || /\{\{|\}\}/.test(resolved.text)) &&
      ctx.opportunityId &&
      ref.startsWith("custom.")
    ) {
      resolved = resolveCustom(bareToken, ctx.definitions ?? [], ctx.values ?? [], {
        location: ctx.locationId,
        contact: ctx.contactId,
        opportunity: ctx.opportunityId,
      });
    }

    if (resolved.errors.length === 0 && !/\{\{|\}\}/.test(resolved.text) && resolved.text !== "") {
      return resolved.text;
    }

    const label = tokenDisplayLabel(ref, ctx.definitions);
    if (fallback) {
      warnings.push(`${label} (used fallback)`);
      return fallback;
    }
    warnings.push(`${label} (blanked)`);
    return "";
  });

  // Strip any stray/empty {{}} braces and normalize extra horizontal spacing while preserving newlines.
  const text = replaced.replace(/\{\{[^{}]*\}\}/g, "").replace(/[ \t]{2,}/g, " ").trim();
  if (!text) return { ok: false, text: "", errors: ["Message wording is empty."], warnings };
  return { ok: true, text, errors: [], warnings };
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
    positive_keywords?: string[];
    negative_keywords?: string[];
    reply_intent?: "any" | "positive" | "negative" | null;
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
  if (!replyKeywordsMatch(inbound.messageBody, {
    phrases: f.contains_phrases || [],
    positive: f.positive_keywords || [],
    negative: f.negative_keywords || [],
  })) {
    return false;
  }
  const wanted = f.reply_intent === "positive" || f.reply_intent === "negative" ? f.reply_intent : "any";
  if (wanted !== "any") {
    const intent = classifyReplyIntent(inbound.messageBody, f.positive_keywords || [], f.negative_keywords || []);
    if (intent !== wanted) return false;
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

export function subjectAliasesForMerge(ctx: {
  locationId?: string;
  contactId?: string;
  threadId?: string;
  opportunityId?: string;
}): Set<string> {
  const ids = new Set<string>();
  const add = (value?: string | null) => {
    const trimmed = String(value || "").trim();
    if (!trimmed) return;
    ids.add(trimmed);
    const colon = trimmed.indexOf(":");
    if (colon > 0) ids.add(trimmed.slice(colon + 1));
  };
  add(ctx.locationId);
  add(ctx.contactId);
  add(ctx.threadId);
  add(ctx.opportunityId);
  if (ctx.threadId && !ctx.threadId.includes(":")) ids.add(`thread:${ctx.threadId}`);
  if (ctx.contactId?.startsWith("family:")) ids.add(`family:${ctx.contactId.slice(7)}`);
  return ids;
}

function formatCustomMergeValue(def: CustomDefinition, value: CustomScalar): string {
  if (value === "" || (Array.isArray(value) && value.length === 0)) return "";
  if (def.type === "single_select" || def.type === "multi_select") {
    const ids = Array.isArray(value) ? value : [String(value)];
    return ids.map(id => def.options.find(option => option.id === id)?.label || "").filter(Boolean).join(", ");
  }
  return String(value);
}

function resolveWorkflowCustomToken(
  ref: string,
  ctx: BulkMergeContext & { opportunityId?: string; threadId?: string },
): { label: string; text: string; known: boolean } {
  const customRef = ref.slice(7);
  const definitions = ctx.definitions || [];
  const def = definitions.find(item => !item.archived && (item.id === customRef || item.key === customRef));
  if (!def) return { label: ref, text: "", known: false };
  const aliases = subjectAliasesForMerge(ctx);
  const row = (ctx.values || []).find(value =>
    value.definition_id === def.id && (aliases.size === 0 || aliases.has(value.subject_id)),
  ) || (ctx.values || []).find(value => value.definition_id === def.id);
  return {
    label: def.label || ref,
    text: row ? formatCustomMergeValue(def, row.value) : "",
    known: true,
  };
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

async function mergeSubjectIds(locationId: string, contactId: string, threadId: string, preview: boolean): Promise<string[]> {
  const ids = subjectAliasesForMerge({ locationId, contactId, threadId, opportunityId: threadId });
  try {
    if (preview) {
      const raw = await localSQL(
        `SELECT jsonb_build_object(
          'family_id', (SELECT family_id::text FROM crm_threads WHERE id='${assertUUID(threadId)}'::uuid AND location_id='${assertUUID(locationId)}'::uuid),
          'opportunities', COALESCE((SELECT jsonb_agg(id::text) FROM crm_sales_opportunities WHERE location_id='${assertUUID(locationId)}'::uuid AND (thread_id='${assertUUID(threadId)}'::uuid OR contact_id=${literal(contactId)}#>>'{}')), '[]'::jsonb)
        );`,
      );
      const extra = (raw || {}) as { family_id?: string | null; opportunities?: string[] };
      if (extra.family_id) {
        ids.add(extra.family_id);
        ids.add(`family:${extra.family_id}`);
      }
      for (const id of extra.opportunities || []) ids.add(id);
    } else {
      const db = await serviceClient();
      const [threadRes, oppRes] = await Promise.all([
        db.from("crm_threads").select("family_id").eq("id", threadId).eq("location_id", locationId).maybeSingle(),
        db.from("crm_sales_opportunities").select("id").eq("location_id", locationId).or(`thread_id.eq.${threadId},contact_id.eq.${contactId}`),
      ]);
      const familyId = threadRes.data?.family_id ? String(threadRes.data.family_id) : "";
      if (familyId) {
        ids.add(familyId);
        ids.add(`family:${familyId}`);
      }
      for (const row of oppRes.data || []) ids.add(String(row.id));
    }
  } catch {
    // Subject aliases still include the contact, thread, and location ids.
  }
  return [...ids].filter(Boolean);
}

async function defaultLoadCustomData(
  locationId: string,
  contactId: string,
  threadId: string,
  preview: boolean,
): Promise<{ definitions: CustomDefinition[]; values: CustomValue[] }> {
  const subjects = await mergeSubjectIds(locationId, contactId, threadId, preview);
  if (preview) {
    const subjectList = subjects.map(id => `${literal(id)}#>>'{}'`).join(", ");
    const raw = await localSQL(
      `SELECT jsonb_build_object(
        'definitions', COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'version',version)) FROM crm_custom_catalog WHERE location_id='${assertUUID(locationId)}'::uuid AND kind='definition'), '[]'::jsonb),
        'values', COALESCE((SELECT jsonb_agg(to_jsonb(v)-'location_id') FROM crm_custom_values v WHERE v.location_id='${assertUUID(locationId)}'::uuid AND v.subject_id IN (${subjectList})), '[]'::jsonb)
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
      .in("subject_id", subjects),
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
        threadId: item.thread_id,
        opportunityId: item.thread_id,
        definitions: custom.definitions,
        values: custom.values,
      });

      if (!rendered.ok) {
        summary.failed += 1;
        await finishSms({
          runId: item.run_id,
          ok: false,
          reason: rendered.errors[0] || "Message wording is empty.",
          preview,
        });
        continue;
      }

      const smsWarningNote = formatMergeWarnings(rendered.warnings);
      if (smsWarningNote) {
        console.warn(`[workflow-runner] SMS run=${item.run_id} ${smsWarningNote}`);
      }

      if (preview) {
        summary.sent += 1;
        await finishSms({
          runId: item.run_id,
          ok: true,
          reason: smsWarningNote
            ? `Simulated workflow SMS dispatched · ${smsWarningNote}`
            : "Simulated workflow SMS dispatched",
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
      const mediaUrls = extractMediaUrls(item.attachments);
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
          ...(mediaUrls.length > 0 ? { media_urls: mediaUrls } : {}),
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
          reason: smsWarningNote
            ? `Workflow SMS ${result.status} · ${smsWarningNote}`
            : `Workflow SMS ${result.status}`,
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
      const renderedHtmlRes = item.body_html
        ? resolveWorkflowMessageText(item.body_html, mergeCtx)
        : null;
      const renderedFromName = item.from_name
        ? resolveWorkflowMessageText(item.from_name, mergeCtx)
        : null;
      const renderedPreheader = item.preheader
        ? resolveWorkflowMessageText(item.preheader, mergeCtx)
        : null;

      let finalHtml = renderedHtmlRes?.ok ? renderedHtmlRes.text : "";
      if (finalHtml && item.utm_tracking) {
        finalHtml = applyUtmParameters(finalHtml, {
          source: "clubhouse_workflow",
          medium: "email",
          campaign: item.workflow_name || "workflow_email",
        });
      }
      const finalPlain = (renderedBody.ok ? renderedBody.text : "") || htmlToPlainText(finalHtml);
      const finalSubject = (renderedSubject.ok ? renderedSubject.text : "") || "Message";

      if (!finalPlain && !finalHtml) {
        summary.failed += 1;
        await finishEmail({
          runId: item.run_id,
          ok: false,
          reason: "Message wording is empty.",
          preview,
        });
        continue;
      }

      const emailWarningNote = formatMergeWarnings([
        ...renderedSubject.warnings,
        ...renderedBody.warnings,
        ...(renderedHtmlRes?.warnings ?? []),
        ...(renderedFromName?.warnings ?? []),
        ...(renderedPreheader?.warnings ?? []),
      ]);
      if (emailWarningNote) {
        console.warn(`[workflow-runner] Email run=${item.run_id} ${emailWarningNote}`);
      }

      if (preview) {
        summary.sent += 1;
        await finishEmail({
          runId: item.run_id,
          ok: true,
          reason: emailWarningNote
            ? `Simulated workflow email dispatched · ${emailWarningNote}`
            : "Simulated workflow email dispatched",
          renderedSubject: finalSubject,
          renderedBody: finalPlain,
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
      const ccParsed = parseEmailList(item.cc || "");
      const bccParsed = parseEmailList(item.bcc || "");
      const result = await sendLive(
        workerCtx,
        item.location_id,
        "email",
        {
          confirm_send: true,
          key: item.attempt_key,
          thread_id: item.thread_id,
          thread_revision: item.thread_revision,
          subject: finalSubject,
          text: finalPlain,
          ...(finalHtml ? { body_html: finalHtml } : {}),
          ...(renderedFromName?.ok && renderedFromName.text ? { from_name: renderedFromName.text } : {}),
          ...(renderedPreheader?.ok && renderedPreheader.text ? { preheader: renderedPreheader.text } : {}),
          ...(ccParsed.valid.length ? { cc: ccParsed.valid } : {}),
          ...(bccParsed.valid.length ? { bcc: bccParsed.valid } : {}),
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
          renderedSubject: finalSubject,
          renderedBody: finalPlain,
          attemptId: item.attempt_key,
          preview,
        });
      } else {
        summary.sent += 1;
        await finishEmail({
          runId: item.run_id,
          ok: true,
          reason: emailWarningNote
            ? `Workflow email ${result.status} · ${emailWarningNote}`
            : `Workflow email ${result.status}`,
          renderedSubject: finalSubject,
          renderedBody: finalPlain,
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
