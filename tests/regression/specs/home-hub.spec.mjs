/**
 * HOME-02. Today and Follow-up stay on the regression location.
 */
import { expect, test } from '../fixtures.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';
import { assertFriscoLocationSelected, visitPortal } from '../portal-visit.mjs';

test('HOME-02 today and follow-up hub render for the owner', async ({ ownerPage }, testInfo) => {
  test.setTimeout(60_000);
  await visitPortal(ownerPage, '/owner/today', { settleMs: 800, forbidNan: true });
  await expect(ownerPage.locator('body')).toContainText(/Today|Dashboard|At a glance/i);
  await assertFriscoLocationSelected(ownerPage);
  await captureScenarioScreenshot(ownerPage, testInfo, 'today');

  await visitPortal(ownerPage, '/owner/follow-up', {
    settleMs: 700,
    forbidNan: true,
    expectText: 'Follow-up',
  });
  await expect(ownerPage.getByRole('heading', { name: /Follow-up/i })).toBeVisible();
  await captureScenarioScreenshot(ownerPage, testInfo, 'follow-up');
});
