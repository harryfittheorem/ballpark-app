import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/owner/enroll/resend-link
 *
 * Sends a branded "Complete Your Enrollment" email to the parent of a
 * `pending_enrollment` membership so they can finish payment/setup, and returns
 * the staff kiosk resume path (`/owner/enroll?resume=<membership_id>`).
 */
import { type NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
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

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

async function handlePost(req: NextRequest, hold: IdempotencyHold) {
  const { session } = await enrollmentAuth(req);
  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return err(403, 'Forbidden');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  let body: { membership_id?: string; idempotencyKey?: string };
  try {
    body = await req.json() as typeof body;
  } catch {
    return err(400, 'Invalid JSON body');
  }

  const membershipId = body.membership_id?.trim();
  if (!membershipId) return err(422, 'membership_id required');

  const rawIdemKey = readIdempotencyKey(req, body);
  const idemKey = rawIdemKey ? `enroll-resend-link:${tenantId}:${rawIdemKey}` : null;
  if (idemKey) {
    const claim = claimIdempotencyKey(idemKey);
    if (claim.state === 'in_flight') {
      return NextResponse.json(
        { error: 'This enrollment link is already being sent. Please wait.' },
        { status: 409 },
      );
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = idemKey;
  }

  const serviceClient = createServiceClient();
  const { data: mem, error: memErr } = await serviceClient
    .from('memberships')
    .select(`
      id,
      status,
      plan_name,
      plan_type,
      amount_cents,
      stripe_subscription_id,
      kids!inner(first_name, last_name),
      families!inner(parent_first_name, parent_last_name, parent_email, primary_location_id)
    `)
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (memErr || !mem) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return err(404, 'Membership not found');
  }

  let isOverdueInitialEnrollment = false;
  if (mem.status !== 'pending_enrollment') {
    if (mem.status === 'payment_overdue') {
      const { data: paidEvents } = await serviceClient
        .from('payment_events')
        .select('id')
        .eq('membership_id', membershipId)
        .eq('status', 'paid')
        .limit(1);
      isOverdueInitialEnrollment = !paidEvents || paidEvents.length === 0;
    }
    if (!isOverdueInitialEnrollment) {
      if (idemKey) releaseIdempotencyKey(idemKey);
      return err(409, 'This membership is no longer pending enrollment.');
    }
  }

  const kid = mem.kids as unknown as { first_name: string; last_name: string | null };
  const fam = mem.families as unknown as {
    parent_first_name: string;
    parent_last_name: string | null;
    parent_email: string;
    primary_location_id: string | null;
  };
  const parentEmail = fam.parent_email?.trim();
  if (!parentEmail) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return err(422, 'No parent email address is on file for this enrollment.');
  }

  // Inspect rate limits AFTER validating membership, eligibility, and contact so
  // invalid or failed requests never burn the per-member cooldown window.
  const tenantLimitKey = `enroll-resend-link:${tenantId}`;
  const perMemberLimitKey = `enroll-resend-link:${tenantId}:${membershipId}`;
  const tenantLimit = inspectActionLimit(tenantLimitKey, 15, 10 * 60_000);
  if (!tenantLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(tenantLimit, 'Resend enrollment link');
  }

  const perMemberLimit = inspectActionLimit(perMemberLimitKey, 1, 2 * 60_000);
  if (!perMemberLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(perMemberLimit, 'Resend enrollment link for this member');
  }

  const [{ data: tenantRow }, { data: locationRow }] = await Promise.all([
    serviceClient.from('tenants').select('name').eq('id', tenantId).maybeSingle(),
    fam.primary_location_id
      ? serviceClient.from('locations').select('name, email').eq('id', fam.primary_location_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const businessName = (locationRow as { name?: string } | null)?.name
    || (tenantRow as { name?: string } | null)?.name
    || 'Infinite Hitting';
  const replyToEmail = (locationRow as { email?: string | null } | null)?.email ?? null;
  const kidFullName = [kid.first_name, kid.last_name].filter(Boolean).join(' ');
  const amountLabel = `$${((mem.amount_cents ?? 0) / 100).toFixed(2)}${mem.plan_type === 'eft' ? '/mo' : ' one-time'}`;
  const resumePath = `/owner/enroll?resume=${encodeURIComponent(membershipId)}`;

  // For payment_overdue initial enrollments with an open Stripe invoice, include
  // Stripe's hosted invoice payment link so the parent can pay directly.
  let paymentLink: string | null = null;
  const stripeSubId = (mem as { stripe_subscription_id?: string | null }).stripe_subscription_id ?? null;
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (isOverdueInitialEnrollment && stripeSubId && stripeKey) {
    try {
      const subRes = await fetch(
        `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(stripeSubId)}?expand[]=latest_invoice`,
        {
          headers: {
            Authorization: `Bearer ${stripeKey}`,
            'Stripe-Version': '2024-06-20',
          },
        },
      );
      if (subRes.ok) {
        const subData = await subRes.json() as {
          latest_invoice?: { status?: string; hosted_invoice_url?: string | null };
        };
        if (subData.latest_invoice?.status === 'open' && typeof subData.latest_invoice.hosted_invoice_url === 'string') {
          paymentLink = subData.latest_invoice.hosted_invoice_url;
        }
      }
    } catch {
      // Best-effort hosted invoice link lookup
    }
  }

  // Generate a fresh password-setup link so the parent can access their account
  let setupLink: string | null = null;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (supabaseUrl && serviceRoleKey) {
    try {
      const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ type: 'recovery', email: parentEmail }),
      });
      const linkBody = await linkRes.json() as { action_link?: string; hashed_token?: string };
      if (linkRes.ok && linkBody.hashed_token) {
        const siteUrl = (process.env.NEXT_PUBLIC_PORTAL_URL ?? process.env.NEXT_PUBLIC_SITE_URL)?.replace(/\/$/, '');
        const baseUrl = siteUrl || `${req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '')}://${req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host}`;
        const url = new URL('/auth/enrollment-password', baseUrl);
        url.searchParams.set('token_hash', linkBody.hashed_token);
        setupLink = url.toString();
      } else if (linkBody.action_link) {
        setupLink = linkBody.action_link;
      }
    } catch {
      // Best-effort link generation
    }
  }

  const primaryCta = paymentLink
    ? { label: 'Complete Payment & Activate Membership', url: paymentLink }
    : setupLink
      ? { label: 'Access Your Account & Complete Setup', url: setupLink }
      : null;
  const secondaryCta = paymentLink && setupLink
    ? { label: 'Set Up Your Account Password', url: setupLink }
    : null;

  let emailSent = false;
  if (process.env.RESEND_API_KEY) {
    const branding = await resolveEmailBranding(serviceClient, {
      tenantId,
      locationId: fam.primary_location_id,
      businessNameOverride: businessName,
      replyToEmailOverride: replyToEmail,
    });
    const sender = buildEmailSender({ businessName, replyToEmail });
    const html = renderEmailLayout({
      theme: branding.theme,
      businessName: branding.businessName,
      logoUrl: branding.logoUrl,
      locationName: branding.locationName,
      eyebrow: isOverdueInitialEnrollment ? 'Payment Needed' : 'Enrollment Pending',
      heading: `Finish Your Enrollment, ${fam.parent_first_name}!`,
      subtitle: `Your agreement is signed and saved — only payment is left to activate ${kidFullName}'s membership.`,
      details: [
        { label: 'Athlete', value: kidFullName },
        { label: 'Plan', value: mem.plan_name },
        { label: 'Rate', value: amountLabel, emphasize: true, tone: 'accent' },
      ],
      cta: primaryCta,
      secondaryCta,
      paragraphs: [
        `Reply to this email or stop by the front desk at ${branding.businessName} to finish adding your payment method and activate ${kidFullName}'s membership.`,
      ],
    });

    const plainLinks = [
      paymentLink ? ` Complete payment: ${paymentLink}` : '',
      setupLink ? ` Set up your account: ${setupLink}` : '',
    ].join('');

    const sendResult = await sendResendEmail({
      to: parentEmail,
      subject: `Complete your enrollment for ${kidFullName} — ${mem.plan_name}`,
      text: `Hi ${fam.parent_first_name}, your agreement is signed and saved for ${kidFullName} (${mem.plan_name}, ${amountLabel}). Complete payment with ${businessName} to activate the membership.${plainLinks}`,
      html,
      ...sender,
    }).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));

    if (!sendResult.ok) {
      if (idemKey) releaseIdempotencyKey(idemKey);
      return err(502, `Could not send enrollment link email: ${'error' in sendResult ? sendResult.error : 'email delivery failed'}`);
    }
    emailSent = true;
  }

  consumeActionLimit(tenantLimitKey, 15, 10 * 60_000);
  consumeActionLimit(perMemberLimitKey, 1, 2 * 60_000);

  const responseBody = {
    ok: true,
    emailSent,
    channel: emailSent ? 'email' : 'none',
    parentEmail,
    resumePath,
    ...(paymentLink ? { paymentLink } : {}),
    message: emailSent
      ? `Payment link emailed to ${parentEmail}. Membership stays pending until they pay.`
      : `Enrollment link ready for ${parentEmail} (email delivery is not configured).`,
  };
  if (idemKey) completeIdempotencyKey(idemKey, 200, responseBody);
  return NextResponse.json(responseBody);
}

async function onPOST(req: NextRequest) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const POST = ownerRoute(onPOST);
