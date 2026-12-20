import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole } from '@/lib/auth';
import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail } from '@/lib/email';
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

const TEN_MINUTES_MS = 10 * 60_000;

async function handlePost(req: Request, hold: IdempotencyHold) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
  const { data: { session } } = await supabase.auth.getSession();
  if (readAppRole(session) !== 'super_admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json() as {
    email: string;
    firstName: string;
    lastName: string;
    role: 'coach' | 'admin' | 'owner';
    tenantSlug: string;
    locationId?: string;
    idempotencyKey?: string;
  };

  const { email, firstName, lastName, role, tenantSlug, locationId } = body;

  if (!email || !firstName || !lastName || !role || !tenantSlug) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  const rawIdemKey = readIdempotencyKey(req, body);
  const scopedIdemKey = rawIdemKey ? `hq-invite:${user.id}:${rawIdemKey}` : null;
  if (scopedIdemKey) {
    const claim = claimIdempotencyKey(scopedIdemKey, TEN_MINUTES_MS);
    if (claim.state === 'in_flight') {
      return NextResponse.json({ error: 'This invitation is already being sent.' }, { status: 409 });
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = scopedIdemKey;
  }

  const limit = consumeActionLimit(`hq-invite:${user.id}`, 10, TEN_MINUTES_MS);
  if (!limit.allowed) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return rateLimitResponse(limit, 'Team invitations');
  }

  const serviceClient = createServiceClient();

  const { data: tenant, error: tenantError } = await serviceClient
    .from('tenants')
    .select('id, name')
    .eq('slug', tenantSlug)
    .single();

  if (tenantError || !tenant) {
    return NextResponse.json({ error: `Tenant slug "${tenantSlug}" not found` }, { status: 400 });
  }

  // Validate locationId belongs to this tenant if provided.
  if (locationId) {
    const { data: loc } = await serviceClient
      .from('locations')
      .select('id')
      .eq('id', locationId)
      .eq('tenant_id', tenant.id)
      .single();
    if (!loc) {
      return NextResponse.json({ error: 'Location not found for this franchise' }, { status: 400 });
    }
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

  const listRes = await fetch(
    `${supabaseUrl}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`,
    { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
  );
  const listBody = await listRes.json() as { users?: Array<{ email: string; id: string }> };
  const existing = (listBody.users ?? []).find((u) => u.email === email);
  if (existing) {
    return NextResponse.json({ error: `A user with email ${email} already exists.` }, { status: 409 });
  }

  const userMeta = {
    app_role: role,
    tenant_slug: tenantSlug,
    first_name: firstName,
    last_name: lastName,
  };

  const resendKey = process.env.RESEND_API_KEY;

  let createdUserId: string | null = null;

  if (resendKey) {
    // Generate a magic link and deliver it ourselves via Resend.
    // generate_link with type=invite creates the user immediately.
    const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        type: 'invite',
        email,
        data: userMeta,
        redirect_to: `${
          process.env.NODE_ENV !== 'production'
            ? (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : 'http://localhost:5000')
            : (process.env.NEXT_PUBLIC_PORTAL_URL?.replace(/\/$/, '') ?? 'http://localhost:5000')
        }/auth/accept-invite`,
      }),
    });
    const linkBody = await linkRes.json() as {
      action_link?: string;
      hashed_token?: string;
      verification_type?: string;
      id?: string;
      error?: string;
      msg?: string;
    };

    if (!linkRes.ok || (!linkBody.action_link && !linkBody.hashed_token)) {
      const errMsg = linkBody.error ?? linkBody.msg ?? 'Failed to generate invite link';
      return NextResponse.json({ error: errMsg }, { status: 500 });
    }

    createdUserId = linkBody.id ?? null;

    // Build the portal callback origin (dev uses Replit dev domain, prod uses NEXT_PUBLIC_PORTAL_URL).
    const portalOrigin =
      process.env.NODE_ENV !== 'production'
        ? (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : 'http://localhost:5000')
        : (process.env.NEXT_PUBLIC_PORTAL_URL?.replace(/\/$/, '') ?? 'http://localhost:5000');
    const redirectTo = `${portalOrigin}/auth/accept-invite`;

    // Build a clean /auth/v1/verify URL using hashed_token.
    // This avoids two issues with action_link:
    //   1. action_link origin may be "localhost" (Supabase Site URL misconfigured)
    //   2. Implicit-flow action_links contain tokens in the URL hash which many
    //      email clients strip, breaking the link entirely.
    // The verify endpoint always receives the token as a query param (not hash),
    // survives email delivery, and lets Supabase redirect to our portal page
    // with the session in the hash — where the browser (not the email client) handles it.
    let inviteLink: string;
    if (linkBody.hashed_token) {
      const params = new URLSearchParams({
        token: linkBody.hashed_token,
        type: 'invite',
        redirect_to: redirectTo,
      });
      inviteLink = `${new URL(supabaseUrl).origin}/auth/v1/verify?${params.toString()}`;
    } else {
      // Fallback: fix action_link origin if it points at localhost.
      inviteLink = linkBody.action_link ?? '';
      try {
        const parsed = new URL(inviteLink);
        if (parsed.hostname === 'localhost') {
          if (parsed.pathname.startsWith('/auth/v1/')) {
            inviteLink = new URL(supabaseUrl).origin + parsed.pathname + parsed.search + parsed.hash;
          } else {
            inviteLink = redirectTo + parsed.hash;
          }
        }
      } catch { /* leave as-is */ }
    }

    const roleLabel = role === 'coach' ? 'Coach' : role === 'admin' ? 'Admin' : 'Owner';
    const branding = await resolveEmailBranding(serviceClient, {
      tenantId: tenant.id,
      locationId: locationId ?? null,
      businessNameOverride: tenant.name,
    });
    const inviteSubject = `You've been invited to ${branding.businessName}`;
    const inviteText = [
      `Hi ${firstName},`,
      `You've been invited to join ${branding.businessName} as a ${roleLabel}.`,
      `Set your password and activate your account: ${inviteLink}`,
      'This link expires in 24 hours.',
    ].join('\n\n');
    const inviteHtml = renderEmailLayout({
      theme: branding.theme,
      businessName: branding.businessName,
      logoUrl: branding.logoUrl,
      locationName: branding.locationName,
      eyebrow: 'Team Invitation',
      heading: `Welcome to ${branding.businessName}`,
      paragraphs: [
        `Hi ${firstName},`,
        `You've been invited to join ${branding.businessName} as a ${roleLabel}.`,
        'Click the button below to set your password and activate your account.',
      ],
      details: [
        { label: 'Organization', value: branding.businessName },
        { label: 'Role', value: roleLabel, tone: 'accent' },
        { label: 'Link Expires', value: '24 hours' },
      ],
      cta: { label: 'Accept Invitation', url: inviteLink },
    });
    const sender = buildEmailSender({ businessName: tenant.name });
    const sendResult = await sendResendEmail({
      to: email,
      subject: inviteSubject,
      text: inviteText,
      html: inviteHtml,
      ...sender,
    });

    if (!sendResult.ok) {
      // Roll back: delete the auth user so the same email can be re-invited cleanly.
      if (createdUserId) {
        await fetch(`${supabaseUrl}/auth/v1/admin/users/${createdUserId}`, {
          method: 'DELETE',
          headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        }).catch(() => { /* best-effort cleanup */ });
      }
      return NextResponse.json({ error: `Email delivery failed: ${sendResult.error}` }, { status: 502 });
    }
  } else {
    // No Resend configured — use Supabase's built-in invite email (sends automatically).
    const inviteRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        email,
        email_confirm: false,
        invite: true,
        user_metadata: userMeta,
      }),
    });

    if (!inviteRes.ok) {
      const inviteErr = await inviteRes.json().catch(() => ({})) as { msg?: string; message?: string; id?: string };
      return NextResponse.json(
        { error: inviteErr.msg ?? inviteErr.message ?? 'Failed to create invite' },
        { status: 502 },
      );
    }

    const inviteBody = await inviteRes.json().catch(() => ({})) as { id?: string };
    createdUserId = inviteBody.id ?? null;
  }

  // If a location was specified and role is coach, wire up primary_location_id.
  // The handle_new_user trigger fires synchronously, so the coaches row exists.
  if (locationId && role === 'coach' && createdUserId) {
    await serviceClient
      .from('coaches')
      .update({ primary_location_id: locationId })
      .eq('user_id', createdUserId);
  }

  const payload = { success: true, email, tenantName: tenant.name };
  if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
  return NextResponse.json(payload);
}

export async function POST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}
