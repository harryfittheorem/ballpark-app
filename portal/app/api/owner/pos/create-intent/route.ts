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
import { findSavedCard, platformCustomerId, type SavedCard, type StripeGet } from '@/lib/pos/savedCard';
import { paidOrderResult, finalizePaidPosOrder, type PosOrderItemRecord, type PosOrderRecord } from '@/lib/pos/finalizeOrder';
import {
  buildStatementDescriptorSuffix,
  calculateOneOffApplicationFeeCents,
  loadTenantProcessingFeeConfig,
} from '@/lib/stripe/processingFees';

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

type CreatePosIntentBody = {
  location_id?: string;
  customer_type?: 'family' | 'walk_in';
  family_id?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  receipt_email?: string | null;
  payment_mode?: 'saved_card' | 'new_card';
  promo_code?: string | null;
  notes?: string | null;
  idempotency_key?: string | null;
  items?: RequestItem[];
  /** Optional partial card amount in cents for split payments (e.g. $49 card + $100 cash). */
  split_card_amount_cents?: number | null;
};

function err(status: number, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

async function stripeRequest(
  path: string,
  stripeKey: string,
  opts: { method?: 'GET' | 'POST'; params?: URLSearchParams; idempotencyKey?: string; stripeAccount?: string } = {},
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${stripeKey}`,
    'Stripe-Version': STRIPE_VERSION,
  };
  if (opts.stripeAccount) {
    headers['Stripe-Account'] = opts.stripeAccount;
  }
  if (opts.method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  if (opts.idempotencyKey) {
    headers['Idempotency-Key'] = opts.idempotencyKey;
  }

  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.method === 'POST' ? opts.params?.toString() : undefined,
  });
  const data = (await res.json()) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

/**
 * POST /api/owner/pos/create-intent
 * Creates a front-desk POS order and Stripe Connect PaymentIntent with idempotency.
 * Supports:
 *  - Existing family saved card (off_session immediate confirmation)
 *  - New card via Stripe Elements (for walk-ins or families using a different card)
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    return err(500, 'Stripe is not configured on this server.');
  }

  let body: CreatePosIntentBody;
  try {
    body = (await req.json()) as CreatePosIntentBody;
  } catch {
    return err(400, 'Invalid JSON body');
  }

  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) {
    return err(422, 'Cart is empty. Add at least one item before checking out.');
  }

  const customerType: 'family' | 'walk_in' = body.customer_type === 'family' ? 'family' : 'walk_in';
  const paymentMode: 'saved_card' | 'new_card' =
    customerType === 'family' && body.payment_mode === 'saved_card' ? 'saved_card' : 'new_card';

  const idempotencyKey = (body.idempotency_key ?? '').trim() || `pos-${randomUUID()}`;
  const supabase = createServiceClient();

  // ── 1. Resolve & verify connected Stripe location ──────────────────────────
  type PosLocationRow = {
    id: string;
    name: string;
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
    const { data: loc } = await supabase
      .from('locations')
      .select('id, name, stripe_account_id, stripe_onboarding_status, pos_tax_rate_bps')
      .eq('id', requestedLocationId)
      .eq('tenant_id', auth.tenantId)
      .maybeSingle();
    locationRow = (loc as PosLocationRow | null) ?? null;
  } else {
    const { data: locs } = await supabase
      .from('locations')
      .select('id, name, stripe_account_id, stripe_onboarding_status, pos_tax_rate_bps')
      .eq('tenant_id', auth.tenantId)
      .eq('stripe_onboarding_status', 'connected')
      .limit(1);
    locationRow = ((locs?.[0] as PosLocationRow | undefined) ?? null);
  }

  if (
    !locationRow ||
    locationRow.stripe_onboarding_status !== 'connected' ||
    !locationRow.stripe_account_id
  ) {
    return err(
      422,
      'This location does not have a connected Stripe account. Complete Stripe Connect setup in Payments before ringing up card sales.',
    );
  }
  const connectedAccountId = locationRow.stripe_account_id;
  const taxRateBps = locationRow.pos_tax_rate_bps ?? 0;

  // ── 3. Verify family if customer_type === 'family' ─────────────────────────
  let familyId: string | null = null;
  let customerName = (body.customer_name ?? '').trim() || null;
  let customerEmail = (body.customer_email ?? '').trim() || null;
  let stripePlatformCustomerId: string | null = null;
  let stripeConnectedCustomerId: string | null = null;

  if (customerType === 'family') {
    const familyUuid = asUuid(body.family_id);
    if (!familyUuid) {
      return err(422, 'Select a family or switch to Walk-in Customer mode.');
    }
    const { data: fam, error: famErr } = await supabase
      .from('families')
      .select('id, parent_first_name, parent_last_name, parent_email, primary_location_id, stripe_customer_id, stripe_connected_customer_id')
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
      primary_location_id: string | null;
      stripe_customer_id: string | null;
      stripe_connected_customer_id: string | null;
    };
    familyId = f.id;
    customerName = customerName || [f.parent_first_name, f.parent_last_name].filter(Boolean).join(' ').trim() || 'Family';
    customerEmail = paymentMode === 'saved_card' ? f.parent_email?.trim() || null : customerEmail || f.parent_email || null;
    stripePlatformCustomerId = f.stripe_customer_id;
    stripeConnectedCustomerId = f.stripe_connected_customer_id;

    if (paymentMode === 'saved_card' && !stripePlatformCustomerId && !stripeConnectedCustomerId) {
      return err(422, 'This family does not have a saved card on file. Use "New Card" instead.');
    }
  } else {
    customerName = customerName || 'Walk-in Customer';
  }

  // A paid order is immutable. Replay before stock or promo changes can mask it.
  const { data: existingOrder } = await supabase
    .from('pos_orders')
    .select(
      'id, status, location_id, family_id, payment_mode, promo_code, stripe_payment_intent_id, stripe_account_id, subtotal_cents, discount_cents, tax_cents, total_cents',
    )
    .eq('tenant_id', auth.tenantId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (existingOrder) {
    const ex = existingOrder as {
      id: string;
      status: string;
      location_id: string | null;
      family_id: string | null;
      payment_mode: string;
      promo_code: string | null;
      stripe_payment_intent_id: string | null;
      stripe_account_id: string | null;
      subtotal_cents: number;
      discount_cents: number;
      tax_cents: number;
      total_cents: number;
    };
    if (ex.location_id !== locationRow.id || ex.family_id !== familyId || ex.payment_mode !== paymentMode) {
      return err(409, 'This checkout key belongs to a different order.');
    }
    if (ex.status === 'paid') {
      return NextResponse.json({
        ok: true,
        status: 'succeeded',
        already_recorded: true,
        ...await paidOrderResult(supabase, auth.tenantId, ex.id),
        order_id: ex.id,
        payment_intent_id: ex.stripe_payment_intent_id,
        subtotal_cents: ex.subtotal_cents,
        discount_cents: ex.discount_cents,
        tax_cents: ex.tax_cents,
        total_cents: ex.total_cents,
      });
    }
  }

  // ── 4. Validate and price cart items authoritatively server-side ───────────
  const catalogIds = Array.from(
    new Set(
      items
        .filter((i): i is Extract<RequestItem, { item_type: 'catalog' }> => i.item_type === 'catalog')
        .map((i) => i.product_id),
    ),
  );

  const productsById = new Map<
    string,
    {
      id: string;
      name: string;
      sku: string | null;
      category: string;
      dollar_price_cents: number | null;
      is_purchasable: boolean;
      is_active: boolean;
      inventory_count: number | null;
    }
  >();

  if (catalogIds.length > 0) {
    const { data: prodRows, error: prodErr } = await supabase
      .from('products')
      .select('id, name, sku, category, dollar_price_cents, is_purchasable, is_active, inventory_count')
      .eq('tenant_id', auth.tenantId)
      .in('id', catalogIds);

    if (prodErr) {
      return err(500, 'Could not load catalog items.');
    }
    for (const p of prodRows ?? []) {
      const row = p as {
        id: string;
        name: string;
        sku: string | null;
        category: string;
        dollar_price_cents: number | null;
        is_purchasable: boolean;
        is_active: boolean;
        inventory_count: number | null;
      };
      productsById.set(row.id, row);
    }
  }

  // Track aggregate quantity per catalog product to verify stock
  const qtyByProduct = new Map<string, number>();
  const resolvedItems: Array<{
    product_id: string | null;
    item_type: 'catalog' | 'custom';
    name: string;
    sku: string | null;
    category: string;
    quantity: number;
    unit_price_cents: number;
    line_total_cents: number;
  }> = [];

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
      const totalRequested = (qtyByProduct.get(prod.id) ?? 0) + qty;
      qtyByProduct.set(prod.id, totalRequested);
      if (prod.inventory_count !== null && totalRequested > prod.inventory_count) {
        return err(
          422,
          `Insufficient stock for "${prod.name}" (${prod.inventory_count} available, ${totalRequested} requested).`,
        );
      }

      resolvedItems.push({
        product_id: prod.id,
        item_type: 'catalog',
        name: prod.name,
        sku: prod.sku,
        category: prod.category,
        quantity: qty,
        unit_price_cents: prod.dollar_price_cents,
        line_total_cents: prod.dollar_price_cents * qty,
      });
    } else {
      const customName = (item.name ?? '').trim();
      const unitCents = Math.round(Number(item.unit_price_cents));
      if (!customName) return err(422, 'Custom line items require a description.');
      if (!Number.isInteger(unitCents) || unitCents <= 0) {
        return err(422, `Custom item "${customName}" must have a price greater than $0.00.`);
      }
      resolvedItems.push({
        product_id: null,
        item_type: 'custom',
        name: customName,
        sku: null,
        category: item.category === 'other' ? 'other' : normalizeProductCategory(item.category ?? 'misc'),
        quantity: qty,
        unit_price_cents: unitCents,
        line_total_cents: unitCents * qty,
      });
    }
  }

  // ── 5. Validate optional promo code server-side ────────────────────────────
  let promoCodeId: string | null = null;
  let promoCodeStr: string | null = null;
  let promoSpec: PromoSpec | null = null;

  if (body.promo_code && body.promo_code.trim()) {
    const { data: promoRows } = await supabase
      .from('promo_codes')
      .select('id, code, discount_type, discount_value, max_redemptions, redemptions_used, expires_at, is_active')
      .eq('tenant_id', auth.tenantId)
      .ilike('code', body.promo_code.trim())
      .limit(1);

    const promo = promoRows?.[0] as {
      id: string;
      code: string;
      discount_type: 'percent' | 'fixed';
      discount_value: number;
      max_redemptions: number | null;
      redemptions_used: number;
      expires_at: string | null;
      is_active: boolean;
    } | undefined;

    if (!promo || !promo.is_active) {
      return err(422, 'Promo code is invalid or inactive.');
    }
    if (promo.expires_at && new Date(promo.expires_at).getTime() <= Date.now()) {
      return err(422, 'Promo code has expired.');
    }
    if (promo.max_redemptions !== null && promo.redemptions_used >= promo.max_redemptions) {
      return err(422, 'Promo code has reached its redemption limit.');
    }

    promoCodeId = promo.id;
    promoCodeStr = promo.code;
    promoSpec = { discountType: promo.discount_type, discountValue: promo.discount_value };
  }

  // ── 6. Compute authoritative totals ────────────────────────────────────────
  const totals = calculatePosTotals(
    resolvedItems.map((i) => ({ quantity: i.quantity, unitPriceCents: i.unit_price_cents })),
    promoSpec,
    taxRateBps,
  );

  if (totals.totalCents < STRIPE_MIN_CHARGE_CENTS) {
    return err(
      422,
      `Card charge total must be at least $${(STRIPE_MIN_CHARGE_CENTS / 100).toFixed(2)}.`,
    );
  }

  let splitCardAmountCents: number | null = null;
  if (body.split_card_amount_cents !== undefined && body.split_card_amount_cents !== null) {
    const parsed = Math.round(Number(body.split_card_amount_cents));
    if (!Number.isInteger(parsed) || parsed < STRIPE_MIN_CHARGE_CENTS || parsed > totals.totalCents) {
      return err(
        422,
        `Split card amount must be between $${(STRIPE_MIN_CHARGE_CENTS / 100).toFixed(2)} and $${(totals.totalCents / 100).toFixed(2)}.`,
      );
    }
    splitCardAmountCents = parsed;
  }
  const chargeCents = splitCardAmountCents ?? totals.totalCents;
  const isPartialSplit = splitCardAmountCents !== null && splitCardAmountCents < totals.totalCents;

  // Owner-chosen agent payment limit, checked against the authoritative total
  // before any order or PaymentIntent exists (fails closed).
  const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), chargeCents);
  if (ceilingRefusal) return err(403, ceilingRefusal);

  // ── 6b. Guarded idempotency check (after authoritative pricing) ────────────
  // Only reuse a pending order when the location, payment mode, customer, promo,
  // and authoritative total still match. Reject with 409 if the cart changed.
  if (existingOrder) {
    const ex = existingOrder;
    const matchesRequest =
      ex.location_id === locationRow.id &&
      ex.family_id === familyId &&
      ex.payment_mode === paymentMode &&
      (ex.promo_code ?? null) === (promoCodeStr ?? null) &&
      ex.total_cents === chargeCents;

    if (!matchesRequest) {
      return err(
        409,
        'Cart or checkout details changed since this payment was started. Please retry checkout.',
      );
    }

    if (ex.status === 'pending' && ex.stripe_payment_intent_id) {
      let piLookup = await stripeRequest(`payment_intents/${ex.stripe_payment_intent_id}`, stripeKey);
      if (piLookup.status === 404) {
        piLookup = await stripeRequest(`payment_intents/${ex.stripe_payment_intent_id}`, stripeKey, { stripeAccount: connectedAccountId });
      }
      if (piLookup.ok && piLookup.data.status === 'succeeded') {
        // A previous request stopped between the charge and local recording.
        const { POST: confirm } = await import('../confirm/route');
        return confirm(new NextRequest(req.url, { method:'POST', headers:req.headers, body:JSON.stringify({order_id:ex.id}) }));
      }
      if (piLookup.ok && piLookup.data.client_secret) {
        return NextResponse.json({
          ok: true,
          status: piLookup.data.status,
          order_id: ex.id,
          payment_intent_id: ex.stripe_payment_intent_id,
          client_secret: piLookup.data.client_secret,
          connected_account_id: null,
          destination_account_id: ex.stripe_account_id,
          subtotal_cents: ex.subtotal_cents,
          discount_cents: ex.discount_cents,
          tax_cents: ex.tax_cents,
          total_cents: ex.total_cents,
        });
      }
    }
  }

  // Find which Stripe account holds the customer before writing an order.
  const stripeGet: StripeGet = (path, stripeAccount) => stripeRequest(path, stripeKey, { stripeAccount });
  const candidates = [stripePlatformCustomerId, stripeConnectedCustomerId];
  let savedCard: SavedCard | null = null;
  let attachCustomerId: string | null = null;
  try {
    if (paymentMode === 'saved_card') savedCard = await findSavedCard(stripeGet, candidates, connectedAccountId);
    else attachCustomerId = await platformCustomerId(stripeGet, candidates);
  } catch (e) {
    return err(502, e instanceof Error ? e.message : 'Could not check the saved card. Nothing was charged.');
  }
  if (paymentMode === 'saved_card' && !savedCard) {
    return err(422, 'The saved card could not be found for this location. Use Enter Card instead. Nothing was charged.');
  }
  const directCharge = savedCard?.scope === 'connected';

  // ── 7. Insert pending pos_orders + pos_order_items ─────────────────────────
  const receiptEmail = paymentMode === 'saved_card' ? customerEmail : (body.receipt_email ?? '').trim() || null;
  const { data: orderRow, error: orderErr } = await supabase
    .from('pos_orders')
    .insert({
      tenant_id: auth.tenantId,
      location_id: locationRow.id,
      family_id: familyId,
      sold_by_user_id: auth.userId,
      customer_type: customerType,
      customer_name: customerName,
      customer_email: customerEmail,
      payment_mode: paymentMode,
      subtotal_cents: totals.subtotalCents,
      discount_cents: totals.discountCents,
      tax_rate_bps: totals.taxRateBps,
      tax_cents: totals.taxCents,
      total_cents: chargeCents,
      promo_code_id: promoCodeId,
      promo_code: promoCodeStr,
      stripe_account_id: connectedAccountId,
      idempotency_key: idempotencyKey,
      receipt_email: receiptEmail,
      notes: [body.notes?.trim() || null, isPartialSplit ? 'Split payment card leg' : null].filter(Boolean).join(' · ') || null,
      status: 'pending',
    })
    .select('*')
    .single();

  if (orderErr || !orderRow) {
    return err(500, `Could not create POS order: ${orderErr?.message ?? 'unknown error'}`);
  }

  const order = orderRow as unknown as PosOrderRecord;

  const { error: itemsErr } = await supabase.from('pos_order_items').insert(
    resolvedItems.map((item) => ({
      pos_order_id: order.id,
      tenant_id: auth.tenantId,
      product_id: item.product_id,
      item_type: item.item_type,
      name: item.name,
      sku: item.sku,
      category: item.category,
      quantity: item.quantity,
      unit_price_cents: item.unit_price_cents,
      line_total_cents: item.line_total_cents,
    })),
  );

  if (itemsErr) {
    await supabase.from('pos_orders').delete().eq('id', order.id);
    return err(500, `Could not save POS line items: ${itemsErr.message}`);
  }

  const itemSummary = formatPosOrderSummary(resolvedItems);
  const chargeDescription = isPartialSplit ? `Card portion — ${itemSummary}` : itemSummary;

  // ── 8. Create Platform Destination Charge PaymentIntent ───────────────────
  const feeConfig = await loadTenantProcessingFeeConfig(supabase, auth.tenantId);
  const applicationFeeCents = calculateOneOffApplicationFeeCents(chargeCents, feeConfig);
  const statementSuffix = buildStatementDescriptorSuffix(locationRow.name);

  const piParams = new URLSearchParams({
    amount: String(chargeCents),
    currency: 'usd',
    'payment_method_types[]': 'card',
    description: chargeDescription,
    application_fee_amount: String(applicationFeeCents),
    on_behalf_of: connectedAccountId,
    'transfer_data[destination]': connectedAccountId,
    'metadata[pos_order_id]': order.id,
    'metadata[tenant_id]': auth.tenantId,
    'metadata[location_id]': locationRow.id,
    'metadata[revenue_category]': 'retail',
    'metadata[customer_type]': customerType,
  });
  if (statementSuffix) piParams.set('statement_descriptor_suffix', statementSuffix);
  if (familyId) piParams.set('metadata[family_id]', familyId);
  if (customerName) piParams.set('metadata[customer_name]', customerName);
  // Only the branded POS sender delivers receipts.

  if (savedCard) {
    piParams.set('customer', savedCard.customerId);
    piParams.set('payment_method', savedCard.paymentMethodId);
    piParams.set('confirm', 'true');
    piParams.set('off_session', 'true');
    piParams.append('expand[]', 'latest_charge');
    piParams.append('expand[]', 'payment_method');
  } else if (attachCustomerId) {
    // Platform customers work across every location under Destination Charges
    piParams.set('customer', attachCustomerId);
  }
  if (directCharge) {
    // The card only exists on the location's account, so charge it there.
    piParams.delete('on_behalf_of');
    piParams.delete('transfer_data[destination]');
    if (applicationFeeCents <= 0) piParams.delete('application_fee_amount');
  }

  const piRes = await stripeRequest('payment_intents', stripeKey, {
    method: 'POST',
    params: piParams,
    idempotencyKey: `pos-pi-${idempotencyKey}`,
    stripeAccount: directCharge ? connectedAccountId : undefined,
  });

  if (!piRes.ok || !piRes.data.id) {
    const stripeErr = piRes.data.error as { message?: string; code?: string } | undefined;
    const message = stripeErr?.message ?? `Stripe charge failed (${piRes.status})`;
    await supabase
      .from('pos_orders')
      .update({
        status: 'failed',
        failure_reason: message,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);
    return err(piRes.status >= 400 && piRes.status < 500 ? 402 : 502, message, {
      order_id: order.id,
      stripe_code: stripeErr?.code ?? null,
    });
  }

  const paymentIntentId = piRes.data.id as string;
  const piStatus = piRes.data.status as string;
  const clientSecret = (piRes.data.client_secret as string | undefined) ?? null;

  // Store the PaymentIntent ID on the order
  await supabase
    .from('pos_orders')
    .update({
      stripe_payment_intent_id: paymentIntentId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id);

  // If saved_card succeeded immediately, finalize atomically right here!
  if (piStatus === 'succeeded') {
    const latestCharge = piRes.data.latest_charge as
      | { payment_method_details?: { card?: { brand?: string; last4?: string } } }
      | undefined;
    const paymentMethod = piRes.data.payment_method as {card?:{brand?:string;last4?:string}} | undefined;
    const cardBrand = latestCharge?.payment_method_details?.card?.brand ?? paymentMethod?.card?.brand ?? null;
    const cardLast4 = latestCharge?.payment_method_details?.card?.last4 ?? paymentMethod?.card?.last4 ?? null;

    const finalized = await finalizePaidPosOrder({
      supabase,
      order: { ...order, stripe_payment_intent_id: paymentIntentId },
      items: resolvedItems as PosOrderItemRecord[],
      paymentIntentId,
      cardBrand,
      cardLast4,
    });

    return NextResponse.json({
      ok: true,
      status: 'succeeded',
      order_id: order.id,
      payment_intent_id: paymentIntentId,
      connected_account_id: null,
      destination_account_id: connectedAccountId,
      categories: resolvedItems.map(item => item.category),
      card_brand: cardBrand,
      card_last4: cardLast4,
      transaction_id: finalized.paymentEventId,
      receipt_sent_at: finalized.receiptSentAt,
      receipt_sent: finalized.receiptSent,
      receipt_error: finalized.receiptError ?? null,
      inventory_warnings: finalized.inventoryWarnings,
      subtotal_cents: totals.subtotalCents,
      discount_cents: totals.discountCents,
      tax_cents: totals.taxCents,
      total_cents: chargeCents,
      ...(isPartialSplit ? { cart_total_cents: totals.totalCents } : {}),
    });
  }

  // A saved card is charged without the cardholder present. Anything short of
  // success (for example a bank verification step) is not a sale.
  if (savedCard) {
    await stripeRequest(`payment_intents/${paymentIntentId}/cancel`, stripeKey, {
      method: 'POST',
      params: new URLSearchParams(),
      stripeAccount: directCharge ? connectedAccountId : undefined,
    });
    const message = 'The saved card needs the cardholder to verify it. Use Enter Card instead. Nothing was charged.';
    await supabase.from('pos_orders').update({ status: 'failed', failure_reason: message }).eq('id', order.id);
    return err(402, message, { order_id: order.id });
  }

  return NextResponse.json({
    ok: true,
    status: piStatus,
    order_id: order.id,
    payment_intent_id: paymentIntentId,
    client_secret: clientSecret,
    connected_account_id: null,
    destination_account_id: connectedAccountId,
    subtotal_cents: totals.subtotalCents,
    discount_cents: totals.discountCents,
    tax_cents: totals.taxCents,
    total_cents: chargeCents,
    ...(isPartialSplit ? { cart_total_cents: totals.totalCents } : {}),
  });
}

export const POST = ownerRoute(onPOST);
