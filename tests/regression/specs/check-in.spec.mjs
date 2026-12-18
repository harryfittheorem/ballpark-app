/**
 * CHECKIN-01. Front desk checks in one e2e- athlete. No card is submitted.
 * Does not open Stripe Connect settings.
 */
import { expect, test } from '../fixtures.mjs';

test('CHECKIN-01 front desk checks in an e2e athlete once', async ({ frontDeskPage }) => {
  await frontDeskPage.goto('/admin/check-in');
  await expect(frontDeskPage).not.toHaveURL(/stripe\.com/);
  const checkIn = frontDeskPage.getByRole('button', { name: /check in/i }).first();
  if (!(await checkIn.count())) {
    test.skip(true, 'BLOCKED CHECKIN-01: the check-in board has no e2e- booking to check in. Needs a booking whose athlete name starts with e2e-.');
  }
  const card = checkIn.locator('xpath=ancestor::article[1]');
  const name = await card.innerText();
  if (!/e2e-/i.test(name)) {
    test.skip(true, 'BLOCKED CHECKIN-01: the visible booking is not an e2e- record. It was not checked in.');
  }
  await checkIn.click();
  await expect(card.getByText(/arrived/i)).toBeVisible();
});
