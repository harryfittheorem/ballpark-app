import { expect, test } from '../fixtures.mjs';
import { assertSafeRegressionEnvironment, regressionReadiness } from '../env-guard.mjs';

test.beforeEach(() => {
  assertSafeRegressionEnvironment(process.env);
  const readiness = regressionReadiness(process.env);
  test.skip(!readiness.configured, readiness.notice);
});

test('AUTH-04 health endpoint reports ok', async ({ page, request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.ok).toBe(true);
  await page.goto('/api/health');
});

test('AUTH-01 signed-out owner route redirects to login', async ({ page }) => {
  const response = await page.goto('/owner');
  await expect(page).toHaveURL(/\/login/);
  expect(response === null || response.status() < 500).toBeTruthy();
  await page.screenshot({ path: 'generated-artifacts/regression/login.png', fullPage: false });
});
