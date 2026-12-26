import { ownerRoute } from '@/lib/owner/scope';
import { randomUUID } from "node:crypto";
import { crmContext } from "@/lib/crm/context";
import { applicationOrigin, connectionCredential } from "@/lib/crm/connections";
import type { ConnectionInfo } from "@/lib/crm/connection-types";
import type { CustomDefinition, CustomValue } from "@/lib/crm/custom-data";
import { assertUUID, literal, localSQL } from "@/lib/crm/local";
import {
  extractMediaUrls,
  normalizePhoneWithCountryCode,
  validateSmsAttachments,
} from "@/lib/crm/sms-attachments";
import type { WorkflowSmsAttachment } from "@/lib/crm/suite-types";
import {
  formatMergeWarnings,
  resolveWorkflowSmsWithGuard,
} from "@/lib/crm/workflow-merge";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import { consumeActionLimit, rateLimitResponse } from "@/lib/actionGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ThreadRow = {
  id: string;
  phone: string;
  family_id: string | null;
  data: Record<string, unknown> | null;
  created_at?: string | null;
};

type MatchedContact = {
  threadId: string;
  contactId: string;
  contactName: string;
  phone: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function phoneDigits(value: string | null | undefined): string {
  return String(value || "").replace(/\D/g, "");
}

function phonesMatch(candidate: string | null | undefined, targetE164: string): boolean {
  const raw = String(candidate || "").trim();
  if (!raw || raw.startsWith("email:")) return false;
  if (raw === targetE164) return true;
  const candDigits = phoneDigits(raw);
  const targetDigits = phoneDigits(targetE164);
  if (!candDigits || !targetDigits) return false;
  if (candDigits === targetDigits) return true;
  // US/Canada 10-digit vs 11-digit with leading 1
  if (targetDigits.length === 11 && targetDigits.startsWith("1") && candDigits.length === 10) {
    return candDigits === targetDigits.slice(1);
  }
  if (candDigits.length === 11 && candDigits.startsWith("1") && targetDigits.length === 10) {
    return targetDigits === candDigits.slice(1);
  }
  return false;
}

function latestThreadActivityMs(row: ThreadRow): number {
  let maxMs = row.created_at ? Date.parse(row.created_at) || 0 : 0;
  const data = row.data || {};
  const events = Array.isArray(data.events) ? data.events : [];
  for (const ev of events) {
    if (ev && typeof ev === "object") {
      const rec = ev as Record<string, unknown>;
      const ts =
        (typeof rec.at === "string" && Date.parse(rec.at)) ||
        (typeof rec.created_at === "string" && Date.parse(rec.created_at)) ||
        (typeof rec.ts === "string" && Date.parse(rec.ts)) ||
        0;
      if (ts > maxMs) maxMs = ts;
    }
  }
  const updated =
    (typeof data.updated_at === "string" && Date.parse(data.updated_at)) ||
    (typeof data.last_activity_at === "string" && Date.parse(data.last_activity_at)) ||
    0;
  if (updated > maxMs) maxMs = updated;
  return maxMs;
}

function threadRevision(row: ThreadRow): number {
  const rev = row.data?.revision;
  return typeof rev === "number" && Number.isFinite(rev) ? rev : 0;
}

function extractThreadContactName(row: ThreadRow): string {
  const data = row.data || {};
  for (const key of ["parent", "adult", "contact_name", "name", "athlete"]) {
    const val = data[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return "";
}

function selectDeterministicContact(rows: ThreadRow[], targetE164: string): MatchedContact | null {
  const matching = rows.filter(r => phonesMatch(r.phone, targetE164));
  if (!matching.length) return null;

  matching.sort((a, b) => {
    const timeDiff = latestThreadActivityMs(b) - latestThreadActivityMs(a);
    if (timeDiff !== 0) return timeDiff;
    const revDiff = threadRevision(b) - threadRevision(a);
    if (revDiff !== 0) return revDiff;
    const createdDiff = (Date.parse(b.created_at || "") || 0) - (Date.parse(a.created_at || "") || 0);
    if (createdDiff !== 0) return createdDiff;
    const exactA = a.phone === targetE164 ? 1 : 0;
    const exactB = b.phone === targetE164 ? 1 : 0;
    if (exactB !== exactA) return exactB - exactA;
    return b.id.localeCompare(a.id);
  });

  const best = matching[0];
  return {
    threadId: best.id,
    contactId: best.family_id ? `family:${best.family_id}` : `thread:${best.id}`,
    contactName: extractThreadContactName(best),
    phone: best.phone,
  };
}

async function loadTestSmsContext(
  locationId: string,
  targetE164: string,
  preview: boolean,
): Promise<{
  matchedContact: MatchedContact | null;
  definitions: CustomDefinition[];
  values: CustomValue[];
}> {
  if (preview) {
    const loc = assertUUID(locationId);
    const threadsRaw = await localSQL(
      `SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id,
        'phone', phone,
        'family_id', family_id,
        'data', data,
        'created_at', created_at
      )), '[]'::jsonb) FROM crm_threads WHERE location_id='${loc}'::uuid;`,
    );
    const threads = Array.isArray(threadsRaw) ? (threadsRaw as ThreadRow[]) : [];
    const matchedContact = selectDeterministicContact(threads, targetE164);

    const subjectIds = [locationId];
    if (matchedContact) {
      subjectIds.push(matchedContact.contactId, matchedContact.threadId);
    }
    const subjectsSql = subjectIds.map(s => `${literal(s)}#>>'{}'`).join(", ");
    const customRaw = await localSQL(
      `SELECT jsonb_build_object(
        'definitions', COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'version',version)) FROM crm_custom_catalog WHERE location_id='${loc}'::uuid AND kind='definition'), '[]'::jsonb),
        'values', COALESCE((SELECT jsonb_agg(to_jsonb(v)-'location_id') FROM crm_custom_values v WHERE v.location_id='${loc}'::uuid AND v.subject_id IN (${subjectsSql})), '[]'::jsonb)
      );`,
    );
    const customObj = (customRaw || {}) as {
      definitions?: CustomDefinition[];
      values?: CustomValue[];
    };
    return {
      matchedContact,
      definitions: customObj.definitions || [],
      values: customObj.values || [],
    };
  }

  const service = createServiceClient();
  const digits = phoneDigits(targetE164);
  const last10 = digits.length >= 10 ? digits.slice(-10) : digits;

  // Query threads in this location that match either exact E.164 or the last 10 digits.
  let threadsQuery = service
    .from("crm_threads")
    .select("id, phone, family_id, data, created_at")
    .eq("location_id", locationId);
  if (last10) {
    threadsQuery = threadsQuery.or(`phone.eq.${targetE164},phone.ilike.%${last10}%`);
  } else {
    threadsQuery = threadsQuery.eq("phone", targetE164);
  }

  const [threadsRes, defsRes] = await Promise.all([
    threadsQuery.limit(50),
    service
      .from("crm_custom_catalog")
      .select("id, version, data")
      .eq("location_id", locationId)
      .eq("kind", "definition"),
  ]);

  const threads = ((threadsRes.data || []) as ThreadRow[]);
  const matchedContact = selectDeterministicContact(threads, targetE164);

  const subjectIds = [locationId];
  if (matchedContact) {
    subjectIds.push(matchedContact.contactId, matchedContact.threadId);
  }

  const valsRes = await service
    .from("crm_custom_values")
    .select("definition_id, subject_id, value, version")
    .eq("location_id", locationId)
    .in("subject_id", subjectIds);

  const definitions: CustomDefinition[] = (defsRes.data || []).map(row => ({
    ...(row.data as Record<string, unknown>),
    id: row.id as string,
    version: row.version as number,
  })) as CustomDefinition[];
  const values: CustomValue[] = (valsRes.data || []) as CustomValue[];

  return { matchedContact, definitions, values };
}

async function recordTestSmsExecutionLog(args: {
  preview: boolean;
  tenantId: string;
  locationId: string;
  workflowId: string;
  stepId: string | null;
  stepLabel: string;
  actorId: string;
  recipientPhone: string;
  matchedContact: MatchedContact | null;
  contactFallback: boolean;
  renderedText: string;
  deliveryStatus: "sent" | "simulated" | "failed" | "blocked";
  providerSid?: string;
  resultText: string;
  warnings: string[];
  errors?: string[];
  mediaCount: number;
  timestampIso: string;
}): Promise<void> {
  const externalKey = `test-sms:${args.workflowId}:${randomUUID()}`;
  const contactDisplayName = args.matchedContact?.contactName
    ? args.matchedContact.contactName
    : args.contactFallback
      ? 'Test recipient (fallback: "there")'
      : `Test recipient (${args.recipientPhone})`;

  const ok = args.deliveryStatus === "sent" || args.deliveryStatus === "simulated";
  const recordData = {
    workflow_id: args.workflowId,
    // Keep thread_id empty so test SMS logs NEVER collide with real contact re-entry checks or Enrollment History.
    thread_id: "",
    is_test_sms: true,
    is_test_run: true,
    enrollment_source: "test_sms",
    enrollment_reason: "Test SMS send",
    trigger_label: "Test SMS",
    status: ok ? "completed" : "failed",
    contact_name: contactDisplayName,
    contact_phone: args.recipientPhone,
    entered_at: args.timestampIso,
    history: [
      {
        step: args.stepId || "test_sms",
        type: "test_sms",
        label: args.stepLabel || "Send Test SMS",
        status: ok ? "executed" : "failed",
        at: args.timestampIso,
        result: args.resultText,
        rendered_body: args.renderedText || undefined,
        attempt_id: args.providerSid || undefined,
        details: {
          recipient_phone: args.recipientPhone,
          matched_contact: args.matchedContact?.contactName || null,
          matched_thread_id: args.matchedContact?.threadId || null,
          contact_fallback: args.contactFallback,
          delivery_status: args.deliveryStatus,
          ...(args.providerSid ? { provider_sid: args.providerSid } : {}),
          ...(args.warnings.length ? { warnings: args.warnings } : {}),
          ...(args.errors?.length ? { blocked_reasons: args.errors } : {}),
          ...(args.mediaCount > 0 ? { media_count: args.mediaCount } : {}),
          ...(args.renderedText ? { rendered_body: args.renderedText } : {}),
          actor: args.actorId,
        },
      },
    ],
  };

  try {
    if (args.preview) {
      await localSQL(
        `INSERT INTO crm_suite_records(tenant_id, location_id, kind, external_key, data)
         VALUES('${assertUUID(args.tenantId)}'::uuid, '${assertUUID(args.locationId)}'::uuid, 'run', ${literal(externalKey)}#>>'{}', ${literal(recordData)});
         SELECT true;`,
      );
      return;
    }
    const service = createServiceClient();
    const { error } = await service.from("crm_suite_records").insert({
      tenant_id: args.tenantId,
      location_id: args.locationId,
      kind: "run",
      external_key: externalKey,
      data: recordData,
    });
    if (error) {
      console.warn(`[test-sms] failed to persist execution log: ${error.message}`);
    }
  } catch (err) {
    console.warn("[test-sms] failed to persist execution log:", err);
  }
}

async function onPOST(request: Request) {
  try {
    if (
      request.headers.get("origin") !== applicationOrigin(request) ||
      !request.headers.get("content-type")?.includes("application/json")
    ) {
      return Response.json(
        { ok: false, error: "Same-origin JSON request required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const ctx = await crmContext(request);
    const query = new URL(request.url).searchParams;
    const locationId = assertUUID(query.get("location_id") || ctx.locations[0]?.id || "");
    const activeLocation = ctx.locations.find(l => l.id === locationId);
    if (!activeLocation) {
      return Response.json(
        { ok: false, error: "Location not authorized." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      country_code?: string;
      phone?: string;
      text?: string;
      attachments?: WorkflowSmsAttachment[];
      workflow_id?: string;
      step_id?: string;
      step_label?: string;
    };

    const phoneCheck = normalizePhoneWithCountryCode(body.country_code || "+1", body.phone || "");
    if (!phoneCheck.ok) {
      return Response.json(
        { ok: false, error: phoneCheck.error },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const text = String(body.text || "").trim();
    if (!text || text.length > 1600) {
      return Response.json(
        { ok: false, error: "Enter message wording (1–1600 characters) before sending a test SMS." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const attachmentError = validateSmsAttachments(body.attachments);
    if (attachmentError) {
      return Response.json(
        { ok: false, error: attachmentError },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const mediaUrls = extractMediaUrls(body.attachments);

    const workflowId =
      typeof body.workflow_id === "string" && UUID_RE.test(body.workflow_id.trim())
        ? body.workflow_id.trim()
        : null;
    const stepId =
      typeof body.step_id === "string" && body.step_id.trim()
        ? body.step_id.trim().slice(0, 120)
        : null;
    const stepLabel =
      typeof body.step_label === "string" && body.step_label.trim()
        ? body.step_label.trim().slice(0, 120)
        : "Send Test SMS";

    const { matchedContact, definitions, values } = await loadTestSmsContext(
      locationId,
      phoneCheck.e164,
      ctx.preview,
    );

    const rendered = resolveWorkflowSmsWithGuard(text, {
      contactName: matchedContact?.contactName || "",
      contactMatched: Boolean(matchedContact && matchedContact.contactName),
      recipientPhone: phoneCheck.e164,
      locationName: activeLocation.name || "Location",
      locationId,
      contactId: matchedContact?.contactId,
      opportunityId: matchedContact?.threadId,
      definitions,
      values,
    });

    const timestampIso = new Date().toISOString();

    // Hard pre-send guard: never allow unresolved or malformed {{...}} tokens to be dispatched.
    if (!rendered.ok) {
      const errorDetail = rendered.errors.join("; ");
      const blockedMessage = `Test SMS blocked — could not fill in merge field(s): ${errorDetail}`;
      if (workflowId) {
        await recordTestSmsExecutionLog({
          preview: ctx.preview,
          tenantId: ctx.tenantId,
          locationId,
          workflowId,
          stepId,
          stepLabel,
          actorId: ctx.userId,
          recipientPhone: phoneCheck.e164,
          matchedContact,
          contactFallback: rendered.usedContactFallback,
          renderedText: "",
          deliveryStatus: "blocked",
          resultText: blockedMessage,
          warnings: rendered.warnings,
          errors: rendered.errors,
          mediaCount: mediaUrls.length,
          timestampIso,
        });
      }
      return Response.json(
        {
          ok: false,
          blocked: true,
          error: blockedMessage,
          errors: rendered.errors,
          warnings: rendered.warnings,
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (rendered.text.length > 1600) {
      return Response.json(
        {
          ok: false,
          error: `Rendered test SMS is ${rendered.text.length} characters (maximum 1600). Shorten the message or custom value.`,
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const warningNote = formatMergeWarnings(rendered.warnings);
    if (warningNote) {
      console.warn(`[test-sms] location=${locationId} to=${phoneCheck.e164} ${warningNote}`);
    }

    const contactSummary = matchedContact?.contactName
      ? `Matched contact: ${matchedContact.contactName}`
      : rendered.usedContactFallback
        ? 'No matching contact — used "there"'
        : "No matching contact";

    // Isolated staging rehearsal never sends to real carriers.
    if (ctx.preview) {
      const simMsg = `Test SMS simulated to ${phoneCheck.e164}${mediaUrls.length ? ` with ${mediaUrls.length} attachment${mediaUrls.length === 1 ? "" : "s"}` : ""} (${contactSummary}${warningNote ? ` · ${warningNote}` : ""}; rehearsal mode — no carrier send).`;
      if (workflowId) {
        await recordTestSmsExecutionLog({
          preview: true,
          tenantId: ctx.tenantId,
          locationId,
          workflowId,
          stepId,
          stepLabel,
          actorId: ctx.userId,
          recipientPhone: phoneCheck.e164,
          matchedContact,
          contactFallback: rendered.usedContactFallback,
          renderedText: rendered.text,
          deliveryStatus: "simulated",
          resultText: simMsg,
          warnings: rendered.warnings,
          mediaCount: mediaUrls.length,
          timestampIso,
        });
      }
      return Response.json(
        {
          ok: true,
          simulated: true,
          to: phoneCheck.e164,
          rendered_text: rendered.text,
          matched_contact: matchedContact?.contactName || null,
          contact_fallback: rendered.usedContactFallback,
          warnings: rendered.warnings,
          media_count: mediaUrls.length,
          message: simMsg,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const smsTestLimit = consumeActionLimit(
      `crm-test-sms:${ctx.userId}:${locationId}`,
      5,
      10 * 60_000,
    );
    if (!smsTestLimit.allowed) {
      return rateLimitResponse(smsTestLimit, "Test SMS sends");
    }

    const service = createServiceClient();
    const { data: connRow, error: connErr } = await service
      .from("crm_channel_connections")
      .select("info")
      .eq("tenant_id", ctx.tenantId)
      .eq("location_id", locationId)
      .maybeSingle();

    if (connErr || !connRow) {
      return Response.json(
        { ok: false, error: "Connect this location's Twilio account in Settings before sending a test SMS." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const info = connRow.info as ConnectionInfo;
    const sender =
      info.sms_sender ||
      info.sender ||
      info.numbers?.find(n => n.sms)?.phone ||
      "";
    if (!sender) {
      return Response.json(
        { ok: false, error: "Select an SMS sender number for this location's Twilio connection first." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const credential = await connectionCredential(locationId, ctx.tenantId, false);
    const form = new URLSearchParams({
      From: sender,
      To: phoneCheck.e164,
      Body: rendered.text,
    });
    for (const url of mediaUrls) {
      form.append("MediaUrl", url);
    }

    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${credential.account}/Messages.json`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization:
            "Basic " + Buffer.from(`${credential.account}:${credential.token}`).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
      },
    );

    const payload = (await response.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
      code?: number;
    };

    if (!response.ok || !payload.sid || !/^(?:SM|MM)[a-f0-9]{32}$/i.test(payload.sid)) {
      const reason = payload.message || `Twilio returned HTTP ${response.status}`;
      const failedMessage = `Test SMS failed: ${reason}`;
      if (workflowId) {
        await recordTestSmsExecutionLog({
          preview: false,
          tenantId: ctx.tenantId,
          locationId,
          workflowId,
          stepId,
          stepLabel,
          actorId: ctx.userId,
          recipientPhone: phoneCheck.e164,
          matchedContact,
          contactFallback: rendered.usedContactFallback,
          renderedText: rendered.text,
          deliveryStatus: "failed",
          resultText: `${failedMessage} (${contactSummary})`,
          warnings: rendered.warnings,
          mediaCount: mediaUrls.length,
          timestampIso,
        });
      }
      return Response.json(
        { ok: false, error: failedMessage },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    const successMsg = `Test SMS sent to ${phoneCheck.e164}${mediaUrls.length ? ` with ${mediaUrls.length} attachment${mediaUrls.length === 1 ? "" : "s"}` : ""} (${contactSummary}${warningNote ? ` · ${warningNote}` : ""}).`;

    if (workflowId) {
      await recordTestSmsExecutionLog({
        preview: false,
        tenantId: ctx.tenantId,
        locationId,
        workflowId,
        stepId,
        stepLabel,
        actorId: ctx.userId,
        recipientPhone: phoneCheck.e164,
        matchedContact,
        contactFallback: rendered.usedContactFallback,
        renderedText: rendered.text,
        deliveryStatus: "sent",
        providerSid: payload.sid,
        resultText: successMsg,
        warnings: rendered.warnings,
        mediaCount: mediaUrls.length,
        timestampIso,
      });
    }

    return Response.json(
      {
        ok: true,
        sid: payload.sid,
        from: sender,
        to: phoneCheck.e164,
        rendered_text: rendered.text,
        matched_contact: matchedContact?.contactName || null,
        contact_fallback: rendered.usedContactFallback,
        warnings: rendered.warnings,
        media_count: mediaUrls.length,
        message: successMsg,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Test SMS failed";
    return Response.json(
      { ok: false, error: message.slice(0, 260) },
      { status: /sign-in|authorized|denied/i.test(message) ? 403 : 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
