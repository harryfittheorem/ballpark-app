/**
 * Cancelling a camp that families have booked: the check made before anyone is
 * asked to confirm, the list of who paid (staff refund by hand) and the draft
 * family notice (a person reviews and sends it). Nothing here refunds or sends.
 * Callers pass `db` (server key) only after their own sign-in; `userClient`
 * decides permission as the signed-in person.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;
const STRIPE_VERSION = '2024-06-20';
const MANAGERS = ['owner', 'admin', 'super_admin'];
const MISSING = ['42P01', 'PGRST205', 'PGRST202', '42883'];

export const CAMP_CANCEL_CONSEQUENCE = 'Nobody is refunded or told automatically.';
export const players = (n: number) => `${n.toLocaleString('en-US')} registered ${n === 1 ? 'player' : 'players'}`;
export const campCancelSummary = (name: string, registered: number) =>
  `Cancels ${name} with ${players(registered)}: sales stop and its upcoming days come off the schedule. ${CAMP_CANCEL_CONSEQUENCE}`;

async function rows(query: PromiseLike<{ data: unknown; error: { code?: string } | null }>, what: string, optional = false): Promise<Row[]> {
  const { data, error } = await query;
  if (error) {
    if (optional && MISSING.includes(error.code ?? '')) return [];
    throw new Error(`camp cancellation lookup failed: ${what}`);
  }
  return (data ?? []) as Row[];
}

/** Anything a cancellation would have to deal with: players, money taken, or a checkout still open. */
export async function campImpact(db: SupabaseClient, eventId: string) {
  const [enrolled, purchases, pending] = await Promise.all([
    rows(db.from('camp_enrollments').select('id').eq('event_id', eventId), 'camp_enrollments'),
    rows(db.from('camp_purchase_confirmations').select('id').eq('event_id', eventId).eq('status', 'confirmed'), 'camp_purchase_confirmations', true),
    rows(db.from('camp_checkout_intents').select('id').eq('event_id', eventId).eq('status', 'pending'), 'camp_checkout_intents', true),
  ]);
  return { registered: enrolled.length, purchases: purchases.length, pending: pending.length };
}

export type CancelCheck =
  | { ok: true; name: string; locationId: string; registered: number; status: string; impact: { purchases: number; pending: number } }
  | { ok: false; reason: string; nextStep: string; alreadyCancelled?: boolean };

/** Every reason a cancellation would fail, found before anyone sees a confirmation. */
export async function checkCampCancellation(
  userClient: SupabaseClient, db: SupabaseClient, who: { tenantId: string; role: string; eventId: string },
): Promise<CancelCheck> {
  const no = (reason: string, nextStep: string, alreadyCancelled?: boolean): CancelCheck => ({ ok: false, reason, nextStep, alreadyCancelled });
  const denied = () => no('You can’t cancel this camp.', 'Ask an owner or an admin for this location.');
  if (!MANAGERS.includes(who.role)) return denied();
  const [camp] = await rows(db.from('camp_events').select('id,name,location_id,status').eq('id', who.eventId).eq('tenant_id', who.tenantId), 'camp_events');
  if (!camp) return no('That camp was not found.', 'Reload the Camps page.');
  const allowed = await userClient.rpc('can_manage_booking_location', { p_tenant_id: who.tenantId, p_location_id: camp.location_id });
  if (allowed.error || allowed.data !== true) return denied();
  const done = await rows(db.from('camp_cancellations').select('event_id').eq('event_id', who.eventId), 'camp_cancellations', true);
  if (done.length) return no('This camp is already cancelled.', 'The refund list and family notice are on the Camps page.', true);
  const ready = await userClient.rpc('camp_cancellation_ready');
  if (ready.error && !MISSING.includes(ready.error.code ?? '')) return no('Cancellation could not be checked.', 'Try again in a minute.');
  if (ready.data !== true) {
    return no('Cancelling a booked camp isn’t turned on for this database yet.',
      'Ask HQ to install the camp cancellation update. Until then, pause sales on the Camps page and contact families yourself.');
  }
  if (camp.status === 'archived') return no('This camp is already archived.', 'Reload the Camps page.');
  const days = await rows(db.from('camp_event_days').select('ends_at').eq('event_id', who.eventId), 'camp_event_days');
  if (!days.some((day) => Date.parse(String(day.ends_at)) > Date.now())) return no('This camp has already finished.', 'Handle any refunds from the family’s payments.');
  const impact = await campImpact(db, who.eventId);
  if (!impact.registered && !impact.purchases && !impact.pending) return no('Nobody is registered for this camp.', 'Pause sales, then archive the draft.');
  return { ok: true, name: String(camp.name), locationId: String(camp.location_id), registered: impact.registered, status: String(camp.status), impact };
}

interface StripePayment { status: string; receivedCents: number; refundedCents: number }

async function stripe(path: string, account: string | null, method: 'GET' | 'POST' = 'GET'): Promise<Row | null> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const send = (connected?: string) => fetch(`https://api.stripe.com/v1/${path}`, {
    method, signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': STRIPE_VERSION, ...(connected ? { 'Stripe-Account': connected } : {}) },
  });
  try {
    // Destination charges live on the platform account; older ones on the location's.
    let response = await send();
    if (response.status === 404 && account) response = await send(account);
    return response.ok ? await response.json() as Row : null;
  } catch {
    return null;
  }
}

async function stripePayment(id: string, account: string | null): Promise<StripePayment | null> {
  const intent = await stripe(`payment_intents/${encodeURIComponent(id)}?expand[]=latest_charge`, account);
  if (!intent) return null;
  const charge = (intent.latest_charge && typeof intent.latest_charge === 'object' ? intent.latest_charge : {}) as Row;
  return { status: String(intent.status ?? ''), receivedCents: Number(intent.amount_received) || 0, refundedCents: Number(charge.amount_refunded) || 0 };
}

/** Close unfinished checkouts so a cancelled camp cannot still take money. Moves no money. */
export async function closeOpenCheckouts(db: SupabaseClient, eventId: string): Promise<void> {
  const open = await rows(db.from('camp_checkout_intents').select('id,stripe_payment_intent_id,stripe_account_id')
    .eq('event_id', eventId).eq('status', 'pending').is('confirmation_id', null), 'camp_checkout_intents', true);
  for (const checkout of open) {
    // Stripe refuses to cancel a payment that already succeeded; that one stays on the refund list.
    const closed = await stripe(`payment_intents/${encodeURIComponent(String(checkout.stripe_payment_intent_id))}/cancel`,
      (checkout.stripe_account_id as string | null) ?? null, 'POST');
    if (closed?.status === 'canceled') await db.from('camp_checkout_intents').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', checkout.id);
  }
}

export interface FamilyRefund {
  familyId: string; parent: string; email: string | null; phone: string | null; players: string[];
  paidCents: number; refundedCents: number;
  /** Money that may have been taken but could not be confirmed. */
  unconfirmedCents: number;
  /** False when Stripe could not be asked, so a refund made there may be missing. */
  checkedWithStripe: boolean;
}

const fullName = (first: unknown, last: unknown) => [first, last].filter(Boolean).join(' ');

/** Every family with a registration or a payment for this camp, from the existing payment and refund records. */
export async function campRefunds(db: SupabaseClient, tenantId: string, eventId: string): Promise<FamilyRefund[]> {
  const [checkouts, enrollments, purchases] = await Promise.all([
    rows(db.from('camp_checkout_intents').select('family_id,kid_id,amount_cents,stripe_account_id,stripe_payment_intent_id,status').eq('tenant_id', tenantId).eq('event_id', eventId), 'camp_checkout_intents', true),
    rows(db.from('camp_enrollments').select('kid_id').eq('tenant_id', tenantId).eq('event_id', eventId), 'camp_enrollments'),
    rows(db.from('camp_purchase_confirmations').select('kid_id,external_reference,status').eq('tenant_id', tenantId).eq('event_id', eventId), 'camp_purchase_confirmations'),
  ]);
  const references = [...new Set([...checkouts.map((c) => c.stripe_payment_intent_id), ...purchases.map((p) => p.external_reference)].filter(Boolean).map(String))];
  const kidIds = [...new Set([...checkouts, ...enrollments, ...purchases].map((r) => r.kid_id).filter(Boolean).map(String))];
  const kids = kidIds.length ? await rows(db.from('kids').select('id,first_name,last_name,family_id').in('id', kidIds), 'kids') : [];
  const payments = references.length
    ? await rows(db.from('payment_events').select('id,amount_cents,status,stripe_payment_intent_id').eq('tenant_id', tenantId).in('stripe_payment_intent_id', references), 'payment_events') : [];
  const adjustments = payments.length
    ? await rows(db.from('billing_adjustments').select('payment_event_id,kind,amount_cents,state').in('payment_event_id', payments.map((p) => String(p.id))), 'billing_adjustments', true) : [];

  const familyOfKid = new Map(kids.map((k) => [String(k.id), String(k.family_id)]));
  const list = new Map<string, FamilyRefund>();
  const family = (id: string) => {
    let entry = list.get(id);
    if (!entry) list.set(id, entry = { familyId: id, parent: 'Unknown family', email: null, phone: null, players: [], paidCents: 0, refundedCents: 0, unconfirmedCents: 0, checkedWithStripe: true });
    return entry;
  };
  for (const enrollment of enrollments) {
    const id = familyOfKid.get(String(enrollment.kid_id));
    const kid = kids.find((k) => k.id === enrollment.kid_id);
    if (id && kid) family(id).players.push(fullName(kid.first_name, kid.last_name));
  }

  const charges = await Promise.all(references.map(async (reference) => {
    const checkout = checkouts.find((c) => c.stripe_payment_intent_id === reference);
    const purchase = purchases.find((p) => p.external_reference === reference);
    const payment = payments.find((p) => p.stripe_payment_intent_id === reference);
    const provider = reference.startsWith('pi_') ? await stripePayment(reference, (checkout?.stripe_account_id as string | null) ?? null) : null;
    const familyId = (checkout?.family_id as string | undefined) ?? familyOfKid.get(String(purchase?.kid_id));
    // A confirmation is only written after Stripe reported the money received.
    const taken = !!purchase || ['paid', 'refunded', 'partially_refunded'].includes(String(payment?.status)) || provider?.status === 'succeeded';
    const amount = Number(payment?.amount_cents) || provider?.receivedCents || Number(checkout?.amount_cents) || 0;
    const adjusted = adjustments.filter((a) => a.payment_event_id === payment?.id && a.kind === 'refund' && a.state === 'succeeded')
      .reduce((sum, a) => sum + Number(a.amount_cents), 0);
    const marked = payment?.status === 'refunded' || purchase?.status === 'refunded' ? amount : 0;
    return {
      familyId, amount, taken,
      // No money moved: a checkout we closed, or one Stripe reports as abandoned or declined.
      nothing: !taken && (checkout?.status === 'cancelled' || (!!provider && provider.status !== 'processing')),
      refunded: Math.min(amount, Math.max(marked, adjusted, provider?.refundedCents ?? 0)),
      checked: !!provider || (amount > 0 && marked === amount),
    };
  }));
  for (const charge of charges) {
    if (!charge.familyId || charge.nothing) continue;
    const entry = family(charge.familyId);
    if (charge.taken) {
      entry.paidCents += charge.amount;
      entry.refundedCents += charge.refunded;
      entry.checkedWithStripe &&= charge.checked;
    } else entry.unconfirmedCents += charge.amount;
  }

  if (list.size) {
    const families = await rows(db.from('families').select('id,parent_first_name,parent_last_name,parent_email,parent_phone').eq('tenant_id', tenantId).in('id', [...list.keys()]), 'families');
    for (const f of families) {
      const entry = list.get(String(f.id))!;
      entry.parent = fullName(f.parent_first_name, f.parent_last_name) || 'Unnamed parent';
      entry.email = (f.parent_email as string | null) ?? null;
      entry.phone = (f.parent_phone as string | null) ?? null;
    }
  }
  return [...list.values()].sort((a, b) => a.parent.localeCompare(b.parent));
}

/** Draft only. It is sent, if at all, from the bulk message composer after a person reviews it; opted-out families are skipped there. */
export function campNotice(name: string, firstDay: string | null, families: { familyId: string }[]) {
  const starting = firstDay ? `, which was due to start ${new Date(firstDay).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric' })},` : '';
  return {
    name: `Cancelled: ${name}`.slice(0, 120),
    subject: `${name} has been cancelled`.replace(/[\r\n]+/g, ' ').slice(0, 200),
    body: `Hi {{contact.first_name}},\n\nWe're sorry: ${name} at {{location.name}}${starting} has been cancelled.\n\nIf you paid for a spot, our staff will contact you about your refund. Reply with any questions.\n\n{{location.name}}`,
    contactIds: families.map((family) => `family:${family.familyId}`),
  };
}
