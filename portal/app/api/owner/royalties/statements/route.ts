import { ownerRoute } from '@/lib/owner/scope';
/**
 * GET /api/owner/royalties/statements
 *
 * Read-only list of historical monthly franchisor royalty statements and ACH
 * mandate status for the authenticated owner's tenant.
 */
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { assertOwnerApiAuth } from '@/lib/royalties/auth';
import { getOwnerRoyaltyOverview } from '@/lib/royalties/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onGET() {
  const auth = await assertOwnerApiAuth({ allowAdmin: true });
  if (!auth) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const service = createServiceClient();
  const overview = await getOwnerRoyaltyOverview(service, auth.tenantId);
  return NextResponse.json({ ok: true, ...overview });
}

export const GET = ownerRoute(onGET);
