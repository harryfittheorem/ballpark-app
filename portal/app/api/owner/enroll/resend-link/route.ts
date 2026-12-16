/**
 * POST /api/owner/enroll/resend-link
 *
 * Sends a branded "Complete Your Enrollment" email to the parent of a
 * `pending_enrollment` membership so they can finish payment/setup, and returns
 * the staff kiosk resume path (`/owner/enroll?resume=<membership_id>`).
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { buildEmailSender, sendResendEmail } from '@/lib/email';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  consumeActionLimit,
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
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');

  const tenantId = readTenantId(session);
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

  const tenantLimit = consumeActionLimit(`enroll-resend-link:${tenantId}`, 15, 10 * 60_000);
  if (!tenantLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(tenantLimit, 'Resend enrollment link');
  }

  const perMemberLimit = consumeActionLimit(`enroll-resend-link:${tenantId}:${membershipId}`, 1, 2 * 60_000);
  if (!perMemberLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(perMemberLimit, 'Resend enrollment link for this member');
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

  if (mem.status !== 'pending_enrollment') {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return err(409, 'This membership is no longer pending enrollment.');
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

  const [{ data: tenantRow }, { data: locationRow }] = await Promise.all([
    serviceClient.from('tenants').select('name').eq('id', tenantId).maybeSingle(),
    fam.primary_location_id
      ? serviceClient.from('locations').select('name, reply_to_email').eq('id', fam.primary_location_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const businessName = (locationRow as { name?: string } | null)?.name
    || (tenantRow as { name?: string } | null)?.name
    || 'Infinite Hitting';
  const replyToEmail = (locationRow as { reply_to_email?: string | null } | null)?.reply_to_email ?? null;
  const kidFullName = [kid.first_name, kid.last_name].filter(Boolean).join(' ');
  const amountLabel = `$${((mem.amount_cents ?? 0) / 100).toFixed(2)}${mem.plan_type === 'eft' ? '/mo' : ' one-time'}`;
  const resumePath = `/owner/enroll?resume=${encodeURIComponent(membershipId)}`;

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

  let emailSent = false;
  if (process.env.RESEND_API_KEY) {
    const sender = buildEmailSender({ businessName, replyToEmail });
    const html = `
      <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:32px;">
        <div style="text-align:center;margin-bottom:24px;">
          <span style="font-size:28px;font-weight:900;letter-spacing:3px;color:#F1E5AD;font-family:Oswald,Impact,sans-serif;">BALLPARK</span>
        </div>
        <h1 style="font-size:22px;font-weight:700;color:#F1E5AD;margin:0 0 8px;">Finish Your Enrollment, ${fam.parent_first_name}!</h1>
        <p style="color:#B0ABA8;margin:0 0 20px;">Your agreement is signed and saved — only payment is left to activate ${kidFullName}'s membership.</p>
        <div style="background:#2D2B2A;border-radius:8px;padding:16px;margin-bottom:20px;">
          <div style="margin-bottom:10px;">
            <span style="color:#A8A3A0;font-size:12px;">ATHLETE</span><br/>
            <strong style="font-size:15px;">${kidFullName}</strong>
          </div>
          <div>
            <span style="color:#A8A3A0;font-size:12px;">PLAN</span><br/>
            <strong style="font-size:15px;">${mem.plan_name}</strong>
            <span style="color:#A8A3A0;font-size:12px;margin-left:8px;">${amountLabel}</span>
          </div>
        </div>
        ${setupLink ? `
          <div style="margin:24px 0;text-align:center;">
            <a href="${setupLink}" style="background:#F1E5AD;color:#2D2B2A;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block;">Access Your Account & Complete Setup</a>
          </div>
        ` : ''}
        <p style="color:#B0ABA8;font-size:13px;margin:0;">Reply to this email or stop by the front desk at ${businessName} to finish adding your payment method and activate ${kidFullName}'s membership.</p>
      </div>
    `;

    const sendResult = await sendResendEmail({
      to: parentEmail,
      subject: `Complete your enrollment for ${kidFullName} — ${mem.plan_name}`,
      text: `Hi ${fam.parent_first_name}, your agreement is signed and saved for ${kidFullName} (${mem.plan_name}, ${amountLabel}). Complete payment with ${businessName} to activate the membership.${setupLink ? ` Set up your account: ${setupLink}` : ''}`,
      html,
      ...sender,
    }).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));

    if (!sendResult.ok) {
      if (idemKey) releaseIdempotencyKey(idemKey);
      return err(502, `Could not send enrollment link email: ${'error' in sendResult ? sendResult.error : 'email delivery failed'}`);
    }
    emailSent = true;
  }

  const responseBody = {
    ok: true,
    emailSent,
    parentEmail,
    resumePath,
  };
  if (idemKey) completeIdempotencyKey(idemKey, 200, responseBody);
  return NextResponse.json(responseBody);
}

export async function POST(req: NextRequest) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}
