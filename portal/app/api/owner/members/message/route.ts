/**
 * POST /api/owner/members/message
 *
 * Staff action: send a one-off message from the member detail page's
 * "Message" button. Delivered as an email via Resend (mirrors the
 * send-reengagement route's pattern). No in-app messaging thread exists
 * for owner<->family today, so this is a minimal compose-and-send flow.
 *
 * Body: {
 *   parentEmail: string
 *   parentName: string
 *   kidName: string
 *   subject: string
 *   message: string
 * }
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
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

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TEN_MINUTES_MS = 10 * 60_000;
const DEDUPE_MS = 60_000;

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

async function handlePost(req: Request, hold: IdempotencyHold) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return clientErr(403, 'Forbidden');
  }

  const body = await req.json().catch(() => ({})) as {
    parentEmail?: string;
    parentName?: string;
    kidName?: string;
    membershipId?: string;
    subject?: string;
    message?: string;
    idempotencyKey?: string;
  };

  const { parentEmail, parentName, kidName, membershipId, subject, message } = body;

  if (!parentEmail || !parentName || !subject?.trim() || !message?.trim()) {
    return clientErr(400, 'parentEmail, parentName, subject, and message are required');
  }

  const userScope = session.user.id;
  const rawIdemKey = readIdempotencyKey(req, body);
  const scopedIdemKey = rawIdemKey ? `member-message:${userScope}:${rawIdemKey}` : null;
  if (scopedIdemKey) {
    const claim = claimIdempotencyKey(scopedIdemKey, TEN_MINUTES_MS);
    if (claim.state === 'in_flight') {
      return clientErr(409, 'This message is already being sent.');
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = scopedIdemKey;
  }

  const dedupeKey = `member-message-dedupe:${userScope}:${parentEmail.trim().toLowerCase()}:${subject.trim().toLowerCase()}`;
  const dedupeCheck = inspectActionLimit(dedupeKey, 1, DEDUPE_MS);
  if (!dedupeCheck.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(dedupeCheck, `Duplicate message to ${parentEmail}`);
  }

  const userLimit = consumeActionLimit(`member-message-user:${userScope}`, 15, TEN_MINUTES_MS);
  if (!userLimit.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(userLimit, 'Member messages');
  }

  const resendKey = process.env.RESEND_API_KEY;

  if (!resendKey) {
    console.warn('[owner/members/message] RESEND_API_KEY not configured — skipping email delivery');
    return clientErr(500, 'Email is not configured for this environment');
  }

  const tenantId = readTenantId(session);
  const businessName = tenantId ? await getTenantName(supabase, tenantId) : 'Your facility';

  const html = `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#2D2B2A">
      <div style="background:#2D2B2A;padding:24px;text-align:center">
        <span style="color:#F1E5AD;font-size:20px;font-weight:700">&#9971; Infinite Hitting</span>
      </div>
      <div style="padding:32px">
        <p>Hi ${parentName},</p>
        <p style="white-space:pre-wrap">${message.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>
        <p>— The ${kidName ? `Infinite Hitting Coaching Team (re: ${kidName})` : 'Infinite Hitting Coaching Team'}</p>
      </div>
      <div style="background:#F6F4F1;padding:16px;text-align:center;font-size:12px;color:#888">
        Infinite Hitting Performance &middot; You're receiving this because you're a member.
      </div>
    </div>
  `;

  const sender = buildEmailSender({ businessName });
  const result = await sendResendEmail({
    to: parentEmail,
    subject: subject.trim(),
    text: message,
    html,
    ...sender,
  });

  if (!result.ok) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return clientErr(502, `Email delivery failed: ${result.error}`);
  }

  consumeActionLimit(dedupeKey, 1, DEDUPE_MS);

  const sentAtIso = new Date().toISOString();
  const senderLabel = session.user.email || 'Staff';
  let savedId = `msg:${sentAtIso}`;

  if (tenantId && membershipId && /^[0-9a-f-]{36}$/i.test(membershipId)) {
    try {
      const serviceClient = createServiceClient();
      const { data: mem } = await serviceClient
        .from('memberships')
        .select('id')
        .eq('id', membershipId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (mem) {
        const { data: inserted } = await serviceClient
          .from('membership_admin_events')
          .insert({
            tenant_id: tenantId,
            membership_id: membershipId,
            event_type: 'message_email',
            note: JSON.stringify({
              subject: subject.trim(),
              body: message.trim(),
              to: parentEmail.trim(),
            }),
            created_by: senderLabel,
          })
          .select('id')
          .single();
        if (inserted?.id) savedId = inserted.id as string;
      }
    } catch (persistErr) {
      console.warn('[owner/members/message] message history persist skipped:', persistErr instanceof Error ? persistErr.message : String(persistErr));
    }
  }

  const payload = {
    ok: true,
    messageRecord: {
      id: savedId,
      channel: 'email' as const,
      dateIso: sentAtIso,
      subject: subject.trim(),
      body: message.trim(),
      sender: senderLabel,
      direction: 'out' as const,
    },
  };
  if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
  return NextResponse.json(payload);
}

export async function POST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}
