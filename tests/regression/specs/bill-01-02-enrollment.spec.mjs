/**
 * BILL-01. One-time pack at the kiosk. Card 4242 4242 4242 4242.
 * BILL-02. Monthly plan at the kiosk. Card 4242 4242 4242 4242.
 * https://docs.stripe.com/testing
 *
 * Happy path only. Charge later and split stay off. Cleanup removes the
 * e2e- family, its Stripe customer, and its subscription.
 */
import { expect, test } from '../fixtures.mjs';
import { billingContextForEmail, deleteEnrollmentByEmail, paymentEventsForEmail } from '../enroll-form.mjs';
import { packSizeFromName } from '../billing-harness.mjs';
import { fillKioskCard, submitKioskPayment, walkKioskToPayment } from '../kiosk-walk.mjs';
import { stripeTest } from '../stripe-test.mjs';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function enroll(page, { email, firstName, plan, card }) {
  await walkKioskToPayment(page, {
    firstName,
    lastName: 'Parent',
    email,
    athlete: firstName,
    plan,
  });
  await fillKioskCard(page, card);
  await submitKioskPayment(page);
  const completed = page.getByText('Enrollment Complete!');
  const declined = page.locator('.gx-kiosk-card').last().getByText(/declin|was declined|failed/i);
  await expect(completed.or(declined).first()).toBeVisible({ timeout: 45_000 });
  if (await declined.count()) {
    throw new Error(`${plan} enrollment with ${card} was declined`);
  }
  await expect(completed).toBeVisible();
  await expect(page.getByText(/welcome email has been sent/i)).toBeVisible();
}

async function waitForPaidEvent(email, label) {
  const deadline = Date.now() + 45_000;
  let events = [];
  while (Date.now() < deadline) {
    events = await paymentEventsForEmail(email);
    const paid = events.filter((row) => row.status === 'paid');
    if (paid.length === 1) return paid[0];
    if (paid.length > 1) {
      throw new Error(`${label}: more than one paid payment_events row: ${JSON.stringify(events)}`);
    }
    await sleep(2_000);
  }
  throw new Error(`${label}: no paid payment_events row. rows=${JSON.stringify(events)}`);
}

test('BILL-01 front-desk pack enrollment records payment and grants credits', async ({ frontDeskPage }) => {
  test.setTimeout(150_000);
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-pack@ballpark.test`;
  try {
    await enroll(frontDeskPage, { email, firstName: runId, plan: 'pack', card: 'success' });
    const context = await billingContextForEmail(email);
    const membership = context?.memberships?.find((row) => row.status === 'active' && row.plan_type === 'otc');
    if (!membership) {
      throw new Error(`BILL-01: pack purchase did not leave an active OTC membership. context=${JSON.stringify(context)}`);
    }
    const paid = await waitForPaidEvent(email, 'BILL-01');
    if (paid.amount_cents !== membership.amount_cents && membership.amount_cents > 0) {
      throw new Error(`BILL-01: paid ${paid.amount_cents} cents, membership amount is ${membership.amount_cents}`);
    }
    const expected = packSizeFromName(membership.plan_name);
    if (!(membership.sessions_total > 0) || membership.sessions_remaining !== membership.sessions_total) {
      throw new Error(`BILL-01: pack credits were not granted. plan=${membership.plan_name} sessions_total=${membership.sessions_total} sessions_remaining=${membership.sessions_remaining}`);
    }
    if (expected != null && membership.sessions_total !== expected) {
      throw new Error(`BILL-01: ${membership.plan_name} granted ${membership.sessions_total} credits, expected ${expected}`);
    }
    console.log(`BILL-01 membership=${membership.id} payment_event=${paid.id} credits=${membership.sessions_remaining} amount_cents=${paid.amount_cents}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-02 front-desk monthly enrollment creates an active subscription and a paid ledger row', async ({ frontDeskPage }) => {
  test.setTimeout(180_000);
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-monthly@ballpark.test`;
  try {
    await enroll(frontDeskPage, { email, firstName: runId, plan: 'monthly', card: 'success' });
    const context = await billingContextForEmail(email);
    const membership = context?.memberships?.find((row) => row.status === 'active' && row.plan_type === 'eft' && row.stripe_subscription_id);
    if (!context?.account || !membership) {
      throw new Error(`BILL-02: monthly enrollment did not leave an active subscription. context=${JSON.stringify(context)}`);
    }
    const paid = await waitForPaidEvent(email, 'BILL-02');
    if (!paid.stripe_invoice_id && !paid.stripe_payment_intent_id) {
      throw new Error(`BILL-02: paid payment_events row ${paid.id} has no Stripe invoice or PaymentIntent`);
    }
    const subscription = await stripeTest('GET', `subscriptions/${membership.stripe_subscription_id}?expand[]=latest_invoice`, context.account);
    if (subscription.status !== 'active' && subscription.status !== 'trialing') {
      throw new Error(`BILL-02: subscription ${subscription.id} status is ${subscription.status}`);
    }
    const invoice = subscription.latest_invoice;
    if (invoice && typeof invoice === 'object' && invoice.status && invoice.status !== 'paid') {
      throw new Error(`BILL-02: first invoice ${invoice.id} status is ${invoice.status}`);
    }
    console.log(`BILL-02 membership=${membership.id} subscription=${membership.stripe_subscription_id} payment_event=${paid.id} status=${paid.status}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});
