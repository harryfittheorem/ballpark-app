/**
 * AUTH-02 and AUTH-03. Owner dashboard stays on Frisco Academy.
 * A coach cannot open owner or admin routes.
 */
import { expect, test } from '../fixtures.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';
import { assertFriscoLocationSelected, visitPortal } from '../portal-visit.mjs';

test('AUTH-02 owner sign-in renders the dashboard on the regression location', async ({ ownerPage }, testInfo) => {
  test.setTimeout(60_000);
  await visitPortal(ownerPage, '/owner', { settleMs: 800, forbidNan: true });
  await expect(ownerPage.locator('nav, aside').first()).toBeVisible();
  const location = await assertFriscoLocationSelected(ownerPage);
  const switcher = ownerPage.locator('select[aria-label="Location"], select[aria-label*="Facility" i]');
  const switcherCount = await switcher.count();
  if (switcherCount === 0) {
    await expect(ownerPage.locator('body')).toContainText(location.name);
  } else {
    await expect(switcher.first().locator('option:checked')).toHaveText(location.name);
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'owner-dashboard');
});

test('AUTH-03 coach is blocked from owner and admin routes', async ({ coachPage }, testInfo) => {
  test.setTimeout(60_000);
  await visitPortal(coachPage, '/owner', {
    allowRedirectTo: /\/(coach|login|logout)/,
    settleMs: 500,
  });
  await expect(coachPage.locator('body')).not.toContainText('Memberships & Billing');
  await visitPortal(coachPage, '/admin', {
    allowRedirectTo: /\/(coach|login|logout)/,
    settleMs: 500,
  });
  await expect(coachPage).not.toHaveURL(/\/admin(?:\/|$)/);
  await captureScenarioScreenshot(coachPage, testInfo, 'coach-boundary');
});
