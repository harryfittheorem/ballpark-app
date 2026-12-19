import type { SupabaseClient } from '@supabase/supabase-js';
import { buildEmailSender, sendResendEmail } from '@/lib/email';
import {
  buildPosReceiptEmail,
  derivePosRevenueCategory,
  formatPosOrderSummary,
} from '@/lib/pos/calculations';

export type PosOrderRecord = {
  id: string;
  tenant_id: string;
  location_id: string | null;
  family_id: string | null;
  customer_type: 'family' | 'walk_in';
  customer_name: string | null;
  customer_email: string | null;
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  promo_code_id: string | null;
  promo_code: string | null;
  stripe_payment_intent_id: string | null;
  receipt_email: string | null;
  status: string;
};

export type PosOrderItemRecord = {
  product_id: string | null;
  item_type: 'catalog' | 'custom';
  name: string;
  category: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
};

export type FinalizePosOrderResult = {
  alreadyRecorded: boolean;
  paymentEventId: string | null;
  receiptSent: boolean;
  receiptSentAt: string | null;
  receiptError?: string;
  inventoryWarnings: string[];
};

// Read the durable result on replay, including when another confirmation won.
export async function paidOrderResult(db: SupabaseClient, tenantId: string, id: string) {
  const { data, error } = await db.from('pos_orders')
    .select('receipt_sent_at, card_brand, card_last4, payment_events(id,status), pos_order_items(category)')
    .eq('tenant_id', tenantId).eq('id', id).eq('status','paid').eq('payment_events.tenant_id', tenantId).single();
  const tx = data?.payment_events?.find((event: {status:string}) => event.status === 'paid');
  if (error || !tx) throw new Error('Payment recorded but transaction link unavailable. Reconcile this order; do not charge again.');
  return { transaction_id: tx.id, card_brand: data.card_brand, card_last4: data.card_last4,
    categories: data.pos_order_items?.map((item:{category:string}) => item.category),
    receipt_sent: Boolean(data.receipt_sent_at), receipt_sent_at: data.receipt_sent_at,
    receipt_error: data.receipt_sent_at ? null : 'No receipt delivery recorded. Check delivery before resending.' };
}

/**
 * Finalize once using the atomic status transition; subsequent effects are separate:
 *  1. Transitions pos_orders.status pending -> paid (idempotent guard).
 *  2. Decrements tracked inventory for catalog items.
 *  3. Increments promo_codes.redemptions_used when a promo code was used.
 *  4. Inserts a paid payment_events row tagged with retail/drop_in/misc category.
 *  5. Sends an optional branded email receipt via Resend.
 */
export async function finalizePaidPosOrder(opts: {
  supabase: SupabaseClient;
  order: PosOrderRecord;
  items: PosOrderItemRecord[];
  paymentIntentId: string;
  cardBrand: string | null;
  cardLast4: string | null;
}): Promise<FinalizePosOrderResult> {
  const { supabase, order, items, paymentIntentId, cardBrand, cardLast4 } = opts;
  const paidAtIso = new Date().toISOString();

  // Atomic pending -> paid transition prevents double-recording on concurrent retries
  const { data: transitioned, error: transErr } = await supabase
    .from('pos_orders')
    .update({
      status: 'paid',
      stripe_payment_intent_id: paymentIntentId,
      card_brand: cardBrand,
      card_last4: cardLast4,
      paid_at: paidAtIso,
      updated_at: paidAtIso,
    })
    .eq('id', order.id)
    .eq('tenant_id', order.tenant_id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();

  if (transErr) {
    throw new Error(`Failed to mark POS order paid: ${transErr.message}`);
  }

  if (!transitioned) {
    const prior = await paidOrderResult(supabase, order.tenant_id, order.id);
    return {
      alreadyRecorded: true,
      paymentEventId: prior.transaction_id,
      receiptSent: prior.receipt_sent, receiptSentAt: prior.receipt_sent_at, receiptError: prior.receipt_error ?? undefined,
      inventoryWarnings: [],
    };
  }

  // 1. Decrement inventory for tracked catalog products
  const inventoryWarnings: string[] = [];
  for (const item of items) {
    if (item.item_type === 'catalog' && item.product_id) {
      const { data: reserved, error: invErr } = await supabase.rpc('reserve_product_inventory_qty', {
        p_product_id: item.product_id,
        p_qty: item.quantity,
      });
      if (invErr || reserved === false) {
        inventoryWarnings.push(`Could not decrement stock for ${item.name}`);
      }
    }
  }

  // 2. Increment promo code redemption count (best-effort; payment already succeeded)
  if (order.promo_code_id) {
    const { data: promoRow } = await supabase
      .from('promo_codes')
      .select('redemptions_used')
      .eq('id', order.promo_code_id)
      .eq('tenant_id', order.tenant_id)
      .maybeSingle();
    if (promoRow) {
      const nextUsed = ((promoRow as { redemptions_used?: number }).redemptions_used ?? 0) + 1;
      await supabase
        .from('promo_codes')
        .update({ redemptions_used: nextUsed })
        .eq('id', order.promo_code_id)
        .eq('tenant_id', order.tenant_id);
    }
  }

  // 3. Record into payment_events so Collected Today, Billing, Payments, and Revenue Reports update immediately
  const summary = formatPosOrderSummary(items);
  const revenueCategory = derivePosRevenueCategory(items);
  const displayCustomerName =
    order.customer_name?.trim() ||
    (order.customer_type === 'walk_in' ? 'Walk-in Customer' : null);

  let paymentEventId: string | null = null;
  const { data: peRow, error: peErr } = await supabase
    .from('payment_events')
    .insert({
      tenant_id: order.tenant_id,
      family_id: order.family_id,
      membership_id: null,
      pos_order_id: order.id,
      amount_cents: order.total_cents,
      status: 'paid',
      payment_method: 'card',
      stripe_payment_intent_id: paymentIntentId,
      revenue_category: revenueCategory,
      description: summary,
      customer_name: displayCustomerName,
    })
    .select('id')
    .single();

  if (peErr) {
    // 23505 = unique violation if already recorded
    if ((peErr as { code?: string }).code !== '23505') {
      console.error('[finalizePaidPosOrder] payment_events insert failed:', peErr.message);
      throw new Error(`Payment succeeded on Stripe, but ledger recording failed: ${peErr.message}`);
    }
  } else {
    paymentEventId = (peRow as { id: string }).id;
  }

  if (!paymentEventId) paymentEventId = (await paidOrderResult(supabase, order.tenant_id, order.id)).transaction_id;
  let receiptSentAt: string | null = null;
  // 4. Optional branded email receipt
  let receiptSent = false;
  let receiptError: string | undefined;
  const receiptTo = order.receipt_email?.trim();
  if (!receiptTo) receiptError = 'No receipt email address on file.';
  else try {
    const [tenantRes, locationRes] = await Promise.all([
      supabase.from('tenants').select('name').eq('id', order.tenant_id).maybeSingle(),
      order.location_id
        ? supabase.from('locations').select('name, email').eq('tenant_id', order.tenant_id).eq('id', order.location_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const businessName = (tenantRes.data as { name?: string } | null)?.name ?? 'Infinite Hitting';
    const loc = locationRes.data as { name?: string | null; email?: string | null } | null;

    const sender = buildEmailSender({
      businessName,
      replyToEmail: loc?.email ?? null,
    });
    const receipt = buildPosReceiptEmail({
      businessName,
      locationName: loc?.name ?? null,
      customerName: displayCustomerName,
      orderId: order.id,
      items: items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        unitPriceCents: i.unit_price_cents,
        lineTotalCents: i.line_total_cents,
      })),
      subtotalCents: order.subtotal_cents,
      discountCents: order.discount_cents,
      promoCode: order.promo_code,
      taxCents: order.tax_cents,
      totalCents: order.total_cents,
      cardBrand,
      cardLast4,
      paidAtIso,
    });

    const emailRes = await sendResendEmail({
      to: receiptTo,
      subject: receipt.subject,
      text: receipt.text,
      html: receipt.html,
      ...sender,
    });

    if (emailRes.ok) {
      receiptSent = true;
      receiptSentAt = new Date().toISOString();
      const { error } = await supabase.from('pos_orders').update({ receipt_sent_at: receiptSentAt })
        .eq('tenant_id', order.tenant_id).eq('id', order.id).select('id').single();
      if (error) receiptError = 'Receipt sent but timestamp could not be saved.';
    } else {
      receiptError = emailRes.error || 'Receipt provider rejected delivery.';
    }
  } catch {
    receiptError = receiptSent ? 'Receipt sent but timestamp could not be saved.' : 'Receipt delivery could not be confirmed. Check delivery before resending.';
  }

  return {
    receiptSentAt,
    alreadyRecorded: false,
    paymentEventId,
    receiptSent,
    receiptError,
    inventoryWarnings,
  };
}
