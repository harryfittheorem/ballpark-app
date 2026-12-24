import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { tenderRows, type TenderLeg } from '@/lib/pos/recordTender';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import { posError, saleFailure } from '@/lib/pos/route';
import {
  claimPart, loadPosLocation, openSale, recordPayment, saleResponse, saleSummary, stripeClient,
  type SaleBody, type SaleContext,
} from '@/lib/pos/sale';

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

async function soldPackName(service: InsertDb, tenantId: string, description: string): Promise<string | null> {
  try {
    const { data } = await (service as unknown as ReturnType<typeof createServiceClient>)
      .from('products').select('name, pack_sessions').eq('tenant_id', tenantId).not('pack_sessions', 'is', null);
    const sold = description.replace(/ \(split cash\)$/, '').split(', ').map((line) => line.replace(/ ×\d+$/, ''));
    return (data ?? []).find((product) => sold.includes(product.name as string))?.name ?? null;
  } catch {
    return null;
  }
}

/** Cash for a POS sale: a real order with stock, promo, receipt and ledger row. */
async function recordCashSale(req: Request, body: SaleBody) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;
  const saleKey = (body.idempotency_key ?? '').trim();
  if (!saleKey) return posError(422, 'A sale key is required.');
  const supabase = createServiceClient();
  const ctx: SaleContext = { db: supabase, stripe: stripeClient(process.env.STRIPE_SECRET_KEY ?? ''), tenantId: auth.tenantId };
  try {
    if (!body.location_id) return posError(400, 'A valid location is required.');
    const location = await loadPosLocation(supabase, auth.tenantId, body.location_id, null);
    const order = await openSale(ctx, {
      body, method: 'cash', userId: auth.userId, location, saleKey,
      refuse: (amount) => ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), amount),
    });
    const { part, alreadyPaid } = await claimPart(ctx, order, {
      partNo: body.part_no ?? 1, method: 'cash', amountCents: body.amount_cents ?? null,
    });
    if (!alreadyPaid) await recordPayment(ctx, part, null);
    return NextResponse.json({
      ok: true,
      status: 'succeeded',
      already_recorded: alreadyPaid,
      stripe: false,
      total_cents: part.amount_cents,
      ...saleResponse(await saleSummary(ctx, order.id)),
    });
  } catch (error) {
    return saleFailure(error);
  }
}

/**
 * POST /api/owner/pos/record-tender
 * With `items`, records a cash sale or the cash part of a split as a POS order.
 * Without them (published apps), writes desk ledger rows only. Never calls Stripe
 * to charge.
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
  if (body && Array.isArray((body as SaleBody).items)) return recordCashSale(req, body as SaleBody);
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

  // A published app has no way to name the athlete, so it cannot sell a configured pack.
  const pack = await soldPackName(service, auth.tenantId, body.description ?? '');
  if (pack) {
    return NextResponse.json({ error: `Update the app to sell "${pack}": session packs need an athlete. Nothing was recorded.` }, { status: 422 });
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
