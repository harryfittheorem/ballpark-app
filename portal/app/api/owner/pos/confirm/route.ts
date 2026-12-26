import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { posError, saleFailure } from '@/lib/pos/route';
import {
  loadOrder, loadParts, saleResponse, saleSummary, stripeClient, syncPart, type SaleContext,
} from '@/lib/pos/sale';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/owner/pos/confirm
 * Called after the card sheet confirms a PaymentIntent. Verifies it with Stripe
 * and records it. Safe to repeat.
 *
 * Body: { order_id: string, payment_intent_id?: string }
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return posError(500, 'Stripe is not configured');

  let body: { order_id?: string; payment_intent_id?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return posError(400, 'Invalid JSON body');
  }
  if (!body.order_id) return posError(422, 'order_id is required');

  const supabase = createServiceClient();
  const ctx: SaleContext = { db: supabase, stripe: stripeClient(stripeKey), tenantId: auth.tenantId };

  try {
    const order = await loadOrder(supabase, auth.tenantId, { id: body.order_id });
    if (!order) return posError(404, 'POS order not found');

    let parts = await loadParts(supabase, auth.tenantId, order.id);
    // An order opened by the previous version has no payment part yet.
    if (!parts.length && order.status === 'pending') {
      const intent = order.stripe_payment_intent_id ?? body.payment_intent_id;
      if (!intent || !order.stripe_account_id) return posError(422, 'Order is missing Stripe PaymentIntent or connected account');
      await supabase.from('pos_order_payments').insert({
        tenant_id: auth.tenantId, pos_order_id: order.id, part_no: 1,
        method: order.payment_mode === 'saved_card' ? 'saved_card' : 'new_card',
        amount_cents: order.total_cents, status: 'pending', attempt: 1, stripe_payment_intent_id: intent,
      });
      parts = await loadParts(supabase, auth.tenantId, order.id);
    }

    const wanted = parts.find((part) => part.stripe_payment_intent_id && part.stripe_payment_intent_id === body.payment_intent_id)
      ?? parts.find((part) => part.method !== 'cash' && part.method !== 'link' && part.status !== 'paid')
      ?? parts.find((part) => part.status === 'paid');
    if (parts.length) {
      if (!wanted) return posError(422, 'No card payment is waiting on this order.');
      const already = wanted.status === 'paid';
      const state = await syncPart(ctx, order, wanted);
      if (state.state === 'unknown') return posError(502, 'Could not verify payment with Stripe');
      if (state.state !== 'paid') {
        return posError(422, `Payment has not succeeded yet (status: ${state.state === 'open' ? state.status : 'canceled'})`);
      }
      return respond(wanted.stripe_payment_intent_id, already, wanted.amount_cents);
    }
    if (order.status !== 'paid') return posError(422, 'This order was not paid.');
    return respond(order.stripe_payment_intent_id, true, order.total_cents);

    async function respond(intent: string | null, alreadyRecorded: boolean, amount: number) {
      return NextResponse.json({
        ok: true,
        status: 'succeeded',
        already_recorded: alreadyRecorded,
        payment_intent_id: intent,
        total_cents: amount,
        ...saleResponse(await saleSummary(ctx, order!.id)),
      });
    }
  } catch (error) {
    return saleFailure(error);
  }
}

export const POST = ownerRoute(onPOST);
