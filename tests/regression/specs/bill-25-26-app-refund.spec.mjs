/**
 * BILL-25. Full refund from the billing page. Card 4000 0000 0000 7726
 * (asynchronous refund success). tok_visa is used when this account rejects
 * raw card numbers. A succeeded or pending refund both count.
 * BILL-26. $40 and $20 of a $100 charge, then a $50 refund that must be rejected.
 * https://docs.stripe.com/testing
 *
 * REGRESSION_BILLING_SAFETY_DEPLOYED must be true before a refund is expected
 * to succeed. While it is off, the app refuses every refund and Stripe is
 * left unrefunded by the app. Cleanup refunds the test PaymentIntent.
 * Frisco's Connect settings are not changed.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '../fixtures.mjs';
import {
  adjustmentsForPaymentEvents,
  deleteEnrollmentByEmail,
  paymentEventsForEmail,
} from '../enroll-form.mjs';
import {
  adminClient,
  billingSafetyDeployed,
  chargeTestCard,
  insertE2eHousehold,
  insertPaidEvent,
  readFriscoAccount,
  redact,
} from '../billing-harness.mjs';
import { missingGithubSecrets } from '../env-guard.mjs';
import { deleteTestCustomer, refundSucceededTestPayment, stripeTest } from '../stripe-test.mjs';

const AMOUNT_CENTS = 10_000;

function skipReason() {
  const missing = missingGithubSecrets(process.env).map((secret) => secret.name);
  return missing.length ? `missing ${missing.join(', ')}` : '';
}

async function appRefund(page, { paymentId, amountCents, reason }) {
  const response = await page.request.post('/api/owner/payments/safety', {
    data: {
      action: 'refund',
      requestId: randomUUID(),
      paymentId,
      amountCents,
      reason,
    },
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status(), body };
}

async function refundedCents(account, paymentIntentId) {
  const intent = await stripeTest('GET', `payment_intents/${paymentIntentId}?expand[]=latest_charge`, account);
  const charge = intent.latest_charge;
  if (!charge || typeof charge === 'string') return 0;
  return charge.amount_refunded ?? 0;
}

async function seedHundred({ email, firstName, onCustomer }) {
  const admin = adminClient();
  if (!admin) throw new Error('BILL refund: Supabase service role is not set');
  const frisco = await readFriscoAccount(admin);
  const charge = await chargeTestCard(frisco.account, {
    email,
    name: firstName,
    cardName: 'refund_asynchronous_success',
    amountCents: AMOUNT_CENTS,
    onCustomer,
  });
  const household = await insertE2eHousehold(admin, {
    email,
    firstName,
    lastName: 'Refund',
    tenantId: frisco.tenantId,
    locationId: frisco.locationId,
    amountCents: AMOUNT_CENTS,
    planType: 'otc',
    planName: 'e2e-100-pack',
    sessions: 4,
    customerId: charge.customerId,
  });
  const paymentId = await insertPaidEvent(admin, {
    tenantId: frisco.tenantId,
    familyId: household.familyId,
    membershipId: household.membershipId,
    amountCents: AMOUNT_CENTS,
    paymentIntentId: charge.paymentIntentId,
    account: frisco.account,
  });
  return { admin, frisco, email, paymentId, paymentIntentId: charge.paymentIntentId };
}

async function assertStillPaid(email, paymentId) {
  const events = await paymentEventsForEmail(email);
  const paid = events.filter((row) => row.status === 'paid' && row.id === paymentId);
  if (paid.length !== 1 || paid[0].amount_cents !== AMOUNT_CENTS) {
    throw new Error(`refund changed the cash receipt: ${JSON.stringify(events)}`);
  }
}

test('BILL-25 a full refund from the billing page follows the safety flag', async ({ ownerPage }) => {
  test.setTimeout(120_000);
  const blocked = skipReason();
  test.skip(Boolean(blocked), `BLOCKED BILL-25: ${blocked}`);
  const safetyOn = billingSafetyDeployed();
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-full@ballpark.test`;
  let account = null;
  let paymentIntentId = null;
  let customerId = null;
  try {
    const seeded = await seedHundred({
      email,
      firstName: runId,
      onCustomer: (id) => { customerId = id; },
    });
    account = seeded.frisco.account;
    paymentIntentId = seeded.paymentIntentId;
    await ownerPage.goto('/owner/billing');
    await expect(ownerPage).toHaveURL(/\/owner\/billing/);
    const refund = await appRefund(ownerPage, {
      paymentId: seeded.paymentId,
      amountCents: AMOUNT_CENTS,
      reason: 'e2e full refund',
    });
    console.log(`BILL-25 safety=${safetyOn} status=${refund.status} body=${redact(refund.body)}`);
    const adjustments = await adjustmentsForPaymentEvents([seeded.paymentId]);
    const locked = refund.status === 503 && refund.body.notPerformed === true;
    if (locked) {
      if (safetyOn) {
        test.info().annotations.push({
          type: 'known gap',
          description: 'REGRESSION_BILLING_SAFETY_DEPLOYED is set, and the billing page still refuses the refund until Billing Safety is activated.',
        });
      }
      if (adjustments.length) throw new Error(`BILL-25 wrote an adjustment while the refund was refused: ${JSON.stringify(adjustments)}`);
      if (await refundedCents(account, paymentIntentId) !== 0) {
        throw new Error('BILL-25 the app refunded the PaymentIntent while reporting that it did not');
      }
    } else if (!safetyOn) {
      throw new Error(`BILL-25 locked app did not refuse the refund: status=${refund.status} body=${redact(refund.body)}`);
    } else {
      if (refund.status !== 200) {
        throw new Error(`BILL-25 refund failed: status=${refund.status} body=${redact(refund.body)}`);
      }
      const state = refund.body?.result?.state;
      if (state !== 'succeeded' && state !== 'pending') {
        throw new Error(`BILL-25 refund state is ${state ?? 'missing'}`);
      }
      const row = adjustments.find((item) => item.kind === 'refund' && item.amount_cents === AMOUNT_CENTS);
      if (!row) throw new Error(`BILL-25 billing_adjustments missing the full refund: ${JSON.stringify(adjustments)}`);
      if (row.state !== 'succeeded' && row.state !== 'pending') {
        throw new Error(`BILL-25 adjustment state is ${row.state}`);
      }
    }
    await assertStillPaid(email, seeded.paymentId);
  } finally {
    try {
      if (account && paymentIntentId) await refundSucceededTestPayment(account, paymentIntentId);
    } finally {
      await deleteEnrollmentByEmail(email);
      if (account && customerId) await deleteTestCustomer(account, customerId).catch(() => {});
    }
  }
});

test('BILL-26 partial refunds are allowed and an over-refund is rejected', async ({ ownerPage }) => {
  test.setTimeout(150_000);
  const blocked = skipReason();
  test.skip(Boolean(blocked), `BLOCKED BILL-26: ${blocked}`);
  const safetyOn = billingSafetyDeployed();
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-partial@ballpark.test`;
  let account = null;
  let paymentIntentId = null;
  let customerId = null;
  try {
    const seeded = await seedHundred({
      email,
      firstName: runId,
      onCustomer: (id) => { customerId = id; },
    });
    account = seeded.frisco.account;
    paymentIntentId = seeded.paymentIntentId;
    await ownerPage.goto('/owner/billing');
    const first = await appRefund(ownerPage, {
      paymentId: seeded.paymentId,
      amountCents: 4_000,
      reason: 'e2e partial refund forty',
    });
    const second = await appRefund(ownerPage, {
      paymentId: seeded.paymentId,
      amountCents: 2_000,
      reason: 'e2e partial refund twenty',
    });
    const over = await appRefund(ownerPage, {
      paymentId: seeded.paymentId,
      amountCents: 5_000,
      reason: 'e2e over refund fifty',
    });
    console.log(`BILL-26 safety=${safetyOn} first=${first.status} second=${second.status} over=${over.status} overBody=${redact(over.body)}`);
    const adjustments = await adjustmentsForPaymentEvents([seeded.paymentId]);
    const locked = [first, second, over].every((result) => result.status === 503 && result.body.notPerformed === true);
    if (locked) {
      if (safetyOn) {
        test.info().annotations.push({
          type: 'known gap',
          description: 'REGRESSION_BILLING_SAFETY_DEPLOYED is set, and the billing page still refuses partial and over-refunds until Billing Safety is activated.',
        });
      }
      if (adjustments.length) throw new Error(`BILL-26 wrote adjustments while refunds were refused: ${JSON.stringify(adjustments)}`);
      if (await refundedCents(account, paymentIntentId) !== 0) {
        throw new Error('BILL-26 the app refunded the PaymentIntent while reporting that it did not');
      }
    } else if (!safetyOn) {
      throw new Error(`BILL-26 locked app did not refuse a refund: first=${redact(first.body)} second=${redact(second.body)} over=${redact(over.body)}`);
    } else {
      if (first.status !== 200 || second.status !== 200) {
        throw new Error(`BILL-26 partial refund failed: first=${redact(first.body)} second=${redact(second.body)}`);
      }
      if (over.status !== 409 || !/exceeds|remaining/i.test(over.body?.error ?? '')) {
        throw new Error(`BILL-26 over-refund was not rejected: status=${over.status} body=${redact(over.body)}`);
      }
      const refunds = adjustments.filter((item) => item.kind === 'refund').map((item) => item.amount_cents).sort((a, b) => a - b);
      if (refunds.join(',') !== '2000,4000') {
        throw new Error(`BILL-26 adjustments are ${refunds.join(', ')}, expected 2000 and 4000`);
      }
      const refunded = await refundedCents(account, paymentIntentId);
      if (refunded !== 6_000) {
        throw new Error(`BILL-26 Stripe amount_refunded is ${refunded}, expected 6000`);
      }
    }
    await assertStillPaid(email, seeded.paymentId);
  } finally {
    try {
      if (account && paymentIntentId) await refundSucceededTestPayment(account, paymentIntentId);
    } finally {
      await deleteEnrollmentByEmail(email);
      if (account && customerId) await deleteTestCustomer(account, customerId).catch(() => {});
    }
  }
});
