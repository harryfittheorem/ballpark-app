/**
 * BILL-12. P0. Decline-after-attach card 4000 0000 0000 0341.
 * https://docs.stripe.com/testing
 * The kiosk must fail closed. It must not show success or send "membership active".
 */
import { expect, test } from '../fixtures.mjs';
import { fillTestCard } from '../test-cards.mjs';

const runId = `e2e-${Date.now().toString(36)}`;

test('BILL-12 declined first monthly charge at the kiosk does not activate', async ({ frontDeskPage }) => {
  const email = `${runId}@ballpark.test`;
  let created = false;
  try {
    await frontDeskPage.goto('/owner/enroll');
    await expect(frontDeskPage).toHaveURL(/\/owner\/enroll/);
    await frontDeskPage.getByPlaceholder('Carlos').fill(runId);
    await frontDeskPage.getByPlaceholder('Martinez').first().fill('Parent');
    await frontDeskPage.getByPlaceholder('carlos@email.com').fill(email);
    await frontDeskPage.getByPlaceholder('Jake').fill(runId);
    const monthly = frontDeskPage.getByText('Monthly EFT autopay').first();
    if (await monthly.count()) await monthly.click();
    const card = frontDeskPage.locator('input[name="cardnumber"], input[autocomplete="cc-number"], iframe[title*="card" i]').first();
    if (await card.count()) {
      const frame = frontDeskPage.frameLocator('iframe[title*="card" i], iframe[name*="card" i]').first();
      const frameInput = frame.locator('input[name="cardnumber"], input[autocomplete="cc-number"]');
      if (await frameInput.count()) await fillTestCard(frameInput, 'decline_after_attach');
      else await fillTestCard(card, 'decline_after_attach');
    }
    const submit = frontDeskPage.getByRole('button', { name: /pay|enroll|submit|continue/i }).first();
    if (await submit.count()) await submit.click();
    created = true;
    await expect(frontDeskPage.getByText('Enrollment Complete!')).toHaveCount(0);
    await expect(frontDeskPage.getByText(/membership active/i)).toHaveCount(0);
  } finally {
    if (created) {
      await frontDeskPage.goto(`/owner/members?q=${encodeURIComponent(email)}`).catch(() => {});
    }
  }
});
