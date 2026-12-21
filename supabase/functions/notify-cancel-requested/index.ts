// =============================================================================
// supabase/functions/notify-cancel-requested/index.ts
// =============================================================================
// Task #261 — Cancellation emails
//
// Sends a Resend email to the parent confirming their cancellation request
// and stating the effective date the membership access will end.
//
// Called via pg_net trigger on memberships.cancel_requested_at:
//   AFTER UPDATE OF cancel_requested_at ON memberships
//   WHEN (OLD.cancel_requested_at IS NULL AND NEW.cancel_requested_at IS NOT NULL)
//
// Can also be invoked manually for testing:
//   curl -X POST \
//     -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
//     -H "Content-Type: application/json" \
//     -d '{"membership_id":"<uuid>"}' \
//     https://<project>.supabase.co/functions/v1/notify-cancel-requested
//
// Auth: service-role Bearer required.
// Returns HTTP 200 regardless of email outcome (best-effort delivery).
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buildEmailSender,
  renderEmailLayout,
  resolveEmailBranding,
  sendResendEmail as sendBrandedEmail,
} from '../_shared/email.ts';

const SUPABASE_URL            = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY          = Deno.env.get("RESEND_API_KEY") ?? "";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  const months = ["January","February","March","April","May","June",
                  "July","August","September","October","November","December"];
  return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

async function sendResendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  businessName?: string | null;
  replyToEmail?: string | null;
}): Promise<void> {
  if (!RESEND_API_KEY) {
    console.warn("[notify-cancel-requested] RESEND_API_KEY not set — skipping email");
    return;
  }
  const sender = buildEmailSender({ businessName: opts.businessName, replyToEmail: opts.replyToEmail });
  const result = await sendBrandedEmail({
    to: opts.to,
    subject: opts.subject,
    text: opts.subject,
    html: opts.html,
    ...sender,
  });
  if (!result.ok) {
    console.error(`[notify-cancel-requested] Resend error: ${result.error}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
      },
    });
  }

  if (req.method !== "POST") {
    return json({ error: "POST only" }, 405);
  }

  // Service-role gate
  const authHeader  = req.headers.get("Authorization") ?? "";
  const callerToken = authHeader.replace(/^Bearer\s+/i, "");
  if (!callerToken || callerToken !== SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "Service-role token required" }, 401);
  }

  let body: { membership_id?: string };
  try { body = await req.json(); } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const { membership_id } = body;
  if (!membership_id) {
    return json({ error: "membership_id required" }, 422);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: mem, error: memErr } = await supabase
    .from("memberships")
    .select(`
      id, plan_name, cancel_requested_at, cancel_effective_at, tenant_id,
      families!inner(parent_email, parent_first_name, primary_location_id)
    `)
    .eq("id", membership_id)
    .maybeSingle();

  if (memErr) {
    console.error("[notify-cancel-requested] DB error:", memErr.message);
    return json({ ok: true, skipped: "db_error" });
  }
  if (!mem) {
    console.warn("[notify-cancel-requested] membership not found:", membership_id);
    return json({ ok: true, skipped: "not_found" });
  }

  const fam = mem.families as unknown as { parent_email: string; parent_first_name: string; primary_location_id: string | null };

  const branding = await resolveEmailBranding(supabase, {
    tenantId: (mem.tenant_id as string | null) ?? null,
    locationId: fam.primary_location_id,
    fallbackBusinessName: "Clubhouse",
  });

  const parentEmail    = fam.parent_email;
  const parentFirst    = fam.parent_first_name ?? "there";
  const planName       = mem.plan_name ?? "your membership";
  const requestedDate  = formatDate(mem.cancel_requested_at as string | null);
  const effectiveDate  = formatDate(mem.cancel_effective_at as string | null);

  const html = renderEmailLayout({
    theme: branding.theme,
    businessName: branding.businessName,
    logoUrl: branding.logoUrl,
    locationName: branding.locationName,
    eyebrow: "Cancellation Confirmed",
    heading: "We've received your cancellation request",
    paragraphs: [
      `Hi ${parentFirst},`,
      `We've received your cancellation request for ${planName}.`,
      `If you change your mind before ${effectiveDate}, contact ${branding.businessName} and we can pause or reinstate your membership.`,
    ],
    details: [
      { label: "Plan", value: planName },
      { label: "Requested On", value: requestedDate },
      { label: "Access Ends", value: effectiveDate, emphasize: true, tone: "accent" },
    ],
    callout: {
      text: `Your athlete will continue to have full access to all booked sessions and facilities until ${effectiveDate}. No further billing charges will occur after that date.`,
      tone: "info",
    },
    footerNote: `This is a confirmation of your cancellation request · ${branding.businessName}`,
  });

  await sendResendEmail({
    to: parentEmail,
    subject: `Your ${planName} cancellation is confirmed — access ends ${effectiveDate}`,
    html,
    businessName: branding.businessName,
    replyToEmail: branding.replyToEmail,
  });

  console.log(`[notify-cancel-requested] email sent to ${parentEmail} for membership ${membership_id}`);
  return json({ ok: true });
});
