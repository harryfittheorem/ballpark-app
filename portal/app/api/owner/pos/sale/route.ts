import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { posError, saleFailure } from '@/lib/pos/route';
import {
  abandonSale, loadOrder, reconcileOrder, saleSummary, stripeClient, type SaleContext,
} from '@/lib/pos/sale';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Lookup = { order_id?: string | null; sale_key?: string | null };

async function run(req: NextRequest, lookup: Lookup, action: 'check' | 'retry' | 'abandon', receiptEmail?: string) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return posError(500, 'Stripe is not configured on this server.');
  if (!lookup.order_id && !lookup.sale_key) return posError(422, 'order_id or sale_key is required');
  const supabase = createServiceClient();
  const ctx: SaleContext = { db: supabase, stripe: stripeClient(stripeKey), tenantId: auth.tenantId };
  try {
    const order = await loadOrder(supabase, auth.tenantId, { id: lookup.order_id ?? undefined, key: lookup.sale_key ?? undefined });
    if (!order) return NextResponse.json({ ok: true, found: false });
    if (action === 'abandon') await abandonSale(ctx, order);
    else await reconcileOrder(ctx, order);
    if (action === 'retry') {
      // Redo only what is missing after payment. Nothing here charges a card.
      const email = receiptEmail?.trim();
      await supabase.from('pos_orders')
        .update({ receipt_error: null, ...(email ? { receipt_email: email, receipt_sent_at: null, receipt_claimed_at: null } : {}) })
        .eq('tenant_id', auth.tenantId).eq('id', order.id);
      const { error } = await supabase.rpc('pos_complete_order', { p_order_id: order.id });
      if (error) return posError(500, 'Could not retry. The payment is still recorded; try again.');
    }
    return NextResponse.json({ ok: true, found: true, sale: await saleSummary(ctx, order.id) });
  } catch (error) {
    return saleFailure(error);
  }
}

/** GET /api/owner/pos/sale?sale_key=… — where a sale stands, checked with Stripe. */
async function onGET(req: NextRequest) {
  const query = new URL(req.url).searchParams;
  return run(req, { order_id: query.get('order_id'), sale_key: query.get('sale_key') }, 'check');
}

/**
 * POST /api/owner/pos/sale
 * `retry` re-runs stock, pack credits and receipt. `abandon` voids a sale that
 * collected nothing, so an earlier card attempt or link cannot be paid later.
 */
async function onPOST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as (Lookup & { action?: string; receipt_email?: string }) | null;
  if (!body || (body.action !== 'retry' && body.action !== 'abandon')) return posError(400, 'Unknown action.');
  return run(req, body, body.action, body.receipt_email);
}

export const GET = ownerRoute(onGET);
export const POST = ownerRoute(onPOST);
