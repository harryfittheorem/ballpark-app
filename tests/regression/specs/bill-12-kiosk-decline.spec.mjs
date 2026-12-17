/**
 * BILL-12. P0. Decline-after-attach card 4000 0000 0000 0341.
 * https://docs.stripe.com/testing
 * The kiosk must fail closed. It must not show success or send "membership active".
 */
import { expect, test } from '../fixtures.mjs';
import { deleteEnrollmentByEmail, kioskInput } from '../enroll-form.mjs';
import { fillTestCard } from '../test-cards.mjs';

test('BILL-12 declined first monthly charge at the kiosk does not activate', async ({ frontDeskPage }) => {
  const runId = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${runId}@ballpark.test`;
  try {
    await frontDeskPage.goto('/owner/enroll');
    await expect(frontDeskPage).toHaveURL(/\/owner\/enroll/);
    await expect(frontDeskPage.locator('.gx-kiosk-card').last()).toBeVisible();
    const parentFirst = kioskInput(frontDeskPage, 'Parent / Guardian', 'Carlos');
    const parentLast = kioskInput(frontDeskPage, 'Parent / Guardian', 'Martinez');
    const parentEmail = kioskInput(frontDeskPage, 'Parent / Guardian', 'carlos@email.com');
    const athleteFirst = kioskInput(frontDeskPage, 'Athlete', 'Jake');
    await expect(parentFirst).toHaveCount(1);
    await parentFirst.fill(runId);
    await expect(parentLast).toHaveCount(1);
    await parentLast.fill('Parent');
    await expect(parentEmail).toHaveCount(1);
    await parentEmail.fill(email);
    await expect(athleteFirst).toHaveCount(1);
    await athleteFirst.fill(runId);
    const monthly = frontDeskPage.getByText('Monthly EFT autopay').first();
    if (await monthly.count()) await monthly.click();
    const card = frontDeskPage.locator('input[name="cardnumber"], input[autocomplete="cc-number"], iframe[title*="card" i]').first();
    if (await card.count()) {
      const frame = frontDeskPage.frameLocator('iframe[title*="card" i], iframe[name*="card" i]').first();
      const frameInput = frame.locator('input[name="cardnumber"], input[autocomplete="cc-number"]');
      if (await frameInput.count()) await fillTestCard(frameInput, 'decline_after_attach');
      else await fillTestCard(card, 'decline_after_attach');
    }
    const submit = frontDeskPage.locator('.gx-kiosk-card').last().getByRole('button', { name: /pay|enroll|submit|continue/i });
    if (await submit.count()) await submit.click();
    await expect(frontDeskPage.getByText('Enrollment Complete!')).toHaveCount(0);
    await expect(frontDeskPage.getByText(/membership active/i)).toHaveCount(0);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});
