import { expect, test } from '../fixtures.mjs';

test('HOME-01 owner dashboard renders for the owner fixture', async ({ ownerPage }) => {
  const response = await ownerPage.goto('/owner');
  await expect(ownerPage).not.toHaveURL(/\/login/);
  expect(response === null || response.status() < 500).toBeTruthy();
  await expect(ownerPage.locator('body')).not.toContainText('Application error:');
});
