import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { paidOrderResult, finalizePaidPosOrder, type PosOrderItemRecord, type PosOrderRecord } from '@/lib/pos/finalizeOrder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_VERSION = '2024-06-20';

/**
 * POST /api/owner/pos/confirm
 * Called after client-side Stripe Elements confirms a POS PaymentIntent.
 * Verifies payment status directly with Stripe on the connected account, then
 * atomically marks the order paid, decrements tracked inventory, consumes promo,
 * inserts the payment_events ledger row, and sends an optional email receipt.
 *
 * Body: { order_id: string, payment_intent_id?: string }
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    return NextResponse.json({ error: 'Stripe is not configured' }, { status: 500 });
  }

  let body: { order_id?: string; payment_intent_id?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body.order_id) {
    return NextResponse.json({ error: 'order_id is required' }, { status: 422 });
  }

  const supabase = createServiceClient();

  const { data: orderRow, error: orderErr } = await supabase
    .from('pos_orders')
    .select('*')
    .eq('id', body.order_id)
    .eq('tenant_id', auth.tenantId)
    .maybeSingle();

  if (orderErr || !orderRow) {
    return NextResponse.json({ error: 'POS order not found' }, { status: 404 });
  }

  const order = orderRow as unknown as PosOrderRecord & {
    stripe_account_id: string | null;
    card_brand: string | null;
    card_last4: string | null;
    receipt_sent_at: string | null;
  };

  if (order.status === 'paid') {
    return NextResponse.json({
      ok: true,
      already_recorded: true,
      order_id: order.id,
      payment_intent_id: order.stripe_payment_intent_id,
      status: 'succeeded',
      ...await paidOrderResult(supabase, auth.tenantId, order.id),
      total_cents: order.total_cents,
    });
  }

  const piId = order.stripe_payment_intent_id ?? body.payment_intent_id;
  if (!piId || !order.stripe_account_id) {
    return NextResponse.json(
      { error: 'Order is missing Stripe PaymentIntent or connected account' },
      { status: 422 },
    );
  }

  // Authoritatively verify PaymentIntent status on the PLATFORM account
  // (Destination Charges), with legacy fallback to connected account if 404.
  const fetchPi = (stripeAccount?: string) =>
    fetch(
      `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(piId)}?expand[]=latest_charge&expand[]=payment_method`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${stripeKey}`,
          'Stripe-Version': STRIPE_VERSION,
          ...(stripeAccount ? { 'Stripe-Account': stripeAccount } : {}),
        },
      },
    );

  let piRes = await fetchPi();
  if (piRes.status === 404 && order.stripe_account_id) {
    piRes = await fetchPi(order.stripe_account_id);
  }
  const piData = (await piRes.json()) as {
    id?: string;
    status?: string;
    metadata?: { pos_order_id?: string; tenant_id?: string };
    amount?: number;
    payment_method?: { card?: { brand?: string; last4?: string } };
    latest_charge?: { payment_method_details?: { card?: { brand?: string; last4?: string } } };
    error?: { message?: string };
  };

  if (!piRes.ok || !piData.id) {
    return NextResponse.json(
      { error: piData.error?.message ?? 'Could not verify payment with Stripe' },
      { status: 502 },
    );
  }

  if (piData.status !== 'succeeded') {
    return NextResponse.json(
      { error: `Payment has not succeeded yet (status: ${piData.status ?? 'unknown'})` },
      { status: 422 },
    );
  }

  if (piData.metadata?.pos_order_id !== order.id || piData.metadata?.tenant_id !== auth.tenantId || piData.amount !== order.total_cents) {
    return NextResponse.json(
      { error: 'Payment amount mismatch with order total' },
      { status: 422 },
    );
  }

  const { data: itemRows } = await supabase
    .from('pos_order_items')
    .select('product_id, item_type, name, category, quantity, unit_price_cents, line_total_cents')
    .eq('pos_order_id', order.id)
    .eq('tenant_id', auth.tenantId);

  const cardBrand = piData.latest_charge?.payment_method_details?.card?.brand ?? piData.payment_method?.card?.brand ?? null;
  const cardLast4 = piData.latest_charge?.payment_method_details?.card?.last4 ?? piData.payment_method?.card?.last4 ?? null;

  try {
    const finalized = await finalizePaidPosOrder({
      supabase,
      order,
      items: (itemRows ?? []) as PosOrderItemRecord[],
      paymentIntentId: piData.id,
      cardBrand,
      cardLast4,
    });

    return NextResponse.json({
      ok: true,
      status: 'succeeded',
      already_recorded: finalized.alreadyRecorded,
      order_id: order.id,
      payment_intent_id: piData.id,
      card_brand: cardBrand,
      card_last4: cardLast4,
      transaction_id: finalized.paymentEventId,
      receipt_sent_at: finalized.receiptSentAt,
      receipt_sent: finalized.receiptSent,
      receipt_error: finalized.receiptError ?? null,
      inventory_warnings: finalized.inventoryWarnings,
      total_cents: order.total_cents,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to finalize POS order' },
      { status: 500 },
    );
  }
}

export const POST = ownerRoute(onPOST);
