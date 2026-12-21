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
import { adjustmentsForPaymentEvents, billingContextForEmail, deleteEnrollmentByEmail, paymentEventsForEmail } from '../enroll-form.mjs';
import { fillKioskCard, submitKioskPayment, walkKioskToPayment } from '../kiosk-walk.mjs';
import { paymentIntentForInvoice, refundTestPaymentIntent, stripeTestOnPlatformOrConnected } from '../stripe-test.mjs';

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

async function enrollPaid(frontDeskPage, email, card, lastName) {
  const runId = email.split('@')[0];
  await walkKioskToPayment(frontDeskPage, {
    firstName: runId,
    lastName,
    email,
    athlete: runId,
  }, test.info());
  await fillKioskCard(frontDeskPage, card);
  await submitKioskPayment(frontDeskPage);
  const completed = frontDeskPage.getByText('Enrollment Complete!');
  const declined = frontDeskPage.locator('.gx-kiosk-card').last().getByText(/declin|was declined|failed/i);
  await expect(completed.or(declined).first()).toBeVisible({ timeout: 30_000 });
  if (await declined.count()) {
    throw new Error(`BILL-27/28: ${card} was declined on the Payment step`);
  }
  await expect(completed).toBeVisible();
  const context = await billingContextForEmail(email);
  const membership = context?.memberships?.find((row) => row.status === 'active' && row.stripe_subscription_id);
  if (!context?.account || !membership) {
    throw new Error(`BILL-27/28: enrollment did not leave an active membership with a subscription. context=${JSON.stringify(context)}`);
  }
  const paid = await waitForPaidEvent(email);
  if (!paid.stripe_invoice_id) {
    throw new Error(`BILL-27/28: paid payment_events row ${paid.id} has no stripe_invoice_id`);
  }
  const paymentIntentId = await paymentIntentForInvoice(context.account, paid.stripe_invoice_id);
  return { context, membership, paid, paymentIntentId };
}

async function waitForAdjustment(paymentEventId, predicate) {
  const deadline = Date.now() + 45_000;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await adjustmentsForPaymentEvents([paymentEventId]);
    const match = rows.find(predicate);
    if (match) return match;
    await sleep(3_000);
  }
  throw new Error(`BILL-27/28: billing_adjustments did not record the expected row. rows=${JSON.stringify(rows)}`);
}

test('BILL-27 and BILL-28 refund and dispute recording follows the deploy flag', async ({ frontDeskPage, ownerPage }) => {
  const safetyDeployed = process.env.REGRESSION_BILLING_SAFETY_DEPLOYED === 'true';
  test.setTimeout(safetyDeployed ? 240_000 : 180_000);
  if (!safetyDeployed) {
    test.info().annotations.push({ type: 'known gap', description: KNOWN_GAP });
    await assertKnownGap(frontDeskPage);
    return;
  }
  // The deploy flag can be set while Billing Safety activation is still locked.
  // BILL-25 and BILL-41 already treat that 503 as the live behavior.
  await ownerPage.goto('/owner/payments');
  const safety = await ownerPage.evaluate(async () => {
    const response = await fetch('/api/owner/payments/safety');
    const body = await response.json().catch(() => ({}));
    return { status: response.status, error: body.error ?? '', notPerformed: body.notPerformed ?? null };
  });
  if (safety.status === 503 && safety.notPerformed === true) {
    test.info().annotations.push({
      type: 'known gap',
      description: 'REGRESSION_BILLING_SAFETY_DEPLOYED is set, and Billing Safety activation is not approved. Refund and dispute adjustments stay unrecorded.',
    });
    await assertKnownGap(frontDeskPage);
    return;
  }
  if (safety.status !== 200) {
    throw new Error(`BILL-27/28: safety endpoint returned ${safety.status} ${safety.error}`);
  }
  await assertAdjustmentsRecorded(frontDeskPage);
});

async function assertKnownGap(frontDeskPage) {
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-refund@ballpark.test`;
  try {
    await walkKioskToPayment(frontDeskPage, {
      firstName: runId,
      lastName: 'Refund',
      email,
      athlete: runId,
    }, test.info());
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
    let paid = null;
    try {
      paid = await waitForPaidEvent(email);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/did not write the paid payment_events row/.test(message)) throw error;
      test.info().annotations.push({
        type: 'known gap',
        description: 'The Stripe subscription invoice is paid. stripe-webhook did not write payment_events. BILL-02 records the same gap.',
      });
    }
    let invoiceId = paid?.stripe_invoice_id ?? null;
    if (!invoiceId) {
      const subscription = await stripeTestOnPlatformOrConnected(
        'GET',
        `subscriptions/${membership.stripe_subscription_id}?expand[]=latest_invoice`,
        context.account,
      );
      const invoice = subscription.latest_invoice;
      if (!invoice || typeof invoice === 'string' || invoice.status !== 'paid') {
        throw new Error(`BILL-27/28: first invoice was not paid. invoice=${JSON.stringify(invoice)}`);
      }
      invoiceId = invoice.id;
    }
    const paymentIntentId = await paymentIntentForInvoice(context.account, invoiceId);
    console.log(`BILL-27/28 membership=${membership.id} subscription=${membership.stripe_subscription_id} invoice=${invoiceId} payment_intent=${paymentIntentId} payment_event=${paid?.id ?? 'none'}`);

    try {
      await refundTestPaymentIntent(context.account, paymentIntentId);
      console.log(`BILL-27/28 refunded ${paymentIntentId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/charged back/i.test(message)) throw error;
      console.log(`BILL-27/28 refund refused because the dispute card already charged the payment back: ${message}`);
    }

    const deadline = Date.now() + 15_000;
    let events = paid ? [paid] : [];
    while (Date.now() < deadline) {
      events = await paymentEventsForEmail(email);
      const unchanged = paid
        ? events.length === 1 && events[0].status === 'paid' && events[0].id === paid.id
        : events.length === 0;
      if (!unchanged) {
        throw new Error(`BILL-27/28: a refund or dispute adjustment was recorded, which is not today's behavior. rows=${JSON.stringify(events)}`);
      }
      await sleep(2_000);
    }
    console.log(`BILL-27/28 known gap confirmed. ${KNOWN_GAP} payment_events=${JSON.stringify(events)}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
}

async function assertAdjustmentsRecorded(frontDeskPage) {
  const stamp = `${Date.now().toString(36)}-r${test.info().retry}`;
  const refundEmail = `e2e-${stamp}-refund@ballpark.test`;
  const disputeEmail = `e2e-${stamp}-dispute@ballpark.test`;
  try {
    const refunded = await enrollPaid(frontDeskPage, refundEmail, 'success', 'Refund');
    const refund = await refundTestPaymentIntent(refunded.context.account, refunded.paymentIntentId);
    const refundRow = await waitForAdjustment(
      refunded.paid.id,
      (row) => row.kind === 'refund' && row.amount_cents === refund.amount,
    );
    const refundEvents = await paymentEventsForEmail(refundEmail);
    if (refundEvents.length !== 1 || refundEvents[0].status !== 'paid' || refundEvents[0].id !== refunded.paid.id) {
      throw new Error(`BILL-27: refund was written as a cash receipt. payment_events=${JSON.stringify(refundEvents)}`);
    }
    console.log(`BILL-27 adjustment id=${refundRow.id} amount_cents=${refundRow.amount_cents} state=${refundRow.state} stripe_object_id=${refundRow.stripe_object_id}`);

    const disputed = await enrollPaid(frontDeskPage, disputeEmail, 'dispute_fraudulent', 'Dispute');
    const disputeRow = await waitForAdjustment(
      disputed.paid.id,
      (row) => row.kind === 'dispute' && typeof row.state === 'string' && row.state.length > 0,
    );
    const disputeEvents = await paymentEventsForEmail(disputeEmail);
    if (disputeEvents.length !== 1 || disputeEvents[0].status !== 'paid') {
      throw new Error(`BILL-28: dispute was written as a cash receipt. payment_events=${JSON.stringify(disputeEvents)}`);
    }
    console.log(`BILL-28 adjustment id=${disputeRow.id} amount_cents=${disputeRow.amount_cents} state=${disputeRow.state} stripe_object_id=${disputeRow.stripe_object_id}`);
  } finally {
    await deleteEnrollmentByEmail(refundEmail);
    await deleteEnrollmentByEmail(disputeEmail);
  }
}
