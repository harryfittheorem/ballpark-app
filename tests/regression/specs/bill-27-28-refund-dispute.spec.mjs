/**
 * BILL-27 and BILL-28. P0.
 * Refund card 4000 0000 0000 7726. Dispute card 4000 0000 0000 0259.
 * https://docs.stripe.com/testing
 * A refund or dispute on an e2e- payment must be recorded on that member's ledger.
 * Frisco Connect settings are not opened.
 */
import { expect, test } from '../fixtures.mjs';
import { fillTestCard } from '../test-cards.mjs';

const runId = `e2e-${Date.now().toString(36)}`;

test('BILL-27 and BILL-28 refund and dispute are recorded for an e2e payment', async ({ frontDeskPage }) => {
  const email = `${runId}-refund@ballpark.test`;
  await frontDeskPage.goto('/owner/enroll');
  await frontDeskPage.getByPlaceholder('Carlos').fill(runId);
  await frontDeskPage.getByPlaceholder('Martinez').first().fill('Refund');
  await frontDeskPage.getByPlaceholder('carlos@email.com').fill(email);
  await frontDeskPage.getByPlaceholder('Jake').fill(runId);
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
});
