import { ownerRoute } from '@/lib/owner/scope';
import { createHash } from 'node:crypto';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail } from '@/lib/email';
import { invitePrograms } from '@/lib/memberInvite';
import {
  claimIdempotencyKey, completeIdempotencyKey, consumeActionLimit,
  rateLimitResponse, readIdempotencyKey, withIdempotencyHold,
} from '@/lib/actionGuard';

function fail(status: number, error: string) {
  return Response.json({ ok: false, error }, { status });
}

function field(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

async function onPOST(req: Request) {
  const { user, session, client } = await getRequestAuth();
  if (!user || !session || session.user.id !== user.id) return fail(401, 'Please sign in again.');
  const role = readAppRole(session);
  const tenantId = readTenantId(session);
  if (!tenantId || (role !== 'owner' && role !== 'admin')) return fail(403, 'You cannot invite members here.');

  const body = await req.json().catch(() => null);
  const parentName = field(body?.parentName);
  const kidName = field(body?.kidName);
  const parentEmail = field(body?.parentEmail).toLowerCase();
  const program = field(body?.program);
  const planType = field(body?.planType);
  if (![parentName, kidName].every(name => name && name.length <= 120 && !/[\x00-\x1f\x7f]/.test(name))) {
    return fail(422, 'Enter a parent and athlete name of up to 120 characters each.');
  }
  if (parentEmail.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(parentEmail)) {
    return fail(422, 'Check the parent email address and try again.');
  }
  if (!invitePrograms.includes(program) || !['eft', 'otc'].includes(planType)) {
    return fail(422, 'Choose a valid program and plan type.');
  }
  const key = readIdempotencyKey(req);
  if (!key) return fail(400, 'Missing invitation request ID. Please retry.');
  if (!process.env.RESEND_API_KEY) return fail(503, 'Email is not configured. Contact your administrator, then retry.');

  return withIdempotencyHold(async hold => {
    const digest = createHash('sha256').update(JSON.stringify([
      tenantId, user.id, key, parentName, kidName, parentEmail, program, planType,
    ])).digest('hex');
    const scope = `member-invite:${digest}`;
    const claim = claimIdempotencyKey(scope);
    if (claim.state === 'in_flight') return fail(409, 'This invitation is already being sent. Please wait.');
    if (claim.state === 'replay') return Response.json(claim.responseBody, { status: claim.responseStatus });
    hold.key = scope;
    const limit = consumeActionLimit(`member-invite:${tenantId}:${user.id}`, 15, 600_000);
    if (!limit.allowed) return rateLimitResponse(limit, 'Member invitations');

    const [tenant, locations] = await Promise.all([
      client.from('tenants').select('name').eq('id', tenantId).single(),
      client.from('locations').select('email').eq('tenant_id', tenantId).limit(2),
    ]);
    const businessName = field(tenant.data?.name);
    if (tenant.error || !businessName || locations.error) return fail(503, 'Could not load your facility. Please retry.');
    // The directory is tenant-wide. Never route a reply to an arbitrary branch.
    const replyToEmail = locations.data?.length === 1 ? locations.data[0].email : null;
    const brandingClient =
      process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
        ? createServiceClient()
        : client;
    const branding = await resolveEmailBranding(brandingClient, {
      tenantId,
      businessNameOverride: businessName,
      replyToEmailOverride: replyToEmail,
    });
    const plan = planType === 'eft' ? 'EFT, monthly' : 'OTC, upfront';
    const paragraphs = [
      `Hi ${parentName},`,
      `${businessName} invites ${kidName} to join ${program} (${plan}).`,
      'Open the mobile app and select “New here? Create an account” using this email address. If you already have an account, sign in instead.',
      `${replyToEmail ? 'Reply to this email or visit' : 'Visit'} the front desk at ${businessName} to review the plan and complete enrollment. This invitation does not start a membership or charge you.`,
    ];
    const text = paragraphs.join('\n\n');
    const html = renderEmailLayout({
      theme: branding.theme,
      businessName: branding.businessName,
      logoUrl: branding.logoUrl,
      eyebrow: 'Enrollment Invitation',
      heading: `You're invited to ${businessName}`,
      paragraphs,
      details: [
        { label: 'Athlete', value: kidName },
        { label: 'Program', value: program },
        { label: 'Plan Type', value: plan, tone: 'accent' },
      ],
    });
    const result = await sendResendEmail({
      ...buildEmailSender({ businessName, replyToEmail }),
      to: parentEmail, subject: `Enrollment invitation from ${businessName}`, text, html,
    }, { idempotencyKey: scope, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!result?.ok) return fail(502, 'Could not confirm email delivery. Check the address and retry.');
    const payload = { ok: true, emailSent: true, parentEmail };
    completeIdempotencyKey(scope, 200, payload);
    return Response.json(payload);
  });
}

export const POST = ownerRoute(onPOST);
