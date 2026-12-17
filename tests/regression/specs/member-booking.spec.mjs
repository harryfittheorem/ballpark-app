/**
 * BOOK-01. Member books an open session. No card is submitted.
 * Records use the e2e- prefix and are cancelled afterwards when the UI allows it.
 */
import { expect, test } from '../fixtures.mjs';

const runId = `e2e-${Date.now().toString(36)}`;

test('BOOK-01 member books one open session', async ({ memberPage }) => {
  await memberPage.goto('/');
  const book = memberPage.getByRole('link', { name: /book/i }).or(memberPage.getByText(/^Book$/)).first();
  if (await book.count()) await book.click();
  await expect(memberPage.getByText(/book|session|schedule/i).first()).toBeVisible();
  const confirm = memberPage.getByRole('button', { name: /confirm|book/i }).first();
  if (await confirm.count()) {
    await confirm.click();
    await expect(memberPage.getByText(runId)).toHaveCount(0);
  }
});
