import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { ToolInputError } from '@/lib/assistant/toolKit';
import { campCancelSummary, campImpact, checkCampCancellation } from '@/lib/camps/cancellation';
import { bookingTime } from '@/lib/calendar/bookingDay';
import { billingSafetyEnabled } from '@/lib/stripe/billingSafety';
import { calculatePosTotals, type PromoSpec } from '@/lib/pos/calculations';
import { WAIVE_REFUSAL } from '@/lib/payments/waivePolicy';
import { requireStripeLocation, type DelegatedContext } from './toolKit';
import { dispatch } from './dispatch';
import { ceilingDenial } from './ceiling';
import { execution } from './requestScope';

/**
 * The one server-side policy for "does this need a tap first?". It looks at
 * the tool, its action argument and current records. Everything not listed in
 * CONFIRMABLE runs immediately. A builder returns null when this particular
 * call is routine, or throws ToolInputError when it would be refused anyway,
 * so nobody is asked to approve something that cannot run.
 */
export interface ConfirmCard {
  action: string;
  person: string | null;
  location: string | null;
  amount: string | null;
  consequence: string;
  confirmLabel: string;
  /** Reads after "I didn't …". */
  verb: string;
}
export interface Prepared { card: ConfirmCard; snapshot: Record<string, unknown> }
type Args = Record<string, unknown>;
type Builder = (d: DelegatedContext, args: Args) => Promise<Prepared | null>;
type Row = Record<string, unknown>;

const db = () => createServiceClient() as unknown as SupabaseClient;
const money = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const fields = (a: Args) => (a.fields && typeof a.fields === 'object' ? a.fields : {}) as Row;
const people = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const day = (iso: unknown) => typeof iso === 'string' ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' }) : null;

async function one(table: string, id: unknown, columns: string, tenantId?: string | null, missing = 'That record was not found.'): Promise<Row> {
  if (typeof id !== 'string') throw new ToolInputError(missing);
  let query = db().from(table).select(columns).eq('id', id);
  if (tenantId) query = query.eq('tenant_id', tenantId);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`confirmation lookup failed: ${table}`);
  if (!data) throw new ToolInputError(missing);
  return data as unknown as Row;
}
async function siteName(d: DelegatedContext, id: unknown): Promise<string | null> {
  return d.ctx.allowedLocations.find(l => l.id === id)?.name ?? null;
}
const FAMILY = 'id,parent_first_name,parent_last_name,primary_location_id,card_last4,stripe_customer_id,stripe_connected_customer_id';
interface Who { person: string; family: string; location: string | null; locationId: string | null; card: string; hasCustomer: boolean; last4: string | null }
async function whoIs(d: DelegatedContext, familyId: unknown, kidId?: unknown): Promise<Who> {
  const family = await one('families', familyId, FAMILY, d.ctx.tenantId, 'Family not found.');
  const kid = kidId ? await one('kids', kidId, 'first_name,last_name').catch(() => null) : null;
  const parent = [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ') || 'the family';
  const player = kid ? [kid.first_name, kid.last_name].filter(Boolean).join(' ') : '';
  const last4 = text(family.card_last4) || null;
  return {
    person: player ? `${player} (${parent})` : parent, family: parent, locationId: text(family.primary_location_id) || null,
    location: await siteName(d, family.primary_location_id), last4,
    card: last4 ? `the card ending ${last4}` : 'the saved card', hasCustomer: !!(family.stripe_customer_id || family.stripe_connected_customer_id),
  };
}
const membership = (d: DelegatedContext, id: unknown) => one('memberships', id, 'id,family_id,kid_id,plan_name,plan_type,status,amount_cents,stripe_subscription_id,next_billing_at,cancel_at,sessions_remaining', d.ctx.tenantId, 'Membership not found.');
const noCard = (family: string) => new ToolInputError(`${family} has no saved card. Nothing was charged.`, { code: 'no_card', params: { family } });
function limit(d: DelegatedContext, amount: number | null, nothing = 'Nothing was charged.') {
  const max = d.grant.limits.max_amount_cents;
  if (max == null) return;
  const denial = ceilingDenial(String(max), amount ?? undefined);
  if (denial) throw new ToolInputError(denial.replace('Nothing was charged.', nothing), { code: 'payment_limit', params: { amount: amount == null ? undefined : money(amount), limit: money(max), changedText: nothing } });
}

async function stripeGet(path: string, account: string | null): Promise<{ ok: boolean; data: Row }> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new ToolInputError('Stripe is not configured. Nothing was charged.');
  const response = await fetch(`https://api.stripe.com/v1/${path}`, { signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2024-06-20', ...(account ? { 'Stripe-Account': account } : {}) } });
  return { ok: response.ok, data: await response.json() as Row };
}
/** The exact open invoice the retry handler would pay. Same lookup order as that handler. */
async function openInvoice(d: DelegatedContext, mem: Row, who: Who): Promise<{ id: string; amount: number }> {
  const none = () => new ToolInputError('This membership has no outstanding invoice. Nothing was charged.');
  const unverified = () => new ToolInputError('Could not verify outstanding invoices. Nothing was charged.');
  if (mem.status === 'cancelled' || !text(mem.stripe_subscription_id)) throw none();
  const site = await one('locations', who.locationId, 'stripe_account_id', d.ctx.tenantId);
  const path = `invoices?subscription=${encodeURIComponent(text(mem.stripe_subscription_id))}&status=open&limit=1`;
  let result = await stripeGet(path, null);
  if (!result.ok && (result.data.error as Row | undefined)?.code === 'resource_missing') result = await stripeGet(path, text(site.stripe_account_id));
  const invoices = result.data.data as Row[] | undefined;
  if (!result.ok || !Array.isArray(invoices)) throw unverified();
  const invoice = invoices[0];
  if (!invoice) throw none();
  if (typeof invoice.id !== 'string' || !Number.isSafeInteger(invoice.amount_remaining)) throw unverified();
  if ((invoice.amount_remaining as number) <= 0) throw none();
  return { id: invoice.id, amount: invoice.amount_remaining as number };
}

function refundsOpen() {
  if (!billingSafetyEnabled()) throw new ToolInputError('Stripe refunds are locked by Billing Safety. Nothing was refunded.', { code: 'billing_safety_locked' });
}
async function refundCard(d: DelegatedContext, paymentId: unknown, amount: number | null, action: string, verb: string): Promise<Prepared> {
  const payment = await one('payment_events', paymentId, 'id,family_id,membership_id,amount_cents,status,description,created_at', d.ctx.tenantId, 'Payment not found.');
  const total = Number(payment.amount_cents), cents = amount ?? total;
  limit(d, cents, 'No money was refunded.');
  refundsOpen();
  if (payment.status !== 'paid') throw new ToolInputError('Only paid transactions can be refunded.');
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > total) throw new ToolInputError('The refund cannot be more than the payment. Nothing was refunded.');
  const { data: earlier, error } = await db().from('billing_adjustments').select('amount_cents,state').eq('payment_event_id', payment.id as string);
  if (error) throw new Error('confirmation lookup failed: billing_adjustments');
  const returned = ((earlier ?? []) as Row[]).filter(r => !['failed', 'canceled'].includes(String(r.state))).reduce((sum, r) => sum + Math.abs(Number(r.amount_cents) || 0), 0);
  if (cents > total - returned) throw new ToolInputError('This payment was already refunded, or less than that amount is left to refund. Nothing was refunded.');
  const mem = payment.membership_id ? await membership(d, payment.membership_id).catch(() => null) : null;
  const who = await whoIs(d, payment.family_id ?? mem?.family_id, mem?.kid_id);
  return {
    card: { action, person: who.person, location: who.location, amount: money(cents), confirmLabel: `Refund ${money(cents)}`, verb,
      consequence: `Refunds ${money(cents)}${cents < total ? ` of the ${money(total)} payment` : ''} from ${day(payment.created_at) ?? 'this payment'} to the card it was paid with.` },
    snapshot: { payment: payment.id, amount: cents, total, status: payment.status, returned },
  };
}

/** Announcements for every location carry no location, so the per-location row filter would hide them. The guard already checked this id. */
async function announcement(d: DelegatedContext, id: unknown, columns: string): Promise<Row> {
  const bare = execution.exit(() => createServiceClient()) as unknown as SupabaseClient;
  const { data, error } = await bare.from('announcements').select(columns).eq('id', String(id)).eq('tenant_id', d.ctx.tenantId!).maybeSingle();
  if (error) throw new Error('confirmation lookup failed: announcements');
  const row = data as unknown as Row | null;
  if (!row || (row.location_id && !d.ctx.effectiveLocationIds.includes(String(row.location_id)))) throw new ToolInputError('Announcement not found.');
  return row;
}

function deleteCard(row: Row, label: string, name: string, location: string | null): Prepared {
  return {
    card: { action: `Delete ${label}`, person: name || null, location, amount: null, confirmLabel: `Delete ${label}`, verb: `delete the ${label}`,
      consequence: `Permanently deletes ${name ? `“${name}”` : `this ${label}`}. This can't be undone.` },
    snapshot: { id: row.id, updated: row.updated_at ?? null, name },
  };
}
async function deletes(d: DelegatedContext, table: string, id: unknown, label: string, column: 'title' | 'label' | 'name' = 'title', perSite = false): Promise<Prepared> {
  const row = await one(table, id, `id,${column},updated_at${perSite ? ',location_id' : ''}`, d.ctx.tenantId, `That ${label} was not found.`);
  return deleteCard(row, label, text(row[column]), perSite ? await siteName(d, row.location_id) : 'All locations');
}

async function publishCard(d: DelegatedContext, item: { id?: unknown; title: string; location_id?: unknown }, updated: unknown): Promise<Prepared> {
  const place = item.location_id ? await siteName(d, item.location_id) : null;
  return {
    card: { action: 'Publish announcement', person: item.title, location: place ?? 'All locations', amount: null, confirmLabel: 'Publish announcement', verb: 'publish the announcement',
      consequence: `Shows “${item.title}” to every family at ${place ?? 'all locations'} in the app.` },
    snapshot: { id: item.id ?? null, title: item.title, location: item.location_id ?? null, updated },
  };
}

const HOMEWORK: Record<string, [string, string]> = {
  delete_session_rule: ['homework_session_rules', 'homework rule'], delete_prompt_option: ['homework_prompt_options', 'homework option'], delete_prompt_drill: ['homework_prompt_drills', 'homework drill'],
};

export const CONFIRMABLE: Record<string, Builder> = {
  // ── Money taken ──
  async pos_checkout_saved_card(d, a) {
    const who = await whoIs(d, a.family_id);
    const site = await one('locations', a.location_id, 'name,pos_tax_rate_bps', d.ctx.tenantId);
    if (!who.hasCustomer) throw noCard(who.family);
    const items = (Array.isArray(a.items) ? a.items : []) as Row[];
    const ids = [...new Set(items.filter(i => i.item_type === 'catalog').map(i => String(i.product_id)))];
    const { data: products, error } = ids.length ? await db().from('products').select('id,name,dollar_price_cents,is_active,is_purchasable').eq('tenant_id', d.ctx.tenantId!).in('id', ids) : { data: [], error: null };
    if (error) throw new Error('confirmation lookup failed: products');
    const lines = items.map(item => {
      const quantity = Math.round(Number(item.quantity));
      const product = ((products ?? []) as Row[]).find(p => p.id === item.product_id);
      const unit = item.item_type === 'catalog' ? Number(product?.dollar_price_cents) : Math.round(Number(item.unit_price_cents));
      const name = item.item_type === 'catalog' ? text(product?.name) : text(item.name);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new ToolInputError('Item quantity must be between 1 and 100.');
      if (item.item_type === 'catalog' && (!product || product.is_active === false || product.is_purchasable === false)) throw new ToolInputError('One of those products was not found or is not for sale. Nothing was charged.');
      if (!Number.isInteger(unit) || unit <= 0 || !name) throw new ToolInputError('Every item needs a name and a price above $0.00. Nothing was charged.');
      return { name, quantity, unit };
    });
    if (!lines.length) throw new ToolInputError('items must list 1-50 cart lines.');
    let promo: PromoSpec | null = null;
    if (text(a.promo_code)) {
      const { data } = await db().from('promo_codes').select('discount_type,discount_value,is_active,expires_at,max_redemptions,redemptions_used').eq('tenant_id', d.ctx.tenantId!).ilike('code', text(a.promo_code)).limit(1).maybeSingle();
      const p = data as Row | null;
      if (!p?.is_active || (p.expires_at && Date.parse(String(p.expires_at)) <= Date.now()) || (p.max_redemptions != null && Number(p.redemptions_used) >= Number(p.max_redemptions))) throw new ToolInputError('That promo code is not valid any more. Nothing was charged.');
      promo = { discountType: p.discount_type as 'percent' | 'fixed', discountValue: Number(p.discount_value) };
    }
    const total = calculatePosTotals(lines.map(l => ({ quantity: l.quantity, unitPriceCents: l.unit })), promo, Number(site.pos_tax_rate_bps) || 0).totalCents;
    limit(d, total);
    if (total < 50) throw new ToolInputError('Card charge total must be at least $0.50.');
    const what = lines.slice(0, 3).map(l => `${l.quantity > 1 ? `${l.quantity} × ` : ''}${l.name}`).join(', ') + (lines.length > 3 ? ` and ${lines.length - 3} more` : '');
    return {
      card: { action: 'Charge saved card', person: who.person, location: text(site.name) || who.location, amount: money(total), confirmLabel: `Charge ${money(total)}`, verb: 'charge the card', consequence: `Charges ${money(total)} to ${who.card} for ${what}.` },
      snapshot: { total, card: who.last4, lines },
    };
  },
  async payment_retry(d, a) {
    const mem = await membership(d, a.membership_id);
    const who = await whoIs(d, mem.family_id, mem.kid_id);
    await requireStripeLocation({ tenantId: d.ctx.tenantId, locationId: who.locationId });
    const invoice = await openInvoice(d, mem, who);
    limit(d, invoice.amount);
    return {
      card: { action: 'Retry failed payment', person: who.person, location: who.location, amount: money(invoice.amount), confirmLabel: `Charge ${money(invoice.amount)}`, verb: 'retry the payment', consequence: `Charges ${money(invoice.amount)} to ${who.card} for ${text(mem.plan_name) || 'the membership'}.` },
      snapshot: { invoice: invoice.id, amount: invoice.amount, status: mem.status, card: who.last4 },
    };
  },
  async membership_activate(d, a) {
    const mem = await membership(d, a.membership_id);
    const who = await whoIs(d, mem.family_id, mem.kid_id);
    const eft = mem.plan_type === 'eft', plan = text(mem.plan_name) || 'the membership';
    if (mem.status === 'cancelled') throw new ToolInputError('This membership is already cancelled. Nothing was charged.');
    if (mem.status === 'active' && !(eft && !mem.stripe_subscription_id)) throw new ToolInputError('This membership is already active. Nothing was charged.');
    if (!who.hasCustomer) throw noCard(who.family);
    await requireStripeLocation({ tenantId: d.ctx.tenantId, locationId: who.locationId });
    const amount = Number(mem.amount_cents) || 0;
    if (eft && d.grant.limits.max_amount_cents != null) throw new ToolInputError('This connection has an owner-chosen payment limit, and the first charge cannot be confirmed against it in advance. Nothing was charged.', { code: 'payment_limit', params: { amount: 'A first charge that varies', limit: money(d.grant.limits.max_amount_cents) } });
    const promo = text(a.promo_code);
    return {
      card: eft
        ? { action: 'Activate membership', person: who.person, location: who.location, amount: money(amount), confirmLabel: promo ? 'Activate and charge' : `Activate and charge ${money(amount)}`, verb: 'activate the membership', consequence: `Starts ${plan} and charges ${who.card} ${promo ? `up to ${money(amount)}, less the promo code` : money(amount)} now, then every billing period.` }
        : { action: 'Activate session pack', person: who.person, location: who.location, amount: null, confirmLabel: 'Activate pack', verb: 'activate the pack', consequence: `Turns on ${plan}. The saved card is not charged now.` },
      snapshot: { amount, status: mem.status, subscription: mem.stripe_subscription_id ?? null, card: who.last4, plan },
    };
  },

  // ── Money returned or given up ──
  transaction_refund: (d, a) => refundCard(d, a.transaction_id, null, 'Refund payment', 'refund the payment'),
  payment_refund_partial: (d, a) => refundCard(d, a.payment_id, Number(a.amount_cents), 'Refund part of a payment', 'refund the payment'),
  async pack_update(d, a) {
    if (a.action !== 'refund') return null;
    refundsOpen();
    const { data, error } = await db().from('payment_events').select('id').eq('tenant_id', d.ctx.tenantId!).eq('membership_id', String(a.pack_id)).eq('status', 'paid').order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error('confirmation lookup failed: payment_events');
    if (!data) throw new ToolInputError('No settled Stripe payment was found for this pack. Nothing was refunded.');
    return refundCard(d, (data as Row).id, null, 'Refund session pack', 'refund the session pack');
  },
  async payment_waive(d, a) {
    if (WAIVE_REFUSAL) throw new ToolInputError(WAIVE_REFUSAL, { code: 'not_set_up', params: { feature: 'Waiving payments', changedText: 'Nothing was changed.', nextStep: 'Ask HQ how this payment should be handled.' } });
    const payment = await one('payment_events', a.payment_event_id, 'id,family_id,amount_cents,status', d.ctx.tenantId, 'Payment not found.');
    const who = await whoIs(d, payment.family_id);
    const amount = Number(payment.amount_cents) || 0;
    return { card: { action: 'Waive payment', person: who.person, location: who.location, amount: money(amount), confirmLabel: `Waive ${money(amount)}`, verb: 'waive the payment', consequence: `Gives up ${money(amount)} this family owes.` }, snapshot: { amount, status: payment.status } };
  },
  async scheduled_charge_update(d, a) {
    if (a.action !== 'cancel') return null;
    const charge = await one('scheduled_charges', a.charge_id, 'id,family_id,membership_id,amount_cents,charge_date,status', d.ctx.tenantId, 'Scheduled charge not found.');
    if (charge.status !== 'pending') throw new ToolInputError('Only a payment that is still waiting can be cancelled. Nothing was changed.');
    const who = await whoIs(d, charge.family_id);
    const amount = Number(charge.amount_cents) || 0;
    return { card: { action: 'Cancel scheduled payment', person: who.person, location: who.location, amount: money(amount), confirmLabel: `Cancel ${money(amount)} payment`, verb: 'cancel the scheduled payment', consequence: `The ${money(amount)} due ${day(charge.charge_date)} won't be collected, and the family is emailed.` }, snapshot: { amount, status: charge.status, date: charge.charge_date } };
  },

  // ── Access and prices ──
  async membership_cancel(d, a) {
    const mem = await membership(d, a.membership_id);
    const who = await whoIs(d, mem.family_id, mem.kid_id);
    const plan = text(mem.plan_name) || 'the membership', now = a.immediate === true, date = text(a.cancel_date);
    if (mem.status === 'cancelled') throw new ToolInputError('This membership is already cancelled. Nothing was changed.');
    if (!now && mem.plan_type === 'otc') throw new ToolInputError('OTC packs can only be cancelled immediately; pass immediate: true to cancel now.');
    if (!now && !date && !mem.stripe_subscription_id) throw new ToolInputError('No billing period found. Specify a future cancel_date.');
    if (!now && date && !(Date.parse(`${date}T23:59:59Z`) > Date.now())) throw new ToolInputError('Choose a future cancellation date.');
    const left = Number(mem.sessions_remaining) || 0;
    const when = now ? 'right away' : date ? `on ${day(date)}` : mem.next_billing_at ? `at the end of the billing period (${day(mem.next_billing_at)})` : 'at the end of the billing period';
    return {
      card: { action: 'Cancel membership', person: who.person, location: who.location, amount: mem.plan_type === 'eft' && mem.amount_cents ? `${money(Number(mem.amount_cents))} per billing period` : null, confirmLabel: 'Cancel membership', verb: 'cancel the membership',
        consequence: `Ends ${plan}: billing and access stop ${when}.${mem.plan_type === 'otc' && left ? ` ${people(left, 'unused session')} will be lost.` : ''} Nothing is refunded.` },
      snapshot: { status: mem.status, amount: mem.amount_cents ?? null, cancel_at: mem.cancel_at ?? null, next: mem.next_billing_at ?? null, left },
    };
  },
  async membership_change_price(d, a) {
    const mem = await membership(d, a.membership_id);
    const who = await whoIs(d, mem.family_id, mem.kid_id);
    const next = Number(a.amount_cents), old = Number(mem.amount_cents) || 0;
    if (mem.plan_type !== 'eft' || mem.status === 'cancelled') throw new ToolInputError('Prices can only be changed on a current recurring membership. The price was not changed.');
    if (next === old) throw new ToolInputError('New price must be different from the current price.');
    return { card: { action: 'Change membership price', person: who.person, location: who.location, amount: `${money(old)} → ${money(next)}`, confirmLabel: `Change to ${money(next)}`, verb: 'change the price', consequence: `This family pays ${money(next)} instead of ${money(old)} from the next billing date.` }, snapshot: { old, next, status: mem.status } };
  },
  async membership_plan_change(d, a) {
    if (a.action !== 'update') return null;
    const f = fields(a);
    const plan = await one('membership_plans', f.id, 'id,name,amount_cents', d.ctx.tenantId, 'Membership plan not found.');
    const next = Math.round(Number(String(f.amount_dollars ?? '').replace(/[$,\s]/g, '')) * 100), old = Number(plan.amount_cents) || 0;
    if (!text(String(f.amount_dollars ?? '')) || !Number.isSafeInteger(next)) throw new ToolInputError('fields.amount_dollars is required, for example 149.00.');
    if (next === old) return null;
    return { card: { action: 'Change plan price', person: text(plan.name), location: 'All locations', amount: `${money(old)} → ${money(next)}`, confirmLabel: `Change to ${money(next)}`, verb: 'change the plan price', consequence: `New families on ${text(plan.name)} pay ${money(next)} instead of ${money(old)}. Current members keep their price.` }, snapshot: { old, next } };
  },
  async stripe_connect_disconnect(d, a) {
    const site = await one('locations', a.location_id, 'id,name,stripe_account_id,stripe_onboarding_status', d.ctx.tenantId, 'Location not found.');
    if (!site.stripe_account_id) throw new ToolInputError(`${text(site.name)} is not connected to Stripe. Nothing was changed.`, { code: 'stripe_not_connected', params: { location: text(site.name), changedText: 'Nothing was changed.' } });
    if (!billingSafetyEnabled() && !process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) throw new ToolInputError('Disconnect is release-blocked until billing dependencies can be verified. Nothing was changed.', { code: 'not_set_up', params: { feature: 'Disconnecting Stripe', location: text(site.name), changedText: 'Nothing was changed.', nextStep: 'Ask HQ if this location needs to be disconnected.' } });
    return { card: { action: 'Disconnect Stripe', person: null, location: text(site.name), amount: null, confirmLabel: 'Disconnect Stripe', verb: 'disconnect Stripe', consequence: `Card payments and payouts stop for ${text(site.name)} until it is connected again.` }, snapshot: { account: site.stripe_account_id, status: site.stripe_onboarding_status } };
  },
  async waiver_publish_version(d, a) {
    const body = text(fields(a).body_text);
    if (!body) throw new ToolInputError('Contract text cannot be empty.');
    const { data, error } = await db().from('waivers').select('version').eq('tenant_id', d.ctx.tenantId!).order('version', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error('confirmation lookup failed: waivers');
    const version = Number((data as Row | null)?.version) || 0;
    return { card: { action: 'Publish new waiver', person: body.split('\n')[0].slice(0, 80), location: 'All locations', amount: null, confirmLabel: 'Publish waiver', verb: 'publish the waiver', consequence: `Every family must sign version ${version + 1} from ${day(fields(a).effective_date) ?? 'today'}.` }, snapshot: { version } };
  },

  // ── Many families at once ──
  async camp_change(d, a) {
    if (a.action !== 'archive') return null;
    const id = String(fields(a).eventId);
    const camp = await one('camp_events', id, 'id,status', d.ctx.tenantId, 'Camp not found.');
    const impact = await campImpact(db(), id);
    // Without registrations or money this is the ordinary draft archive, which runs as before (abandoned checkouts included).
    if (!impact.registered && !impact.purchases && !(impact.pending && camp.status === 'ready')) return null;
    const check = await checkCampCancellation(d.ctx.userClient as unknown as SupabaseClient, db(), { tenantId: d.ctx.tenantId!, role: d.ctx.role, eventId: id });
    if (!check.ok) throw new ToolInputError(`${check.reason} Nothing was changed. ${check.nextStep}`, { code: 'camp_not_cancellable', params: { reason: check.reason, nextStep: check.nextStep } });
    return {
      card: { action: 'Cancel camp', person: check.name, location: await siteName(d, check.locationId), amount: null, confirmLabel: 'Cancel camp', verb: 'cancel the camp', consequence: campCancelSummary(check.name, check.registered) },
      snapshot: { count: check.registered, status: check.status, ...check.impact },
    };
  },
  async crm_bulk_message(d, a) {
    const f = fields(a), action = text(f.action);
    if (!['create', 'send', 'schedule'].includes(action)) return null;
    if (action !== 'create' || f.confirm_send !== true) throw new ToolInputError('To send, use fields.action "create" with confirm_send true and delivery_mode immediate, scheduled or drip.');
    const preview = await dispatch(d.origin, 'POST', `/api/crm/bulk-messaging?location_id=${String(a.location_id)}`, { ...f, action: 'preview', location_id: a.location_id }, `preview-${crypto.randomUUID()}`);
    const body = preview.body as { error?: string; counts?: { eligible: number }; location_name?: string; channel_status?: { ready: boolean; reason?: string | null } } | null;
    if (preview.status >= 300 || !body?.counts) throw new ToolInputError(body?.error ?? 'The bulk message could not be checked. Nothing was sent.');
    const channel = f.channel === 'email' ? 'Email' : f.channel === 'sms' ? 'Text' : 'Workflow';
    if (body.channel_status && !body.channel_status.ready && body.channel_status.reason !== 'Location channel daily limit reached') throw new ToolInputError(body.channel_status.reason ?? `${channel} is not enabled for this location.`, { code: 'not_set_up', params: { feature: channel === 'Email' ? 'Email' : channel === 'Text' ? 'Texting' : 'Messaging', location: body.location_name, reconnect: true } });
    const count = body.counts.eligible;
    if (!count) throw new ToolInputError('Nobody on that list can be messaged. Nothing was sent.');
    const later = f.delivery_mode === 'scheduled' && f.scheduled_at ? ` on ${day(f.scheduled_at)}` : f.delivery_mode === 'drip' ? ' in small batches' : ' now';
    return { card: { action: channel === 'Workflow' ? 'Add contacts to a workflow' : `Send bulk ${channel.toLowerCase()}`, person: text(f.name) || null, location: body.location_name ?? await siteName(d, a.location_id), amount: null, confirmLabel: channel === 'Workflow' ? `Add ${people(count, 'contact')}` : `Send to ${people(count, 'contact')}`, verb: 'send the bulk message', consequence: `${channel === 'Workflow' ? 'Starts the workflow for' : channel === 'Text' ? 'Texts' : 'Emails'} ${people(count, 'contact')}${later}. Sent messages can't be taken back.` }, snapshot: { count, channel, mode: f.delivery_mode ?? null, at: f.scheduled_at ?? null } };
  },
  async followup_bulk_email(d, a) {
    const emails = new Set((Array.isArray(a.recipients) ? a.recipients : []).slice(0, 500).map(r => text((r as Row)?.parentEmail).toLowerCase()).filter(Boolean));
    if (emails.size < 2) return null;
    return { card: { action: 'Send follow-up emails', person: people(emails.size, 'family', 'families'), location: d.ctx.allowedLocations.map(l => l.name).join(', '), amount: null, confirmLabel: `Send to ${people(emails.size, 'family', 'families')}`, verb: 'send the follow-up emails', consequence: `Emails up to ${people(emails.size, 'family', 'families')} about ${text(a.category).replaceAll('_', ' ')}. Families who opted out are skipped. Sent emails can't be taken back.` }, snapshot: { count: emails.size } };
  },
  async crm_workflow_publish(d, a) {
    const row = await one('crm_suite_records', a.id, 'id,location_id,data,updated_at', d.ctx.tenantId, 'Workflow not found.');
    const name = text((row.data as Row | null)?.name) || 'this workflow';
    return { card: { action: 'Turn on workflow', person: name, location: await siteName(d, row.location_id), amount: null, confirmLabel: 'Turn on workflow', verb: 'turn on the workflow', consequence: `“${name}” starts running for new contacts and may message families automatically.` }, snapshot: { updated: row.updated_at } };
  },
  async announcement_publish(d, a) {
    if (a.is_published !== true) return null;
    const row = await announcement(d, a.id, 'id,title,location_id,is_published,updated_at');
    return row.is_published === true ? null : publishCard(d, { id: row.id, title: text(row.title), location_id: row.location_id }, row.updated_at);
  },
  async announcement_save(d, a) {
    if (a.is_published !== true) return null;
    const row = a.id ? await announcement(d, a.id, 'id,location_id,is_published,updated_at') : null;
    return row?.is_published === true ? null : publishCard(d, { id: row?.id, title: text(a.title), location_id: a.location_id }, row?.updated_at ?? null);
  },

  // ── Permanent deletes ──
  async announcement_delete(d, a) {
    const row = await announcement(d, a.id, 'id,title,location_id,updated_at');
    return deleteCard(row, 'announcement', text(row.title), row.location_id ? await siteName(d, row.location_id) : 'All locations');
  },
  training_video_change: async (d, a) => a.action === 'delete' ? deletes(d, 'training_videos', fields(a).id, 'training video') : null,
  async homework_rules_change(d, a) {
    const action = text(a.action);
    if (!action.startsWith('delete_')) return null;
    if (!HOMEWORK[action]) throw new ToolInputError('Unknown homework rule action.');
    const [table, label] = HOMEWORK[action];
    return deletes(d, table, fields(a).id, label, action === 'delete_prompt_option' ? 'label' : 'title');
  },
  async training_playbook_change(d, a) {
    if (a.method !== 'DELETE') return null;
    if (a.resource !== 'paths' || !a.id) throw new ToolInputError('Only a training path can be deleted. Nothing was changed.');
    const row = await one('training_paths', a.id, 'id,title', d.ctx.tenantId, 'Training path not found.');
    return deleteCard(row, 'training path', text(row.title), 'All locations');
  },
  async crm_command(d, a) {
    const command = (a.command ?? {}) as Row;
    return command.kind === 'delete_form' ? deletes(d, 'crm_lead_forms', command.id, 'lead form', 'name', true) : null;
  },
  async crm_action(d, a) {
    return a.area === 'workflow-folders' && fields(a).action === 'delete' ? deletes(d, 'crm_workflow_folders', fields(a).folder_id, 'workflow folder', 'name', true) : null;
  },

  // ── One booking, only when it costs the family ──
  async cancel_booking(d, a) {
    const booking = await one('bookings', a.booking_id ?? a.bookingId, 'id,kid_id,location_id,scheduled_start,scheduled_end,status,session_credit_restored,created_at', d.ctx.tenantId, 'That booking was not found at your location.');
    if (booking.status === 'cancelled' || booking.status === 'no_show') throw new ToolInputError('That booking is already cancelled. Nothing was changed.');
    if (booking.status === 'completed') throw new ToolInputError('That booking is already completed, so it cannot be cancelled. Nothing was changed.');
    const [{ data: config, error: configError }, { data: plans, error: planError }, site] = await Promise.all([
      db().from('tenant_config').select('booking_cancel_window_hours,booking_cancel_fee_cents').eq('tenant_id', d.ctx.tenantId!).maybeSingle(),
      // The exact credit record is private to the booking functions in the database, so the plans decide who could lose one.
      booking.kid_id && booking.session_credit_restored !== true
        ? db().from('memberships').select('plan_type,status,expires_at,cancelled_at,cancel_effective_at,pause_start,pause_end,sessions_total,sessions_remaining,weekly_period_start,weekly_sessions_used,sessions_per_week').eq('kid_id', String(booking.kid_id)).eq('tenant_id', d.ctx.tenantId!)
        : { data: [], error: null },
      one('locations', booking.location_id, 'name,timezone'),
    ]);
    if (configError || planError) throw new Error('confirmation lookup failed: booking policy');
    const hours = Number((config as Row | null)?.booking_cancel_window_hours ?? 24), fee = Number((config as Row | null)?.booking_cancel_fee_cents ?? 0);
    const start = Date.parse(String(booking.scheduled_start));
    // The cut-off and fee are for members; a gym cancellation returns the credit.
    const late = a.cancelledBy !== 'gym' && !(start > Date.now() && start - Date.now() >= hours * 3_600_000);
    const booked = Date.parse(String(booking.created_at));
    const lost = ((plans ?? []) as Row[]).some(plan => mayHavePaid(plan, booked) && (late || !creditReturns(plan, booked)));
    const feeApplies = late && fee > 0;
    if (!lost && !feeApplies) return null;
    const kid = booking.kid_id ? await one('kids', booking.kid_id, 'first_name,last_name,family_id').catch(() => null) : null;
    const who = kid ? await whoIs(d, kid.family_id, booking.kid_id) : null;
    const when = bookingTime(String(booking.scheduled_start), String(booking.scheduled_end), text(site.timezone) || 'America/Chicago');
    return {
      card: { action: 'Cancel booking', person: who?.person ?? 'Guest booking', location: text(site.name), amount: feeApplies ? `${money(fee)} late fee` : null, confirmLabel: 'Cancel booking', verb: 'cancel the booking',
        consequence: `Cancels ${when}.${lost ? ` If it used a session credit, the credit won't be returned ${late ? `because it's inside the ${hours}-hour window` : 'because the plan can no longer take it back'}.` : ''}${feeApplies ? ` Your ${money(fee)} late-cancel fee applies; the card is not charged automatically.` : ''}` },
      snapshot: { status: booking.status, start: booking.scheduled_start, lost, fee: feeApplies ? fee : 0 },
    };
  },
};

const monday = (at: number) => { const day = new Date(at); return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - (day.getUTCDay() + 6) % 7)).toISOString().slice(0, 10); };

/** A plan that counts sessions, was usable when the booking was made, and has a used session outstanding. */
function mayHavePaid(plan: Row, booked: number): boolean {
  const over = (value: unknown) => !!value && Date.parse(String(value)) <= booked;
  if (plan.status === 'pending' || over(plan.expires_at) || over(plan.cancelled_at) || over(plan.cancel_effective_at)) return false;
  if (plan.plan_type === 'otc') return plan.sessions_remaining != null && (plan.sessions_total == null || Number(plan.sessions_remaining) < Number(plan.sessions_total));
  return plan.plan_type === 'eft' && plan.sessions_per_week != null && !(plan.weekly_period_start === monday(booked) && Number(plan.weekly_sessions_used) === 0);
}

/** Mirrors restore_session_credit: an on-time cancel still loses the credit when the plan can no longer take it back. */
function creditReturns(plan: Row, booked: number): boolean {
  if (plan.status !== 'active') return false;
  const now = Date.now(), today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(now);
  if (plan.expires_at && Date.parse(String(plan.expires_at)) <= now) return false;
  if (plan.cancel_effective_at && Date.parse(String(plan.cancel_effective_at)) <= now) return false;
  if (plan.pause_start && String(plan.pause_start) <= today && !(plan.pause_end && String(plan.pause_end) < today)) return false;
  // Weekly plans only take back a session used in the current week.
  return plan.plan_type === 'otc' || (plan.weekly_period_start === monday(booked) && plan.weekly_period_start === monday(now));
}

/** Null = run immediately. */
export async function prepareConfirmation(d: DelegatedContext, tool: string, args: Args): Promise<Prepared | null> {
  if (!Object.hasOwn(CONFIRMABLE, tool)) return null;
  return CONFIRMABLE[tool](d, args);
}
export const canNeedConfirmation = (tool: string) => Object.hasOwn(CONFIRMABLE, tool);
