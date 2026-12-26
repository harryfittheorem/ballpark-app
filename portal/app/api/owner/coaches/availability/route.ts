import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { persistCoachAvailability } from '@/lib/coaches/persistAvailability';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AvailabilityWindow } from '@/lib/coaches/availability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/owner/coaches/availability
 * Phone and portal. Bearer token or cookie. Replaces one coach's recurring
 * weekly hours at one location. Uses the service role because the phone
 * cannot rely on a cookie session.
 */
async function onPOST(req: Request, _ctx?: unknown, lookup?: UserLookup, db?: SupabaseClient) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null) as {
    coachId?: string;
    locationId?: string;
    windows?: AvailabilityWindow[];
  } | null;
  if (!body?.coachId || !body.locationId || !Array.isArray(body.windows)) {
    return NextResponse.json({ error: 'coachId, locationId, and windows are required.' }, { status: 400 });
  }
  if (!UUID_RE.test(body.coachId) || !UUID_RE.test(body.locationId)) {
    return NextResponse.json({ error: 'Invalid coach or location.' }, { status: 400 });
  }

  const result = await persistCoachAvailability(db ?? createServiceClient(), auth.tenantId, {
    coachId: body.coachId,
    locationId: body.locationId,
    windows: body.windows,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
  return NextResponse.json({ ok: true });
}

export const POST = ownerRoute(onPOST);
