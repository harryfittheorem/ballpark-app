/**
 * BILL-27 and BILL-28. P0 known gap.
 * scenarios.yaml expected result: "Not recorded in app today".
 *
 * Enrolls with the dispute card 4000 0000 0000 0259, confirms the membership
 * is active, refunds that PaymentIntent in Stripe test mode, and checks that
 * the webhook wrote only the paid payment_events row. Card 0259 disputes the
 * charge immediately, and Stripe then refuses the refund because the charge
 * was charged back. Any other refund failure still fails the spec.
 * BILLING_SAFETY_ENABLED
 * is off and charge.dispute.created / charge.dispute.closed are not subscribed,
 * so neither the refund nor the dispute becomes an adjustment.
 * https://docs.stripe.com/testing
 */
import { expect, test } from '../fixtures.mjs';
import { billingContextForEmail, deleteEnrollmentByEmail, paymentEventsForEmail } from '../enroll-form.mjs';
import { fillKioskCard, submitKioskPayment, walkKioskToPayment } from '../kiosk-walk.mjs';
import { paymentIntentForInvoice, refundTestPaymentIntent } from '../stripe-test.mjs';

const KNOWN_GAP = 'P0 known gap. BILLING_SAFETY_ENABLED is off and charge.dispute.created / charge.dispute.closed are not subscribed on the Connect webhook. A succeeded dispute-card charge and a test-mode refund leave payment_events with only the paid row.';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForPaidEvent(email) {
  const deadline = Date.now() + 30_000;
  let events = [];
  while (Date.now() < deadline) {
    events = await paymentEventsForEmail(email);
    if (events.length === 1 && events[0].status === 'paid') return events[0];
    if (events.length > 1 || events.some((row) => row.status !== 'paid')) {
      throw new Error(`BILL-27/28: payment_events is not a single paid row before the refund: ${JSON.stringify(events)}`);
    }
    await sleep(2_000);
  }
  throw new Error(`BILL-27/28: the webhook did not write the paid payment_events row. rows=${JSON.stringify(events)}`);
}

test('BILL-27 and BILL-28 a refund and dispute are not recorded today', async ({ frontDeskPage }) => {
  test.setTimeout(180_000);
  test.info().annotations.push({ type: 'known gap', description: KNOWN_GAP });
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-refund@ballpark.test`;
  try {
    await walkKioskToPayment(frontDeskPage, {
      firstName: runId,
      lastName: 'Refund',
      email,
      athlete: runId,
    });
    await fillKioskCard(frontDeskPage, 'dispute_fraudulent');
    await submitKioskPayment(frontDeskPage);
    const completed = frontDeskPage.getByText('Enrollment Complete!');
    const declined = frontDeskPage.locator('.gx-kiosk-card').last().getByText(/declin|was declined|failed/i);
    await expect(completed.or(declined).first()).toBeVisible({ timeout: 30_000 });
    if (await declined.count()) {
      throw new Error('BILL-27/28: the dispute test card was declined on the Payment step, so no payment exists to refund');
    }
    await expect(completed).toBeVisible();

    const context = await billingContextForEmail(email);
    const membership = context?.memberships?.find((row) => row.status === 'active' && row.stripe_subscription_id);
    if (!context?.account || !membership) {
      throw new Error(`BILL-27/28: enrollment did not leave an active membership with a subscription. context=${JSON.stringify(context)}`);
    }
    const paid = await waitForPaidEvent(email);
    if (!paid.stripe_invoice_id) {
      throw new Error(`BILL-27/28: the paid payment_events row ${paid.id} has no stripe_invoice_id, so the webhook receipt cannot be refunded`);
    }
    const paymentIntentId = await paymentIntentForInvoice(context.account, paid.stripe_invoice_id);
    console.log(`BILL-27/28 webhook delivered membership=${membership.id} subscription=${membership.stripe_subscription_id} invoice=${paid.stripe_invoice_id} payment_intent=${paymentIntentId} payment_event=${paid.id} status=${paid.status}`);

    try {
      await refundTestPaymentIntent(context.account, paymentIntentId);
      console.log(`BILL-27/28 refunded ${paymentIntentId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/charged back/i.test(message)) throw error;
      console.log(`BILL-27/28 refund refused because the dispute card already charged the payment back: ${message}`);
    }

    const deadline = Date.now() + 15_000;
    let events = [paid];
    while (Date.now() < deadline) {
      events = await paymentEventsForEmail(email);
      if (events.length !== 1 || events[0].status !== 'paid' || events[0].id !== paid.id) {
        throw new Error(`BILL-27/28: a refund or dispute adjustment was recorded, which is not today's behavior. rows=${JSON.stringify(events)}`);
      }
      await sleep(2_000);
    }
    console.log(`BILL-27/28 known gap confirmed. ${KNOWN_GAP} payment_events=${JSON.stringify(events)}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});
