// Provider I/O is injected so the exact production protocol runs in isolated tests.
export type Merchant = {
  id: string; tenant_id: string; family_id: string; membership_id: string;
  location_id: string; stripe_account_id: string; stripe_customer_id: string | null;
};
export type Obligation = {
  id: string; claim_token: string; amount_cents: number; currency: string;
  stripe_payment_intent_id: string | null; started_at: string; merchant: Merchant;
};
type DB = {
  // Supabase's generated schema intentionally excludes the approval-gated schema.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc: (name: string, args: Record<string, unknown>) => any;
};
export type StripeObject = Record<string, any>;
export type Provider = (path: string, account?: string, body?: Record<string, string>, key?: string) => Promise<StripeObject>;

export function provider(secret: string, transport: typeof fetch = fetch): Provider {
  return async (path, account, body, key) => {
    const response = await transport(`https://api.stripe.com/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${secret}`, 'Stripe-Version': '2024-06-20',
        ...(account ? { 'Stripe-Account': account } : {}),
        ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      ...(body ? { body: new URLSearchParams(body).toString() } : {}),
    });
    const data = await response.json();
    if (!response.ok) {
      // A Stripe error may contain the same PaymentIntent; retain it for recovery.
      throw Object.assign(new Error(data.error?.message ?? 'Stripe request failed'), { payment: data.error?.payment_intent });
    }
    return data;
  };
}

export async function rpc<T = any>(db: DB, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await db.rpc(name, args);
  if (result.error) throw new Error(result.error.message ?? `Billing operation ${name} failed`);
  return result.data as T;
}
export async function checked(query: PromiseLike<{ data: any; error: any }>) {
  const result = await query;
  if (result.error) throw new Error(result.error.message ?? 'Billing persistence failed');
  return result.data;
}
export async function agreement(db: DB, membership: string, tenant: string): Promise<Merchant> {
  return rpc<Merchant>(db, 'billing_bind', { p_membership: membership, p_tenant: tenant });
}

// billing-safety.sql is approval-gated and is not on the shared database.
// A missing billing_bind / billing_agreements object means destination charges
// stay in use. A real bind failure, including legacy ownership, still throws.
const MISSING_BILLING_SAFETY_SCHEMA =
  /Could not find the function public\.billing_bind|Could not find the table 'public\.billing_(agreements|reconciliation|legacy_memberships|requests|obligations)'|billing_bind.*schema cache/i;

export function missingBillingSafetySchema(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return MISSING_BILLING_SAFETY_SCHEMA.test(message);
}

export async function agreementIfSchemaReady(db: DB, membership: string, tenant: string): Promise<Merchant | null> {
  try {
    return await agreement(db, membership, tenant);
  } catch (error) {
    if (missingBillingSafetySchema(error)) return null;
    throw error;
  }
}

export async function familyMerchantIfSchemaReady(db: DB, family: string): Promise<Merchant | null> {
  try {
    return await familyMerchant(db, family);
  } catch (error) {
    if (missingBillingSafetySchema(error)) return null;
    throw error;
  }
}

export async function ready(stripe: Provider, account: string) {
  if (!account?.startsWith('acct_')) throw new Error('An originating merchant account is required');
  const a = await stripe(`accounts/${encodeURIComponent(account)}`);
  if (a.id !== account || !a.charges_enabled || !a.payouts_enabled || a.capabilities?.card_payments !== 'active') {
    throw new Error('Merchant cannot accept card payments. Complete Stripe onboarding; no platform fallback is permitted.');
  }
}
export async function durableCreate(db: DB, stripe: Provider, a: Merchant, kind: string, body: Record<string, string>) {
  if (!['subscriptions','payment_intents','setup_intents','customers'].includes(kind)) throw new Error('Unsupported billing object');
  const id = `${a.id}:${kind}`;
  const r = await rpc(db, 'billing_request', { p_id: id, p_agreement: a.id, p_parameters: body });
  if (r.stripe_object_id) return stripe(`${kind}/${r.stripe_object_id}${kind === 'subscriptions' ? '?expand[]=latest_invoice.payment_intent' : ''}`, a.stripe_account_id);
  if (Date.now() - Date.parse(r.started_at) > 20 * 3600_000) throw new Error('Billing outcome unknown beyond safe replay window; reconcile original object before retrying');
  try {
    const object = await stripe(kind, a.stripe_account_id, body, `billing:${id}`);
    if (!object.id) throw new Error('Provider object identity missing');
    await checked(db.from('billing_requests').update({ stripe_object_id: object.id }).eq('id', id).eq('agreement_id', a.id));
    await checked(db.from('billing_reconciliation').upsert({
      tenant_id: a.tenant_id, stripe_account_id: a.stripe_account_id, object_id: id,
      issue: 'provider_creation', state: 'resolved', resolution: 'Provider identity durably recorded',
      resolved_at: new Date().toISOString(),
    }, { onConflict: 'stripe_account_id,object_id,issue' }));
    return object;
  } catch (error) {
    await checked(db.from('billing_reconciliation').upsert({
      tenant_id: a.tenant_id, stripe_account_id: a.stripe_account_id, object_id: id,
      issue: 'provider_creation', state: 'open', resolution: 'Recover same provider object; do not start replacement billing',
      resolved_at: null,
    }, { onConflict: 'stripe_account_id,object_id,issue' }));
    throw error;
  }
}
export async function ensureCustomer(db: DB, stripe: Provider, a: Merchant) {
  if (a.stripe_customer_id) return a.stripe_customer_id;
  // A family's merchant customer is shared across siblings but never merchants.
  const candidates: Merchant[] = await checked(db.from('billing_agreements').select('*')
    .eq('tenant_id', a.tenant_id).eq('family_id', a.family_id).eq('stripe_account_id', a.stripe_account_id)
    .order('created_at', { ascending: true }).order('id', { ascending: true }));
  const origin = candidates[0];
  if (!origin) throw new Error('Merchant customer reservation missing');
  const existing = candidates.find(x => x.stripe_customer_id)?.stripe_customer_id;
  const customerId = existing ?? (await durableCreate(db, stripe, origin, 'customers', {
    'metadata[family_id]': a.family_id, 'metadata[tenant_id]': a.tenant_id,
  })).id;
  await checked(db.from('billing_agreements').update({ stripe_customer_id: customerId }).eq('id', a.id).eq('tenant_id', a.tenant_id));
  a.stripe_customer_id = customerId;
  return customerId as string;
}
export async function familyMerchant(db: DB, family: string): Promise<Merchant> {
  const all: Merchant[] = await checked(db.from('billing_agreements').select('*').eq('family_id', family));
  const identities = new Set(all.map(a => `${a.stripe_account_id}:${a.stripe_customer_id}`));
  if (!all.length || identities.size !== 1 || !all[0].stripe_customer_id) {
    throw new Error('Card update requires one verified billing merchant. Multiple merchants or unverified history need staff review; no card was saved elsewhere.');
  }
  return all[0];
}
export function verifyPayment(pi: StripeObject, o: Obligation) {
  if (!pi.id || pi.amount !== o.amount_cents || pi.currency !== o.currency ||
      pi.customer !== o.merchant.stripe_customer_id || pi.metadata?.billing_obligation_id !== o.id ||
      pi.metadata?.tenant_id !== o.merchant.tenant_id) throw new Error('Provider payment scope or amount mismatch');
}
export function paymentState(pi: StripeObject): string {
  if (pi.status === 'succeeded') return 'paid';
  if (pi.status === 'requires_action') return 'requires_action';
  if (pi.status === 'requires_payment_method') return 'failed';
  if (pi.status === 'canceled') return 'cancelled';
  return 'unknown'; // processing / indeterminate must never become a fresh collection.
}
export async function collectOne(db: DB, stripe: Provider, o: Obligation, now = Date.now()) {
  let intent = o.stripe_payment_intent_id;
  const observe = (state: string, detail?: string) => rpc(db, 'billing_observe', {
    p_id: o.id, p_token: o.claim_token, p_intent: intent, p_state: state, p_detail: detail ?? null,
  });
  try {
    let pi: StripeObject;
    if (intent) {
      pi = await stripe(`payment_intents/${encodeURIComponent(intent)}`, o.merchant.stripe_account_id);
      verifyPayment(pi, o);
    } else {
      // Stripe retains keys for at least 24h, not forever. Freeze unknown creates
      // before that window expires. Recovery searches provider records, not POST.
      if (now - Date.parse(o.started_at) > 20 * 3600_000) {
        await observe('blocked', 'Creation outcome exceeded safe replay window; reconcile provider metadata before any collection.');
        return;
      }
      await ready(stripe, o.merchant.stripe_account_id);
      if (!o.merchant.stripe_customer_id) throw new Error('Merchant-bound customer is missing');
      const customer = await stripe(`customers/${o.merchant.stripe_customer_id}`, o.merchant.stripe_account_id);
      const method = customer.invoice_settings?.default_payment_method;
      if (!method) { await observe('blocked', 'No default card on originating merchant'); return; }
      // Deliberately create UNCONFIRMED. Never collect before persisting identity.
      pi = await stripe('payment_intents', o.merchant.stripe_account_id, {
        amount: String(o.amount_cents), currency: o.currency, customer: o.merchant.stripe_customer_id,
        payment_method: method, 'payment_method_types[]': 'card',
        'metadata[billing_obligation_id]': o.id, 'metadata[tenant_id]': o.merchant.tenant_id,
        'metadata[membership_id]': o.merchant.membership_id,
      }, `obligation:${o.id}:create`);
      verifyPayment(pi, o);
      intent = pi.id;
      await observe('processing'); // checked, atomic, fenced; failure means NO confirm.
    }
    if (pi.status === 'requires_confirmation') {
      await ready(stripe, o.merchant.stripe_account_id);
      // Same PI and key for network retries; never a replacement intent.
      pi = await stripe(`payment_intents/${intent}/confirm`, o.merchant.stripe_account_id,
        { off_session: 'true' }, `obligation:${o.id}:confirm`);
      verifyPayment(pi, o);
    }
    await observe(paymentState(pi), pi.last_payment_error?.code ?? pi.status);
  } catch (error) {
    // Includes a failed DB commit AFTER Stripe success. Preserve identity and
    // leave a recoverable lease even when the database itself is unavailable.
    const pi = (error as { payment?: StripeObject }).payment;
    if (pi) {
      verifyPayment(pi, o);
      if (intent && intent !== pi.id) throw new Error('Provider returned a different payment');
      intent = pi.id;
      await observe(paymentState(pi), pi.last_payment_error?.code ?? pi.status);
    } else {
      await observe('unknown', 'Provider or persistence outcome requires reconciliation');
    }
  }
}
export async function runCollection(db: DB, stripe: Provider) {
  const claimed = await rpc<Obligation[]>(db, 'billing_claim', { p_limit: 25 });
  const results = { processed: 0, errors: 0 };
  for (const o of claimed) {
    try { await collectOne(db, stripe, o); results.processed++; }
    catch { results.errors++; } // lease expires; no new identity is generated.
  }
  return results;
}

export async function refund(db: DB, stripe: Provider, input: {
  id: string; payment: string; tenant: string; actor: string; amount: number; reason: string;
}) {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0 || input.reason.trim().length < 3 ||
    input.reason.length > 500 || !/^[0-9a-f-]{36}$/i.test(input.id)) throw new Error('Explicit amount, reason and retry identity are required');
  const r = await rpc(db, 'billing_reserve_refund', {
    p_id: input.id, p_payment: input.payment, p_tenant: input.tenant, p_actor: input.actor,
    p_amount: input.amount, p_reason: input.reason,
  });
  if (['succeeded','failed','canceled'].includes(r.state)) return r;
  const p = await checked(db.from('payment_events').select('*').eq('id', input.payment).eq('tenant_id', input.tenant).single());
  const save = (values: Record<string, unknown>) => checked(db.from('billing_adjustments')
    .update({ ...values, updated_at: new Date().toISOString() }).eq('id', r.id).eq('tenant_id', input.tenant));
  try {
    const pi = await stripe(`payment_intents/${p.stripe_payment_intent_id}?expand[]=latest_charge`, r.stripe_account_id);
    const charge = pi.latest_charge;
    if (pi.id !== p.stripe_payment_intent_id || pi.status !== 'succeeded' || pi.currency !== 'usd' ||
      !charge?.id || charge.disputed) throw new Error('Payment is not safely refundable; finance review required');
    let result: StripeObject | undefined;
    if (r.stripe_object_id) result = await stripe(`refunds/${r.stripe_object_id}`, r.stripe_account_id);
    else {
      // Recover a lost response even after key expiry. Exhaust pagination.
      let after = '';
      do {
        const page = await stripe(`refunds?payment_intent=${pi.id}&limit=100${after ? `&starting_after=${after}` : ''}`, r.stripe_account_id);
        result = page.data?.find((x: StripeObject) => x.metadata?.billing_adjustment_id === r.id);
        if (result || !page.has_more) break;
        if (!page.data?.length) throw new Error('Incomplete provider refund listing');
        after = page.data[page.data.length - 1].id;
      } while (true);
      if (!result) {
        if (Date.now() - Date.parse(r.created_at) > 20 * 3600_000) throw new Error('Refund outcome needs reconciliation; safe retry window expired');
        if (input.amount > charge.amount - charge.amount_refunded) throw new Error('Amount exceeds provider refundable balance');
        result = await stripe('refunds', r.stripe_account_id, {
          payment_intent: pi.id, amount: String(input.amount),
          'metadata[billing_adjustment_id]': r.id, 'metadata[tenant_id]': input.tenant,
          // Entitlement/reason is audited locally. Fee/royalty refunds are NOT
          // assumed; refund_application_fee is intentionally not set.
        }, `refund:${r.id}`);
      }
    }
    if (!result || result.payment_intent !== pi.id || result.amount !== input.amount) throw new Error('Refund reconciliation mismatch');
    await save({ stripe_object_id: result.id, state: result.status });
    return { ...r, stripe_object_id: result.id, state: result.status };
  } catch (error) {
    await save({ state: 'unknown' }); // reservation retained; do not free amount on ambiguous failure.
    throw error;
  }
}
