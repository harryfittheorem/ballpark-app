/**
 * OPS-01 through OPS-04. Calendar, facility settings, marketing, and
 * the training playbook render for the owner at the regression location.
 */
import { expect, test } from '../fixtures.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';
import { assertFriscoLocationSelected, visitPortal } from '../portal-visit.mjs';

test('OPS-01 calendar hub and schedule render', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  await visitPortal(ownerPage, '/owner/calendar', { settleMs: 1000 });
  await assertFriscoLocationSelected(ownerPage);
  await captureScenarioScreenshot(ownerPage, testInfo, 'calendar');
  await visitPortal(ownerPage, '/owner/schedule', { settleMs: 1000 });
  await captureScenarioScreenshot(ownerPage, testInfo, 'schedule');
});

test('OPS-02 facility settings for coaches cages and capacity render', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const routes = ['/owner/coaches', '/owner/settings', '/owner/settings/cages', '/owner/settings/capacity'];
  for (const route of routes) {
    await visitPortal(ownerPage, route, { settleMs: 700 });
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'facility-settings');
});

test('OPS-03 marketing and ad reporting render', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  await visitPortal(ownerPage, '/owner/marketing', { settleMs: 1200 });
  await expect(ownerPage.locator('body')).not.toContainText('Application error:');
  await captureScenarioScreenshot(ownerPage, testInfo, 'marketing');
});

test('OPS-04 training playbook renders', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const trainingApi = [];
  ownerPage.on('response', (res) => {
    if (/\/api\/training(?:\?|$)/.test(res.url())) {
      trainingApi.push({ status: res.status(), url: res.url() });
    }
  });
  await visitPortal(ownerPage, '/training', { settleMs: 1200 });
  const bad = trainingApi.filter((row) => row.status >= 400);
  if (bad.length > 0) {
    throw new Error(`OPS-04 /api/training failed: ${bad.map((row) => `${row.status} ${row.url}`).join(', ')}`);
  }
  if (trainingApi.length === 0) {
    const status = await ownerPage.evaluate(async () => {
      const response = await fetch('/api/training');
      return response.status;
    });
    expect(status).toBeLessThan(400);
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'training');
});
