import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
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

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TEN_MINUTES_MS = 10 * 60_000;
const DEDUPE_MS = 60_000;

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handlePost(req: Request, hold: IdempotencyHold) {
  const phone = req.headers.get('authorization') != null
    ? await (await import('@/lib/phoneStaff')).phoneStaff(req)
    : null;
  const supabase = phone?.client ?? await createClient();
  const session = phone ? phone.session : (await supabase.auth.getSession()).data.session;
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return clientErr(403, 'Forbidden');
  }

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) {
    return clientErr(403, 'No tenant in session');
  }

  const body = await req.json().catch(() => ({})) as {
    parentEmail?: string;
    parentName?: string;
    kidName?: string;
    membershipId?: string;
    familyId?: string;
    kidId?: string;
    subject?: string;
    message?: string;
    idempotencyKey?: string;
  };

  const { parentEmail, parentName, kidName, membershipId, familyId, kidId, subject, message } = body;

  if (!parentEmail?.trim() || !parentName?.trim() || !subject?.trim() || !message?.trim()) {
    return clientErr(400, 'parentEmail, parentName, subject, and message are required');
  }

  const normalizedRequestedEmail = parentEmail.trim().toLowerCase();

  // Verify the recipient belongs to a family or membership inside this tenant
  // so this endpoint cannot be used as an open email relay.
  const serviceClient = createServiceClient();
  let verifiedMembershipId: string | null = null;
  let verifiedRecipientEmail: string | null = null;

  if (membershipId) {
    if (!UUID_RE.test(membershipId)) {
      return clientErr(400, 'Invalid membershipId');
    }
    const { data: mem, error: memErr } = await serviceClient
      .from('memberships')
      .select('id, family_id, families!inner(id, tenant_id, parent_email)')
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (memErr) return clientErr(500, 'Unable to verify membership recipient');
    if (!mem) return clientErr(404, 'Membership not found in this facility');
    const rawFam = (mem as unknown as {
      families: { id: string; parent_email: string | null } | Array<{ id: string; parent_email: string | null }>;
    }).families;
    const fam = Array.isArray(rawFam) ? rawFam[0] : rawFam;
    const famEmail = (fam?.parent_email ?? '').trim();
    if (!famEmail || famEmail.toLowerCase() !== normalizedRequestedEmail) {
      return clientErr(400, 'Recipient email does not match the family on this membership');
    }
    verifiedMembershipId = mem.id as string;
    verifiedRecipientEmail = famEmail;
  } else if (familyId) {
    if (!UUID_RE.test(familyId)) {
      return clientErr(400, 'Invalid familyId');
    }
    const { data: fam, error: famErr } = await serviceClient
      .from('families')
      .select('id, parent_email')
      .eq('id', familyId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (famErr) return clientErr(500, 'Unable to verify family recipient');
    if (!fam) return clientErr(404, 'Family not found in this facility');
    const famEmail = ((fam.parent_email as string | null) ?? '').trim();
    if (!famEmail || famEmail.toLowerCase() !== normalizedRequestedEmail) {
      return clientErr(400, 'Recipient email does not match this family');
    }
    verifiedRecipientEmail = famEmail;
  } else if (kidId) {
    if (!UUID_RE.test(kidId)) {
      return clientErr(400, 'Invalid kidId');
    }
    const { data: kidRow, error: kidErr } = await serviceClient
      .from('kids')
      .select('id, families!inner(id, tenant_id, parent_email)')
      .eq('id', kidId)
      .eq('families.tenant_id', tenantId)
      .maybeSingle();
    if (kidErr) return clientErr(500, 'Unable to verify player family recipient');
    if (!kidRow) return clientErr(404, 'Player not found in this facility');
    const rawFam = (kidRow as unknown as {
      families: { id: string; parent_email: string | null } | Array<{ id: string; parent_email: string | null }>;
    }).families;
    const fam = Array.isArray(rawFam) ? rawFam[0] : rawFam;
    const famEmail = (fam?.parent_email ?? '').trim();
    if (!famEmail || famEmail.toLowerCase() !== normalizedRequestedEmail) {
      return clientErr(400, 'Recipient email does not match this player family');
    }
    verifiedRecipientEmail = famEmail;
  } else {
    const { data: fam, error: famErr } = await serviceClient
      .from('families')
      .select('id, parent_email')
      .eq('tenant_id', tenantId)
      .ilike('parent_email', normalizedRequestedEmail)
      .limit(1)
      .maybeSingle();
    if (famErr) return clientErr(500, 'Unable to verify family recipient');
    if (!fam?.parent_email) {
      return clientErr(404, 'Recipient email does not match any family in this facility');
    }
    verifiedRecipientEmail = (fam.parent_email as string).trim();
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

  const dedupeKey = `member-message-dedupe:${userScope}:${verifiedRecipientEmail.toLowerCase()}:${subject.trim().toLowerCase()}`;
  const dedupeCheck = inspectActionLimit(dedupeKey, 1, DEDUPE_MS);
  if (!dedupeCheck.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(dedupeCheck, `Duplicate message to ${verifiedRecipientEmail}`);
  }

  const userLimit = consumeActionLimit(`member-message-user:${userScope}`, 15, TEN_MINUTES_MS);
  if (!userLimit.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(userLimit, 'Member messages');
  }

  const resendKey = process.env.RESEND_API_KEY;

  if (!resendKey) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    console.warn('[owner/members/message] RESEND_API_KEY not configured — skipping email delivery');
    return clientErr(500, 'Email is not configured for this environment');
  }

  const businessName = await getTenantName(supabase, tenantId);
  const branding = await resolveEmailBranding(serviceClient, {
    tenantId,
    businessNameOverride: businessName,
  });

  const trimmedKidName = kidName?.trim() || '';
  const signOff = trimmedKidName
    ? `— The ${branding.businessName} Coaching Team (re: ${trimmedKidName})`
    : `— The ${branding.businessName} Coaching Team`;

  const html = renderEmailLayout({
    theme: branding.theme,
    businessName: branding.businessName,
    logoUrl: branding.logoUrl,
    eyebrow: 'Message from Your Coaching Team',
    heading: subject.trim(),
    paragraphs: [
      `Hi ${parentName.trim()},`,
      message.trim(),
      signOff,
    ],
    footerNote: `${branding.businessName} · You're receiving this because you're a member.`,
  });

  const sender = buildEmailSender({ businessName: branding.businessName, replyToEmail: branding.replyToEmail });
  const result = await sendResendEmail({
    to: verifiedRecipientEmail,
    subject: subject.trim(),
    text: message.trim(),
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

  if (verifiedMembershipId) {
    try {
      const { data: inserted, error: insertErr } = await serviceClient
        .from('membership_admin_events')
        .insert({
          tenant_id: tenantId,
          membership_id: verifiedMembershipId,
          event_type: 'message_email',
          note: JSON.stringify({
            subject: subject.trim(),
            body: message.trim(),
            to: verifiedRecipientEmail,
          }),
          created_by: senderLabel,
        })
        .select('id')
        .single();
      if (insertErr) {
        console.error('[owner/members/message] message history insert error:', insertErr.message);
      } else if (inserted?.id) {
        savedId = `admin:${inserted.id as string}`;
      }
    } catch (persistErr) {
      console.error('[owner/members/message] message history persist error:', persistErr instanceof Error ? persistErr.message : String(persistErr));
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

async function onPOST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const POST = ownerRoute(onPOST);
