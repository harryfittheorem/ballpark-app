/**
 * Staff replacement of a family's saved card.
 *
 * A family's billing can sit on the platform account (destination charges), on
 * the location's connected account (older direct subscriptions) or on a
 * billing-safety merchant. A card saved on one account cannot be charged from
 * another, so the account is worked out from where the family is billed now and
 * the change is refused when that is more than one place.
 *
 * Nothing here creates a charge, and card numbers never reach it: the browser
 * gives them to Stripe, and this only sees the resulting payment method id.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { familyMerchantIfSchemaReady } from '@/lib/stripe/billingSafety';

/** A refusal whose message is safe and clear enough to show staff. */
export class CardError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const UNCHANGED = 'The card was not changed.';
const CANNOT_DETERMINE = `We could not tell which Stripe account bills this family, so ${UNCHANGED.toLowerCase()} Please contact support.`;
const SPLIT_BILLING = `This family is billed through two separate Stripe accounts, so one card cannot cover both. ${UNCHANGED} Please contact support.`;
const STRIPE_DOWN = `We could not reach Stripe to check this family's billing. ${UNCHANGED} Please try again.`;
const NOT_VERIFIED = `The new card could not be verified for this family. ${UNCHANGED} Please start again.`;
export const PARTLY_SAVED = 'The new card was not fully saved, and some charges may still use the old card. Please save it again.';

const SETUP_PURPOSE = 'staff_card_update';
const DEAD_SUBSCRIPTION = new Set(['canceled', 'incomplete_expired']);

type Json = Record<string, unknown>;
type Call = (path: string, account: string | null, body?: Record<string, string>, idempotencyKey?: string) =>
  Promise<{ ok: boolean; data: Json }>;

function stripeCaller(secret: string): Call {
  return async (path, account, body, idempotencyKey) => {
    try {
      const res = await fetch(`https://api.stripe.com/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Stripe-Version': '2024-06-20',
          ...(account ? { 'Stripe-Account': account } : {}),
          ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        ...(body ? { body: new URLSearchParams(body).toString() } : {}),
        cache: 'no-store',
      });
      const data = (await res.json()) as Json;
      const error = data.error as { type?: string; code?: string; param?: string } | undefined;
      // Codes only: enough to diagnose, with nothing about the family or the key.
      if (!res.ok && error?.code !== 'resource_missing') {
        console.error(`[member-card] Stripe ${path.split(/[/?]/)[0]} ${res.status} ${error?.type ?? ''} ${error?.code ?? ''} ${error?.param ?? ''}`);
      }
      return { ok: res.ok, data };
    } catch {
      return { ok: false, data: {} };
    }
  };
}

const missing = (data: Json) => (data.error as { code?: string } | undefined)?.code === 'resource_missing';
const idOf = (value: unknown): string | null =>
  typeof value === 'string' ? value : ((value as { id?: string } | null | undefined)?.id ?? null);

/** `account` null is the platform account. */
type Target = { account: string | null; customerId: string | null; kind: 'platform' | 'connected' | 'merchant' };

export type CardFamily = {
  id: string;
  parent_first_name: string | null;
  parent_last_name: string | null;
  parent_email: string | null;
  primary_location_id: string | null;
  stripe_customer_id: string | null;
  stripe_connected_customer_id: string | null;
};

type Ctx = { db: SupabaseClient; call: Call; tenantId: string; family: CardFamily; membershipIds: string[]; subscriptions: { id: string; status: string }[] };

export async function loadCardContext(db: SupabaseClient, secret: string, tenantId: string, membershipId: string): Promise<Ctx> {
  const found = await db.from('memberships').select('family_id').eq('id', membershipId).eq('tenant_id', tenantId).maybeSingle();
  if (found.error) throw new CardError(503, `Could not load this membership. ${UNCHANGED}`);
  if (!found.data) throw new CardError(404, 'Membership not found');
  const familyId = (found.data as { family_id: string }).family_id;

  const [family, memberships] = await Promise.all([
    db.from('families')
      .select('id, parent_first_name, parent_last_name, parent_email, primary_location_id, stripe_customer_id, stripe_connected_customer_id')
      .eq('id', familyId).eq('tenant_id', tenantId).maybeSingle(),
    db.from('memberships').select('id, status, stripe_subscription_id').eq('family_id', familyId).eq('tenant_id', tenantId),
  ]);
  if (family.error || memberships.error) throw new CardError(503, `Could not load this family. ${UNCHANGED}`);
  if (!family.data) throw new CardError(404, 'Family not found');
  const rows = (memberships.data ?? []) as { id: string; status: string; stripe_subscription_id: string | null }[];
  return {
    db,
    call: stripeCaller(secret),
    tenantId,
    family: family.data as CardFamily,
    membershipIds: rows.map((row) => row.id),
    subscriptions: rows.flatMap((row) => (row.stripe_subscription_id ? [{ id: row.stripe_subscription_id, status: row.status }] : [])),
  };
}

/** The customer if it exists on that account; null if it does not or was deleted. */
async function findCustomer(call: Call, id: string, account: string | null): Promise<Json | null> {
  const res = await call(`customers/${encodeURIComponent(id)}`, account);
  if (!res.ok) {
    if (missing(res.data)) return null;
    throw new CardError(502, STRIPE_DOWN);
  }
  return res.data.deleted ? null : res.data;
}

async function hasSavedCard(call: Call, customerId: string, account: string | null): Promise<boolean> {
  const res = await call(`payment_methods?customer=${encodeURIComponent(customerId)}&type=card&limit=1`, account);
  if (!res.ok || !Array.isArray(res.data.data)) throw new CardError(502, STRIPE_DOWN);
  return res.data.data.length > 0;
}

export async function resolveTarget(ctx: Ctx, billingSafety: boolean): Promise<Target> {
  const { db, call, tenantId, family } = ctx;

  let merchant: { stripe_account_id: string; stripe_customer_id: string | null } | null = null;
  if (billingSafety) {
    try {
      merchant = await familyMerchantIfSchemaReady(db, family.id);
    } catch {
      throw new CardError(409, CANNOT_DETERMINE);
    }
  }

  let connected = merchant?.stripe_account_id ?? null;
  if (!connected && family.primary_location_id) {
    const location = await db.from('locations').select('stripe_account_id')
      .eq('id', family.primary_location_id).eq('tenant_id', tenantId).maybeSingle();
    if (location.error) throw new CardError(503, `Could not load this location. ${UNCHANGED}`);
    connected = (location.data as { stripe_account_id?: string | null } | null)?.stripe_account_id ?? null;
  }

  // Everywhere money is due to be taken from this family.
  const billed = new Map<string, { account: string | null; customerId: string }>();
  const add = (account: string | null, customerId: string) => billed.set(`${account ?? ''}:${customerId}`, { account, customerId });

  for (const subscription of ctx.subscriptions) {
    const path = `subscriptions/${encodeURIComponent(subscription.id)}`;
    let account: string | null = null;
    let res = await call(path, account);
    if (!res.ok && missing(res.data) && connected) {
      account = connected;
      res = await call(path, account);
    }
    if (!res.ok) {
      if (!missing(res.data)) throw new CardError(502, STRIPE_DOWN);
      if (subscription.status === 'cancelled') continue;
      throw new CardError(409, CANNOT_DETERMINE);
    }
    if (DEAD_SUBSCRIPTION.has(String(res.data.status))) continue;
    const customerId = idOf(res.data.customer);
    if (!customerId) throw new CardError(409, CANNOT_DETERMINE);
    add(account, customerId);
  }

  const pending = await db.from('scheduled_charges').select('id').eq('family_id', family.id).eq('tenant_id', tenantId).eq('status', 'pending').limit(1);
  if (pending.error) throw new CardError(503, `Could not check this family's scheduled charges. ${UNCHANGED}`);
  if (pending.data?.length) {
    // The same choice collect-scheduled-charges makes.
    if (family.stripe_customer_id) add(null, family.stripe_customer_id);
    else if (family.stripe_connected_customer_id && connected) add(connected, family.stripe_connected_customer_id);
  }

  if (billed.size > 1) throw new CardError(409, SPLIT_BILLING);
  const [current] = billed.values();

  if (merchant) {
    if (!merchant.stripe_customer_id || (current && (current.account !== connected || current.customerId !== merchant.stripe_customer_id))) {
      throw new CardError(409, SPLIT_BILLING);
    }
    return { account: merchant.stripe_account_id, customerId: merchant.stripe_customer_id, kind: 'merchant' };
  }

  if (current?.account) {
    // New sales use the platform card, so one there means two places to update.
    const platform = family.stripe_customer_id;
    if (platform && await findCustomer(call, platform, null) && await hasSavedCard(call, platform, null)) {
      throw new CardError(409, SPLIT_BILLING);
    }
    return { account: current.account, customerId: current.customerId, kind: 'connected' };
  }
  if (current) return { account: null, customerId: current.customerId, kind: 'platform' };

  const saved = family.stripe_customer_id;
  const exists = saved ? await findCustomer(call, saved, null) : null;
  return { account: null, customerId: exists ? saved : null, kind: 'platform' };
}

/** Creates the SetupIntent the browser confirms. Saving a card charges nothing. */
export async function startCardUpdate(ctx: Ctx, billingSafety: boolean, staffUserId: string) {
  const { call, family, tenantId } = ctx;
  const target = await resolveTarget(ctx, billingSafety);

  let customerId = target.customerId;
  if (!customerId) {
    // Written to the family only once a card is saved. The key makes a retry reuse it.
    const create = () => call('customers', null, {
      'metadata[family_id]': family.id,
      'metadata[tenant_id]': tenantId,
    }, `staff-card-customer-${family.id}`);
    let created = await create();
    // Two forms opened at once: Stripe refuses the second until the first finishes.
    for (let attempt = 0; attempt < 3 && (created.data.error as { code?: string } | undefined)?.code === 'idempotency_key_in_use'; attempt++) {
      await new Promise((done) => setTimeout(done, 700));
      created = await create();
    }
    customerId = created.ok ? idOf(created.data) : null;
    if (!customerId) throw new CardError(502, STRIPE_DOWN);
  }

  const intent = await call('setup_intents', target.account, {
    customer: customerId,
    'payment_method_types[]': 'card',
    usage: 'off_session',
    'metadata[family_id]': family.id,
    'metadata[tenant_id]': tenantId,
    'metadata[purpose]': SETUP_PURPOSE,
    'metadata[staff_user_id]': staffUserId,
  });
  const clientSecret = intent.data.client_secret;
  if (!intent.ok || typeof clientSecret !== 'string') {
    throw new CardError(502, `Stripe could not open the card form. ${UNCHANGED} Please try again.`);
  }
  return { clientSecret, stripeAccount: target.account };
}

async function liveSubscriptions(call: Call, customerId: string, account: string | null): Promise<Json[]> {
  const all: Json[] = [];
  let after = '';
  for (;;) {
    const res = await call(`subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=100${after}`, account);
    if (!res.ok || !Array.isArray(res.data.data)) throw new Error('subscription list failed');
    const page = res.data.data as Json[];
    all.push(...page);
    if (!res.data.has_more || !page.length) return all.filter((sub) => !DEAD_SUBSCRIPTION.has(String(sub.status)));
    after = `&starting_after=${encodeURIComponent(String(page.at(-1)!.id))}`;
  }
}

export type SavedCardDetails = { brand: string; last4: string; expMonth: number; expYear: number };

/**
 * Makes the confirmed card the one every future charge uses. Safe to run again
 * after a partial failure; it only returns once everything is saved.
 */
export async function confirmCardUpdate(
  ctx: Ctx,
  billingSafety: boolean,
  setupIntentId: string,
  staff: string,
): Promise<SavedCardDetails> {
  const { db, call, family, tenantId } = ctx;
  if (!/^seti_[A-Za-z0-9]+$/.test(setupIntentId)) throw new CardError(422, NOT_VERIFIED);
  const target = await resolveTarget(ctx, billingSafety);

  const intent = await call(`setup_intents/${setupIntentId}`, target.account);
  if (!intent.ok) throw new CardError(missing(intent.data) ? 422 : 502, missing(intent.data) ? NOT_VERIFIED : STRIPE_DOWN);
  const meta = (intent.data.metadata ?? {}) as Record<string, string>;
  const customerId = idOf(intent.data.customer);
  const paymentMethodId = idOf(intent.data.payment_method);
  // An old form must not be able to bring a replaced card back.
  const fresh = Date.now() / 1000 - Number(intent.data.created) < 3600;
  if (
    intent.data.status !== 'succeeded' || !fresh || !customerId || !paymentMethodId ||
    meta.purpose !== SETUP_PURPOSE || meta.family_id !== family.id || meta.tenant_id !== tenantId ||
    (target.customerId && target.customerId !== customerId)
  ) throw new CardError(422, NOT_VERIFIED);

  const customer = await findCustomer(call, customerId, target.account);
  if (!customer || (!target.customerId && (customer.metadata as Record<string, string> | undefined)?.family_id !== family.id)) {
    throw new CardError(422, NOT_VERIFIED);
  }
  const method = await call(`payment_methods/${encodeURIComponent(paymentMethodId)}`, target.account);
  if (!method.ok) throw new CardError(502, STRIPE_DOWN);
  const card = method.data.card as { brand?: string; last4?: string; exp_month?: number; exp_year?: number } | undefined;
  if (idOf(method.data.customer) !== customerId || !card?.last4 || !card.exp_month || !card.exp_year) {
    throw new CardError(422, NOT_VERIFIED);
  }

  // The customer default goes first, so a subscription whose own card is
  // cleared below always has the new one to fall back to.
  const defaulted = await call(`customers/${encodeURIComponent(customerId)}`, target.account, {
    'invoice_settings[default_payment_method]': paymentMethodId,
  });
  if (!defaulted.ok) throw new CardError(502, `Stripe did not accept the new card as this family's default. ${UNCHANGED} Please try again.`);

  try {
    for (const sub of await liveSubscriptions(call, customerId, target.account)) {
      const own = idOf(sub.default_payment_method);
      if ((!own && !sub.default_source) || own === paymentMethodId) continue;
      // Cleared rather than pinned: the parent's own later update then applies too.
      const updated = await call(`subscriptions/${encodeURIComponent(String(sub.id))}`, target.account, {
        default_payment_method: '',
        default_source: '',
      });
      if (!updated.ok) throw new Error('subscription update failed');
    }
  } catch {
    throw new CardError(502, PARTLY_SAVED);
  }

  const details = {
    brand: (card.brand ?? '').charAt(0).toUpperCase() + (card.brand ?? '').slice(1),
    last4: card.last4,
    expMonth: card.exp_month,
    expYear: card.exp_year,
  };
  const saved = await db.from('families').update({
    card_brand: details.brand,
    card_last4: details.last4,
    card_exp_month: details.expMonth,
    card_exp_year: details.expYear,
    ...(target.kind === 'platform' ? { stripe_customer_id: customerId } : {}),
    ...(target.kind === 'connected' ? { stripe_connected_customer_id: customerId } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', family.id).eq('tenant_id', tenantId).select('id');
  if (saved.error || !saved.data?.length) throw new CardError(500, PARTLY_SAVED);

  // One row per membership, so each sibling's Status History shows it.
  const audit = await db.from('membership_admin_events').insert(ctx.membershipIds.map((membershipId) => ({
    tenant_id: tenantId,
    membership_id: membershipId,
    event_type: 'card_updated',
    note: `Family card changed to ${details.brand} ···· ${details.last4}, expires ${String(details.expMonth).padStart(2, '0')}/${details.expYear}.`,
    created_by: staff,
  })));
  if (audit.error) {
    throw new CardError(500, 'The new card is in use, but we could not record who changed it. Please save it again.');
  }
  return details;
}
