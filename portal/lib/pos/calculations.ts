/**
 * Pure calculation, formatting, and validation helpers for Front-Desk POS sales.
 * Kept framework-agnostic so both API routes and unit tests can import directly.
 */

import {
  escapeEmailHtml,
  getEmailPalette,
  renderEmailLayout,
  type EmailTheme,
} from '../emailTheme';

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
  /** Overrides the card line for cash and split payments. */
  paymentLabel?: string | null;
  paidAtIso: string;
  theme?: EmailTheme | null;
  logoUrl?: string | null;
}): { subject: string; text: string; html: string } {
  const shortOrder = opts.orderId.slice(0, 8).toUpperCase();
  const dateLabel = new Date(opts.paidAtIso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const cardLine = opts.paymentLabel || (opts.cardBrand && opts.cardLast4
    ? `${opts.cardBrand.toUpperCase()} ending in ${opts.cardLast4}`
    : 'Card');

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

  const palette = getEmailPalette(opts.theme);

  const itemRowsHtml = opts.items
    .map(
      (item) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid ${palette.border};color:${palette.text};font-size:14px;">
          ${escapeEmailHtml(item.name)} <span style="color:${palette.textMuted};">×${item.quantity}</span>
        </td>
        <td style="padding:10px 0;border-bottom:1px solid ${palette.border};color:${palette.textBright};font-size:14px;text-align:right;font-family:monospace;font-weight:600;">
          ${formatUsd(item.lineTotalCents)}
        </td>
      </tr>`,
    )
    .join('');

  const bodyHtml = `
    ${opts.customerName ? `<p style="font-size:14px;color:${palette.text};margin:0 0 16px;">Thank you, <strong style="color:${palette.textBright};">${escapeEmailHtml(opts.customerName)}</strong>.</p>` : ''}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin-bottom:18px;">
      <tbody>${itemRowsHtml}</tbody>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background-color:${palette.surface2};border:1px solid ${palette.border};border-radius:10px;">
      <tr>
        <td style="padding:14px 18px;font-size:13px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">
            <tr>
              <td style="padding:4px 0;color:${palette.textMuted};">Subtotal</td>
              <td style="padding:4px 0;color:${palette.text};text-align:right;font-family:monospace;">${formatUsd(opts.subtotalCents)}</td>
            </tr>
            ${opts.discountCents > 0 ? `
            <tr>
              <td style="padding:4px 0;color:${palette.success};">Discount${opts.promoCode ? ` (${escapeEmailHtml(opts.promoCode)})` : ''}</td>
              <td style="padding:4px 0;color:${palette.success};text-align:right;font-family:monospace;">-${formatUsd(opts.discountCents)}</td>
            </tr>` : ''}
            ${opts.taxCents > 0 ? `
            <tr>
              <td style="padding:4px 0;color:${palette.textMuted};">Tax</td>
              <td style="padding:4px 0;color:${palette.text};text-align:right;font-family:monospace;">${formatUsd(opts.taxCents)}</td>
            </tr>` : ''}
            <tr>
              <td style="padding:10px 0 4px;border-top:1px solid ${palette.borderStrong};font-size:16px;font-weight:700;color:${palette.accent};">Total Paid</td>
              <td style="padding:10px 0 4px;border-top:1px solid ${palette.borderStrong};font-size:16px;font-weight:700;color:${palette.accent};text-align:right;font-family:monospace;">${formatUsd(opts.totalCents)}</td>
            </tr>
            <tr>
              <td colspan="2" style="padding:6px 0 0;font-size:12px;color:${palette.textMuted};">Paid via ${escapeEmailHtml(cardLine)}</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  `;

  const html = renderEmailLayout({
    theme: opts.theme,
    businessName: opts.businessName,
    logoUrl: opts.logoUrl,
    locationName: opts.locationName,
    eyebrow: 'Payment Receipt',
    heading: `Receipt #${shortOrder}`,
    subtitle: dateLabel,
    bodyHtml,
    footerNote: `Questions about this receipt? Reply directly to this email · ${opts.businessName}`,
  });

  return { subject, text: textLines.join('\n'), html };
}
