/**
 * BILL-21. Due scheduled charge collected once. Card 4242 via tok_visa.
 * BILL-22. Scheduled charge declined. Card 0341 via tok_chargeCustomerFail
 * (attaches, then the off-session charge fails).
 * https://docs.stripe.com/testing
 *
 * Uses the single-charge parameter from the collection harness. Posts
 * {"scheduled_charge_id":"<e2e uuid>"} only. Never posts {}.
 * Reads Frisco's connected account and does not change it.
 */
import { test } from '@playwright/test';
import {
  adminClient,
  attachTestCard,
  deleteStripeCustomer,
  insertE2eHousehold,
  postScheduledCharge,
  readFriscoAccount,
  redact,
  singleChargeSkipReasons,
} from '../billing-harness.mjs';
import { deleteEnrollmentByEmail } from '../enroll-form.mjs';
import { refundSucceededTestPayment, stripeTest } from '../stripe-test.mjs';

const AMOUNT_CENTS = 100;

async function seedCharge(admin, frisco, { email, firstName, cardName, onCustomer }) {
  const attached = await attachTestCard(frisco.account, {
    email,
    name: firstName,
    cardName,
  });
  onCustomer(attached.customerId);
  const household = await insertE2eHousehold(admin, {
    email,
    firstName,
    lastName: 'Parent',
    tenantId: frisco.tenantId,
    locationId: frisco.locationId,
    amountCents: AMOUNT_CENTS,
    planType: 'otc',
    planName: 'e2e-scheduled-pack',
    sessions: 4,
    customerId: attached.customerId,
  });
  const inserted = await admin.from('scheduled_charges').insert({
    tenant_id: frisco.tenantId,
    family_id: household.familyId,
    membership_id: household.membershipId,
    amount_cents: AMOUNT_CENTS,
    charge_date: new Date().toISOString().slice(0, 10),
    status: 'pending',
  }).select('id').single();
  if (inserted.error) throw new Error(`scheduled charge insert: ${inserted.error.message}`);
  return { ...household, ...attached, chargeId: inserted.data.id };
}

async function cleanupCharge({ account, email, customerId, paymentIntentId }) {
  try {
    if (paymentIntentId && account) await refundSucceededTestPayment(account, paymentIntentId);
  } finally {
    await deleteEnrollmentByEmail(email);
    if (customerId && account) await deleteStripeCustomer(account, customerId).catch(() => {});
  }
}

test('BILL-21 a due e2e scheduled charge is collected and marked paid', async ({ request }) => {
  test.setTimeout(90_000);
  const reasons = singleChargeSkipReasons();
  test.skip(reasons.length > 0, `BLOCKED BILL-21: ${reasons.join('; ')}. POST /functions/v1/collect-scheduled-charges with {"scheduled_charge_id":"<e2e- charge uuid>"} only. Do not POST {}.`);

  const admin = adminClient();
  const frisco = await readFriscoAccount(admin);
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-due@ballpark.test`;
  let customerId = null;
  let paymentIntentId = null;
  try {
    const seeded = await seedCharge(admin, frisco, {
      email,
      firstName: runId,
      cardName: 'success',
      onCustomer: (id) => { customerId = id; },
    });
    const response = await postScheduledCharge(request, seeded.chargeId);
    const body = await response.json();
    console.log(`BILL-21 status=${response.status()} body=${redact(body)}`);
    if (response.status() !== 200 || body.collected !== 1) {
      throw new Error(`BILL-21 did not collect: status=${response.status()} body=${redact(body)}`);
    }
    const row = await admin.from('scheduled_charges').select('status, stripe_payment_intent_id').eq('id', seeded.chargeId).single();
    if (row.error) throw new Error(`BILL-21 charge read: ${row.error.message}`);
    paymentIntentId = row.data.stripe_payment_intent_id;
    if (row.data.status !== 'paid' || !paymentIntentId) {
      throw new Error(`BILL-21 charge was not marked paid: status=${row.data.status} payment_intent=${paymentIntentId ?? 'none'}`);
    }
    const intent = await stripeTest('GET', `payment_intents/${paymentIntentId}`, frisco.account);
    if (intent.status !== 'succeeded') {
      throw new Error(`BILL-21 PaymentIntent ${intent.id} status is ${intent.status}`);
    }
    const events = await admin.from('payment_events')
      .select('id, status, amount_cents, stripe_payment_intent_id')
      .eq('family_id', seeded.familyId);
    if (events.error) throw new Error(`BILL-21 payment_events: ${events.error.message}`);
    const paid = (events.data ?? []).filter((item) => item.status === 'paid' && item.stripe_payment_intent_id === paymentIntentId);
    if (paid.length !== 1 || paid[0].amount_cents !== AMOUNT_CENTS) {
      throw new Error(`BILL-21 ledger row missing: ${JSON.stringify(events.data)}`);
    }
    console.log(`BILL-21 charge=${seeded.chargeId} payment_intent=${paymentIntentId} payment_event=${paid[0].id}`);
  } finally {
    await cleanupCharge({ account: frisco?.account, email, customerId, paymentIntentId });
  }
});

test('BILL-22 a declined e2e scheduled charge is overdue and not a paid receipt', async ({ request }) => {
  test.setTimeout(90_000);
  const reasons = singleChargeSkipReasons();
  test.skip(reasons.length > 0, `BLOCKED BILL-22: ${reasons.join('; ')}. POST /functions/v1/collect-scheduled-charges with {"scheduled_charge_id":"<e2e- charge uuid>"} only. Do not POST {}.`);

  const admin = adminClient();
  const frisco = await readFriscoAccount(admin);
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-declined@ballpark.test`;
  let customerId = null;
  let paymentIntentId = null;
  try {
    const seeded = await seedCharge(admin, frisco, {
      email,
      firstName: runId,
      cardName: 'decline_after_attach',
      onCustomer: (id) => { customerId = id; },
    });
    const response = await postScheduledCharge(request, seeded.chargeId);
    const body = await response.json();
    console.log(`BILL-22 status=${response.status()} body=${redact(body)}`);
    if (response.status() !== 200 || body.failed !== 1 || (body.collected ?? 0) !== 0) {
      throw new Error(`BILL-22 did not record a decline: status=${response.status()} body=${redact(body)}`);
    }
    const row = await admin.from('scheduled_charges').select('status, stripe_payment_intent_id, failure_reason').eq('id', seeded.chargeId).single();
    if (row.error) throw new Error(`BILL-22 charge read: ${row.error.message}`);
    paymentIntentId = row.data.stripe_payment_intent_id;
    if (row.data.status !== 'failed') {
      throw new Error(`BILL-22 charge status is ${row.data.status}, reason=${row.data.failure_reason ?? 'none'}`);
    }
    const membership = await admin.from('memberships').select('status, payment_failed_at').eq('id', seeded.membershipId).single();
    if (membership.error) throw new Error(`BILL-22 membership: ${membership.error.message}`);
    if (membership.data.status !== 'payment_overdue' || !membership.data.payment_failed_at) {
      throw new Error(`BILL-22 membership was not marked overdue: ${JSON.stringify(membership.data)}`);
    }
    const events = await admin.from('payment_events').select('id, status, stripe_payment_intent_id').eq('family_id', seeded.familyId);
    if (events.error) throw new Error(`BILL-22 payment_events: ${events.error.message}`);
    const paid = (events.data ?? []).filter((item) => item.status === 'paid');
    if (paid.length) {
      throw new Error(`BILL-22 wrote a paid receipt for a decline: ${JSON.stringify(events.data)}`);
    }
    const failed = (events.data ?? []).filter((item) => item.status === 'failed');
    if (failed.length !== 1) {
      throw new Error(`BILL-22 did not write exactly one failed ledger row: ${JSON.stringify(events.data)}`);
    }
    if (paymentIntentId) {
      const intent = await stripeTest('GET', `payment_intents/${paymentIntentId}`, frisco.account);
      if (intent.status === 'succeeded') {
        throw new Error(`BILL-22 PaymentIntent ${intent.id} succeeded`);
      }
    }
    console.log(`BILL-22 charge=${seeded.chargeId} status=failed payment_intent=${paymentIntentId ?? 'none'}`);
  } finally {
    await cleanupCharge({ account: frisco?.account, email, customerId, paymentIntentId });
  }
});
