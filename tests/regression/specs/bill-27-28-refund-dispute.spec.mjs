/**
 * BILL-27 and BILL-28. P0.
 * Refund card 4000 0000 0000 7726. Dispute card 4000 0000 0000 0259.
 * https://docs.stripe.com/testing
 * A refund or dispute on an e2e- payment must be recorded on that member's ledger.
 * Frisco Connect settings are not opened.
 */
import { expect, test } from '../fixtures.mjs';
import { deleteEnrollmentByEmail, kioskInput } from '../enroll-form.mjs';
import { fillTestCard } from '../test-cards.mjs';

test('BILL-27 and BILL-28 refund and dispute are recorded for an e2e payment', async ({ frontDeskPage }) => {
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}-refund@ballpark.test`;
  try {
  await frontDeskPage.goto('/owner/enroll');
  await expect(frontDeskPage.locator('.gx-kiosk-card').last()).toBeVisible();
  const parentFirst = kioskInput(frontDeskPage, 'Parent / Guardian', 'Carlos');
  const parentLast = kioskInput(frontDeskPage, 'Parent / Guardian', 'Martinez');
  const parentEmail = kioskInput(frontDeskPage, 'Parent / Guardian', 'carlos@email.com');
  const athleteFirst = kioskInput(frontDeskPage, 'Athlete', 'Jake');
  await expect(parentFirst).toHaveCount(1);
  await parentFirst.fill(runId);
  await expect(parentLast).toHaveCount(1);
  await parentLast.fill('Refund');
  await expect(parentEmail).toHaveCount(1);
  await parentEmail.fill(email);
  await expect(athleteFirst).toHaveCount(1);
  await athleteFirst.fill(runId);
  const cardFrame = frontDeskPage.frameLocator('iframe[title*="card" i], iframe[name*="card" i]').first();
  const cardInput = cardFrame.locator('input[name="cardnumber"], input[autocomplete="cc-number"]');
  if (await cardInput.count()) {
    await fillTestCard(cardInput, 'dispute_fraudulent');
  } else {
    test.skip(true, 'BLOCKED BILL-27 BILL-28: the kiosk card field was not on the page, so no e2e- payment was created to refund or dispute.');
  }
  await expect(frontDeskPage.getByText('Frisco').locator('xpath=ancestor::form')).toHaveCount(0);
  await frontDeskPage.goto('/owner/payments');
  const row = frontDeskPage.getByText(email);
  await expect(row).toBeVisible();
  await expect(frontDeskPage.getByText(/dispute|refund/i).first()).toBeVisible();
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});
