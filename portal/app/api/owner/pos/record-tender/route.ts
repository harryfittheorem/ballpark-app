import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { tenderRows, type TenderLeg } from '@/lib/pos/recordTender';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type InsertDb = {
  from: (table: string) => {
    insert: (rows: unknown[]) => Promise<{ data: { id: string }[] | null; error: { message: string } | null }>;
  };
};

/**
 * POST /api/owner/pos/record-tender
 * Records cash and split legs on payment_events. Does not call Stripe.
 * POS orders cannot store cash: payment_mode is only saved_card or new_card.
 */
export async function POST(req: Request, _ctx?: unknown, lookup?: UserLookup, db?: InsertDb) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null) as {
    locationId?: string;
    familyId?: string | null;
    description?: string;
    customerName?: string | null;
    legs?: TenderLeg[];
  } | null;
  if (!body || !Array.isArray(body.legs)) {
    return NextResponse.json({ error: 'legs are required.' }, { status: 400 });
  }
  const planned = tenderRows(auth.tenantId, {
    locationId: body.locationId ?? '',
    familyId: body.familyId ?? null,
    description: body.description ?? '',
    customerName: body.customerName ?? null,
    legs: body.legs,
  });
  if (!planned.ok) return NextResponse.json({ error: planned.error }, { status: 422 });

  const service = db ?? createServiceClient() as unknown as InsertDb;
  const { data, error } = await service.from('payment_events').insert(planned.rows);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    ok: true,
    recorded: (data ?? []).map((row) => row.id),
    stripe: false,
    message: 'Recorded on the desk ledger. Cash is not a Stripe charge.',
  });
}
