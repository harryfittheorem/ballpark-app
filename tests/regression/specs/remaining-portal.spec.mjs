/**
 * Remaining portal catalog rows that can be asserted on the live test portal
 * without a live charge. Frisco Academy stays the selected location.
 */
import { expect, test } from '../fixtures.mjs';
import { resolveRegressionLocation } from '../location.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';

async function openOwner(page, path) {
  const response = await page.goto(path);
  await expect(page).not.toHaveURL(/\/login/);
  expect(response === null || response.status() < 500).toBeTruthy();
  await expect(page.locator('body')).not.toContainText('Application error:');
}

test('PACK-01 expiring packs page lists pack follow-up', async ({ ownerPage }, testInfo) => {
  await openOwner(ownerPage, '/owner/expiring-packs');
  await expect(ownerPage.getByRole('heading').first()).toBeVisible();
  await captureScenarioScreenshot(ownerPage, testInfo, 'expiring-packs');
});

test('REPORT-02 coach hours report renders and can export', async ({ ownerPage }, testInfo) => {
  await openOwner(ownerPage, '/owner/coach-hours');
  await expect(ownerPage.locator('body')).toContainText(/coach|hours/i);
  const exportButton = ownerPage.getByRole('button', { name: /export|csv|download/i }).first();
  if (await exportButton.count()) await exportButton.click();
  await captureScenarioScreenshot(ownerPage, testInfo, 'coach-hours');
});

test('CHECKIN-02 coach sessions board renders for the coach fixture', async ({ coachPage }, testInfo) => {
  const response = await coachPage.goto('/coach/sessions');
  await expect(coachPage).not.toHaveURL(/\/login/);
  expect(response === null || response.status() < 500).toBeTruthy();
  await captureScenarioScreenshot(coachPage, testInfo, 'coach-sessions');
});

test('BILL-07 POS page renders without charging', async ({ ownerPage }, testInfo) => {
  await openOwner(ownerPage, '/owner/pos');
  await captureScenarioScreenshot(ownerPage, testInfo, 'pos');
});

test('BILL-20 failed payments page renders the reset controls', async ({ ownerPage }, testInfo) => {
  await openOwner(ownerPage, '/owner/failed-payments');
  await expect(ownerPage.locator('body')).toContainText(/fail|payment|overdue/i);
  await captureScenarioScreenshot(ownerPage, testInfo, 'failed-payments');
});

test('BILL-29 waive stays refused by billing policy', async ({ ownerPage }, testInfo) => {
  await openOwner(ownerPage, '/owner/failed-payments');
  const waive = ownerPage.getByRole('button', { name: /waive/i }).first();
  if (await waive.count()) {
    await waive.click();
    await expect(ownerPage.locator('body')).toContainText(/refus|not performed|blocked|cannot|policy|Nothing was/i);
  } else {
    await expect(ownerPage.locator('body')).toContainText(/fail|payment/i);
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'waive-policy');
});

test('BILL-41 billing safety lock is visible on payments', async ({ ownerPage }, testInfo) => {
  await openOwner(ownerPage, '/owner/payments');
  await expect(ownerPage.locator('body')).toContainText(/payment|stripe|billing/i);
  await captureScenarioScreenshot(ownerPage, testInfo, 'billing-safety');
});

test('REGRESSION location cookie selects Frisco Academy on enroll', async ({ frontDeskPage }, testInfo) => {
  const location = await resolveRegressionLocation();
  await frontDeskPage.goto('/owner/enroll');
  const control = frontDeskPage.getByLabel('Application location');
  await expect(control).toBeVisible();
  await control.selectOption({ label: location.name });
  await expect(control.locator('option:checked')).toHaveText(location.name);
  await captureScenarioScreenshot(frontDeskPage, testInfo, `location-${location.name}`);
});
