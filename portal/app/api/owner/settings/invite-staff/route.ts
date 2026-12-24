import { ownerRoute } from '@/lib/owner/scope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import {forgetActorSessions} from '@/lib/agent/delegatedSession';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as _createClient } from '@supabase/supabase-js';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { setTrustedStaffRole, removeUnfinishedStaffUser } from '@/lib/staffRole';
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

type InviteBody = { email: string; role?: string; locationId?: string; name?: string; idempotencyKey?: string };

const TEN_MINUTES_MS = 10 * 60_000;
const TWO_MINUTES_MS = 2 * 60_000;

async function handlePost(req: NextRequest, hold: IdempotencyHold) {
  let scopedIdemKey: string | null = null;
  try {
    const { tenantId } = await requireOwnerContext();
    const body = (await req.json()) as InviteBody;
    const { email, role, name } = body;
    const scope = activeOwnerScope();
    const locationId = body.locationId || (scope?.ids.length === 1 ? scope.ids[0] : undefined);
    if (scope && !locationId) return NextResponse.json({ error: 'Choose one of your locations for this person.', notPerformed: true }, { status: 400 });
    if (!email?.trim()) return NextResponse.json({ error: 'email required' }, { status: 400 });

    const normalizedEmail = email.trim().toLowerCase();
    const rawIdemKey = readIdempotencyKey(req, body);
    scopedIdemKey = rawIdemKey ? `invite-staff:${tenantId}:${rawIdemKey}` : null;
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

    const perEmailCheck = inspectActionLimit(`invite-staff-email:${tenantId}:${normalizedEmail}`, 1, TWO_MINUTES_MS);
    if (!perEmailCheck.allowed) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return rateLimitResponse(perEmailCheck, `Staff invitation to ${normalizedEmail}`);
    }

    const tenantLimit = consumeActionLimit(`invite-staff-tenant:${tenantId}`, 10, TEN_MINUTES_MS);
    if (!tenantLimit.allowed) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return rateLimitResponse(tenantLimit, 'Staff invitations');
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

    const serviceClient = createServiceClient();

    // Fetch tenant_slug — required by handle_new_user trigger
    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('slug')
      .eq('id', tenantId)
      .maybeSingle();
    if (!tenant?.slug) return NextResponse.json({ error: 'Tenant not found' }, { status: 400 });

    // Validate locationId belongs to this tenant if provided
    if (locationId) {
      const { data: loc } = await serviceClient
        .from('locations')
        .select('id')
        .eq('id', locationId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!loc) return NextResponse.json({ error: 'Location not found for this tenant' }, { status: 400 });
    }

    const adminClient = _createClient(url, key, { auth: { persistSession: false } });
    const normalizedRole = role === 'instructor' ? 'instructor' : 'staff';
    const appRole = normalizedRole;

    const portalUrl = process.env.NEXT_PUBLIC_PORTAL_URL ?? 'https://ih.fittcoaching.ai';
    const { data, error } = await adminClient.auth.admin.inviteUserByEmail(
      email.trim().toLowerCase(),
      {
        redirectTo: `${portalUrl}/auth/accept-invite`,
        data: {
          tenant_id: tenantId,
          tenant_slug: tenant.slug,
          app_role: appRole,
        },
      },
    );

    if (error) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    consumeActionLimit(`invite-staff-email:${tenantId}:${normalizedEmail}`, 1, TWO_MINUTES_MS);
    const userId = data.user?.id;
    if (userId) {
      const trusted = await setTrustedStaffRole(userId, { app_role: appRole, tenant_slug: tenant.slug });
      if (trusted.error) {
        await removeUnfinishedStaffUser(userId);
        if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
        return NextResponse.json({ error: trusted.error }, { status: 502 });
      }
    }

    // Record invite in app table so owners can track status
    const inviteRole = role === 'instructor' ? 'instructor' : 'gm';
    await serviceClient
      .from('staff_invites')
      .insert({
        tenant_id: tenantId,
        email: email.trim().toLowerCase(),
        name: name?.trim() || null,
        role: inviteRole,
        location_id: locationId ?? null,
        status: 'pending',
      })
      .then(({ error: inviteErr }) => {
        if (inviteErr) console.error('[invite-staff] staff_invites insert failed:', inviteErr.message);
      });

    // Write staff_locations row if a location was specified
    if (userId && locationId) {
      const { error: staffLocErr } = await serviceClient.from('staff_locations').insert({
        user_id: userId,
        tenant_id: tenantId,
        location_id: locationId,
      });
      if (!staffLocErr) await forgetActorSessions(userId);
      if (staffLocErr && !staffLocErr.message.includes('unique')) {
        console.error('[invite-staff] staff_locations insert failed:', staffLocErr.message);
      }
    }

    const payload = { ok: true, userId };
    if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
    return NextResponse.json(payload);
  } catch (err) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}

async function onPOST(req: NextRequest) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const POST = ownerRoute(onPOST);
