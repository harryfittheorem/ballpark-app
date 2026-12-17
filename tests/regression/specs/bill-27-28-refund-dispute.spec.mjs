/**
 * BILL-27 and BILL-28. P0.
 * Refund card 4000 0000 0000 7726 is not used as a skip. The dispute card
 * 4000 0000 0000 0259 is entered on the Payment step.
 * https://docs.stripe.com/testing
 * A missing card field fails the test.
 */
import { expect, test } from '../fixtures.mjs';
import { deleteEnrollmentByEmail } from '../enroll-form.mjs';
import { fillKioskCard, submitKioskPayment, walkKioskToPayment } from '../kiosk-walk.mjs';

test('BILL-27 and BILL-28 refund and dispute are recorded for an e2e payment', async ({ frontDeskPage }) => {
  test.setTimeout(120_000);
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
    await expect(frontDeskPage.getByText('Frisco').locator('xpath=ancestor::form')).toHaveCount(0);
    const completed = frontDeskPage.getByText('Enrollment Complete!');
    const declined = frontDeskPage.locator('.gx-kiosk-card').last().getByText(/declin|was declined|failed/i);
    await expect(completed.or(declined).first()).toBeVisible({ timeout: 30_000 });
    if (await declined.count()) {
      throw new Error('BILL-27/28: the dispute test card was declined on the Payment step, so no payment exists to refund or dispute');
    }
    const memberships = await (await import('../enroll-form.mjs')).membershipStatusesForEmail(email);
    console.log(`BILL-27/28 memberships=${JSON.stringify(memberships)}`);
    if (!memberships.length) {
      throw new Error('BILL-27/28: Payment step accepted 4000000000000259 but no membership was created');
    }
    throw new Error(`BILL-27/28: membership ${memberships.map((row) => `${row.id}:${row.status}`).join(', ')} was created, but the kiosk does not record a refund or dispute from card 4000000000000259`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});
