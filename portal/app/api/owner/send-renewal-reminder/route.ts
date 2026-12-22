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
const TENANT_MAX_REMINDERS = 20;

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
    planName: string;
    sessionsRemaining?: number | null;
    expiresAtLabel?: string | null;
    idempotencyKey?: string;
  };

  const { parentName, parentEmail, kidName, planName, sessionsRemaining, expiresAtLabel } = body;

  if (!parentName || !parentEmail || !kidName || !planName) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  const tenantScope = tenantId ?? session.user.id;
  const normalizedEmail = parentEmail.trim().toLowerCase();

  const rawIdemKey = readIdempotencyKey(req, body);
  const scopedIdemKey = rawIdemKey ? `send-renewal-reminder:${tenantScope}:${rawIdemKey}` : null;
  if (scopedIdemKey) {
    const claim = claimIdempotencyKey(scopedIdemKey, TEN_MINUTES_MS);
    if (claim.state === 'in_flight') {
      return NextResponse.json(
        { error: 'This renewal reminder is already being sent.' },
        { status: 409 },
      );
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = scopedIdemKey;
  }

  const tenantLimit = consumeActionLimit(
    `renewal-reminder-tenant:${tenantScope}`,
    TENANT_MAX_REMINDERS,
    TEN_MINUTES_MS,
  );
  if (!tenantLimit.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(tenantLimit, 'Renewal reminder emails');
  }

  const recipientKey = `renewal-reminder-recipient:${tenantScope}:${normalizedEmail}:${planName.trim().toLowerCase()}`;
  const recipientCheck = inspectActionLimit(recipientKey, 1, TEN_MINUTES_MS);
  if (!recipientCheck.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(recipientCheck, `Renewal reminder to ${parentEmail}`);
  }

  const resendKey = process.env.RESEND_API_KEY;

  if (!resendKey) {
    console.warn('[send-renewal-reminder] RESEND_API_KEY not configured — skipping email delivery');
    const skippedPayload = { skipped: true };
    if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, skippedPayload, TEN_MINUTES_MS);
    return NextResponse.json(skippedPayload);
  }

  const businessName = tenantId ? await getTenantName(supabase, tenantId) : 'Your facility';
  const branding = await resolveEmailBranding(createServiceClient(), {
    tenantId,
    businessNameOverride: businessName,
  });

  const hasExpiry  = !!expiresAtLabel;
  const hasBalance = sessionsRemaining != null;

  const subject = hasExpiry
    ? `${kidName}'s ${planName} expires ${expiresAtLabel} — renew to keep the momentum going`
    : `${kidName} is running low on sessions — time to renew`;

  const detailSentence = hasExpiry && hasBalance
    ? `${sessionsRemaining} session${sessionsRemaining !== 1 ? 's' : ''} remaining and the pack expires on ${expiresAtLabel}.`
    : hasExpiry
    ? `The pack expires on ${expiresAtLabel}.`
    : hasBalance
    ? `${sessionsRemaining} session${sessionsRemaining !== 1 ? 's' : ''} remaining on the ${planName}.`
    : `The ${planName} is running low.`;

  const details: Array<{ label: string; value: string; tone?: 'default' | 'accent' | 'warning' }> = [
    { label: 'Athlete', value: kidName },
    { label: 'Plan', value: planName },
  ];
  if (hasBalance) {
    details.push({
      label: 'Sessions Remaining',
      value: `${sessionsRemaining} session${sessionsRemaining !== 1 ? 's' : ''}`,
      tone: 'warning',
    });
  }
  if (hasExpiry) {
    details.push({ label: 'Expires', value: expiresAtLabel!, tone: 'accent' });
  }

  const paragraphs = [
    `Hi ${parentName},`,
    `Just a heads-up — ${kidName}'s ${planName} is coming up for renewal. ${detailSentence}`,
    `Renewing now keeps ${kidName} on track without any gap in training. Consistent reps are how good hitters become great ones.`,
    `Reply to this email, give us a call, or renew directly through the mobile app.`,
    `We're looking forward to keeping ${kidName} in the cages.`,
    `— The ${branding.businessName} Coaching Team`,
  ];

  const html = renderEmailLayout({
    theme: branding.theme,
    businessName: branding.businessName,
    logoUrl: branding.logoUrl,
    eyebrow: 'Renewal Reminder',
    heading: `${kidName}'s ${planName} is up for renewal`,
    details,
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
  const payload = { success: true };
  if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
  return NextResponse.json(payload);
}

async function onPOST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const POST = ownerRoute(onPOST, { refs: parentEmailRefs });
