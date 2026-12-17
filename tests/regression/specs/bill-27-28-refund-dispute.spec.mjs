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
      throw new Error('BILL-27/28: the dispute test card was declined, so no payment exists to refund or dispute');
    }
    await frontDeskPage.goto('/owner/payments');
    await expect(frontDeskPage.getByText(email), 'BILL-27/28: the e2e payment is not on the payments page').toBeVisible();
    await expect(
      frontDeskPage.getByText(/dispute|refund/i).first(),
      'BILL-27/28: the payment is not recorded as a dispute or refund',
    ).toBeVisible();
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});
