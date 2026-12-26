import type { SupabaseClient } from '@supabase/supabase-js';
import { buildEmailSender, resolveEmailBranding, sendResendEmail } from '@/lib/email';
import { buildPosReceiptEmail, formatUsd } from '@/lib/pos/calculations';

/** A receipt claim older than this belongs to a request that died. */
const CLAIM_STALE_MS = 2 * 60_000;

type ReceiptOrder = {
  id: string;
  tenant_id: string;
  location_id: string | null;
  customer_type: 'family' | 'walk_in';
  customer_name: string | null;
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  promo_code: string | null;
  card_brand: string | null;
  card_last4: string | null;
  receipt_email: string | null;
  receipt_sent_at: string | null;
  paid_at: string | null;
  status: string;
};

function paymentLabel(
  parts: Array<{ method: string; amount_cents: number }>,
  order: Pick<ReceiptOrder, 'card_brand' | 'card_last4'>,
): string | null {
  const card = order.card_brand && order.card_last4
    ? `${order.card_brand.toUpperCase()} ending in ${order.card_last4}`
    : 'Card';
  const name = (method: string) => (method === 'cash' ? 'Cash' : card);
  if (parts.length === 0) return null;
  if (parts.length === 1) return name(parts[0]!.method);
  return parts.map((part) => `${name(part.method)} ${formatUsd(part.amount_cents)}`).join(' + ');
}

/**
 * Email the receipt for a fully paid order, at most once. A failure is stored on
 * the order so staff can see it and retry without charging again.
 */
export async function deliverReceipt(db: SupabaseClient, tenantId: string, orderId: string): Promise<void> {
  const staleBefore = new Date(Date.now() - CLAIM_STALE_MS).toISOString();
  const { data: claimed } = await db
    .from('pos_orders')
    .update({ receipt_claimed_at: new Date().toISOString() })
    .eq('tenant_id', tenantId)
    .eq('id', orderId)
    .eq('status', 'paid')
    .is('receipt_sent_at', null)
    .or(`receipt_claimed_at.is.null,receipt_claimed_at.lt.${staleBefore}`)
    .select('*')
    .maybeSingle();
  const order = claimed as ReceiptOrder | null;
  if (!order) return;
  const to = order.receipt_email?.trim();
  if (!to) return;

  let failure: string | null = null;
  let sent = false;
  try {
    const [{ data: items }, { data: parts }] = await Promise.all([
      db.from('pos_order_items').select('name, quantity, unit_price_cents, line_total_cents').eq('pos_order_id', orderId).eq('tenant_id', tenantId),
      db.from('pos_order_payments').select('method, amount_cents').eq('pos_order_id', orderId).eq('tenant_id', tenantId).eq('status', 'paid'),
    ]);
    const branding = await resolveEmailBranding(db, {
      tenantId,
      locationId: order.location_id,
      fallbackBusinessName: 'Infinite Hitting',
    });
    const receipt = buildPosReceiptEmail({
      businessName: branding.businessName,
      locationName: branding.locationName ?? null,
      customerName: order.customer_name?.trim() || (order.customer_type === 'walk_in' ? 'Walk-in Customer' : null),
      orderId,
      items: ((items ?? []) as Array<{ name: string; quantity: number; unit_price_cents: number; line_total_cents: number }>).map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitPriceCents: item.unit_price_cents,
        lineTotalCents: item.line_total_cents,
      })),
      subtotalCents: order.subtotal_cents,
      discountCents: order.discount_cents,
      promoCode: order.promo_code,
      taxCents: order.tax_cents,
      totalCents: order.total_cents,
      cardBrand: order.card_brand,
      cardLast4: order.card_last4,
      paymentLabel: paymentLabel((parts ?? []) as Array<{ method: string; amount_cents: number }>, order),
      paidAtIso: order.paid_at ?? new Date().toISOString(),
      theme: branding.theme,
      logoUrl: branding.logoUrl,
    });
    const result = await sendResendEmail({
      to,
      subject: receipt.subject,
      text: receipt.text,
      html: receipt.html,
      ...buildEmailSender({ businessName: branding.businessName, replyToEmail: branding.replyToEmail ?? null }),
    });
    if (result.ok) sent = true;
    else failure = result.error || 'Receipt provider rejected delivery.';
  } catch {
    failure = 'Receipt delivery could not be confirmed. Check delivery before resending.';
  }

  const patch = sent
    ? { receipt_sent_at: new Date().toISOString(), receipt_error: null }
    : { receipt_claimed_at: null, receipt_error: failure };
  await db.from('pos_orders').update(patch).eq('tenant_id', tenantId).eq('id', orderId);
}
