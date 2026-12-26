/**
 * One front-desk sale, however it is paid.
 *
 * A sale is one pos_orders row found again by its sale key, with one
 * pos_order_payments row per way of paying. Money is recorded only through the
 * pos_record_payment database function, so retries, webhooks and the reconcile
 * job cannot record the same collection twice.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { calculatePosTotals, formatUsd, normalizeProductCategory, type PromoSpec } from '@/lib/pos/calculations';
import { deliverReceipt } from '@/lib/pos/finalizeOrder';

export const STRIPE_VERSION = '2024-06-20';
export const STRIPE_MIN_CHARGE_CENTS = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function asUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

export class SaleError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export type RequestItem =
  | { item_type: 'catalog'; product_id: string; quantity: number }
  | { item_type: 'custom'; name: string; unit_price_cents: number; quantity: number; category?: string };

export type SaleBody = {
  location_id?: string | null;
  customer_type?: 'family' | 'walk_in';
  family_id?: string | null;
  kid_id?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  receipt_email?: string | null;
  /** Absent from published apps and pages, which keep their old receipt rules. */
  send_receipt?: boolean;
  payment_mode?: 'saved_card' | 'new_card';
  promo_code?: string | null;
  notes?: string | null;
  idempotency_key?: string | null;
  items?: RequestItem[];
  /** 1 or 2. Only retry-aware clients send it. */
  part_no?: number;
  /** Amount of this part when the sale is split. */
  amount_cents?: number | null;
  /** The total staff saw. A different server total is refused. */
  expected_total_cents?: number;
};

export type PosMethod = 'saved_card' | 'new_card' | 'cash' | 'link';

export type OrderRow = {
  id: string;
  tenant_id: string;
  location_id: string | null;
  family_id: string | null;
  kid_id: string | null;
  customer_type: 'family' | 'walk_in';
  customer_name: string | null;
  customer_email: string | null;
  payment_mode: string;
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  promo_code: string | null;
  stripe_account_id: string | null;
  stripe_payment_intent_id: string | null;
  idempotency_key: string;
  card_brand: string | null;
  card_last4: string | null;
  status: string;
  receipt_email: string | null;
  receipt_sent_at: string | null;
  receipt_error: string | null;
  fulfillment_error: string | null;
};

export type PartRow = {
  id: string;
  pos_order_id: string;
  part_no: number;
  method: PosMethod;
  amount_cents: number;
  status: 'pending' | 'paid' | 'failed' | 'cancelled';
  attempt: number;
  stripe_payment_intent_id: string | null;
  stripe_checkout_session_id: string | null;
  stripe_account_id: string | null;
  checkout_url: string | null;
  failure_reason: string | null;
};

export type StripeResult = { ok: boolean; status: number; data: Record<string, unknown> };
export type Stripe = (
  path: string,
  opts?: { method?: 'GET' | 'POST'; params?: URLSearchParams; idempotencyKey?: string; stripeAccount?: string },
) => Promise<StripeResult>;

/** Status 0 means Stripe could not be reached, so the outcome is unknown. */
export function stripeClient(stripeKey: string): Stripe {
  return async (path, opts = {}) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${stripeKey}`,
      'Stripe-Version': STRIPE_VERSION,
    };
    if (opts.stripeAccount) headers['Stripe-Account'] = opts.stripeAccount;
    if (opts.method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
    try {
      const res = await fetch(`https://api.stripe.com/v1/${path}`, {
        method: opts.method ?? 'GET',
        headers,
        body: opts.method === 'POST' ? opts.params?.toString() : undefined,
      });
      return { ok: res.ok, status: res.status, data: (await res.json()) as Record<string, unknown> };
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  };
}

// ── Location ────────────────────────────────────────────────────────────────

export type PosLocationRow = {
  id: string;
  name: string;
  email: string | null;
  stripe_account_id: string | null;
  stripe_onboarding_status: string | null;
  pos_tax_rate_bps: number | null;
};

export async function loadPosLocation(
  db: SupabaseClient,
  tenantId: string,
  rawId: unknown,
  stripePurpose: string | null,
): Promise<PosLocationRow> {
  const id = asUuid(rawId);
  if (rawId && !id) throw new SaleError(400, 'A valid location is required.');
  let query = db
    .from('locations')
    .select('id, name, email, stripe_account_id, stripe_onboarding_status, pos_tax_rate_bps')
    .eq('tenant_id', tenantId);
  query = id ? query.eq('id', id) : query.eq('stripe_onboarding_status', 'connected');
  const { data, error } = await query.limit(1);
  if (error) throw new SaleError(500, 'Could not load location payment settings. Please try again.');
  const location = (data?.[0] ?? null) as PosLocationRow | null;
  if (stripePurpose && (!location || location.stripe_onboarding_status !== 'connected' || !location.stripe_account_id)) {
    throw new SaleError(
      422,
      `This location does not have a connected Stripe account. Complete Stripe Connect setup in Payments before ${stripePurpose}.`,
    );
  }
  if (!location) throw new SaleError(404, 'That location was not found.');
  return location;
}

// ── Pricing ─────────────────────────────────────────────────────────────────

type ResolvedItem = {
  product_id: string | null;
  item_type: 'catalog' | 'custom';
  name: string;
  sku: string | null;
  category: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
  pack_session_type_id: string | null;
  pack_sessions: number | null;
};

type ProductRow = {
  id: string;
  name: string;
  sku: string | null;
  category: string;
  dollar_price_cents: number | null;
  is_purchasable: boolean;
  is_active: boolean;
  inventory_count: number | null;
  pack_session_type_id: string | null;
  pack_sessions: number | null;
};

export function unconfiguredPackMessage(name: string): string {
  return `"${name}" cannot be sold yet. Set its session type and number of sessions in the web POS catalog, or change its category to Drop-In if it adds no credits.`;
}

function itemKey(item: { product_id?: string | null; name?: string; unit_price_cents?: number; quantity: number }) {
  return item.product_id
    ? `c:${item.product_id}:${item.quantity}`
    : `x:${(item.name ?? '').trim()}:${item.unit_price_cents}:${item.quantity}`;
}

function sameItems(a: Parameters<typeof itemKey>[0][], b: Parameters<typeof itemKey>[0][]) {
  return a.map(itemKey).sort().join('|') === b.map(itemKey).sort().join('|');
}

async function resolveItems(db: SupabaseClient, tenantId: string, items: RequestItem[]): Promise<ResolvedItem[]> {
  const ids = Array.from(new Set(items.flatMap((item) => (item.item_type === 'catalog' ? [item.product_id] : []))));
  const products = new Map<string, ProductRow>();
  if (ids.length) {
    const { data, error } = await db
      .from('products')
      .select('id, name, sku, category, dollar_price_cents, is_purchasable, is_active, inventory_count, pack_session_type_id, pack_sessions')
      .eq('tenant_id', tenantId)
      .in('id', ids);
    if (error) throw new SaleError(500, 'Could not load catalog items.');
    for (const row of (data ?? []) as ProductRow[]) products.set(row.id, row);
  }

  const requested = new Map<string, number>();
  return items.map((item) => {
    const quantity = Math.round(Number(item.quantity));
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100) {
      throw new SaleError(422, 'Item quantity must be between 1 and 100.');
    }
    if (item.item_type !== 'catalog') {
      const name = (item.name ?? '').trim();
      const unit = Math.round(Number(item.unit_price_cents));
      if (!name) throw new SaleError(422, 'Custom line items require a description.');
      if (!Number.isInteger(unit) || unit <= 0) {
        throw new SaleError(422, `Custom item "${name}" must have a price greater than $0.00.`);
      }
      return {
        product_id: null, item_type: 'custom' as const, name, sku: null,
        category: item.category === 'other' ? 'other' : normalizeProductCategory(item.category ?? 'misc'),
        quantity, unit_price_cents: unit, line_total_cents: unit * quantity,
        pack_session_type_id: null, pack_sessions: null,
      };
    }
    const product = products.get(item.product_id);
    if (!product) throw new SaleError(404, 'One or more catalog products were not found.');
    if (!product.is_active) throw new SaleError(422, `"${product.name}" is inactive and cannot be sold.`);
    if (!product.is_purchasable || !product.dollar_price_cents || product.dollar_price_cents <= 0) {
      throw new SaleError(422, `"${product.name}" does not have a retail cash price configured.`);
    }
    const total = (requested.get(product.id) ?? 0) + quantity;
    requested.set(product.id, total);
    if (product.inventory_count !== null && product.inventory_count !== undefined && total > product.inventory_count) {
      throw new SaleError(422, `Insufficient stock for "${product.name}" (${product.inventory_count} available, ${total} requested).`);
    }
    const isPack = product.category === 'sessions' || product.pack_sessions != null;
    if (isPack && (!product.pack_sessions || !product.pack_session_type_id)) {
      throw new SaleError(422, unconfiguredPackMessage(product.name));
    }
    return {
      product_id: product.id, item_type: 'catalog' as const, name: product.name, sku: product.sku,
      category: product.category, quantity, unit_price_cents: product.dollar_price_cents,
      line_total_cents: product.dollar_price_cents * quantity,
      pack_session_type_id: isPack ? product.pack_session_type_id : null,
      pack_sessions: isPack ? product.pack_sessions : null,
    };
  });
}

async function resolvePromo(db: SupabaseClient, tenantId: string, code: string | null | undefined) {
  if (!code?.trim()) return { id: null, code: null, spec: null as PromoSpec | null };
  const { data } = await db
    .from('promo_codes')
    .select('id, code, discount_type, discount_value, max_redemptions, redemptions_used, expires_at, is_active')
    .eq('tenant_id', tenantId)
    .ilike('code', code.trim().replace(/[\\%_]/g, '\\$&'))
    .limit(1);
  const promo = data?.[0] as {
    id: string; code: string; discount_type: 'percent' | 'fixed'; discount_value: number;
    max_redemptions: number | null; redemptions_used: number; expires_at: string | null; is_active: boolean;
  } | undefined;
  if (!promo || !promo.is_active) throw new SaleError(422, 'Promo code is invalid or inactive.');
  if (promo.expires_at && new Date(promo.expires_at).getTime() <= Date.now()) {
    throw new SaleError(422, 'Promo code has expired.');
  }
  if (promo.max_redemptions !== null && promo.redemptions_used >= promo.max_redemptions) {
    throw new SaleError(422, 'Promo code has reached its redemption limit.');
  }
  return { id: promo.id, code: promo.code, spec: { discountType: promo.discount_type, discountValue: promo.discount_value } };
}

// ── The sale ────────────────────────────────────────────────────────────────

export type SaleContext = {
  db: SupabaseClient;
  stripe: Stripe;
  tenantId: string;
};

export async function loadOrder(db: SupabaseClient, tenantId: string, by: { id?: string; key?: string }): Promise<OrderRow | null> {
  let query = db.from('pos_orders').select('*').eq('tenant_id', tenantId);
  query = by.id ? query.eq('id', by.id) : query.eq('idempotency_key', by.key!);
  const { data, error } = await query.maybeSingle();
  if (error) throw new SaleError(500, 'Could not read the sale. Please try again.');
  return (data as OrderRow | null) ?? null;
}

export async function loadParts(db: SupabaseClient, tenantId: string, orderId: string): Promise<PartRow[]> {
  const { data, error } = await db
    .from('pos_order_payments')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('pos_order_id', orderId)
    .order('part_no', { ascending: true });
  if (error) throw new SaleError(500, 'Could not read the sale payments. Please try again.');
  return (data ?? []) as PartRow[];
}

const collected = (parts: PartRow[]) => parts.reduce((sum, part) => sum + (part.status === 'paid' ? part.amount_cents : 0), 0);

export type OpenSaleInput = {
  body: SaleBody;
  method: PosMethod;
  userId: string;
  location: PosLocationRow;
  saleKey: string;
  /** Published clients charge a split leg as its own order for just that amount. */
  legacyAmountCents?: number | null;
  /** Refuses the payment before anything is written. */
  refuse?: (amountCents: number) => string | null;
};

/** Finds the sale for this key, or prices the cart and creates it. */
export async function openSale(ctx: SaleContext, input: OpenSaleInput): Promise<OrderRow> {
  const { db, tenantId } = ctx;
  const { body, method, location, saleKey } = input;
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw new SaleError(422, 'Cart is empty. Add at least one item before checking out.');

  const customerType: 'family' | 'walk_in' = body.customer_type === 'family' ? 'family' : 'walk_in';
  let familyId: string | null = null;
  let familyEmail: string | null = null;
  let customerName = (body.customer_name ?? '').trim() || null;
  if (customerType === 'family') {
    const id = asUuid(body.family_id);
    if (!id) throw new SaleError(422, 'Select a family or switch to Walk-in Customer mode.');
    const { data, error } = await db
      .from('families')
      .select('id, parent_first_name, parent_last_name, parent_email')
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error || !data) throw new SaleError(404, 'Selected family was not found.');
    const family = data as { id: string; parent_first_name: string | null; parent_last_name: string | null; parent_email: string | null };
    familyId = family.id;
    familyEmail = family.parent_email?.trim() || null;
    customerName = customerName || [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ').trim() || 'Family';
  } else {
    customerName = customerName || 'Walk-in Customer';
  }

  let kidId: string | null = null;
  if (body.kid_id) {
    const id = asUuid(body.kid_id);
    const { data } = id && familyId
      ? await db.from('kids').select('id').eq('id', id).eq('family_id', familyId).maybeSingle()
      : { data: null };
    if (!data) throw new SaleError(422, 'That athlete does not belong to the selected family.');
    kidId = id;
  }

  const customerEmail = (body.customer_email ?? '').trim() || familyEmail;
  const typedEmail = (body.receipt_email ?? '').trim() || null;
  let receiptEmail: string | null;
  if (body.send_receipt === false) receiptEmail = null;
  else if (method === 'saved_card') receiptEmail = familyEmail ?? (body.send_receipt ? typedEmail : null);
  else if (body.send_receipt) receiptEmail = typedEmail ?? customerEmail;
  else receiptEmail = typedEmail;

  let existing = await loadOrder(db, tenantId, { key: saleKey });
  let alreadyCollected = 0;
  if (existing) {
    if (existing.location_id !== location.id || existing.family_id !== familyId) {
      throw new SaleError(409, 'This checkout key belongs to a different order.', { code: 'sale_changed' });
    }
    // A response may have been lost: ask Stripe before judging anything else.
    await reconcileOrder(ctx, existing);
    existing = (await loadOrder(db, tenantId, { id: existing.id }))!;
    alreadyCollected = collected(await loadParts(db, tenantId, existing.id));
    if (existing.status === 'paid') return existing;
  }

  const { data: storedItems } = existing
    ? await db.from('pos_order_items').select('product_id, name, unit_price_cents, quantity').eq('tenant_id', tenantId).eq('pos_order_id', existing.id)
    : { data: null };
  if (existing) {
    const stored = (storedItems ?? []) as Array<{ product_id: string | null; name: string; unit_price_cents: number; quantity: number }>;
    const same = sameItems(stored, items as Parameters<typeof sameItems>[0])
      && (existing.promo_code ?? '').toLowerCase() === (body.promo_code ?? '').trim().toLowerCase()
      && (existing.kid_id ?? null) === kidId;
    if (!same) {
      throw new SaleError(
        409,
        alreadyCollected > 0
          ? `${formatUsd(alreadyCollected)} was already collected on this sale. Collect the rest without changing the cart, or start a new sale.`
          : 'Cart or checkout details changed since this payment was started. Please retry checkout.',
        { code: alreadyCollected > 0 ? 'sale_locked' : 'sale_changed' },
      );
    }
    // Money already in hand fixes the price; do not re-price a part-paid sale.
    if (alreadyCollected > 0) {
      if (body.send_receipt !== undefined) await db.from('pos_orders').update({ receipt_email: receiptEmail }).eq('tenant_id', tenantId).eq('id', existing.id);
      return existing;
    }
  }

  const resolved = await resolveItems(db, tenantId, items);
  if (resolved.some((item) => item.pack_sessions != null) && (!familyId || !kidId)) {
    throw new SaleError(422, 'Session packs need a family and athlete. Choose who the sessions are for. Nothing was charged.', { code: 'athlete_required' });
  }
  if (input.legacyAmountCents != null && resolved.some((item) => item.pack_sessions != null)) {
    throw new SaleError(422, 'Update the app to split the payment for a session pack. Nothing was charged.');
  }
  const promo = await resolvePromo(db, tenantId, body.promo_code);
  const totals = calculatePosTotals(
    resolved.map((item) => ({ quantity: item.quantity, unitPriceCents: item.unit_price_cents })),
    promo.spec,
    location.pos_tax_rate_bps ?? 0,
  );
  const orderTotal = input.legacyAmountCents ?? totals.totalCents;
  if (input.legacyAmountCents != null
    && (input.legacyAmountCents < STRIPE_MIN_CHARGE_CENTS || input.legacyAmountCents > totals.totalCents)) {
    throw new SaleError(422, `Split card amount must be between ${formatUsd(STRIPE_MIN_CHARGE_CENTS)} and ${formatUsd(totals.totalCents)}.`);
  }
  if (method !== 'cash' && orderTotal < STRIPE_MIN_CHARGE_CENTS) {
    throw new SaleError(422, orderTotal === 0
      ? 'The total is $0.00, so there is nothing to charge to a card. Record it as cash instead.'
      : `Card charge total must be at least ${formatUsd(STRIPE_MIN_CHARGE_CENTS)}.`);
  }
  if ((body.expected_total_cents != null && Math.round(body.expected_total_cents) !== orderTotal)
    || (existing && existing.total_cents !== orderTotal)) {
    throw new SaleError(409, `Prices changed. The total is now ${formatUsd(orderTotal)}. Check the cart and try again. Nothing was charged.`, { code: 'sale_changed', total_cents: orderTotal });
  }
  const refusal = input.refuse?.(Math.round(Number(body.amount_cents ?? orderTotal)));
  if (refusal) throw new SaleError(403, refusal);

  if (existing) {
    if (body.send_receipt !== undefined) {
      await db.from('pos_orders').update({ receipt_email: receiptEmail }).eq('tenant_id', tenantId).eq('id', existing.id);
    }
    return existing;
  }

  const { data: inserted, error } = await db
    .from('pos_orders')
    .insert({
      tenant_id: tenantId,
      location_id: location.id,
      family_id: familyId,
      kid_id: kidId,
      sold_by_user_id: input.userId,
      customer_type: customerType,
      customer_name: customerName,
      customer_email: customerEmail,
      payment_mode: method,
      subtotal_cents: totals.subtotalCents,
      discount_cents: totals.discountCents,
      tax_rate_bps: totals.taxRateBps,
      tax_cents: totals.taxCents,
      total_cents: orderTotal,
      promo_code_id: promo.id,
      promo_code: promo.code,
      stripe_account_id: location.stripe_account_id,
      idempotency_key: saleKey,
      receipt_email: receiptEmail,
      notes: [body.notes?.trim() || null, input.legacyAmountCents != null && orderTotal < totals.totalCents ? 'Split payment card leg' : null].filter(Boolean).join(' · ') || null,
      status: 'pending',
    })
    .select('*')
    .single();
  if (error || !inserted) {
    if ((error as { code?: string } | null)?.code === '23505') {
      throw new SaleError(409, 'This sale is already being processed. Wait a moment, then try again.');
    }
    throw new SaleError(500, `Could not create POS order: ${error?.message ?? 'unknown error'}`);
  }
  const order = inserted as OrderRow;
  const { error: itemsError } = await db.from('pos_order_items').insert(
    resolved.map((item) => ({ pos_order_id: order.id, tenant_id: tenantId, ...item })),
  );
  if (itemsError) {
    await db.from('pos_orders').delete().eq('id', order.id);
    throw new SaleError(500, `Could not save POS line items: ${itemsError.message}`);
  }
  return order;
}

async function updatePart(ctx: SaleContext, id: string, patch: Record<string, unknown>, onlyStatus?: PartRow['status']) {
  let query = ctx.db.from('pos_order_payments').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('tenant_id', ctx.tenantId).eq('id', id);
  if (onlyStatus) query = query.eq('status', onlyStatus);
  const { error } = await query;
  if (error) throw new SaleError(500, 'Could not save the payment. Nothing new was charged. Try again.');
}

export async function recordPayment(
  ctx: SaleContext,
  part: Pick<PartRow, 'id'>,
  intent: string | null,
  card: { brand: string | null; last4: string | null } = { brand: null, last4: null },
) {
  const { error } = await ctx.db.rpc('pos_record_payment', {
    p_payment_id: part.id,
    p_intent: intent,
    p_card_brand: card.brand,
    p_card_last4: card.last4,
  });
  if (error) {
    console.error('[pos] pos_record_payment failed:', error.message);
    throw new SaleError(500, 'The payment was collected but could not be recorded yet. Try again. You will not be charged twice.', { code: 'record_failed' });
  }
}

type Intent = {
  id?: string;
  status?: string;
  client_secret?: string;
  amount?: number;
  metadata?: Record<string, string>;
  payment_method?: { card?: { brand?: string; last4?: string } } | string;
  latest_charge?: { payment_method_details?: { card?: { brand?: string; last4?: string } } } | string;
};

export function cardOf(intent: Intent) {
  const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge?.payment_method_details?.card : undefined;
  const method = typeof intent.payment_method === 'object' ? intent.payment_method?.card : undefined;
  return { brand: charge?.brand ?? method?.brand ?? null, last4: charge?.last4 ?? method?.last4 ?? null };
}

export type PartState =
  | { state: 'paid' | 'dead' | 'unknown' }
  | { state: 'open'; status: string; clientSecret: string | null; url: string | null };

async function fetchIntent(ctx: SaleContext, order: OrderRow, part: PartRow, id: string): Promise<StripeResult> {
  const path = `payment_intents/${encodeURIComponent(id)}?expand[]=latest_charge&expand[]=payment_method`;
  let result = await ctx.stripe(path, { stripeAccount: part.stripe_account_id ?? undefined });
  // Cards saved before destination charges live on the location's account.
  if (result.status === 404 && !part.stripe_account_id && order.stripe_account_id) {
    result = await ctx.stripe(path, { stripeAccount: order.stripe_account_id });
  }
  return result;
}

/** Makes the stored part agree with Stripe, recording money that was collected. */
export async function syncPart(ctx: SaleContext, order: OrderRow, part: PartRow): Promise<PartState> {
  if (part.status === 'paid') return { state: 'paid' };
  let intentId = part.stripe_payment_intent_id;
  if (part.method === 'link') {
    if (!part.stripe_checkout_session_id) return { state: 'open', status: 'new', clientSecret: null, url: null };
    const session = await ctx.stripe(`checkout/sessions/${encodeURIComponent(part.stripe_checkout_session_id)}`);
    if (!session.ok) return { state: 'unknown' };
    if (session.data.payment_status !== 'paid') {
      if (session.data.status === 'expired') {
        await updatePart(ctx, part.id, { status: 'cancelled', failure_reason: 'Payment link expired.' }, 'pending');
        return { state: 'dead' };
      }
      return { state: 'open', status: 'link_open', clientSecret: null, url: part.checkout_url };
    }
    intentId = typeof session.data.payment_intent === 'string' ? session.data.payment_intent : null;
    if (!intentId) return { state: 'unknown' };
  }
  if (!intentId) return { state: 'open', status: 'new', clientSecret: null, url: null };

  const result = await fetchIntent(ctx, order, part, intentId);
  const intent = result.data as Intent;
  if (!result.ok || !intent.id) return { state: 'unknown' };
  if (intent.status === 'succeeded') {
    if (intent.amount !== part.amount_cents
      || intent.metadata?.tenant_id !== ctx.tenantId
      || intent.metadata?.pos_order_id !== order.id) {
      throw new SaleError(422, 'Payment amount mismatch with order total');
    }
    await recordPayment(ctx, part, intent.id, cardOf(intent));
    return { state: 'paid' };
  }
  if (intent.status === 'canceled') {
    await updatePart(ctx, part.id, { status: 'cancelled' }, 'pending');
    return { state: 'dead' };
  }
  return { state: 'open', status: intent.status ?? 'unknown', clientSecret: intent.client_secret ?? null, url: part.checkout_url };
}

/** Closes an unfinished part so it can never be collected later. Returns 'paid' if it already was. */
export async function retirePart(ctx: SaleContext, order: OrderRow, part: PartRow): Promise<'paid' | 'retired'> {
  if (part.status === 'paid') return 'paid';
  let state = await syncPart(ctx, order, part);
  if (state.state === 'open') {
    let closed = !part.stripe_payment_intent_id && !part.stripe_checkout_session_id;
    if (!closed) {
      const result = part.method === 'link'
        ? await ctx.stripe(`checkout/sessions/${encodeURIComponent(part.stripe_checkout_session_id!)}/expire`, { method: 'POST', params: new URLSearchParams() })
        : await ctx.stripe(`payment_intents/${encodeURIComponent(part.stripe_payment_intent_id!)}/cancel`, {
          method: 'POST', params: new URLSearchParams(), stripeAccount: part.stripe_account_id ?? undefined,
        });
      closed = result.ok;
    }
    if (closed) {
      await updatePart(ctx, part.id, { status: 'cancelled' }, 'pending');
      return 'retired';
    }
    state = await syncPart(ctx, order, part);
  }
  if (state.state === 'paid') return 'paid';
  if (state.state === 'dead') return 'retired';
  throw new SaleError(409, 'An earlier payment on this sale is still being processed. Check again in a moment. Nothing new was charged.', { code: 'processing' });
}

export type ClaimedPart = { part: PartRow; alreadyPaid: boolean };

/** Reserves this sale's part for one payment attempt. */
export async function claimPart(
  ctx: SaleContext,
  order: OrderRow,
  input: { partNo: number; method: PosMethod; amountCents: number | null },
): Promise<ClaimedPart> {
  const partNo = input.partNo === 2 ? 2 : 1;
  let parts = await loadParts(ctx.db, ctx.tenantId, order.id);
  const own = parts.find((part) => part.part_no === partNo);
  if (own?.status === 'paid') return { part: own, alreadyPaid: true };
  if (order.status === 'paid') {
    const paid = parts.find((part) => part.status === 'paid');
    if (paid) return { part: paid, alreadyPaid: true };
    throw new SaleError(409, 'This sale is already paid.');
  }
  if (order.status === 'refunded') throw new SaleError(409, 'This sale was refunded. Start a new sale.', { code: 'sale_changed' });

  const other = parts.find((part) => part.part_no !== partNo && (part.status === 'paid' || part.status === 'pending'));
  const paidElsewhere = other?.status === 'paid' ? other.amount_cents : 0;
  const amount = input.amountCents == null ? order.total_cents - paidElsewhere : Math.round(Number(input.amountCents));
  if (!Number.isInteger(amount) || amount < 0 || (amount === 0 && order.total_cents > 0)) {
    throw new SaleError(422, 'Enter a payment amount greater than zero.');
  }
  if (amount + paidElsewhere > order.total_cents) {
    throw new SaleError(422, `That is more than the ${formatUsd(order.total_cents - paidElsewhere)} left to collect.`);
  }
  if (partNo === 2 && (!other || amount + other.amount_cents !== order.total_cents)) {
    throw new SaleError(422, 'The two split amounts must add up to the total.');
  }
  if (input.method !== 'cash' && amount < STRIPE_MIN_CHARGE_CENTS) {
    throw new SaleError(422, `Card payments must be at least ${formatUsd(STRIPE_MIN_CHARGE_CENTS)}. Use cash for this part.`);
  }
  // An unfinished other half that no longer adds up must not stay payable.
  if (other?.status === 'pending' && other.amount_cents + amount !== order.total_cents) {
    if (await retirePart(ctx, order, other) === 'paid') return claimPart(ctx, order, input);
    parts = await loadParts(ctx.db, ctx.tenantId, order.id);
  }

  await ctx.db.from('pos_orders')
    .update({
      payment_mode: amount < order.total_cents ? 'split' : input.method,
      // A cancelled or failed sale that is being paid again is open again.
      status: 'pending',
      failure_reason: null,
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', ctx.tenantId).eq('id', order.id).in('status', ['pending', 'failed', 'cancelled']);

  const current = parts.find((part) => part.part_no === partNo);
  if (!current) {
    const { data, error } = await ctx.db.from('pos_order_payments')
      .insert({ tenant_id: ctx.tenantId, pos_order_id: order.id, part_no: partNo, method: input.method, amount_cents: amount, status: 'pending', attempt: 1 })
      .select('*')
      .single();
    if (error || !data) {
      throw new SaleError((error as { code?: string } | null)?.code === '23505' ? 409 : 500, 'This sale is already being processed. Wait a moment, then try again.', { code: 'processing' });
    }
    return { part: data as PartRow, alreadyPaid: false };
  }

  if (current.status === 'pending' && current.method === input.method && current.amount_cents === amount) {
    return { part: current, alreadyPaid: false };
  }
  if (current.status === 'pending' && await retirePart(ctx, order, current) === 'paid') {
    return { part: current, alreadyPaid: true };
  }
  const next = {
    method: input.method, amount_cents: amount, status: 'pending' as const, attempt: current.attempt + 1,
    stripe_payment_intent_id: null, stripe_checkout_session_id: null, stripe_account_id: null,
    checkout_url: null, failure_reason: null,
  };
  await updatePart(ctx, current.id, next);
  return { part: { ...current, ...next }, alreadyPaid: false };
}

export async function failPart(ctx: SaleContext, order: OrderRow, part: PartRow, message: string) {
  await updatePart(ctx, part.id, { status: 'failed', failure_reason: message }, 'pending');
  const others = (await loadParts(ctx.db, ctx.tenantId, order.id)).filter((row) => row.id !== part.id);
  if (!others.some((row) => row.status === 'paid' || row.status === 'pending')) {
    await ctx.db.from('pos_orders').update({ status: 'failed', failure_reason: message, updated_at: new Date().toISOString() })
      .eq('tenant_id', ctx.tenantId).eq('id', order.id).eq('status', 'pending');
  }
}

export async function savePartStripe(ctx: SaleContext, part: PartRow, patch: Record<string, unknown>) {
  await updatePart(ctx, part.id, patch, 'pending');
}

/** Checks every unfinished card or link payment against Stripe. */
export async function reconcileOrder(ctx: SaleContext, order: OrderRow): Promise<void> {
  const parts = await loadParts(ctx.db, ctx.tenantId, order.id);
  let expired = false;
  for (const part of parts) {
    if (part.status !== 'pending' || part.method === 'cash') continue;
    const result = await syncPart(ctx, order, part);
    if (result.state === 'dead' && part.method === 'link') expired = true;
  }
  if (!expired) return;
  const after = await loadParts(ctx.db, ctx.tenantId, order.id);
  if (!after.some((part) => part.status === 'paid' || part.status === 'pending')) {
    await ctx.db.from('pos_orders').update({ status: 'cancelled', failure_reason: 'Payment link expired.', updated_at: new Date().toISOString() })
      .eq('tenant_id', ctx.tenantId).eq('id', order.id).eq('status', 'pending');
  }
}

/** Voids a sale nothing was collected on, so an abandoned attempt cannot be paid later. */
export async function abandonSale(ctx: SaleContext, order: OrderRow): Promise<void> {
  if (order.status === 'paid' || order.status === 'refunded') return;
  let paid = false;
  for (const part of await loadParts(ctx.db, ctx.tenantId, order.id)) {
    if (part.status === 'paid') paid = true;
    else if (part.status === 'pending' && await retirePart(ctx, order, part) === 'paid') paid = true;
  }
  if (paid) return;
  await ctx.db.from('pos_orders').update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('tenant_id', ctx.tenantId).eq('id', order.id).eq('status', 'pending');
}

export type SaleSummary = {
  order_id: string;
  sale_key: string;
  status: string;
  total_cents: number;
  collected_cents: number;
  remaining_cents: number;
  payments: Array<{ part_no: number; method: PosMethod; amount_cents: number; status: string; url: string | null; failure_reason: string | null }>;
  problems: string[];
  receipt: 'sent' | 'off' | 'pending' | 'failed';
  receipt_email: string | null;
  transaction_id: string | null;
  card_brand: string | null;
  card_last4: string | null;
  categories: string[];
};

/** Sends any owed receipt and reports exactly where the sale stands. */
export async function saleSummary(ctx: SaleContext, orderId: string): Promise<SaleSummary> {
  const { db, tenantId } = ctx;
  let order = (await loadOrder(db, tenantId, { id: orderId }))!;
  const parts = await loadParts(db, tenantId, orderId);
  // Orders without parts predate this flow and already had their receipt handled.
  if (parts.length && order.status === 'paid' && order.receipt_email && !order.receipt_sent_at && !order.receipt_error) {
    await deliverReceipt(db, tenantId, orderId);
    order = (await loadOrder(db, tenantId, { id: orderId }))!;
  }
  const [{ data: events }, { data: items }] = await Promise.all([
    db.from('payment_events').select('id, status').eq('tenant_id', tenantId).eq('pos_order_id', orderId).eq('status', 'paid'),
    db.from('pos_order_items').select('category').eq('tenant_id', tenantId).eq('pos_order_id', orderId),
  ]);
  const total = parts.length ? collected(parts) : order.status === 'paid' ? order.total_cents : 0;
  const problems = [order.fulfillment_error, order.receipt_error ? `Receipt not sent: ${order.receipt_error}` : null]
    .filter((value): value is string => Boolean(value));
  return {
    order_id: order.id,
    sale_key: order.idempotency_key,
    status: order.status,
    total_cents: order.total_cents,
    collected_cents: total,
    remaining_cents: Math.max(0, order.total_cents - total),
    payments: parts.map((part) => ({
      part_no: part.part_no, method: part.method, amount_cents: part.amount_cents, status: part.status,
      url: part.status === 'pending' ? part.checkout_url : null, failure_reason: part.failure_reason,
    })),
    problems,
    receipt: !order.receipt_email ? 'off' : order.receipt_sent_at ? 'sent' : order.receipt_error ? 'failed' : 'pending',
    receipt_email: order.receipt_email,
    transaction_id: (events?.[0] as { id?: string } | undefined)?.id ?? null,
    card_brand: order.card_brand,
    card_last4: order.card_last4,
    categories: ((items ?? []) as Array<{ category: string }>).map((item) => item.category),
  };
}

/** The flat fields older clients read, plus the full summary. */
export function saleResponse(summary: SaleSummary) {
  return {
    order_id: summary.order_id,
    transaction_id: summary.transaction_id,
    card_brand: summary.card_brand,
    card_last4: summary.card_last4,
    categories: summary.categories,
    receipt_sent: summary.receipt === 'sent',
    receipt_sent_at: summary.receipt === 'sent' ? new Date().toISOString() : null,
    receipt_error: summary.receipt === 'failed' ? summary.problems.at(-1) ?? null : null,
    inventory_warnings: summary.problems.filter((problem) => problem.startsWith('Stock')),
    sale: summary,
  };
}
