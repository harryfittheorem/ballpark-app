/**
 * Pure calculation, formatting, and validation helpers for Front-Desk POS sales.
 * Kept framework-agnostic so both API routes and unit tests can import directly.
 */

export const PRODUCT_CATEGORIES = [
  'apparel',
  'equipment',
  'gear',
  'drop_in',
  'concessions',
  'sessions',
  'experience',
  'misc',
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const PRODUCT_CATEGORY_LABELS: Record<ProductCategory, string> = {
  apparel: 'Apparel',
  equipment: 'Equipment',
  gear: 'Gear',
  drop_in: 'Drop-In',
  concessions: 'Concessions',
  sessions: 'Sessions',
  experience: 'Experience',
  misc: 'Misc',
};

export type PosLineItemInput = {
  itemType: 'catalog' | 'custom';
  productId?: string | null;
  name: string;
  sku?: string | null;
  category?: string | null;
  quantity: number;
  unitPriceCents: number;
};

export type PromoSpec = {
  discountType: 'percent' | 'fixed';
  /** For percent: 1-100; for fixed: amount in cents */
  discountValue: number;
};

export type PosTotals = {
  subtotalCents: number;
  discountCents: number;
  taxableCents: number;
  taxRateBps: number;
  taxCents: number;
  totalCents: number;
};

export function normalizeProductCategory(raw: string | null | undefined): ProductCategory {
  const cleaned = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if ((PRODUCT_CATEGORIES as readonly string[]).includes(cleaned)) {
    return cleaned as ProductCategory;
  }
  if (cleaned === 'experiences') return 'experience';
  if (cleaned === 'dropin' || cleaned === 'drop_ins') return 'drop_in';
  if (cleaned === 'merch' || cleaned === 'merchandise') return 'apparel';
  return 'misc';
}

export function calculatePromoDiscountCents(subtotalCents: number, promo: PromoSpec | null | undefined): number {
  if (!promo || subtotalCents <= 0) return 0;
  if (promo.discountType === 'percent') {
    const pct = Math.max(0, Math.min(100, promo.discountValue));
    return Math.min(subtotalCents, Math.round((subtotalCents * pct) / 100));
  }
  const fixed = Math.max(0, Math.round(promo.discountValue));
  return Math.min(subtotalCents, fixed);
}

export function calculatePosTotals(
  items: ReadonlyArray<{ quantity: number; unitPriceCents: number }>,
  promo?: PromoSpec | null,
  taxRateBps = 0,
): PosTotals {
  let subtotalCents = 0;
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Item quantity must be a positive integer');
    }
    if (!Number.isInteger(item.unitPriceCents) || item.unitPriceCents < 0) {
      throw new Error('Item price must be a non-negative integer in cents');
    }
    subtotalCents += item.quantity * item.unitPriceCents;
  }

  const safeTaxRateBps = Math.max(0, Math.min(2500, Math.round(taxRateBps || 0)));
  const discountCents = calculatePromoDiscountCents(subtotalCents, promo);
  const taxableCents = Math.max(0, subtotalCents - discountCents);
  const taxCents = safeTaxRateBps > 0 ? Math.round((taxableCents * safeTaxRateBps) / 10000) : 0;
  const totalCents = taxableCents + taxCents;

  return {
    subtotalCents,
    discountCents,
    taxableCents,
    taxRateBps: safeTaxRateBps,
    taxCents,
    totalCents,
  };
}

export function formatPosOrderSummary(
  items: ReadonlyArray<{ name: string; quantity: number }>,
): string {
  if (items.length === 0) return 'Retail Sale';
  const parts = items.slice(0, 3).map((item) =>
    item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name,
  );
  const suffix = items.length > 3 ? ` +${items.length - 3} more` : '';
  return `Retail · ${parts.join(', ')}${suffix}`;
}

export function derivePosRevenueCategory(
  items: ReadonlyArray<{ category?: string | null }>,
): 'retail' | 'drop_in' | 'misc' {
  if (items.length > 0 && items.every((i) => i.category === 'drop_in')) {
    return 'drop_in';
  }
  if (items.length > 0 && items.every((i) => i.category === 'misc' || i.category === 'other')) {
    return 'misc';
  }
  return 'retail';
}

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function buildPosReceiptEmail(opts: {
  businessName: string;
  locationName?: string | null;
  customerName?: string | null;
  orderId: string;
  items: ReadonlyArray<{ name: string; quantity: number; unitPriceCents: number; lineTotalCents: number }>;
  subtotalCents: number;
  discountCents: number;
  promoCode?: string | null;
  taxCents: number;
  totalCents: number;
  cardBrand?: string | null;
  cardLast4?: string | null;
  paidAtIso: string;
}): { subject: string; text: string; html: string } {
  const shortOrder = opts.orderId.slice(0, 8).toUpperCase();
  const dateLabel = new Date(opts.paidAtIso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const cardLine = opts.cardBrand && opts.cardLast4
    ? `${opts.cardBrand.toUpperCase()} ending in ${opts.cardLast4}`
    : 'Card';

  const subject = `Receipt from ${opts.businessName} — ${formatUsd(opts.totalCents)}`;

  const textLines = [
    `Receipt from ${opts.businessName}${opts.locationName ? ` (${opts.locationName})` : ''}`,
    `Order #${shortOrder} · ${dateLabel}`,
    opts.customerName ? `Customer: ${opts.customerName}` : null,
    '',
    'Items:',
    ...opts.items.map(
      (item) => `  - ${item.name} ×${item.quantity} (${formatUsd(item.unitPriceCents)} ea) — ${formatUsd(item.lineTotalCents)}`,
    ),
    '',
    `Subtotal: ${formatUsd(opts.subtotalCents)}`,
    opts.discountCents > 0
      ? `Discount${opts.promoCode ? ` (${opts.promoCode})` : ''}: -${formatUsd(opts.discountCents)}`
      : null,
    opts.taxCents > 0 ? `Tax: ${formatUsd(opts.taxCents)}` : null,
    `Total Paid: ${formatUsd(opts.totalCents)}`,
    `Payment Method: ${cardLine}`,
    '',
    'Thank you for your purchase!',
  ].filter((l): l is string => l !== null);

  const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const itemRowsHtml = opts.items
    .map(
      (item) => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #2f2d2b;color:#FAF6E8;font-size:13px;">
          ${escapeHtml(item.name)} <span style="color:#A8A3A0;">×${item.quantity}</span>
        </td>
        <td style="padding:8px 0;border-bottom:1px solid #2f2d2b;color:#FAF6E8;font-size:13px;text-align:right;font-family:monospace;">
          ${formatUsd(item.lineTotalCents)}
        </td>
      </tr>`,
    )
    .join('');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:28px;">
      <div style="border-bottom:1px solid #2f2d2b;padding-bottom:16px;margin-bottom:20px;">
        <div style="font-size:20px;font-weight:800;color:#F1E5AD;letter-spacing:1px;">${escapeHtml(opts.businessName)}</div>
        ${opts.locationName ? `<div style="font-size:12px;color:#A8A3A0;margin-top:4px;">${escapeHtml(opts.locationName)}</div>` : ''}
        <div style="font-size:12px;color:#A8A3A0;margin-top:4px;">Receipt #${shortOrder} · ${escapeHtml(dateLabel)}</div>
      </div>
      ${opts.customerName ? `<p style="font-size:13px;color:#D6D1CC;margin:0 0 16px;">Thank you, <strong>${escapeHtml(opts.customerName)}</strong>.</p>` : ''}
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
        <tbody>${itemRowsHtml}</tbody>
      </table>
      <div style="background:#262422;border-radius:8px;padding:14px;font-size:13px;">
        <div style="display:flex;justify-content:space-between;margin-bottom:6px;color:#B0ABA8;">
          <span>Subtotal</span><span style="font-family:monospace;">${formatUsd(opts.subtotalCents)}</span>
        </div>
        ${opts.discountCents > 0 ? `
        <div style="display:flex;justify-content:space-between;margin-bottom:6px;color:#4CAF8A;">
          <span>Discount${opts.promoCode ? ` (${escapeHtml(opts.promoCode)})` : ''}</span>
          <span style="font-family:monospace;">-${formatUsd(opts.discountCents)}</span>
        </div>` : ''}
        ${opts.taxCents > 0 ? `
        <div style="display:flex;justify-content:space-between;margin-bottom:6px;color:#B0ABA8;">
          <span>Tax</span><span style="font-family:monospace;">${formatUsd(opts.taxCents)}</span>
        </div>` : ''}
        <div style="display:flex;justify-content:space-between;padding-top:8px;margin-top:8px;border-top:1px solid #3a3734;font-size:16px;font-weight:700;color:#F1E5AD;">
          <span>Total Paid</span><span style="font-family:monospace;">${formatUsd(opts.totalCents)}</span>
        </div>
        <div style="font-size:11px;color:#A8A3A0;margin-top:8px;">Paid via ${escapeHtml(cardLine)}</div>
      </div>
      <p style="font-size:11px;color:#88837E;margin:20px 0 0;text-align:center;">
        Questions about this receipt? Reply directly to this email.
      </p>
    </div>
  `;

  return { subject, text: textLines.join('\n'), html };
}
