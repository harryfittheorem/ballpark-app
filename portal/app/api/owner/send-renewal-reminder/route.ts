import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { readAppRole, readTenantId } from '@/lib/auth';
import { getTenantName } from '@/lib/supabase/ownerQueries';
import { buildEmailSender, sendResendEmail } from '@/lib/email';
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
  if (role !== 'owner' && role !== 'super_admin') {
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

  const tenantId = readTenantId(session);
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

  const hasExpiry  = !!expiresAtLabel;
  const hasBalance = sessionsRemaining != null;

  const subject = hasExpiry
    ? `${kidName}'s ${planName} expires ${expiresAtLabel} — renew to keep the momentum going`
    : `${kidName} is running low on sessions — time to renew`;

  const detailLine = hasExpiry && hasBalance
    ? `<p><strong>${sessionsRemaining} session${sessionsRemaining !== 1 ? 's' : ''} remaining</strong> and the pack expires on <strong>${expiresAtLabel}</strong>.</p>`
    : hasExpiry
    ? `<p>The pack expires on <strong>${expiresAtLabel}</strong>.</p>`
    : hasBalance
    ? `<p><strong>${sessionsRemaining} session${sessionsRemaining !== 1 ? 's' : ''} remaining</strong> on the ${planName}.</p>`
    : `<p>The ${planName} is running low.</p>`;

  const html = `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#2D2B2A">
      <div style="background:#2D2B2A;padding:24px;text-align:center">
        <span style="color:#F1E5AD;font-size:20px;font-weight:700">&#9971; Infinite Hitting</span>
      </div>
      <div style="padding:32px">
        <p>Hi ${parentName},</p>
        <p>Just a heads-up — ${kidName}'s <strong>${planName}</strong> is coming up for renewal.</p>
        ${detailLine}
        <p>Renewing now keeps ${kidName} on track without any gap in training. Consistent reps are how good hitters become great ones.</p>
        <p>Reply to this email, give us a call, or renew directly through the Ballpark app.</p>
        <p>We're looking forward to keeping ${kidName} in the cages.</p>
        <p>— The Infinite Hitting Coaching Team</p>
      </div>
      <div style="background:#F6F4F1;padding:16px;text-align:center;font-size:12px;color:#888">
        Infinite Hitting Performance &middot; You're receiving this because you're a member.
      </div>
    </div>
  `;

  const sender = buildEmailSender({ businessName });
  const result = await sendResendEmail({ to: parentEmail, subject, text: subject, html, ...sender });

  if (!result.ok) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return NextResponse.json({ error: `Email delivery failed: ${result.error}` }, { status: 502 });
  }

  consumeActionLimit(recipientKey, 1, TEN_MINUTES_MS);
  const payload = { success: true };
  if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
  return NextResponse.json(payload);
}

export async function POST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}
