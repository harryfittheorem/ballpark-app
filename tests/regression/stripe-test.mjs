/**
 * Stripe test-mode calls for regression teardown and the BILL-27/28 gap check.
 * Refuses a live key and any object whose livemode is not false.
 */

function stripeKey() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) {
    throw new Error('refusing a live Stripe key');
  }
  return key;
}

async function stripeRequest(method, path, account, params) {
  const headers = {
    Authorization: `Bearer ${stripeKey()}`,
    ...(account ? { 'Stripe-Account': account } : {}),
  };
  let body;
  if (params) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(params);
  }
  const response = await fetch(`https://api.stripe.com/v1/${path}`, { method, headers, body });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

function assertTestMode(payload, label) {
  if (!payload || payload.livemode !== false) {
    throw new Error(`${label} livemode=${payload?.livemode ?? 'missing'}; refusing to change it`);
  }
}

function errorMessage(payload, response) {
  return payload?.error?.message ?? response.statusText;
}

export async function paymentIntentForSubscription(account, subscriptionId) {
  const query = new URLSearchParams({ 'expand[]': 'latest_invoice.payment_intent' });
  const { response, payload } = await stripeRequest('GET', `subscriptions/${subscriptionId}?${query}`, account);
  if (!response.ok) {
    throw new Error(`could not read subscription ${subscriptionId}: status=${response.status} ${errorMessage(payload, response)}`);
  }
  assertTestMode(payload, `subscription ${subscriptionId}`);
  const invoice = payload.latest_invoice;
  const paymentIntent = invoice && typeof invoice === 'object' ? invoice.payment_intent : null;
  const paymentIntentId = typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id;
  const invoiceId = typeof invoice === 'string' ? invoice : invoice?.id;
  if (!paymentIntentId) {
    throw new Error(`subscription ${subscriptionId} has no PaymentIntent on its latest invoice`);
  }
  return { paymentIntentId, invoiceId };
}

export async function refundTestPaymentIntent(account, paymentIntentId) {
  const read = await stripeRequest('GET', `payment_intents/${paymentIntentId}`, account);
  if (!read.response.ok) {
    throw new Error(`could not read PaymentIntent ${paymentIntentId}: status=${read.response.status} ${errorMessage(read.payload, read.response)}`);
  }
  assertTestMode(read.payload, `PaymentIntent ${paymentIntentId}`);
  if (read.payload.status !== 'succeeded') {
    throw new Error(`PaymentIntent ${paymentIntentId} status is ${read.payload.status}`);
  }
  const refund = await stripeRequest('POST', 'refunds', account, { payment_intent: paymentIntentId });
  if (!refund.response.ok) {
    throw new Error(`refund ${paymentIntentId} failed: status=${refund.response.status} ${errorMessage(refund.payload, refund.response)}`);
  }
  console.log(`refunded ${paymentIntentId} refund=${refund.payload?.id} status=${refund.payload?.status} livemode=false`);
  return refund.payload;
}

export async function cancelTestSubscription(account, subscriptionId) {
  const read = await stripeRequest('GET', `subscriptions/${subscriptionId}`, account);
  if (!read.response.ok) {
    throw new Error(`could not read subscription ${subscriptionId}: status=${read.response.status} ${errorMessage(read.payload, read.response)}`);
  }
  assertTestMode(read.payload, `subscription ${subscriptionId}`);
  if (read.payload.status === 'canceled') {
    console.log(`subscription ${subscriptionId} already canceled livemode=false`);
    return read.payload;
  }
  const cancel = await stripeRequest('DELETE', `subscriptions/${subscriptionId}`, account);
  if (!cancel.response.ok) {
    throw new Error(`cancel subscription ${subscriptionId} failed: status=${cancel.response.status} ${errorMessage(cancel.payload, cancel.response)}`);
  }
  if (cancel.payload?.status !== 'canceled') {
    throw new Error(`cancel subscription ${subscriptionId} returned status=${cancel.payload?.status ?? 'missing'}`);
  }
  console.log(`cancelled subscription ${subscriptionId} livemode=false`);
  return cancel.payload;
}
