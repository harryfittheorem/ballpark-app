import { crmContext } from "@/lib/crm/context";
import { applicationOrigin, connectionCredential } from "@/lib/crm/connections";
import type { ConnectionInfo } from "@/lib/crm/connection-types";
import { assertUUID } from "@/lib/crm/local";
import {
  extractMediaUrls,
  normalizePhoneWithCountryCode,
  validateSmsAttachments,
} from "@/lib/crm/sms-attachments";
import type { WorkflowSmsAttachment } from "@/lib/crm/suite-types";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import { consumeActionLimit, rateLimitResponse } from "@/lib/actionGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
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
    if (!ctx.locations.some(l => l.id === locationId)) {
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

    // Isolated staging rehearsal never sends to real carriers.
    if (ctx.preview) {
      return Response.json(
        {
          ok: true,
          simulated: true,
          to: phoneCheck.e164,
          media_count: mediaUrls.length,
          message: `Test SMS simulated to ${phoneCheck.e164}${mediaUrls.length ? ` with ${mediaUrls.length} attachment${mediaUrls.length === 1 ? "" : "s"}` : ""} (rehearsal mode — no carrier send).`,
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
      Body: text,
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
      return Response.json(
        { ok: false, error: `Test SMS failed: ${reason}` },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json(
      {
        ok: true,
        sid: payload.sid,
        from: sender,
        to: phoneCheck.e164,
        media_count: mediaUrls.length,
        message: `Test SMS sent to ${phoneCheck.e164}${mediaUrls.length ? ` with ${mediaUrls.length} attachment${mediaUrls.length === 1 ? "" : "s"}` : ""}.`,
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
