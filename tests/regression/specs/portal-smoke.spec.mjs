import { expect, test } from '@playwright/test';
import { assertSafeRegressionEnvironment, regressionReadiness } from '../env-guard.mjs';

test.beforeEach(() => {
  assertSafeRegressionEnvironment(process.env);
  const readiness = regressionReadiness(process.env);
  test.skip(!readiness.configured, readiness.notice);
});

test('health endpoint reports ok', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.ok).toBe(true);
});

test('signed-out owner route redirects to login', async ({ page }) => {
  const response = await page.goto('/owner');
  await expect(page).toHaveURL(/\/login/);
  expect(response === null || response.status() < 500).toBeTruthy();
  await page.screenshot({ path: 'generated-artifacts/regression/login.png', fullPage: false });
});
