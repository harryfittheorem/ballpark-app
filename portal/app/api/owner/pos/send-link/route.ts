import { ownerRoute } from '@/lib/owner/scope';
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import {
  calculatePosTotals,
  formatPosOrderSummary,
  normalizeProductCategory,
  type PromoSpec,
} from '@/lib/pos/calculations';
import {
  buildStatementDescriptorSuffix,
  calculateOneOffApplicationFeeCents,
  loadTenantProcessingFeeConfig,
} from '@/lib/stripe/processingFees';
import { platformCustomerId } from '@/lib/pos/savedCard';
import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail } from '@/lib/email';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_VERSION = '2024-06-20';
const STRIPE_MIN_CHARGE_CENTS = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') return null;
  return UUID_RE.test(trimmed) ? trimmed : null;
}

type RequestItem =
  | { item_type: 'catalog'; product_id: string; quantity: number }
  | { item_type: 'custom'; name: string; unit_price_cents: number; quantity: number; category?: string };

type SendPosLinkBody = {
  location_id?: string | null;
  customer_type?: 'family' | 'walk_in';
  family_id?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  promo_code?: string | null;
  notes?: string | null;
  idempotency_key?: string | null;
  items?: RequestItem[];
  /** Optional partial amount in cents for a split-pay card link leg. */
  amount_cents?: number | null;
};

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function formatDollars(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function resolveBaseUrl(req: NextRequest): string {
  const configured = (process.env.NEXT_PUBLIC_PORTAL_URL ?? process.env.NEXT_PUBLIC_SITE_URL)?.replace(/\/$/, '');
  if (configured) return configured;
  const proto = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '') ?? 'https';
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  return `${proto}://${host}`;
}

/**
 * POST /api/owner/pos/send-link
 * Creates a Stripe Checkout payment link scoped to the current POS cart total
 * (or a partial split-pay card leg) for ANY active member or walk-in customer.
 * Emails the link when a recipient email is available and always returns the
 * shareable `payment_url`.
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    return err(500, 'Stripe is not configured on this server.');
  }

  let body: SendPosLinkBody;
  try {
    body = (await req.json()) as SendPosLinkBody;
  } catch {
    return err(400, 'Invalid JSON body');
  }

  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) {
    return err(422, 'Cart is empty. Add at least one item before sending a payment link.');
  }

  const customerType: 'family' | 'walk_in' = body.customer_type === 'family' ? 'family' : 'walk_in';
  const idempotencyKey = (body.idempotency_key ?? '').trim() || `pos-link-${randomUUID()}`;
  const supabase = createServiceClient();

  type PosLocationRow = {
    id: string;
    name: string;
    email: string | null;
    stripe_account_id: string | null;
    stripe_onboarding_status: string | null;
    pos_tax_rate_bps?: number | null;
  };
  let locationRow: PosLocationRow | null = null;
  const requestedLocationId = asUuid(body.location_id);
  if (body.location_id && !requestedLocationId) {
    return err(400, 'A valid location is required.');
  }

  if (requestedLocationId) {
    const { data: loc, error: locErr } = await supabase
      .from('locations')
      .select('id, name, email, stripe_account_id, stripe_onboarding_status, pos_tax_rate_bps')
      .eq('id', requestedLocationId)
      .eq('tenant_id', auth.tenantId)
      .maybeSingle();
    if (locErr) {
      return err(500, 'Could not load location payment settings. Please try again.');
    }
    locationRow = (loc as PosLocationRow | null) ?? null;
  } else {
    const { data: locs, error: locErr } = await supabase
      .from('locations')
      .select('id, name, email, stripe_account_id, stripe_onboarding_status, pos_tax_rate_bps')
      .eq('tenant_id', auth.tenantId)
      .eq('stripe_onboarding_status', 'connected')
      .limit(1);
    if (locErr) {
      return err(500, 'Could not load location payment settings. Please try again.');
    }
    locationRow = ((locs?.[0] as PosLocationRow | undefined) ?? null);
  }

  if (!locationRow || locationRow.stripe_onboarding_status !== 'connected' || !locationRow.stripe_account_id) {
    return err(
      422,
      'This location does not have a connected Stripe account. Complete Stripe Connect setup in Payments before sending payment links.',
    );
  }

  const connectedAccountId = locationRow.stripe_account_id;
  const taxRateBps = locationRow.pos_tax_rate_bps ?? 0;

  let familyId: string | null = null;
  let customerName = (body.customer_name ?? '').trim() || null;
  let recipientEmail = (body.customer_email ?? '').trim() || null;
  let customerCandidates: Array<string | null> = [];

  if (customerType === 'family') {
    const familyUuid = asUuid(body.family_id);
    if (!familyUuid) {
      return err(422, 'Select a family or switch to Walk-in Customer mode.');
    }
    const { data: fam, error: famErr } = await supabase
      .from('families')
      .select('id, parent_first_name, parent_last_name, parent_email, stripe_customer_id, stripe_connected_customer_id')
      .eq('id', familyUuid)
      .eq('tenant_id', auth.tenantId)
      .maybeSingle();

    if (famErr || !fam) {
      return err(404, 'Selected family was not found.');
    }
    const f = fam as {
      id: string;
      parent_first_name: string | null;
      parent_last_name: string | null;
      parent_email: string | null;
      stripe_customer_id: string | null;
      stripe_connected_customer_id: string | null;
    };
    familyId = f.id;
    customerName = customerName || [f.parent_first_name, f.parent_last_name].filter(Boolean).join(' ').trim() || 'Member';
    recipientEmail = recipientEmail || f.parent_email?.trim() || null;
    customerCandidates = [f.stripe_customer_id, f.stripe_connected_customer_id];
  } else {
    customerName = customerName || 'Walk-in Customer';
  }

  if (recipientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    return err(422, 'Enter a valid email address for the payment link.');
  }

  // Validate and price cart items authoritatively server-side
  const catalogIds = Array.from(
    new Set(
      items
        .filter((i): i is Extract<RequestItem, { item_type: 'catalog' }> => i.item_type === 'catalog')
        .map((i) => i.product_id),
    ),
  );
  const productsById = new Map<
    string,
    { id: string; name: string; category: string; dollar_price_cents: number | null; is_purchasable: boolean; is_active: boolean }
  >();
  if (catalogIds.length > 0) {
    const { data: prodRows, error: prodErr } = await supabase
      .from('products')
      .select('id, name, category, dollar_price_cents, is_purchasable, is_active')
      .eq('tenant_id', auth.tenantId)
      .in('id', catalogIds);
    if (prodErr) return err(500, 'Could not load catalog items.');
    for (const p of prodRows ?? []) {
      const row = p as {
        id: string;
        name: string;
        category: string;
        dollar_price_cents: number | null;
        is_purchasable: boolean;
        is_active: boolean;
      };
      productsById.set(row.id, row);
    }
  }

  const resolvedItems: Array<{ name: string; category: string; quantity: number; unit_price_cents: number }> = [];
  for (const item of items) {
    const qty = Math.round(Number(item.quantity));
    if (!Number.isInteger(qty) || qty <= 0 || qty > 100) {
      return err(422, 'Item quantity must be between 1 and 100.');
    }
    if (item.item_type === 'catalog') {
      const prod = productsById.get(item.product_id);
      if (!prod) return err(404, 'One or more catalog products were not found.');
      if (!prod.is_active) return err(422, `"${prod.name}" is inactive and cannot be sold.`);
      if (!prod.is_purchasable || !prod.dollar_price_cents || prod.dollar_price_cents <= 0) {
        return err(422, `"${prod.name}" does not have a retail cash price configured.`);
      }
      resolvedItems.push({
        name: prod.name,
        category: prod.category,
        quantity: qty,
        unit_price_cents: prod.dollar_price_cents,
      });
    } else {
      const customName = (item.name ?? '').trim();
      const unitCents = Math.round(Number(item.unit_price_cents));
      if (!customName) return err(422, 'Custom line items require a description.');
      if (!Number.isInteger(unitCents) || unitCents <= 0) {
        return err(422, `Custom item "${customName}" must have a price greater than $0.00.`);
      }
      resolvedItems.push({
        name: customName,
        category: item.category === 'other' ? 'other' : normalizeProductCategory(item.category ?? 'misc'),
        quantity: qty,
        unit_price_cents: unitCents,
      });
    }
  }

  let promoSpec: PromoSpec | null = null;
  if (body.promo_code && body.promo_code.trim()) {
    const { data: promoRows } = await supabase
      .from('promo_codes')
      .select('id, code, discount_type, discount_value, max_redemptions, redemptions_used, expires_at, is_active')
      .eq('tenant_id', auth.tenantId)
      .ilike('code', body.promo_code.trim())
      .limit(1);

    const promo = promoRows?.[0] as {
      discount_type: 'percent' | 'fixed';
      discount_value: number;
      max_redemptions: number | null;
      redemptions_used: number;
      expires_at: string | null;
      is_active: boolean;
    } | undefined;
    if (!promo || !promo.is_active) return err(422, 'Promo code is invalid or inactive.');
    if (promo.expires_at && new Date(promo.expires_at).getTime() <= Date.now()) {
      return err(422, 'Promo code has expired.');
    }
    if (promo.max_redemptions !== null && promo.redemptions_used >= promo.max_redemptions) {
      return err(422, 'Promo code has reached its redemption limit.');
    }
    promoSpec = { discountType: promo.discount_type, discountValue: promo.discount_value };
  }

  const totals = calculatePosTotals(
    resolvedItems.map((i) => ({ quantity: i.quantity, unitPriceCents: i.unit_price_cents })),
    promoSpec,
    taxRateBps,
  );

  let chargeCents = totals.totalCents;
  let isPartialSplit = false;
  if (body.amount_cents !== undefined && body.amount_cents !== null) {
    const parsed = Math.round(Number(body.amount_cents));
    if (!Number.isInteger(parsed) || parsed < STRIPE_MIN_CHARGE_CENTS || parsed > totals.totalCents) {
      return err(
        422,
        `Payment link amount must be between ${formatDollars(STRIPE_MIN_CHARGE_CENTS)} and ${formatDollars(totals.totalCents)}.`,
      );
    }
    chargeCents = parsed;
    isPartialSplit = parsed < totals.totalCents;
  }

  if (chargeCents < STRIPE_MIN_CHARGE_CENTS) {
    return err(422, `Payment link total must be at least ${formatDollars(STRIPE_MIN_CHARGE_CENTS)}.`);
  }

  const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), chargeCents);
  if (ceilingRefusal) return err(403, ceilingRefusal);

  const itemSummary = formatPosOrderSummary(resolvedItems);
  const lineTitle = isPartialSplit ? `Card portion — ${itemSummary}` : itemSummary;
  const feeConfig = await loadTenantProcessingFeeConfig(supabase, auth.tenantId);
  const applicationFeeCents = calculateOneOffApplicationFeeCents(chargeCents, feeConfig);
  const statementSuffix = buildStatementDescriptorSuffix(locationRow.name);
  const baseUrl = resolveBaseUrl(req);

  const sessionParams = new URLSearchParams({
    mode: 'payment',
    'payment_method_types[]': 'card',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(chargeCents),
    'line_items[0][price_data][product_data][name]': lineTitle.slice(0, 180),
    'line_items[0][quantity]': '1',
    'payment_intent_data[application_fee_amount]': String(applicationFeeCents),
    'payment_intent_data[on_behalf_of]': connectedAccountId,
    'payment_intent_data[transfer_data][destination]': connectedAccountId,
    'payment_intent_data[description]': lineTitle.slice(0, 180),
    'payment_intent_data[metadata][tenant_id]': auth.tenantId,
    'payment_intent_data[metadata][location_id]': locationRow.id,
    'payment_intent_data[metadata][revenue_category]': 'retail',
    'payment_intent_data[metadata][customer_type]': customerType,
    'payment_intent_data[metadata][pos_source]': 'pos_payment_link',
    success_url: `${baseUrl}/?pos_payment=success`,
    cancel_url: `${baseUrl}/?pos_payment=cancelled`,
  });
  if (statementSuffix) sessionParams.set('payment_intent_data[statement_descriptor_suffix]', statementSuffix);
  if (familyId) sessionParams.set('payment_intent_data[metadata][family_id]', familyId);
  if (customerName) sessionParams.set('payment_intent_data[metadata][customer_name]', customerName);
  let stripePlatformCustomerId: string | null = null;
  try {
    // Checkout runs on the platform account, so a location-account customer cannot be attached.
    stripePlatformCustomerId = await platformCustomerId(async (path) => {
      const res = await fetch(`https://api.stripe.com/v1/${path}`, {
        headers: { Authorization: `Bearer ${stripeKey}`, 'Stripe-Version': STRIPE_VERSION },
      });
      return { ok: res.ok, status: res.status, data: (await res.json()) as Record<string, unknown> };
    }, customerCandidates);
  } catch {
    return err(502, 'Could not reach Stripe. No payment link was created.');
  }
  if (stripePlatformCustomerId) {
    sessionParams.set('customer', stripePlatformCustomerId);
  } else if (recipientEmail) {
    sessionParams.set('customer_email', recipientEmail);
  }

  const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeKey}`,
      'Stripe-Version': STRIPE_VERSION,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': `pos-link-${idempotencyKey}`,
    },
    body: sessionParams.toString(),
  });
  const stripeData = (await stripeRes.json()) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };

  if (!stripeRes.ok || !stripeData.id || !stripeData.url) {
    return err(
      stripeRes.status >= 400 && stripeRes.status < 500 ? 402 : 502,
      stripeData.error?.message ?? 'Could not create Stripe payment link.',
    );
  }

  let emailSent = false;
  if (recipientEmail && process.env.RESEND_API_KEY) {
    const { data: tenantRow } = await supabase.from('tenants').select('name').eq('id', auth.tenantId).maybeSingle();
    const businessName = locationRow.name || (tenantRow as { name?: string } | null)?.name || 'Infinite Hitting';
    const branding = await resolveEmailBranding(supabase, {
      tenantId: auth.tenantId,
      locationId: locationRow.id,
      businessNameOverride: businessName,
      replyToEmailOverride: locationRow.email,
    });
    const sender = buildEmailSender({ businessName, replyToEmail: locationRow.email });
    const html = renderEmailLayout({
      theme: branding.theme,
      businessName: branding.businessName,
      logoUrl: branding.logoUrl,
      locationName: branding.locationName,
      eyebrow: 'Payment Link',
      heading: `Complete Your Payment`,
      subtitle: `${branding.businessName} sent you a secure payment link for ${lineTitle}.`,
      details: [
        { label: 'Item', value: lineTitle },
        { label: 'Amount Due', value: formatDollars(chargeCents), emphasize: true, tone: 'accent' },
      ],
      cta: { label: `Pay ${formatDollars(chargeCents)} Now`, url: stripeData.url },
      paragraphs: [
        `Click the button above to complete your payment securely with Stripe. Nothing is charged until you submit your card.`,
      ],
    });
    const sendResult = await sendResendEmail({
      to: recipientEmail,
      subject: `Payment link for ${lineTitle} — ${formatDollars(chargeCents)}`,
      text: `Complete your payment of ${formatDollars(chargeCents)} for ${lineTitle} at ${businessName}: ${stripeData.url}`,
      html,
      ...sender,
    }).catch(() => ({ ok: false as const }));
    emailSent = sendResult.ok;
  }

  const amountLabel = formatDollars(chargeCents);
  const message = emailSent && recipientEmail
    ? `Payment link emailed to ${recipientEmail} for ${amountLabel}. Nothing was charged yet.`
    : `Payment link ready for ${amountLabel}. Share the link to collect payment.`;

  return NextResponse.json({
    ok: true,
    payment_url: stripeData.url,
    checkout_session_id: stripeData.id,
    amount_cents: chargeCents,
    email_sent: emailSent,
    recipient_email: recipientEmail,
    message,
  });
}

export const POST = ownerRoute(onPOST);
