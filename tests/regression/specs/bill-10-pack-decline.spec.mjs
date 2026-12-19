/**
 * BILL-10. Declined card on a one-time pack.
 * Generic decline 4000 0000 0000 0002. Insufficient funds is the same
 * PaymentIntent decline class and stays on the scenario's allowlist.
 * https://docs.stripe.com/testing
 *
 * The decline is shown. The pack is not activated and no paid ledger row
 * or pack credits are written.
 */
import { expect, test } from '../fixtures.mjs';
import { billingContextForEmail, deleteEnrollmentByEmail, paymentEventsForEmail } from '../enroll-form.mjs';
import { adminClient, deleteE2ePackPlan, E2E_PACK_PLAN_NAME, ensureE2ePackPlan, readFriscoAccount } from '../billing-harness.mjs';
import { fillKioskCard, submitKioskPayment, walkKioskToPayment } from '../kiosk-walk.mjs';

test('BILL-10 a declined pack card is shown and grants no credits', async ({ frontDeskPage }) => {
  test.setTimeout(150_000);
  const admin = adminClient();
  const frisco = admin ? await readFriscoAccount(admin) : null;
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-decline@ballpark.test`;
  try {
    if (admin && frisco) await ensureE2ePackPlan(admin, frisco.tenantId);
    await walkKioskToPayment(frontDeskPage, {
      firstName: runId,
      lastName: 'Parent',
      email,
      athlete: runId,
      plan: 'pack',
      planName: E2E_PACK_PLAN_NAME,
    });
    await fillKioskCard(frontDeskPage, 'generic_decline');
    await submitKioskPayment(frontDeskPage);
    const decline = frontDeskPage.locator('.gx-kiosk-card').last().getByText(/declin|was declined|card_declined|do not honor|insufficient/i);
    await expect(decline, 'BILL-10: the decline was not shown after submitting 4000000000000002').toBeVisible({ timeout: 30_000 });
    await expect(frontDeskPage.getByText('Enrollment Complete!')).toHaveCount(0);
    await expect(frontDeskPage.getByText(/welcome email has been sent/i)).toHaveCount(0);

    const context = await billingContextForEmail(email);
    const active = (context?.memberships ?? []).filter((row) => row.status === 'active');
    if (active.length) {
      throw new Error(`BILL-10: membership ${active.map((row) => row.id).join(', ')} is active after the decline`);
    }
    const credited = (context?.memberships ?? []).filter((row) => (row.sessions_remaining ?? 0) > 0 || (row.sessions_total ?? 0) > 0);
    if (credited.length) {
      throw new Error(`BILL-10: pack credits were granted after the decline: ${JSON.stringify(credited)}`);
    }
    const events = await paymentEventsForEmail(email);
    const paid = events.filter((row) => row.status === 'paid');
    if (paid.length) {
      throw new Error(`BILL-10: a paid payment_events row was written after the decline: ${JSON.stringify(paid)}`);
    }
  } finally {
    await deleteEnrollmentByEmail(email);
    if (admin && frisco) await deleteE2ePackPlan(admin, frisco.tenantId);
  }
});
