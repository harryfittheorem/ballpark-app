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
    'Stripe-Version': '2024-06-20',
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

/**
 * Test-mode Stripe call. Refuses a live key and any object whose livemode is not false.
 * @param {string} method
 * @param {string} path
 * @param {string} account
 * @param {Record<string, string> | undefined} params
 */
export async function stripeTest(method, path, account, params) {
  const { response, payload } = await stripeRequest(method, path, account, params);
  if (!response.ok) {
    const error = new Error(`Stripe ${method} ${path} failed: status=${response.status} ${errorMessage(payload, response)}`);
    error.status = response.status;
    throw error;
  }
  if (payload && Object.prototype.hasOwnProperty.call(payload, 'livemode')) {
    assertTestMode(payload, `${method} ${path}`);
  }
  return payload;
}

export async function stripeTestOnPlatformOrConnected(method, path, connectedAccount, params) {
  try {
    return await stripeTest(method, path, null, params);
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? error.status : null;
    if (status !== 404 || !connectedAccount) throw error;
    return stripeTest(method, path, connectedAccount, params);
  }
}

export async function paymentIntentForInvoice(account, invoiceId) {
  const query = new URLSearchParams({ 'expand[]': 'payment_intent' });
  let response;
  let payload;
  ({ response, payload } = await stripeRequest('GET', `invoices/${invoiceId}?${query}`, null));
  if (response.status === 404 && account) {
    ({ response, payload } = await stripeRequest('GET', `invoices/${invoiceId}?${query}`, account));
  }
  if (!response.ok) {
    throw new Error(`could not read invoice ${invoiceId}: status=${response.status} ${errorMessage(payload, response)}`);
  }
  assertTestMode(payload, `invoice ${invoiceId}`);
  const paymentIntent = payload.payment_intent;
  const paymentIntentId = typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id;
  if (!paymentIntentId) {
    throw new Error(`invoice ${invoiceId} has no PaymentIntent`);
  }
  return paymentIntentId;
}

export async function refundTestPaymentIntent(account, paymentIntentId) {
  let scope = null;
  let read = await stripeRequest('GET', `payment_intents/${paymentIntentId}`, scope);
  if (read.response.status === 404 && account) {
    scope = account;
    read = await stripeRequest('GET', `payment_intents/${paymentIntentId}`, scope);
  }
  if (!read.response.ok) {
    throw new Error(`could not read PaymentIntent ${paymentIntentId}: status=${read.response.status} ${errorMessage(read.payload, read.response)}`);
  }
  assertTestMode(read.payload, `PaymentIntent ${paymentIntentId}`);
  if (read.payload.status !== 'succeeded') {
    throw new Error(`PaymentIntent ${paymentIntentId} status is ${read.payload.status}`);
  }
  const refund = await stripeRequest('POST', 'refunds', scope, { payment_intent: paymentIntentId });
  if (!refund.response.ok) {
    throw new Error(`refund ${paymentIntentId} failed: status=${refund.response.status} ${errorMessage(refund.payload, refund.response)}`);
  }
  console.log(`refunded ${paymentIntentId} refund=${refund.payload?.id} status=${refund.payload?.status} livemode=false`);
  return refund.payload;
}

/**
 * Refunds a succeeded test PaymentIntent. A charge that never succeeded, or
 * that Stripe already refunded or charged back, is left as it is.
 */
export async function refundSucceededTestPayment(account, paymentIntentId) {
  if (!account || !paymentIntentId) return null;
  const read = await stripeRequest('GET', `payment_intents/${paymentIntentId}`, account);
  if (read.response.status === 404) return null;
  if (!read.response.ok) {
    throw new Error(`could not read PaymentIntent ${paymentIntentId}: status=${read.response.status} ${errorMessage(read.payload, read.response)}`);
  }
  assertTestMode(read.payload, `PaymentIntent ${paymentIntentId}`);
  if (read.payload.status !== 'succeeded') return null;
  const refund = await stripeRequest('POST', 'refunds', account, { payment_intent: paymentIntentId });
  if (!refund.response.ok) {
    const message = errorMessage(refund.payload, refund.response);
    if (/already been refunded|charged back/i.test(message)) return null;
    throw new Error(`refund ${paymentIntentId} failed: status=${refund.response.status} ${message}`);
  }
  console.log(`refunded ${paymentIntentId} refund=${refund.payload?.id} status=${refund.payload?.status} livemode=false`);
  return refund.payload;
}

export async function deleteTestCustomer(account, customerId) {
  if (!account || !customerId) return;
  const read = await stripeRequest('GET', `customers/${customerId}`, account);
  if (read.response.status === 404) return;
  if (!read.response.ok) {
    throw new Error(`could not read customer ${customerId}: status=${read.response.status} ${errorMessage(read.payload, read.response)}`);
  }
  assertTestMode(read.payload, `customer ${customerId}`);
  if (read.payload.deleted) return;
  const removed = await stripeRequest('DELETE', `customers/${customerId}`, account);
  if (!removed.response.ok) {
    throw new Error(`delete customer ${customerId} failed: status=${removed.response.status} ${errorMessage(removed.payload, removed.response)}`);
  }
  if (removed.payload?.deleted !== true) {
    throw new Error(`delete customer ${customerId} did not confirm deletion`);
  }
  console.log(`deleted customer ${customerId} livemode=false`);
}

export async function cancelTestSubscription(account, subscriptionId) {
  let scope = null;
  let read = await stripeRequest('GET', `subscriptions/${subscriptionId}`, scope);
  if (read.response.status === 404 && account) {
    scope = account;
    read = await stripeRequest('GET', `subscriptions/${subscriptionId}`, scope);
  }
  if (read.response.status === 404) {
    console.log(`subscription ${subscriptionId} is already gone`);
    return null;
  }
  if (!read.response.ok) {
    throw new Error(`could not read subscription ${subscriptionId}: status=${read.response.status} ${errorMessage(read.payload, read.response)}`);
  }
  assertTestMode(read.payload, `subscription ${subscriptionId}`);
  if (read.payload.status === 'canceled') {
    console.log(`subscription ${subscriptionId} already canceled livemode=false`);
    return read.payload;
  }
  const cancel = await stripeRequest('DELETE', `subscriptions/${subscriptionId}`, scope);
  if (!cancel.response.ok) {
    throw new Error(`cancel subscription ${subscriptionId} failed: status=${cancel.response.status} ${errorMessage(cancel.payload, cancel.response)}`);
  }
  if (cancel.payload?.status !== 'canceled') {
    throw new Error(`cancel subscription ${subscriptionId} returned status=${cancel.payload?.status ?? 'missing'}`);
  }
  console.log(`cancelled subscription ${subscriptionId} livemode=false`);
  return cancel.payload;
}
