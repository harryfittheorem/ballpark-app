import { ownerRoute } from '@/lib/owner/scope';
import { randomUUID } from "node:crypto";
import { crmContext } from "@/lib/crm/context";
import { applicationOrigin } from "@/lib/crm/connections";
import { assertUUID } from "@/lib/crm/local";
import { sendWorkflowTestEmail } from "@/lib/crm/messaging";
import {
  applyUtmParameters,
  htmlToPlainText,
  parseEmailList,
  plainTextToHtml,
  renderSampleMergeTokens,
} from "@/lib/crm/workflow-email";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import { consumeActionLimit, rateLimitResponse } from "@/lib/actionGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    if (!ctx.locations.some(l => l.id === locationId)) {
      return Response.json(
        { ok: false, error: "Location not authorized." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      test_emails?: string;
      from_name?: string;
      from_email?: string;
      cc?: string;
      bcc?: string;
      subject?: string;
      preheader?: string;
      body_html?: string;
      text?: string;
      utm_tracking?: boolean;
      location_name?: string;
      sample_contact?: { name?: string; email?: string; phone?: string };
    };

    const parsedTo = parseEmailList(body.test_emails || "");
    if (parsedTo.invalid.length > 0) {
      return Response.json(
        { ok: false, error: `Invalid test email address: ${parsedTo.invalid.join(", ")}` },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (parsedTo.valid.length === 0) {
      return Response.json(
        { ok: false, error: "Enter at least one valid test email address." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (parsedTo.valid.length > 10) {
      return Response.json(
        { ok: false, error: "You can send a test email to at most 10 addresses at once." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const rawSubject = String(body.subject || "").trim();
    if (!rawSubject || /[\r\n]/.test(rawSubject)) {
      return Response.json(
        { ok: false, error: "Enter a single-line subject before sending a test email." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const rawHtml = String(body.body_html || "").trim() || plainTextToHtml(body.text || "");
    const rawPlain = htmlToPlainText(rawHtml || body.text || "");
    if (!rawPlain) {
      return Response.json(
        { ok: false, error: "Enter an email body before sending a test email." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    // Load location custom values (best effort) so merge tokens resolve cleanly for the test send.
    const customValues: Record<string, string> = {};
    if (!ctx.preview) {
      try {
        const service = createServiceClient();
        const { data: defs } = await service
          .from("crm_custom_values")
          .select("key, value")
          .eq("location_id", locationId)
          .limit(100);
        for (const row of defs || []) {
          if (row.key && typeof row.value === "string") {
            customValues[String(row.key)] = row.value;
          }
        }
      } catch {
        // Optional enrichment; sample defaults still apply.
      }
    }

    const sample = {
      contactName: body.sample_contact?.name || "Alex Rivera",
      contactEmail: body.sample_contact?.email || parsedTo.valid[0],
      contactPhone: body.sample_contact?.phone || "(555) 010-2026",
      locationName: body.location_name || ctx.locations.find(l => l.id === locationId)?.name || "Clubhouse",
      locationEmail: body.from_email || undefined,
      customValues,
    };

    const renderedSubject = renderSampleMergeTokens(rawSubject, sample);
    const renderedFromName = body.from_name ? renderSampleMergeTokens(body.from_name, sample) : "";
    const renderedPreheader = body.preheader ? renderSampleMergeTokens(body.preheader, sample) : "";
    let renderedHtml = renderSampleMergeTokens(rawHtml, sample);
    if (body.utm_tracking) {
      renderedHtml = applyUtmParameters(renderedHtml, {
        source: "clubhouse_workflow",
        medium: "email",
        campaign: "test_email",
      });
    }
    const renderedPlain = htmlToPlainText(renderedHtml);

    if (ctx.preview) {
      return Response.json(
        {
          ok: true,
          simulated: true,
          sent: parsedTo.valid,
          message: `Test email simulated to ${parsedTo.valid.join(", ")} (rehearsal mode — no mailbox send).`,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const emailTestLimit = consumeActionLimit(
      `crm-test-email:${ctx.userId}:${locationId}`,
      5,
      10 * 60_000,
    );
    if (!emailTestLimit.allowed) {
      return rateLimitResponse(emailTestLimit, "Test emails");
    }

    const ccParsed = parseEmailList(body.cc || "");
    const bccParsed = parseEmailList(body.bcc || "");

    const sent: string[] = [];
    const failed: { email: string; error: string }[] = [];
    for (const recipient of parsedTo.valid) {
      try {
        const result = await sendWorkflowTestEmail(ctx, locationId, request, {
          to: recipient,
          subject: renderedSubject,
          text: renderedPlain,
          html: renderedHtml,
          fromName: renderedFromName || undefined,
          cc: ccParsed.valid.length ? ccParsed.valid : undefined,
          bcc: bccParsed.valid.length ? bccParsed.valid : undefined,
          preheader: renderedPreheader || undefined,
          operationId: randomUUID(),
        });
        if (result.ok) sent.push(recipient);
        else failed.push({ email: recipient, error: result.error || "Gmail did not confirm delivery." });
      } catch (err) {
        failed.push({
          email: recipient,
          error: err instanceof Error ? err.message : "Could not send test email.",
        });
      }
    }

    if (failed.length > 0 && sent.length === 0) {
      return Response.json(
        {
          ok: false,
          sent,
          failed,
          error: failed.map(f => `${f.email}: ${f.error}`).join("; "),
        },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json(
      {
        ok: failed.length === 0,
        sent,
        failed,
        message:
          failed.length === 0
            ? `Test email sent to ${sent.join(", ")}.`
            : `Sent to ${sent.join(", ")}, but failed for ${failed.map(f => `${f.email} (${f.error})`).join(", ")}.`,
        ...(failed.length > 0 ? { error: failed.map(f => `${f.email}: ${f.error}`).join("; ") } : {}),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not send test email.";
    const status = /sign-in|permission|authorized|denied/i.test(message) ? 403 : 500;
    return Response.json(
      { ok: false, error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
