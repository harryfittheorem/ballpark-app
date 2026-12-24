import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { reconcileOrder, loadOrder, saleSummary, stripeClient, type SaleContext } from '@/lib/pos/sale';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WINDOW_MS = 3 * 86_400_000;
const BATCH = 20;

function authorized(req: Request): boolean {
  const supplied = Buffer.from(req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
  return [process.env.CRM_WORKER_SECRET, process.env.CRON_SECRET].some((secret) => {
    if (!secret || !supplied.length) return false;
    const expected = Buffer.from(secret);
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
  });
}

/**
 * POST /api/pos/reconcile (scheduled, once a minute)
 * Records card links and card payments that were paid while nobody was
 * watching, voids expired links, and sends receipts that are still owed.
 */
export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Worker authorization required' }, { status: 403 });
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return NextResponse.json({ error: 'Stripe is not configured' }, { status: 500 });
  const db = createServiceClient();
  const since = new Date(Date.now() - WINDOW_MS).toISOString();

  const [pending, owed] = await Promise.all([
    // Least recently checked first, so abandoned attempts cannot starve new ones.
    db.from('pos_order_payments').select('id, pos_order_id, tenant_id')
      .eq('status', 'pending').neq('method', 'cash').gte('created_at', since)
      .order('updated_at', { ascending: true }).limit(BATCH),
    db.from('pos_orders').select('id, tenant_id, pos_order_payments!inner(id)')
      .eq('status', 'paid').not('receipt_email', 'is', null).is('receipt_sent_at', null).is('receipt_error', null)
      .gte('paid_at', since).limit(BATCH),
  ]);
  if (pending.error || owed.error) return NextResponse.json({ error: 'Could not read pending payments' }, { status: 503 });

  const parts = (pending.data ?? []) as Array<{ id: string; pos_order_id: string; tenant_id: string }>;
  const orders = new Map<string, string>();
  for (const part of parts) orders.set(part.pos_order_id, part.tenant_id);
  for (const order of (owed.data ?? []) as Array<{ id: string; tenant_id: string }>) orders.set(order.id, order.tenant_id);

  let failed = 0;
  for (const [orderId, tenantId] of orders) {
    const ctx: SaleContext = { db, stripe: stripeClient(stripeKey), tenantId };
    try {
      const order = await loadOrder(db, tenantId, { id: orderId });
      if (!order) continue;
      await reconcileOrder(ctx, order);
      await saleSummary(ctx, orderId);
    } catch (error) {
      failed += 1;
      console.error('[pos-reconcile] order failed:', orderId, error instanceof Error ? error.message : 'unknown');
    }
  }
  if (parts.length) {
    await db.from('pos_order_payments').update({ updated_at: new Date().toISOString() })
      .in('id', parts.map((part) => part.id)).eq('status', 'pending');
  }
  return NextResponse.json({ ok: true, checked: orders.size, failed }, { headers: { 'Cache-Control': 'no-store' } });
}
