import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type WaitlistDb = {
  from: (table: string) => {
    select: (columns: string) => WaitlistQuery;
  };
};

type WaitlistQuery = {
  eq: (column: string, value: string) => WaitlistQuery;
  gte: (column: string, value: string) => WaitlistQuery;
  lt: (column: string, value: string) => WaitlistQuery;
  in: (column: string, values: string[]) => WaitlistQuery;
  order: (column: string, options: { ascending: boolean }) => WaitlistQuery;
  maybeSingle: () => Promise<{ data: { id: string } | null; error: { message: string } | null }>;
  then: (resolve: (value: { data: unknown[] | null; error: { message: string } | null }) => void) => void;
};

/**
 * GET /api/owner/waitlist?locationId=&start=&end=
 * Owners are not on the booking_waitlist select policy. This route reads
 * with the service role after checking the caller is an owner or admin of
 * the location's tenant. Open rows are waiting or notified. claimed is the
 * promoted status written by claim_waitlist_spot, so those rows stay off
 * this list. It does not change the policy.
 */
async function onGET(req: Request, _ctx?: unknown, lookup?: UserLookup, db?: WaitlistDb) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const url = new URL(req.url);
  const locationId = url.searchParams.get('locationId') ?? '';
  const start = url.searchParams.get('start') ?? '';
  const end = url.searchParams.get('end') ?? '';
  if (!UUID_RE.test(locationId)) return NextResponse.json({ error: 'locationId is required.' }, { status: 400 });

  const service = db ?? createServiceClient() as unknown as WaitlistDb;
  const location = await service.from('locations').select('id').eq('id', locationId).eq('tenant_id', auth.tenantId).maybeSingle();
  if (location.error) return NextResponse.json({ error: location.error.message }, { status: 500 });
  if (!location.data) return NextResponse.json({ error: 'Location not found.' }, { status: 404 });

  let query = service
    .from('booking_waitlist')
    .select('id, kid_id, family_id, position, scheduled_start, scheduled_end, session_type_id, coach_id, location_id, status, created_at')
    .eq('tenant_id', auth.tenantId)
    .eq('location_id', locationId)
    .in('status', ['waiting', 'notified']);
  if (start) query = query.gte('scheduled_start', start);
  if (end) query = query.lt('scheduled_start', end);
  const rows = await query.order('position', { ascending: true });
  if (rows.error) return NextResponse.json({ error: rows.error.message }, { status: 500 });
  return NextResponse.json({ ok: true, waitlist: rows.data ?? [] });
}

export const GET = ownerRoute(onGET);
