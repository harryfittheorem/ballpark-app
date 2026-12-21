// =============================================================================
// supabase/functions/booking-confirmation/index.ts
// =============================================================================
// Task #291 — Send a booking confirmation email after a public booking.
//
// Called from the public booking page immediately after a booking is created.
// Auth model: caller's JWT (the parent who just booked). RLS on the bookings
// table restricts access to the caller's own family — no privilege escalation.
// The function uses the service role only to look up the tenant name (tenants
// table is not readable by the anon/authenticated role without a matching
// tenant_id claim, which new accounts may not have in their first JWT).
//
// Contract (POST):
//   Header: Authorization: Bearer <caller_jwt>
//   Body:   { booking_id: string }
//   Response 200: { ok: true }             — email sent (or skipped if unconfigured)
//   Response 400: { error: { code, message } }
//   Response 404: { error: { code, message } }
//
// Best-effort delivery: if RESEND_API_KEY is absent or Resend times out, the
// function returns 200 so as not to fail the booking flow.
// =============================================================================

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buildEmailSender,
  renderEmailLayout,
  resolveEmailBranding,
  sendResendEmail as sendBrandedEmail,
  type EmailTheme,
} from '../_shared/email.ts';

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function jsonError(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function jsonOk(body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatSessionTime(isoString: string, timezone: string): string {
  const d = new Date(isoString);
  const tz = timezone || "America/Chicago";
  const datePart = new Intl.DateTimeFormat("en-US", {
    weekday: "long", month: "long", day: "numeric", timeZone: tz,
  }).format(d);
  const timePart = new Intl.DateTimeFormat("en-US", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz,
  }).format(d);
  return `${datePart} at ${timePart}`;
}

async function sendResendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  text: string;
  businessName?: string | null;
  replyToEmail?: string | null;
}): Promise<void> {
  if (!RESEND_API_KEY) {
    console.log("booking-confirmation: RESEND_API_KEY not configured — skipping email");
    return;
  }
  const sender = buildEmailSender({ businessName: opts.businessName, replyToEmail: opts.replyToEmail });
  const result = await sendBrandedEmail({
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
    ...sender,
  });
  if (!result.ok) {
    console.error(`booking-confirmation resend_error: ${result.error}`);
  }
}

function buildConfirmationHtml(opts: {
  parentFirstName: string | null;
  kidFirstName: string;
  sessionTypeName: string;
  coachFirstName: string;
  coachLastName: string;
  timeLabel: string;
  locationName: string;
  tenantName: string;
  bookingRef: string;
  theme?: EmailTheme | null;
  logoUrl?: string | null;
}): string {
  const greeting = opts.parentFirstName
    ? `Hi ${opts.parentFirstName},`
    : "Hi,";
  const coachName = `${opts.coachFirstName} ${opts.coachLastName}`.trim();

  return renderEmailLayout({
    theme: opts.theme,
    businessName: opts.tenantName,
    logoUrl: opts.logoUrl,
    locationName: opts.locationName,
    eyebrow: "Booking Confirmed",
    heading: "You're booked!",
    paragraphs: [greeting],
    details: [
      { label: "Session", value: opts.sessionTypeName, tone: "accent" },
      { label: "Athlete", value: opts.kidFirstName },
      { label: "Coach", value: coachName },
      { label: "When", value: opts.timeLabel, emphasize: true },
      { label: "Location", value: opts.locationName },
      { label: "Confirmation Ref", value: opts.bookingRef },
    ],
    callout: {
      title: "Track Your Progress",
      text: "Download the mobile app to manage bookings, view coach feedback, and track athlete progress.",
      tone: "info",
    },
    cta: { label: "Download on iOS", url: "https://apps.apple.com/app/ballpark" },
    secondaryCta: { label: "Get on Google Play", url: "https://play.google.com/store/apps/details?id=com.ballpark" },
    footerNote: `Booked via the ${opts.tenantName} online booking page.`,
  });
}

function buildConfirmationText(opts: {
  parentFirstName: string | null;
  kidFirstName: string;
  sessionTypeName: string;
  coachFirstName: string;
  coachLastName: string;
  timeLabel: string;
  locationName: string;
  tenantName: string;
  bookingRef: string;
}): string {
  const greeting = opts.parentFirstName ? `Hi ${opts.parentFirstName},` : "Hi,";
  const coachName = `${opts.coachFirstName} ${opts.coachLastName}`.trim();
  return [
    `${opts.tenantName}`,
    ``,
    greeting,
    ``,
    `You're booked!`,
    ``,
    `Session:   ${opts.sessionTypeName}`,
    `Athlete:   ${opts.kidFirstName}`,
    `Coach:     ${coachName}`,
    `When:      ${opts.timeLabel}`,
    `Location:  ${opts.locationName}`,
    ``,
    `Confirmation ref: ${opts.bookingRef}`,
    ``,
    `Track your progress in the Ballpark app:`,
    `  App Store:    https://apps.apple.com/app/ballpark`,
    `  Google Play:  https://play.google.com/store/apps/details?id=com.ballpark`,
    ``,
    `Booked via the ${opts.tenantName} online booking page.`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

// The public booking page is served from the same origin as the portal
// (REPLIT_DEV_DOMAIN), but browser preflight still fires for custom headers
// (Authorization). We allow all origins since this is a public booking page.
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};

function corsOk(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function addCors(r: Response): Response {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) h.set(k, v);
  return new Response(r.body, { status: r.status, headers: h });
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

serve(async (req) => {
  // Preflight
  if (req.method === "OPTIONS") return corsOk();

  if (req.method !== "POST") {
    return addCors(jsonError(405, "method_not_allowed", "POST required"));
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (!token) {
    return addCors(jsonError(401, "unauthorized", "Authorization: Bearer <token> required"));
  }

  let body: { booking_id?: string };
  try {
    body = await req.json();
  } catch {
    return addCors(jsonError(400, "bad_request", "Invalid JSON body"));
  }
  const bookingId =
    typeof body.booking_id === "string" ? body.booking_id.trim() : "";
  if (!bookingId) {
    return addCors(jsonError(400, "bad_request", "booking_id is required"));
  }

  // Caller-scoped client — RLS restricts to the parent's own bookings.
  // This prevents any user from fetching another family's booking details.
  const callerClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  // Fetch the booking with all related data in one round-trip.
  const { data: raw, error: fetchErr } = await callerClient
    .from("bookings")
    .select(
      `id, scheduled_start, tenant_id,
       session_type:session_types(name),
       coach:coaches(first_name, last_name),
       location:locations(name, timezone, email),
       kid:kids(first_name, family:families(parent_first_name, parent_email))`
    )
    .eq("id", bookingId)
    .maybeSingle();

  if (fetchErr) {
    console.error("booking-confirmation db_fetch_error", fetchErr.message);
    return addCors(jsonError(500, "db_error", fetchErr.message));
  }
  if (!raw) {
    return addCors(jsonError(404, "not_found", "Booking not found"));
  }

  // Type-safe extraction
  const bk = raw as {
    id: string;
    scheduled_start: string;
    tenant_id: string;
    session_type: { name: string } | null;
    coach: { first_name: string; last_name: string } | null;
    location: { name: string; timezone: string; email: string | null } | null;
    kid: {
      first_name: string;
      family: { parent_first_name: string; parent_email: string } | null;
    } | null;
  };

  const parentEmail = bk.kid?.family?.parent_email ?? null;
  if (!parentEmail) {
    console.log("booking-confirmation: no parent email for booking", bookingId);
    return addCors(jsonOk({ ok: true, skipped: "no_parent_email" }));
  }

  // Fetch tenant name via service role — tenants RLS blocks anon/fresh JWTs
  // that don't yet carry the tenant_id claim (common right after signup).
  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const branding = await resolveEmailBranding(adminClient, {
    tenantId: bk.tenant_id,
    fallbackBusinessName: "Clubhouse",
    replyToEmailOverride: bk.location?.email ?? null,
  });

  const tenantName = branding.businessName;
  const timeLabel = formatSessionTime(
    bk.scheduled_start,
    bk.location?.timezone ?? "America/Chicago"
  );

  const emailOpts = {
    parentFirstName: bk.kid?.family?.parent_first_name ?? null,
    kidFirstName: bk.kid?.first_name ?? "Athlete",
    sessionTypeName: bk.session_type?.name ?? "Session",
    coachFirstName: bk.coach?.first_name ?? "Coach",
    coachLastName: bk.coach?.last_name ?? "",
    timeLabel,
    locationName: bk.location?.name ?? "the facility",
    tenantName,
    bookingRef: bk.id.slice(0, 8).toUpperCase(),
    theme: branding.theme,
    logoUrl: branding.logoUrl,
  };

  await sendResendEmail({
    to: parentEmail,
    subject: `Booking confirmed: ${emailOpts.sessionTypeName} on ${timeLabel}`,
    html: buildConfirmationHtml(emailOpts),
    text: buildConfirmationText(emailOpts),
    businessName: tenantName,
    replyToEmail: bk.location?.email ?? null,
  });

  return addCors(jsonOk({ ok: true }));
});
