import { checked, rpc, verifyPayment, type Merchant, type Provider, type StripeObject } from './billing-safety.ts';

// Reconciliation never creates/confirms a payment, refund, invoice, or credit.
export async function recordCollection(db: any, stripe: Provider, a: Merchant, pi: StripeObject, invoice?: string, actor?: string) {
  if (pi.status !== 'succeeded' || pi.currency !== 'usd' || !Number.isSafeInteger(pi.amount_received) || pi.amount_received <= 0) {
    throw new Error('Only verified USD cash collections can repair this ledger');
  }
  const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge
    : await stripe(`charges/${pi.latest_charge}?expand[]=balance_transaction`, a.stripe_account_id);
  if (!charge || charge.payment_intent !== pi.id || charge.amount !== pi.amount_received ||
    (a.stripe_customer_id && pi.customer !== a.stripe_customer_id)) throw new Error('Collection merchant/customer/amount mismatch');
  const id = await rpc<string>(db, 'billing_record_payment', {
    p_agreement: a.id, p_intent: pi.id, p_invoice: invoice ?? null, p_amount: pi.amount_received,
    p_at: new Date((pi.created as number) * 1000).toISOString(), p_actor: actor ?? null,
  });
  if (pi.metadata?.billing_obligation_id) {
    const o = await checked(db.from('billing_obligations').select('*')
      .eq('id', pi.metadata.billing_obligation_id).eq('agreement_id', a.id).single());
    verifyPayment(pi, { ...o, merchant: a });
    await rpc(db, 'billing_settle_obligation', { p_id: o.id, p_intent: pi.id });
  }
  const balance = typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
  await checked(db.from('billing_provider_inputs').upsert({
    stripe_account_id: a.stripe_account_id, stripe_charge_id: charge.id, tenant_id: a.tenant_id,
    gross_cents: charge.amount, refunded_cents: charge.amount_refunded, currency: charge.currency,
    fee_cents: balance?.fee ?? null, net_cents: balance?.net ?? null,
    balance_transaction_id: balance?.id ?? (typeof charge.balance_transaction === 'string' ? charge.balance_transaction : null),
    observed_at: new Date().toISOString(),
  }, { onConflict: 'stripe_account_id,stripe_charge_id' }));
  return id;
}

async function verifyLegacyAccountForTenant(db: any, tenantId: string, account: string): Promise<boolean> {
  const loc = await checked(db.from('locations').select('id')
    .eq('tenant_id', tenantId).eq('stripe_account_id', account).limit(1).maybeSingle());
  return Boolean(loc);
}

async function paidReceipt(db: any, intent: string | undefined, account: string, invoiceId?: string | null) {
  const matches = async (column: 'intent' | 'invoice', value: string | null) => {
    let query = db.from('payment_events').select('*').eq('status', 'paid');
    query = value === null ? query.is('stripe_account_id', null) : query.eq('stripe_account_id', value);
    if (column === 'intent') query = query.eq('stripe_payment_intent_id', intent);
    else query = query.eq('stripe_invoice_id', invoiceId);
    return checked(query.maybeSingle());
  };
  // Support payments recorded before Billing Safety (where stripe_account_id is NULL)
  // only after verifying the connected account belongs to the payment's tenant.
  const verifiedLegacy = async (row: any) => (
    row && !row.stripe_account_id && await verifyLegacyAccountForTenant(db, row.tenant_id, account)
      ? row
      : null
  );
  if (intent) {
    const exact = await matches('intent', account);
    if (exact) return exact;
    const unstamped = await verifiedLegacy(await matches('intent', null));
    if (unstamped) return unstamped;
  }
  if (!invoiceId) return null;
  const byInvoice = await matches('invoice', account) ?? await verifiedLegacy(await matches('invoice', null));
  if (byInvoice && intent && byInvoice.stripe_payment_intent_id && byInvoice.stripe_payment_intent_id !== intent) return null;
  return byInvoice;
}

export async function recordAdjustment(
  db: any,
  stripe: Provider,
  account: string,
  kind: 'refund' | 'dispute',
  object: StripeObject,
  providerAccount: string | null = account,
) {
  const stripeScope = providerAccount ?? undefined;
  // Always read current provider state: stale webhooks cannot revert a refund or dispute.
  const current = await stripe(`${kind === 'refund' ? 'refunds' : 'disputes'}/${object.id}`, stripeScope);
  const chargeId = typeof current.charge === 'string' ? current.charge : current.charge?.id;
  let chargeObj: StripeObject | null = null;
  let intent = typeof current.payment_intent === 'string' ? current.payment_intent : current.payment_intent?.id;
  if (!intent && chargeId) {
    chargeObj = await stripe(`charges/${chargeId}?expand[]=balance_transaction`, stripeScope);
    intent = typeof chargeObj.payment_intent === 'string' ? chargeObj.payment_intent : chargeObj.payment_intent?.id;
  }
  let p = intent ? await paidReceipt(db, intent, account) : null;
  // A receipt written from a newer invoice payload has the invoice id and no
  // PaymentIntent. The charge still names both.
  if (!p && chargeId) {
    if (!chargeObj) {
      chargeObj = await stripe(`charges/${chargeId}?expand[]=balance_transaction`, stripeScope);
    }
    const invoiceId = typeof chargeObj.invoice === 'string' ? chargeObj.invoice : chargeObj.invoice?.id;
    if (invoiceId) p = await paidReceipt(db, intent, account, invoiceId);
  }
  if (!p) throw new Error('Adjustment lacks a verified originating payment; reconcile collection first');
  const identity: Record<string, string> = {};
  if (!p.stripe_payment_intent_id && intent) identity.stripe_payment_intent_id = intent;
  if (!p.stripe_account_id) identity.stripe_account_id = account;
  if (Object.keys(identity).length) {
    await checked(db.from('payment_events').update(identity).eq('id', p.id).eq('tenant_id', p.tenant_id));
    Object.assign(p, identity);
  }
  const existing = await checked(db.from('billing_adjustments').select('*')
    .eq('stripe_account_id', account).eq('kind', kind).eq('stripe_object_id', current.id).maybeSingle());
  const reservedId = kind === 'refund' ? current.metadata?.billing_adjustment_id : null;
  const reservation = reservedId ? await checked(db.from('billing_adjustments').select('*')
    .eq('id', reservedId).eq('tenant_id', p.tenant_id).maybeSingle()) : null;
  const prior = existing ?? reservation;
  if (prior && (prior.payment_event_id !== p.id || prior.amount_cents !== current.amount || prior.stripe_account_id !== account)) {
    throw new Error('Provider adjustment does not match reserved amount or merchant');
  }
  const values = {
    stripe_object_id: current.id, state: current.status, updated_at: new Date().toISOString(),
  };
  const reason = kind === 'dispute'
    ? `Stripe dispute: ${current.reason ?? 'unspecified'}`
    : (typeof current.reason === 'string' && current.reason.trim().length > 0
        ? `Stripe refund: ${current.reason.trim()}`
        : 'Refund recorded from Stripe');
  if (prior) await checked(db.from('billing_adjustments').update(values).eq('id', prior.id).eq('tenant_id', p.tenant_id));
  else await checked(db.from('billing_adjustments').upsert({
    id: crypto.randomUUID(), tenant_id: p.tenant_id, payment_event_id: p.id,
    stripe_account_id: account, kind, amount_cents: current.amount,
    reason,
    ...values,
  }, { onConflict: 'stripe_account_id,kind,stripe_object_id', ignoreDuplicates: true }));
  if (chargeId) {
    const charge = chargeObj ?? await stripe(`charges/${chargeId}?expand[]=balance_transaction`, stripeScope);
    const balance = typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
    await checked(db.from('billing_provider_inputs').upsert({
      stripe_account_id: account, stripe_charge_id: charge.id, tenant_id: p.tenant_id,
      gross_cents: charge.amount, refunded_cents: charge.amount_refunded, currency: charge.currency,
      fee_cents: balance?.fee ?? null, net_cents: balance?.net ?? null,
      balance_transaction_id: balance?.id ?? null, observed_at: new Date().toISOString(),
    }, { onConflict: 'stripe_account_id,stripe_charge_id' }));
  }
}

// A dispute on the test card can exist before invoice.payment_succeeded writes
// the receipt. Recording from current provider state covers that delivery
// without waiting for Stripe to retry the earlier 503.
export async function recordKnownAdjustments(db: any, stripe: Provider, account: string, paymentIntentId: string) {
  for (const kind of ['refund', 'dispute'] as const) {
    let after = '';
    do {
      const page = await stripe(`${kind === 'refund' ? 'refunds' : 'disputes'}?payment_intent=${encodeURIComponent(paymentIntentId)}&limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`, account);
      for (const object of page.data ?? []) await recordAdjustment(db, stripe, account, kind, object);
      if (!page.has_more) break;
      if (!page.data?.length) throw new Error('Provider adjustment listing incomplete');
      after = page.data[page.data.length - 1].id;
    } while (true);
  }
}

export async function reconcileAgreement(db: any, stripe: Provider, a: Merchant, actor?: string) {
  const result = { examined: 0, repaired: 0, mismatches: 0 };
  // Exhaust account-scoped pagination, but only repair objects proven to belong
  // to this agreement. Account ownership alone is NOT membership ownership.
  let after = '';
  do {
    const page = await stripe(`payment_intents?limit=100${after ? `&starting_after=${after}` : ''}`, a.stripe_account_id);
    for (const pi of page.data ?? []) {
      if (pi.metadata?.membership_id !== a.membership_id) {
        if (pi.customer === a.stripe_customer_id && pi.status === 'succeeded' && !pi.metadata?.membership_id && !pi.invoice) {
          result.mismatches++;
          await checked(db.from('billing_reconciliation').upsert({
            tenant_id: a.tenant_id, stripe_account_id: a.stripe_account_id, object_id: pi.id,
            issue: 'unassigned_customer_collection', state: 'blocked',
            resolution: 'Customer matches but obligation ownership is unverified; no collection or guessed repair attempted',
            actor_id: actor ?? null,
          }, { onConflict: 'stripe_account_id,object_id,issue' }));
        }
        continue;
      }
      result.examined++;
      if (pi.metadata?.tenant_id && pi.metadata.tenant_id !== a.tenant_id) {
        result.mismatches++;
        await checked(db.from('billing_reconciliation').upsert({
          tenant_id: a.tenant_id, stripe_account_id: a.stripe_account_id, object_id: pi.id,
          issue: 'provider_scope_mismatch', state: 'blocked', resolution: 'Provider tenant metadata does not match the agreement; no repair attempted',
          actor_id: actor ?? null,
        }, { onConflict: 'stripe_account_id,object_id,issue' }));
        continue;
      }
      if (pi.status === 'succeeded') {
        try { await recordCollection(db, stripe, a, pi, typeof pi.invoice === 'string' ? pi.invoice : undefined, actor); result.repaired++; }
        catch {
          result.mismatches++;
          await checked(db.from('billing_reconciliation').upsert({
            tenant_id: a.tenant_id, stripe_account_id: a.stripe_account_id, object_id: pi.id,
            issue: 'collection_mismatch', state: 'blocked', resolution: 'Provider cash or ledger scope differs; no collection attempted',
            actor_id: actor ?? null,
          }, { onConflict: 'stripe_account_id,object_id,issue' }));
        }
      }
    }
    if (!page.has_more) break;
    if (!page.data?.length) throw new Error('Provider listing incomplete');
    after = page.data[page.data.length - 1].id;
  } while (true);
  const member = await checked(db.from('memberships').select('stripe_subscription_id').eq('id', a.membership_id)
    .eq('tenant_id', a.tenant_id).single());
  if (member.stripe_subscription_id) {
    let cursor = '';
    do {
      const page = await stripe(`invoices?subscription=${member.stripe_subscription_id}&limit=100${cursor ? `&starting_after=${cursor}` : ''}`, a.stripe_account_id);
      for (const invoice of page.data ?? []) {
        result.examined++;
        if (invoice.status !== 'paid' || !invoice.payment_intent) continue; // credits/out-of-band are NOT cash.
        const pi = await stripe(`payment_intents/${typeof invoice.payment_intent === 'string' ? invoice.payment_intent : invoice.payment_intent.id}`, a.stripe_account_id);
        await recordCollection(db, stripe, a, pi, invoice.id, actor);
        result.repaired++;
      }
      if (!page.has_more) break;
      if (!page.data?.length) throw new Error('Provider invoice listing incomplete');
      cursor = page.data[page.data.length - 1].id;
    } while (true);
  }
  const payments = await checked(db.from('payment_events').select('stripe_payment_intent_id')
    .eq('billing_agreement_id', a.id).eq('status', 'paid'));
  for (const payment of payments ?? []) {
    for (const kind of ['refund','dispute'] as const) {
      let cursor = '';
      do {
        const page = await stripe(`${kind === 'refund' ? 'refunds' : 'disputes'}?payment_intent=${payment.stripe_payment_intent_id}&limit=100${cursor ? `&starting_after=${cursor}` : ''}`, a.stripe_account_id);
        for (const object of page.data ?? []) await recordAdjustment(db, stripe, a.stripe_account_id, kind, object);
        if (!page.has_more) break;
        if (!page.data?.length) throw new Error('Provider adjustment listing incomplete');
        cursor = page.data[page.data.length - 1].id;
      } while (true);
    }
  }
  return result;
}

export function isAdjustmentWebhookEvent(type: string): boolean {
  return type.startsWith('refund.') || type.startsWith('charge.dispute.') || type === 'charge.refunded';
}

function extractDestinationAccount(charge: StripeObject | null | undefined): string | null {
  if (!charge) return null;
  const dest = charge.transfer_data?.destination;
  if (typeof dest === 'string' && dest.startsWith('acct_')) return dest;
  if (dest && typeof dest === 'object' && typeof dest.id === 'string' && dest.id.startsWith('acct_')) return dest.id;
  const obo = charge.on_behalf_of;
  if (typeof obo === 'string' && obo.startsWith('acct_')) return obo;
  if (obo && typeof obo === 'object' && typeof obo.id === 'string' && obo.id.startsWith('acct_')) return obo.id;
  return null;
}

async function resolvePlatformDestinationAccount(
  stripe: Provider,
  kind: 'refund' | 'dispute',
  object: StripeObject,
): Promise<string | null> {
  let chargeId = typeof object.charge === 'string' ? object.charge : object.charge?.id;
  if (!chargeId && object.id) {
    const fresh = await stripe(`${kind === 'refund' ? 'refunds' : 'disputes'}/${object.id}`);
    chargeId = typeof fresh.charge === 'string' ? fresh.charge : fresh.charge?.id;
  }
  if (!chargeId) return null;
  const charge = await stripe(`charges/${chargeId}`);
  return extractDestinationAccount(charge);
}

export async function handleAdjustmentWebhook(db: any, stripe: Provider, event: StripeObject): Promise<boolean> {
  const account = event.account as string | undefined;
  const object = event.data.object;
  if (event.type.startsWith('refund.') || event.type.startsWith('charge.dispute.')) {
    const kind = event.type.startsWith('refund.') ? 'refund' : 'dispute';
    if (account) {
      await recordAdjustment(db, stripe, account, kind, object, account);
      return true;
    }
    // Destination Charge refund/dispute delivered to platform webhook (no event.account).
    const destinationAccount = await resolvePlatformDestinationAccount(stripe, kind, object);
    if (!destinationAccount) throw new Error('Connected merchant is required for billing adjustments');
    await recordAdjustment(db, stripe, destinationAccount, kind, object, null);
    return true;
  }
  if (event.type === 'charge.refunded') {
    const charge = await stripe(`charges/${object.id}`, account);
    const merchantAccount = account ?? extractDestinationAccount(charge);
    if (!merchantAccount) throw new Error('Connected merchant is required');
    const providerAccount = account ?? null;
    let after = '';
    do {
      const page = await stripe(`refunds?charge=${charge.id}&limit=100${after ? `&starting_after=${after}` : ''}`, account);
      for (const item of page.data ?? []) await recordAdjustment(db, stripe, merchantAccount, 'refund', item, providerAccount);
      if (!page.has_more) break;
      if (!page.data?.length) throw new Error('Incomplete refund list');
      after = page.data[page.data.length - 1].id;
    } while (true);
    return true;
  }
  return false;
}

// Called only AFTER Stripe signature verification. Returns true when the event
// is fully handled; false lets the established renewal/recovery behavior run.
async function handleBillingWebhook(db: any, stripe: Provider, event: StripeObject): Promise<boolean> {
  if (await handleAdjustmentWebhook(db, stripe, event)) return true;
  const account = event.account;
  const object = event.data.object;
  const isPI = event.type.startsWith('payment_intent.');
  const isInvoice = event.type.startsWith('invoice.');
  const isSubscription = event.type.startsWith('customer.subscription.');
  if (!isPI && !isInvoice && !isSubscription) return false;
  if (isPI && !object.metadata?.membership_id && !object.metadata?.billing_obligation_id) return false; // store flow
  if (!account) throw new Error('Billing event missing originating merchant');
  let a: Merchant | null = null;
  if (isPI || (isSubscription && object.metadata?.membership_id)) {
    a = await checked(db.from('billing_agreements').select('*')
      .eq('membership_id', object.metadata.membership_id).eq('stripe_account_id', account).maybeSingle());
  } else {
    const subscription = isInvoice
      ? (object.subscription ?? object.parent?.subscription_details?.subscription) : object.id;
    if (!subscription) return false;
    const m = await checked(db.from('memberships').select('id').eq('stripe_subscription_id', subscription).maybeSingle());
    if (m) a = await checked(db.from('billing_agreements').select('*')
      .eq('membership_id', m.id).eq('stripe_account_id', account).maybeSingle());
  }
  if (!a) throw new Error('Unverified merchant ownership; release adoption required');
  if (isPI) {
    const current = await stripe(`payment_intents/${object.id}`, account);
    if (current.metadata?.membership_id !== a.membership_id ||
      (current.metadata?.tenant_id && current.metadata.tenant_id !== a.tenant_id)) throw new Error('Payment scope mismatch');
    if (current.status === 'succeeded') await recordCollection(db, stripe, a, current,
      typeof current.invoice === 'string' ? current.invoice : current.invoice?.id);
    return true;
  }
  const current = await stripe(`${isInvoice ? 'invoices' : 'subscriptions'}/${object.id}`, account);
  if (current.customer !== a.stripe_customer_id) throw new Error('Billing customer mismatch');
  // Use current provider state rather than stale webhook payloads.
  if (isInvoice && event.type === 'invoice.payment_failed' && current.status === 'paid') return true;
  if (isInvoice && ['invoice.paid','invoice.payment_succeeded'].includes(event.type)) {
    if (current.status !== 'paid' || !current.payment_intent) throw new Error('Paid invoice does not prove cash collection; reconcile credits separately');
    const pi = await stripe(`payment_intents/${typeof current.payment_intent === 'string' ? current.payment_intent : current.payment_intent.id}`, account);
    await recordCollection(db, stripe, a, pi, current.id);
  }
  if (isInvoice) {
    const subscriptionId = current.subscription ?? current.parent?.subscription_details?.subscription;
    if (subscriptionId) {
      const subscription = await stripe(`subscriptions/${typeof subscriptionId === 'string' ? subscriptionId : subscriptionId.id}`, account);
      const latest = typeof subscription.latest_invoice === 'string' ? subscription.latest_invoice : subscription.latest_invoice?.id;
      if (latest && latest !== current.id) return true; // retain ledger, do not regress current lifecycle.
    }
  }
  if (isSubscription && event.type === 'customer.subscription.created' &&
    !['active','trialing','incomplete','past_due','unpaid'].includes(current.status)) return true;
  event.data.object = current;
  return false;
}

// PostgREST returns this when billing-safety.sql has not been applied.
// billing_adjustments is a separate migration and is not one of these tables.
const MISSING_BILLING_SAFETY_TABLE = /Could not find the table 'public\.billing_(agreements|reconciliation)' in the schema cache/;

export function missingBillingSafetyTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return MISSING_BILLING_SAFETY_TABLE.test(message);
}

export async function billingWebhook(db: any, stripe: Provider, event: StripeObject): Promise<boolean> {
  try {
    const handled = await handleBillingWebhook(db, stripe, event);
    if (event.account) {
      try {
        await checked(db.from('billing_reconciliation').update({
          state: 'resolved', resolution: 'Original merchant object reconciled successfully on replay',
          resolved_at: new Date().toISOString(),
        }).eq('stripe_account_id', event.account).eq('object_id', String(event.data.object.id)).eq('issue', `webhook:${event.type}`));
      } catch (error) {
        // The adjustment or cash receipt is already durable. A database that
        // has not adopted the reconciliation log must not turn that into a retry.
        if (!missingBillingSafetyTable(error)) throw error;
      }
    }
    return handled;
  }
  catch (error) {
    if (event.account && !missingBillingSafetyTable(error)) {
      try {
        const binding = await checked(db.from('billing_agreements').select('tenant_id')
          .eq('stripe_account_id', event.account).limit(1).maybeSingle());
        if (binding) await checked(db.from('billing_reconciliation').upsert({
          tenant_id: binding.tenant_id, stripe_account_id: event.account,
          object_id: String(event.data.object.id), issue: `webhook:${event.type}`,
          state: 'blocked', resolution: 'Verified webhook could not be reconciled; inspect original merchant object and replay after scoped repair',
        }, { onConflict: 'stripe_account_id,object_id,issue' }));
      } catch (logError) {
        if (!missingBillingSafetyTable(logError)) throw logError;
      }
    }
    throw error;
  }
}
