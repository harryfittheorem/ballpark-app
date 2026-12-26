import { ownerRoute, parentEmailRefs } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { getTenantName } from '@/lib/supabase/ownerQueries';
import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail } from '@/lib/email';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  consumeActionLimit,
  inspectActionLimit,
  rateLimitResponse,
  readIdempotencyKey,
  releaseIdempotencyKey,
  withIdempotencyHold,
  type IdempotencyHold,
} from '@/lib/actionGuard';

const TEN_MINUTES_MS = 10 * 60_000;
const CAMPAIGN_MAX_RUNS = 3;
const INDIVIDUAL_MAX_SENDS = 20;

async function onGET() {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'super_admin' && !agentTarget(session?.user?.id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const tenantScope = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session) ?? session.user.id;
  const status = inspectActionLimit(`reengagement-campaign:${tenantScope}`, CAMPAIGN_MAX_RUNS, TEN_MINUTES_MS);
  return NextResponse.json({ campaign: status }, { headers: { 'Cache-Control': 'no-store' } });
}

async function handlePost(req: Request, hold: IdempotencyHold) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) {
    return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
  }

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'super_admin' && !agentTarget(session?.user?.id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json() as {
    parentName: string;
    parentEmail: string;
    kidName: string;
    type: 'email' | 'free_session';
    campaignId?: string;
    campaignStart?: boolean;
    idempotencyKey?: string;
  };

  const { parentName, parentEmail, kidName, type, campaignId, campaignStart } = body;

  if (!parentName || !parentEmail || !kidName || !type) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  const tenantScope = tenantId ?? session.user.id;
  const normalizedEmail = parentEmail.trim().toLowerCase();

  // Campaign-level rate limit: max 3 campaign launches per 10 minutes per tenant.
  if (campaignId && campaignStart) {
    const campaignLimit = consumeActionLimit(
      `reengagement-campaign:${tenantScope}`,
      CAMPAIGN_MAX_RUNS,
      TEN_MINUTES_MS,
    );
    if (!campaignLimit.allowed) {
      return rateLimitResponse(campaignLimit, 'Re-engagement campaign');
    }
  } else if (!campaignId) {
    const individualLimit = consumeActionLimit(
      `reengagement-individual:${tenantScope}`,
      INDIVIDUAL_MAX_SENDS,
      TEN_MINUTES_MS,
    );
    if (!individualLimit.allowed) {
      return rateLimitResponse(individualLimit, 'Re-engagement emails');
    }
  }

  // Idempotency-Key replay / in-flight protection.
  const rawIdemKey = readIdempotencyKey(req, body);
  const scopedIdemKey = rawIdemKey ? `send-reengagement:${tenantScope}:${rawIdemKey}` : null;
  if (scopedIdemKey) {
    const claim = claimIdempotencyKey(scopedIdemKey, TEN_MINUTES_MS);
    if (claim.state === 'in_flight') {
      return NextResponse.json(
        { error: 'This re-engagement email is already being sent.' },
        { status: 409 },
      );
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = scopedIdemKey;
  }

  // Per-recipient + offer-type 10-minute dedupe window so a parent isn't emailed twice back-to-back.
  const recipientKey = `reengagement-recipient:${tenantScope}:${normalizedEmail}:${type}`;
  const recipientCheck = inspectActionLimit(recipientKey, 1, TEN_MINUTES_MS);
  if (!recipientCheck.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(
      recipientCheck,
      `${type === 'free_session' ? 'Free session offer' : 'Re-engagement email'} to ${parentEmail}`,
    );
  }

  const resendKey = process.env.RESEND_API_KEY;

  if (!resendKey) {
    console.warn('[send-reengagement] RESEND_API_KEY not configured — skipping email delivery');
    const skippedPayload = { skipped: true };
    if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, skippedPayload, TEN_MINUTES_MS);
    return NextResponse.json(skippedPayload);
  }

  const businessName = tenantId ? await getTenantName(supabase, tenantId) : 'Your facility';
  const branding = await resolveEmailBranding(createServiceClient(), {
    tenantId,
    businessNameOverride: businessName,
  });

  const isOffer = type === 'free_session';

  const subject = isOffer
    ? `A free comeback session for ${kidName} — we miss you at ${branding.businessName}!`
    : `We miss ${kidName} at ${branding.businessName} — let's get back on track`;

  const paragraphs = isOffer
    ? [
        `Hi ${parentName},`,
        `We've noticed it's been a little while since ${kidName} was last in the cages, and we want to make it easy to come back.`,
        `We'd love to offer ${kidName} a free comeback session — no strings attached. Just our way of saying we're in your corner and ready to pick up right where you left off.`,
        `Reply to this email or give us a call to schedule. We'll take care of the rest.`,
        `Looking forward to seeing ${kidName} back on the field soon.`,
        `— The ${branding.businessName} Coaching Team`,
      ]
    : [
        `Hi ${parentName},`,
        `We've been thinking about ${kidName} and wanted to reach out. It's been a while since their last session, and we don't want to lose the momentum they've been building.`,
        `Consistent reps are what separate good hitters from great ones — and ${kidName} has been showing real progress. Let's keep that going.`,
        `Reply here, or book directly through the mobile app to get ${kidName} back in the cages.`,
        `We're here whenever you're ready.`,
        `— The ${branding.businessName} Coaching Team`,
      ];

  const html = renderEmailLayout({
    theme: branding.theme,
    businessName: branding.businessName,
    logoUrl: branding.logoUrl,
    eyebrow: isOffer ? 'Complimentary Comeback Offer' : 'We Miss You',
    heading: isOffer ? `A free comeback session for ${kidName}` : `Let's get ${kidName} back on track`,
    paragraphs,
    footerNote: `${branding.businessName} · You're receiving this because you're a member.`,
  });

  const sender = buildEmailSender({ businessName: branding.businessName });
  const result = await sendResendEmail({ to: parentEmail, subject, text: paragraphs.join('\n\n'), html, ...sender });

  if (!result.ok) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return NextResponse.json({ error: `Email delivery failed: ${result.error}` }, { status: 502 });
  }

  consumeActionLimit(recipientKey, 1, TEN_MINUTES_MS);
  const campaignStatus = inspectActionLimit(`reengagement-campaign:${tenantScope}`, CAMPAIGN_MAX_RUNS, TEN_MINUTES_MS);
  const payload = { success: true, campaign: campaignStatus };
  if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
  return NextResponse.json(payload);
}

async function onPOST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const GET = ownerRoute(onGET, { refs: parentEmailRefs });
export const POST = ownerRoute(onPOST, { refs: parentEmailRefs });
