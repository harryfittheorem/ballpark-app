import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole } from '@/lib/auth';
import { sendTeamInvite } from '@/lib/hq/sendTeamInvite';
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

  const result = await sendTeamInvite({
    serviceClient,
    email,
    firstName,
    lastName,
    role,
    tenantId: tenant.id,
    tenantName: tenant.name,
    tenantSlug,
    locationId: locationId ?? null,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const payload = { success: true, email: result.email, tenantName: result.tenantName };
  if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
  return NextResponse.json(payload);
}

export async function POST(req: Request) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}
