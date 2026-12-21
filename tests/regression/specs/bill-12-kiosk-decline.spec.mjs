/**
 * BILL-12. P0. Generic decline card 4000 0000 0000 0002.
 * 0341 attaches on a SetupIntent and does not show a decline.
 * https://docs.stripe.com/testing
 * Walks the kiosk to Payment, submits the decline card, and requires the
 * decline to be shown. A missing card field fails the test.
 */
import { expect, test } from '../fixtures.mjs';
import { deleteEnrollmentByEmail, membershipStatusesForEmail } from '../enroll-form.mjs';
import { fillKioskCard, submitKioskPayment, walkKioskToPayment } from '../kiosk-walk.mjs';

test('BILL-12 declined first monthly charge at the kiosk does not activate', async ({ frontDeskPage }, testInfo) => {
  test.setTimeout(120_000);
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}@ballpark.test`;
  try {
    await walkKioskToPayment(frontDeskPage, {
      firstName: runId,
      lastName: 'Parent',
      email,
      athlete: runId,
    }, testInfo);
    await fillKioskCard(frontDeskPage, 'generic_decline');
    await submitKioskPayment(frontDeskPage);
    const decline = frontDeskPage.locator('.gx-kiosk-card').last().getByText(/declin|was declined|card_declined|do not honor|insufficient/i);
    await expect(decline, 'BILL-12: the decline was not shown after submitting 4000000000000002').toBeVisible({ timeout: 30_000 });
    await expect(frontDeskPage.getByText('Enrollment Complete!')).toHaveCount(0);
    await expect(frontDeskPage.getByText(/membership active/i)).toHaveCount(0);
    const memberships = await membershipStatusesForEmail(email);
    const active = memberships.filter((row) => row.status === 'active');
    if (active.length) {
      throw new Error(`BILL-12: membership ${active.map((row) => row.id).join(', ')} is active after the decline`);
    }
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});
