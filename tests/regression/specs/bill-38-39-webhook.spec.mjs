/**
 * BILL-38. Unsigned or stale Stripe webhook is rejected and writes nothing.
 * BILL-39. Replaying one event id does not insert a second payment_events row
 * or a second billing_adjustments row.
 * https://docs.stripe.com/testing
 *
 * Posts to the deployed stripe-webhook function. Does not edit the webhook,
 * deploy a function, or change Frisco's Connect settings.
 * BILL-39 is skipped until STRIPE_WEBHOOK_SECRET matches the deployed secret.
 */
import { test } from '@playwright/test';
import {
  adminClient,
  billingSafetyDeployed,
  chargeTestCard,
  insertE2eHousehold,
  insertPaidEvent,
  postStripeWebhook,
  readFriscoAccount,
  redact,
  stripeSignatureHeader,
  webhookSecret,
} from '../billing-harness.mjs';
import { deleteEnrollmentByEmail } from '../enroll-form.mjs';
import { deleteTestCustomer, refundSucceededTestPayment, stripeTest } from '../stripe-test.mjs';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function webhookReady() {
  const missing = [];
  if (!process.env.REGRESSION_SUPABASE_URL) missing.push('REGRESSION_SUPABASE_URL');
  if (!process.env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY) missing.push('REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  return missing;
}

async function countRows(admin, table, column, value) {
  const result = await admin.from(table).select('id').eq(column, value);
  if (result.error) {
    if (/does not exist|schema cache|Could not find the table|Could not find the/i.test(result.error.message)) return [];
    throw new Error(`${table} lookup: ${result.error.message}`);
  }
  return result.data ?? [];
}

function rejected(status) {
  return status === 400 || status === 401;
}

test('BILL-38 an unsigned or stale Stripe webhook is rejected and writes nothing', async ({ request }) => {
  test.setTimeout(60_000);
  const missing = webhookReady();
  test.skip(missing.length > 0, `BLOCKED BILL-38: missing ${missing.join(', ')}`);
  const admin = adminClient();
  const stamp = `${Date.now().toString(36)}-r${test.info().retry}`;
  const invoiceId = `in_e2e_bill38_${stamp}`;
  const refundId = `re_e2e_bill38_${stamp}`;
  const unsigned = JSON.stringify({
    id: `evt_e2e_bill38_unsigned_${stamp}`,
    type: 'invoice.payment_succeeded',
    data: { object: { id: invoiceId, subscription: `sub_e2e_bill38_${stamp}`, amount_paid: 100, payment_intent: `pi_e2e_bill38_${stamp}` } },
  });
  const staleBody = JSON.stringify({
    id: `evt_e2e_bill38_stale_${stamp}`,
    type: 'charge.refunded',
    data: { object: { id: `ch_e2e_bill38_${stamp}`, refunds: { data: [{ id: refundId, amount: 100 }] } } },
  });
  const now = Math.floor(Date.now() / 1000);
  const unsignedResponse = await postStripeWebhook(request, unsigned, `t=${now},v1=${'ab'.repeat(32)}`);
  const staleResponse = await postStripeWebhook(request, staleBody, `t=${now - 3600},v1=${'cd'.repeat(32)}`);
  console.log(`BILL-38 unsigned=${unsignedResponse.status()} stale=${staleResponse.status()}`);
  if (!rejected(unsignedResponse.status())) {
    throw new Error(`BILL-38 unsigned payload was not rejected: status=${unsignedResponse.status()} body=${redact(await unsignedResponse.json().catch(() => ({})))}`);
  }
  if (!rejected(staleResponse.status())) {
    throw new Error(`BILL-38 stale payload was not rejected: status=${staleResponse.status()} body=${redact(await staleResponse.json().catch(() => ({})))}`);
  }
  await sleep(1_000);
  const events = await countRows(admin, 'payment_events', 'stripe_invoice_id', invoiceId);
  const adjustments = await countRows(admin, 'billing_adjustments', 'stripe_object_id', refundId);
  if (events.length || adjustments.length) {
    throw new Error(`BILL-38 rejected webhook wrote rows. payment_events=${events.length} billing_adjustments=${adjustments.length}`);
  }
});

test('BILL-39 replaying one Stripe event does not duplicate ledger rows', async ({ request }) => {
  test.setTimeout(120_000);
  const missing = webhookReady();
  const secret = webhookSecret();
  const reasons = [...missing];
  if (!secret) reasons.push('STRIPE_WEBHOOK_SECRET is not set, so a replay cannot be signed');
  test.skip(reasons.length > 0, `BLOCKED BILL-39: ${reasons.join('; ')}`);

  const admin = adminClient();
  const frisco = await readFriscoAccount(admin);
  const safetyOn = billingSafetyDeployed();
  const stamp = `${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `e2e-${stamp}-replay@ballpark.test`;
  let customerId = null;
  let paymentIntentId = null;
  try {
    if (!safetyOn) {
      await replayInvoice(admin, request, frisco, email, stamp, secret);
      await replayIgnoredRefund(request, frisco, stamp, secret, admin);
      return;
    }
    const charged = await chargeTestCard(frisco.account, {
      email,
      name: `e2e-${stamp}`,
      cardName: 'success',
      amountCents: 100,
      onCustomer: (id) => { customerId = id; },
    });
    paymentIntentId = charged.paymentIntentId;
    const household = await insertE2eHousehold(admin, {
      email,
      firstName: `e2e-${stamp}`,
      lastName: 'Replay',
      tenantId: frisco.tenantId,
      locationId: frisco.locationId,
      amountCents: 100,
      planType: 'otc',
      planName: 'e2e-replay-pack',
      sessions: 1,
      customerId,
    });
    const paymentId = await insertPaidEvent(admin, {
      tenantId: frisco.tenantId,
      familyId: household.familyId,
      membershipId: household.membershipId,
      amountCents: 100,
      paymentIntentId,
      account: frisco.account,
    });
    const refund = await refundSucceededTestPayment(frisco.account, paymentIntentId);
    paymentIntentId = null;
    const intent = await stripeTest('GET', `payment_intents/${charged.paymentIntentId}?expand[]=latest_charge`, frisco.account);
    const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id;
    if (!chargeId || !refund?.id) throw new Error('BILL-39 could not read the test refund');
    const body = JSON.stringify({
      id: `evt_e2e_bill39_${stamp}`,
      type: 'charge.refunded',
      account: frisco.account,
      data: { object: { id: chargeId } },
    });
    const signature = stripeSignatureHeader(secret, body);
    const first = await postStripeWebhook(request, body, signature);
    const second = await postStripeWebhook(request, body, signature);
    console.log(`BILL-39 safety refund replay first=${first.status()} second=${second.status()}`);
    if (first.status() !== 200 || second.status() !== 200) {
      throw new Error(`BILL-39 replay was not accepted: first=${first.status()} second=${second.status()} body=${redact(await second.json().catch(() => ({})))}`);
    }
    const adjustments = await countRows(admin, 'billing_adjustments', 'stripe_object_id', refund.id);
    if (adjustments.length !== 1) {
      throw new Error(`BILL-39 replay wrote ${adjustments.length} billing_adjustments rows for ${refund.id}`);
    }
    const events = await admin.from('payment_events').select('id, status').eq('family_id', household.familyId);
    const paid = (events.data ?? []).filter((row) => row.status === 'paid' && row.id === paymentId);
    if (paid.length !== 1) {
      throw new Error(`BILL-39 replay duplicated payment_events: ${JSON.stringify(events.data)}`);
    }
  } finally {
    if (paymentIntentId && frisco?.account) await refundSucceededTestPayment(frisco.account, paymentIntentId);
    await admin.from('billing_reconciliation').delete().eq('object_id', `ch_e2e_bill39_${stamp}`);
    await admin.from('billing_reconciliation').delete().eq('object_id', `in_e2e_bill39_${stamp}`);
    await deleteEnrollmentByEmail(email);
    if (customerId && frisco?.account) await deleteTestCustomer(frisco.account, customerId).catch(() => {});
  }
});

async function replayInvoice(admin, request, frisco, email, stamp, secret) {
  const subscriptionId = `sub_e2e_bill39_${stamp}`;
  const invoiceId = `in_e2e_bill39_${stamp}`;
  const household = await insertE2eHousehold(admin, {
    email,
    firstName: `e2e-${stamp}`,
    lastName: 'Replay',
    tenantId: frisco.tenantId,
    locationId: frisco.locationId,
    amountCents: 100,
    planType: 'eft',
    planName: 'e2e-replay-monthly',
  });
  const linked = await admin.from('memberships').update({ stripe_subscription_id: subscriptionId }).eq('id', household.membershipId);
  if (linked.error) throw new Error(`BILL-39 subscription link: ${linked.error.message}`);
  const periodEnd = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60;
  const body = JSON.stringify({
    id: `evt_e2e_bill39_invoice_${stamp}`,
    type: 'invoice.payment_succeeded',
    account: frisco.account,
    data: {
      object: {
        id: invoiceId,
        subscription: subscriptionId,
        customer: `cus_e2e_bill39_${stamp}`,
        amount_paid: 100,
        currency: 'usd',
        payment_intent: `pi_e2e_bill39_${stamp}`,
        lines: { data: [{ period: { end: periodEnd } }] },
      },
    },
  });
  const signature = stripeSignatureHeader(secret, body);
  const first = await postStripeWebhook(request, body, signature);
  const second = await postStripeWebhook(request, body, signature);
  const firstBody = await first.json().catch(() => ({}));
  const secondBody = await second.json().catch(() => ({}));
  console.log(`BILL-39 invoice replay first=${first.status()} second=${second.status()} firstBody=${redact(firstBody)}`);
  if (first.status() === 401 || second.status() === 401) {
    throw new Error('BILL-39 signed replay was rejected. STRIPE_WEBHOOK_SECRET does not match the deployed webhook.');
  }
  if (first.status() !== 200 || second.status() !== 200) {
    throw new Error(`BILL-39 invoice replay was not accepted: first=${first.status()} ${redact(firstBody)} second=${second.status()} ${redact(secondBody)}`);
  }
  const events = await countRows(admin, 'payment_events', 'stripe_invoice_id', invoiceId);
  if (events.length !== 1) {
    throw new Error(`BILL-39 replay wrote ${events.length} payment_events rows for ${invoiceId}`);
  }
}

async function replayIgnoredRefund(request, frisco, stamp, secret, admin) {
  const refundId = `re_e2e_bill39_${stamp}`;
  const body = JSON.stringify({
    id: `evt_e2e_bill39_refund_${stamp}`,
    type: 'charge.refunded',
    account: frisco.account,
    data: { object: { id: `ch_e2e_bill39_${stamp}`, refunds: { data: [{ id: refundId, amount: 100 }] } } },
  });
  const signature = stripeSignatureHeader(secret, body);
  const before = await countRows(admin, 'billing_adjustments', 'stripe_object_id', refundId);
  const first = await postStripeWebhook(request, body, signature);
  const second = await postStripeWebhook(request, body, signature);
  if (first.status() !== 200 || second.status() !== 200) {
    throw new Error(`BILL-39 refund replay was not accepted: first=${first.status()} second=${second.status()}`);
  }
  const after = await countRows(admin, 'billing_adjustments', 'stripe_object_id', refundId);
  if (before.length !== 0 || after.length !== before.length) {
    throw new Error(`BILL-39 refund replay changed billing_adjustments from ${before.length} to ${after.length}`);
  }
  const events = await countRows(admin, 'payment_events', 'stripe_payment_intent_id', `pi_e2e_bill39_refund_${stamp}`);
  if (events.length) throw new Error('BILL-39 refund replay wrote a payment_events row');
}
