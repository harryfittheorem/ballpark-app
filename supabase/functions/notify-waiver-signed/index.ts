// =============================================================================
// supabase/functions/notify-waiver-signed/index.ts
// =============================================================================
// Task #250 — Waiver signed email
//
// Sends a Resend email to the parent with a copy of the signed waiver,
// providing a legal paper trail of the digital consent.
//
// Called via pg_net trigger on family_waivers INSERT.
//
// Can also be invoked manually for testing:
//   curl -X POST \
//     -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
//     -H "Content-Type: application/json" \
//     -d '{"family_waiver_id":"<uuid>"}' \
//     https://<project>.supabase.co/functions/v1/notify-waiver-signed
//
// Auth: service-role Bearer required.
// Returns HTTP 200 regardless of email outcome (best-effort delivery).
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buildEmailSender,
  getEmailPalette,
  renderEmailLayout,
  resolveEmailBranding,
  sendResendEmail as sendBrandedEmail,
} from '../_shared/email.ts';

const SUPABASE_URL             = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY           = Deno.env.get("RESEND_API_KEY") ?? "";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const months = ["January","February","March","April","May","June",
                  "July","August","September","October","November","December"];
  const hh = d.getUTCHours().toString().padStart(2, "0");
  const mm = d.getUTCMinutes().toString().padStart(2, "0");
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()} at ${hh}:${mm} UTC`;
}

// Convert newlines in waiver body text to themed paragraphs for HTML rendering
function textToHtml(text: string, textColor: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n\n/g, `</p><p style="margin:0 0 12px;font-size:13px;color:${textColor};line-height:1.7;">`)
    .replace(/\n/g, "<br>");
}

async function sendResendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  businessName?: string | null;
  replyToEmail?: string | null;
}): Promise<void> {
  if (!RESEND_API_KEY) {
    console.warn("[notify-waiver-signed] RESEND_API_KEY not set — skipping email");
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
    console.error(`[notify-waiver-signed] Resend error: ${result.error}`);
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

  let body: { family_waiver_id?: string };
  try { body = await req.json(); } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const { family_waiver_id } = body;
  if (!family_waiver_id) {
    return json({ error: "family_waiver_id required" }, 422);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: fw, error: fwErr } = await supabase
    .from("family_waivers")
    .select(`
      id, signed_at, app_version,
      waivers!inner(body_text),
      families!inner(parent_email, parent_first_name, tenant_id, primary_location_id)
    `)
    .eq("id", family_waiver_id)
    .maybeSingle();

  if (fwErr) {
    console.error("[notify-waiver-signed] DB error:", fwErr.message);
    return json({ ok: true, skipped: "db_error" });
  }
  if (!fw) {
    console.warn("[notify-waiver-signed] family_waiver not found:", family_waiver_id);
    return json({ ok: true, skipped: "not_found" });
  }

  const fam     = fw.families as unknown as { parent_email: string; parent_first_name: string; tenant_id: string | null; primary_location_id: string | null };
  const waiver  = fw.waivers  as unknown as { body_text: string };

  const branding = await resolveEmailBranding(supabase, {
    tenantId: fam.tenant_id,
    locationId: fam.primary_location_id,
    fallbackBusinessName: "Clubhouse",
  });
  const palette = getEmailPalette(branding.theme);

  const parentEmail  = fam.parent_email;
  const parentFirst  = fam.parent_first_name ?? "there";
  const signedAt     = formatDateTime(fw.signed_at as string);
  const waiverBody   = textToHtml(waiver.body_text ?? "", palette.textMuted);

  const html = renderEmailLayout({
    theme: branding.theme,
    businessName: branding.businessName,
    logoUrl: branding.logoUrl,
    locationName: branding.locationName,
    eyebrow: "Signed Waiver Copy",
    heading: `${branding.businessName} Liability Waiver`,
    paragraphs: [
      `Hi ${parentFirst},`,
      `This email confirms you have signed the ${branding.businessName} Liability Waiver. A copy of the signed waiver is included below for your records.`,
    ],
    details: [
      { label: "Signed", value: signedAt, tone: "accent" },
    ],
    bodyHtml: `
      <div style="border-top:1px solid ${palette.border};padding-top:18px;margin-top:8px;">
        <div style="margin:0 0 12px;font-size:12px;font-weight:700;color:${palette.textSubtle};letter-spacing:0.08em;text-transform:uppercase;">Waiver Text</div>
        <p style="margin:0 0 12px;font-size:13px;color:${palette.textMuted};line-height:1.7;">${waiverBody}</p>
      </div>
    `,
    footerNote: `This is a copy of the waiver you signed electronically for ${branding.businessName}. Please keep this email for your records.`,
  });

  await sendResendEmail({
    to: parentEmail,
    subject: `Your ${branding.businessName} Liability Waiver — signed copy`,
    html,
    businessName: branding.businessName,
    replyToEmail: branding.replyToEmail,
  });

  console.log(`[notify-waiver-signed] email sent to ${parentEmail} for family_waiver ${family_waiver_id}`);
  return json({ ok: true });
});
