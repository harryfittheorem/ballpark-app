import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { tenderRows, type TenderLeg } from '@/lib/pos/recordTender';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type FamilySelectQuery = {
  eq: (column: string, value: string) => FamilySelectQuery;
  maybeSingle: () => Promise<{ data: { id: string } | null; error: { message: string } | null }>;
};

type InsertDb = {
  from: (table: string) => {
    insert?: (rows: unknown[]) => Promise<{ data: { id: string }[] | null; error: { message: string } | null }>;
    select?: (columns: string) => FamilySelectQuery;
  };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/owner/pos/record-tender
 * Records cash and split legs on payment_events. Does not call Stripe.
 * POS orders cannot store cash: payment_mode is only saved_card or new_card.
 */
async function onPOST(req: Request, _ctx?: unknown, lookup?: UserLookup, db?: InsertDb) {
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

  const rawFamilyId = typeof body.familyId === 'string' ? body.familyId.trim() : '';
  let resolvedFamilyId: string | null = null;
  if (rawFamilyId) {
    if (!UUID_RE.test(rawFamilyId)) {
      return NextResponse.json({ error: 'Selected family ID is invalid.' }, { status: 422 });
    }
    resolvedFamilyId = rawFamilyId;
  }

  const planned = tenderRows(auth.tenantId, {
    locationId: body.locationId ?? '',
    familyId: resolvedFamilyId,
    description: body.description ?? '',
    customerName: body.customerName ?? null,
    legs: body.legs,
  });
  if (!planned.ok) return NextResponse.json({ error: planned.error }, { status: 422 });

  const service = db ?? createServiceClient() as unknown as InsertDb;
  if (resolvedFamilyId) {
    const familyTable = service.from('families');
    if (familyTable.select) {
      const { data: fam, error: famErr } = await familyTable
        .select('id')
        .eq('id', resolvedFamilyId)
        .eq('tenant_id', auth.tenantId)
        .maybeSingle();
      if (famErr) {
        return NextResponse.json({ error: 'Could not verify selected family.' }, { status: 500 });
      }
      if (!fam) {
        return NextResponse.json({ error: 'Selected family was not found.' }, { status: 404 });
      }
    }
  }

  const paymentTable = service.from('payment_events');
  const { data, error } = await paymentTable.insert!(planned.rows);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    ok: true,
    recorded: (data ?? []).map((row) => row.id),
    stripe: false,
    message: 'Recorded on the desk ledger. Cash is not a Stripe charge.',
  });
}

export const POST = ownerRoute(onPOST);
