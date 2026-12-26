import type { SupabaseClient } from '@supabase/supabase-js';
import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail } from '@/lib/email';
import { setTrustedStaffRole, removeUnfinishedStaffUser } from '@/lib/staffRole';

export type SendTeamInviteInput = {
  serviceClient: SupabaseClient;
  email: string;
  firstName: string;
  lastName: string;
  role: 'coach' | 'admin' | 'owner';
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  locationId?: string | null;
};

export type SendTeamInviteResult =
  | { ok: true; userId: string | null; email: string; tenantName: string }
  | { ok: false; status: number; error: string };

/**
 * Creates a Supabase Auth invited user and delivers a branded invite email via
 * Resend (or falls back to Supabase built-in invite when RESEND_API_KEY is unset).
 * Shared by POST /api/hq/invite and one-step POST /api/hq/locations.
 */
export async function sendTeamInvite(input: SendTeamInviteInput): Promise<SendTeamInviteResult> {
  const {
    serviceClient,
    email,
    firstName,
    lastName,
    role,
    tenantId,
    tenantName,
    tenantSlug,
    locationId,
  } = input;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

  const listRes = await fetch(
    `${supabaseUrl}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`,
    { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
  );
  const listBody = (await listRes.json().catch(() => ({}))) as {
    users?: Array<{ email: string; id: string }>;
  };
  const existing = (listBody.users ?? []).find(
    (u) => u.email?.toLowerCase() === email.toLowerCase(),
  );
  if (existing) {
    return { ok: false, status: 409, error: `A user with email ${email} already exists.` };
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
    const portalOrigin =
      process.env.NODE_ENV !== 'production'
        ? (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : 'http://localhost:5000')
        : (process.env.NEXT_PUBLIC_PORTAL_URL?.replace(/\/$/, '') ?? 'http://localhost:5000');
    const redirectTo = `${portalOrigin}/auth/accept-invite`;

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
        redirect_to: redirectTo,
      }),
    });
    const linkBody = (await linkRes.json().catch(() => ({}))) as {
      action_link?: string;
      hashed_token?: string;
      id?: string;
      error?: string;
      msg?: string;
    };

    if (!linkRes.ok || (!linkBody.action_link && !linkBody.hashed_token)) {
      const errMsg = linkBody.error ?? linkBody.msg ?? 'Failed to generate invite link';
      return { ok: false, status: 500, error: errMsg };
    }

    createdUserId = linkBody.id ?? null;
    if (!createdUserId) return { ok: false, status: 500, error: 'Failed to create user account' };
    const trusted = await setTrustedStaffRole(createdUserId, { app_role: role, tenant_slug: tenantSlug });
    if (trusted.error) {
      await removeUnfinishedStaffUser(createdUserId);
      return { ok: false, status: 502, error: trusted.error };
    }

    let inviteLink: string;
    if (linkBody.hashed_token) {
      const params = new URLSearchParams({
        token: linkBody.hashed_token,
        type: 'invite',
        redirect_to: redirectTo,
      });
      inviteLink = `${new URL(supabaseUrl).origin}/auth/v1/verify?${params.toString()}`;
    } else {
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
      } catch {
        // leave as-is
      }
    }

    const roleLabel = role === 'coach' ? 'Coach' : role === 'admin' ? 'Admin' : 'Owner';
    const branding = await resolveEmailBranding(serviceClient, {
      tenantId,
      locationId: locationId ?? null,
      businessNameOverride: tenantName,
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
    const sender = buildEmailSender({ businessName: tenantName });
    const sendResult = await sendResendEmail({
      to: email,
      subject: inviteSubject,
      text: inviteText,
      html: inviteHtml,
      ...sender,
    });

    if (!sendResult.ok) {
      if (createdUserId) {
        await fetch(`${supabaseUrl}/auth/v1/admin/users/${createdUserId}`, {
          method: 'DELETE',
          headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        }).catch(() => {
          /* best-effort cleanup */
        });
      }
      return { ok: false, status: 502, error: `Email delivery failed: ${sendResult.error}` };
    }
  } else {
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
        app_metadata: { app_role: role, tenant_slug: tenantSlug },
      }),
    });

    if (!inviteRes.ok) {
      const inviteErr = (await inviteRes.json().catch(() => ({}))) as {
        msg?: string;
        message?: string;
      };
      return {
        ok: false,
        status: 502,
        error: inviteErr.msg ?? inviteErr.message ?? 'Failed to create invite',
      };
    }

    const inviteBody = (await inviteRes.json().catch(() => ({}))) as { id?: string };
    createdUserId = inviteBody.id ?? null;
  }

  if (locationId && role === 'coach' && createdUserId) {
    await serviceClient
      .from('coaches')
      .update({ primary_location_id: locationId })
      .eq('user_id', createdUserId);
  }

  return { ok: true, userId: createdUserId, email, tenantName };
}
