/**
 * Shared Stripe test-mode helpers for the billing regression specs.
 * Reads Frisco's connected account. Never updates the location's Connect fields.
 * Every created family email and parent name starts with e2e-.
 */
import { createHmac } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { missingGithubSecrets } from './env-guard.mjs';
import { FRISCO_LOCATION_ID } from './member-session.mjs';
import { deleteTestCustomer, stripeTest } from './stripe-test.mjs';
import { STRIPE_TEST_CARDS, testCard } from './test-cards.mjs';

const COLLECT_PATH = '/functions/v1/collect-scheduled-charges';
const WEBHOOK_PATH = '/functions/v1/stripe-webhook';

/** Published Stripe test tokens. Raw card numbers are not sent when a token exists. */
const CARD_TOKENS = Object.freeze({
  success: 'tok_visa',
  generic_decline: 'tok_chargeDeclined',
  insufficient_funds: 'tok_chargeDeclinedInsufficientFunds',
  decline_after_attach: 'tok_chargeCustomerFail',
});

export function redact(value) {
  return JSON.stringify(value)
    .replace(/[sr]k_(?:live|test)_[A-Za-z0-9]+/g, '[redacted]')
    .replace(/whsec_[A-Za-z0-9]+/g, '[redacted]')
    .replace(/\b(?:\d[ -]?){15}\d\b/g, '[card]');
}

export function assertE2eLabel(value, label) {
  if (typeof value !== 'string' || !value.trim().startsWith('e2e-')) {
    throw new Error(`${label} must start with e2e-`);
  }
}

export function packSizeFromName(name) {
  const match = String(name ?? '').match(/(\d+)\s*[- ]?(?:pack|session|lesson)/i);
  if (!match) return null;
  const size = Number(match[1]);
  return Number.isInteger(size) && size > 0 ? size : null;
}

export function adminClient(env = process.env) {
  const url = env.REGRESSION_SUPABASE_URL;
  const key = env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

export function singleChargeSkipReasons(env = process.env) {
  const reasons = [];
  const missing = missingGithubSecrets(env).map((secret) => secret.name);
  if (missing.length) reasons.push(`missing ${missing.join(', ')}`);
  if (env.REGRESSION_SINGLE_CHARGE_DEPLOYED !== 'true') {
    reasons.push('REGRESSION_SINGLE_CHARGE_DEPLOYED is not true (the single-charge parameter is not deployed)');
  }
  return reasons;
}

export function billingSafetyDeployed(env = process.env) {
  return env.REGRESSION_BILLING_SAFETY_DEPLOYED === 'true';
}

export function webhookSecret(env = process.env) {
  return env.STRIPE_WEBHOOK_SECRET || env.REGRESSION_STRIPE_WEBHOOK_SECRET || '';
}

/**
 * Stripe signs `t.rawBody` with the webhook secret as stored. The deployed
 * function compares that hex digest. It does not base64-decode a whsec_ prefix.
 */
export function stripeSignatureHeader(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
  if (!secret) throw new Error('webhook secret is empty');
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

/**
 * Reads Frisco Academy's connected account. Does not write the locations row.
 */
export async function readFriscoAccount(admin) {
  const { data, error } = await admin.from('locations')
    .select('id, name, tenant_id, stripe_account_id')
    .eq('id', FRISCO_LOCATION_ID)
    .single();
  if (error) throw new Error(`Frisco location lookup: ${error.message}`);
  if (data?.name !== 'Frisco Academy' || !data.stripe_account_id || !data.tenant_id) {
    throw new Error('Frisco Academy has no Stripe connected account to charge. Its Connect settings were not changed.');
  }
  return { locationId: data.id, tenantId: data.tenant_id, account: data.stripe_account_id };
}

async function createPaymentMethod(account, cardName) {
  testCard(cardName);
  const token = CARD_TOKENS[cardName];
  if (token) {
    return stripeTest('POST', 'payment_methods', account, { type: 'card', 'card[token]': token });
  }
  const pan = STRIPE_TEST_CARDS[cardName];
  try {
    return await stripeTest('POST', 'payment_methods', account, {
      type: 'card',
      'card[number]': pan,
      'card[exp_month]': '12',
      'card[exp_year]': '2034',
      'card[cvc]': '123',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (cardName === 'refund_asynchronous_success' && /raw card|credit card numbers directly|unsafe|card number/i.test(message)) {
      console.log('Refund card 7726 cannot be sent as a raw PAN on this account. Charging tok_visa (4242). Refund state may be succeeded or pending.');
      return stripeTest('POST', 'payment_methods', account, {
        type: 'card',
        'card[token]': CARD_TOKENS.success,
      });
    }
    throw error;
  }
}

/**
 * Customer plus default card on the connected account. Does not charge.
 */
export async function attachTestCard(account, { email, name, cardName }) {
  assertE2eLabel(email, 'customer email');
  assertE2eLabel(name, 'customer name');
  const paymentMethod = await createPaymentMethod(account, cardName);
  const customer = await stripeTest('POST', 'customers', account, { email, name });
  await stripeTest('POST', `payment_methods/${paymentMethod.id}/attach`, account, { customer: customer.id });
  await stripeTest('POST', `customers/${customer.id}`, account, {
    'invoice_settings[default_payment_method]': paymentMethod.id,
  });
  return { customerId: customer.id, paymentMethodId: paymentMethod.id };
}

/**
 * Off-session test charge. Returns once the PaymentIntent has succeeded.
 */
export async function chargeTestCard(account, { email, name, cardName, amountCents, onCustomer }) {
  const attached = await attachTestCard(account, { email, name, cardName });
  if (onCustomer) onCustomer(attached.customerId);
  const intent = await stripeTest('POST', 'payment_intents', account, {
    amount: String(amountCents),
    currency: 'usd',
    customer: attached.customerId,
    payment_method: attached.paymentMethodId,
    confirm: 'true',
    off_session: 'true',
    'metadata[e2e]': 'true',
  });
  if (intent.status !== 'succeeded' || intent.livemode !== false) {
    throw new Error(`test charge ${intent.id ?? 'unknown'} status=${intent.status} livemode=${intent.livemode}`);
  }
  return { ...attached, paymentIntentId: intent.id, amountCents };
}

export async function insertE2eHousehold(admin, {
  email,
  firstName,
  lastName,
  tenantId,
  locationId,
  amountCents,
  planType,
  planName,
  sessions = null,
  customerId = null,
}) {
  assertE2eLabel(email, 'family email');
  assertE2eLabel(firstName, 'parent first name');
  const familyInsert = await admin.from('families').insert({
    tenant_id: tenantId,
    parent_email: email,
    parent_first_name: firstName,
    parent_last_name: lastName,
    primary_location_id: locationId,
    ...(customerId ? { stripe_connected_customer_id: customerId } : {}),
  }).select('id').single();
  if (familyInsert.error) throw new Error(`e2e family insert: ${familyInsert.error.message}`);
  const kidInsert = await admin.from('kids').insert({
    family_id: familyInsert.data.id,
    first_name: firstName,
    last_name: 'Athlete',
  }).select('id').single();
  if (kidInsert.error) throw new Error(`e2e kid insert: ${kidInsert.error.message}`);
  const membershipInsert = await admin.from('memberships').insert({
    tenant_id: tenantId,
    family_id: familyInsert.data.id,
    kid_id: kidInsert.data.id,
    plan_name: planName,
    plan_type: planType,
    status: 'active',
    amount_cents: amountCents,
    ...(sessions ? { sessions_total: sessions, sessions_remaining: sessions } : {}),
  }).select('id').single();
  if (membershipInsert.error) throw new Error(`e2e membership insert: ${membershipInsert.error.message}`);
  return {
    familyId: familyInsert.data.id,
    kidId: kidInsert.data.id,
    membershipId: membershipInsert.data.id,
  };
}

export async function insertPaidEvent(admin, {
  tenantId,
  familyId,
  membershipId,
  amountCents,
  paymentIntentId,
  account,
}) {
  const row = {
    tenant_id: tenantId,
    family_id: familyId,
    membership_id: membershipId,
    amount_cents: amountCents,
    status: 'paid',
    payment_method: 'card',
    stripe_payment_intent_id: paymentIntentId,
    stripe_account_id: account,
    billing_identity: `pi:${paymentIntentId}:paid`,
  };
  const inserted = await admin.from('payment_events').insert(row).select('id').single();
  if (!inserted.error) return inserted.data.id;
  if (!/column|schema cache|billing_identity|stripe_account_id/i.test(inserted.error.message)) {
    throw new Error(`e2e payment_events insert: ${inserted.error.message}`);
  }
  const fallback = await admin.from('payment_events').insert({
    tenant_id: tenantId,
    family_id: familyId,
    membership_id: membershipId,
    amount_cents: amountCents,
    status: 'paid',
    payment_method: 'card',
    stripe_payment_intent_id: paymentIntentId,
  }).select('id').single();
  if (fallback.error) throw new Error(`e2e payment_events insert: ${fallback.error.message}`);
  return fallback.data.id;
}

export async function postScheduledCharge(request, chargeId) {
  if (!chargeId) throw new Error('scheduled_charge_id is required. Do not POST {}.');
  const url = `${process.env.REGRESSION_SUPABASE_URL}${COLLECT_PATH}`;
  return request.post(url, {
    headers: {
      Authorization: `Bearer ${process.env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    data: JSON.stringify({ scheduled_charge_id: chargeId }),
  });
}

export async function postStripeWebhook(request, rawBody, signature) {
  const url = `${process.env.REGRESSION_SUPABASE_URL}${WEBHOOK_PATH}`;
  const anon = process.env.REGRESSION_SUPABASE_ANON_KEY ?? '';
  const service = process.env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY ?? '';
  return request.post(url, {
    headers: {
      Authorization: `Bearer ${service || anon}`,
      apikey: anon || service,
      'Content-Type': 'application/json',
      'stripe-signature': signature,
    },
    data: rawBody,
  });
}

export async function paymentIntentStatus(account, paymentIntentId) {
  return stripeTest('GET', `payment_intents/${paymentIntentId}`, account);
}

export async function deleteStripeCustomer(account, customerId) {
  await deleteTestCustomer(account, customerId);
}

const E2E_PACK_PLAN_NAME = 'e2e-4-Pack';

/**
 * The kiosk only lists active plans. The test tenant has monthly plans and no
 * one-time pack, so pack scenarios insert this row and delete it afterwards.
 * 100 cents keeps the test charge small. The name encodes 4 credits.
 */
export async function ensureE2ePackPlan(admin, tenantId) {
  const { data: existing, error: readError } = await admin.from('membership_plans')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('name', E2E_PACK_PLAN_NAME)
    .maybeSingle();
  if (readError) throw new Error(`e2e pack plan lookup: ${readError.message}`);
  if (existing?.id) return { id: existing.id, created: false };
  const inserted = await admin.from('membership_plans').insert({
    tenant_id: tenantId,
    name: E2E_PACK_PLAN_NAME,
    plan_type: 'otc',
    amount_cents: 100,
    description: 'e2e one-time 4-pack',
    sort_order: 0,
    is_active: true,
  }).select('id').single();
  if (inserted.error) throw new Error(`e2e pack plan insert: ${inserted.error.message}`);
  return { id: inserted.data.id, created: true };
}

export async function deleteE2ePackPlan(admin, tenantId) {
  if (!admin || !tenantId) return;
  const removed = await admin.from('membership_plans')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('name', E2E_PACK_PLAN_NAME);
  if (removed.error) throw new Error(`e2e pack plan cleanup: ${removed.error.message}`);
}

export { E2E_PACK_PLAN_NAME };
