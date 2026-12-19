/**
 * MEM-01 through MEM-04. Member, billing, retention, and enroll pages
 * render for the owner fixture at the regression location.
 */
import { expect, test } from '../fixtures.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';
import { assertFriscoLocationSelected, visitPortal } from '../portal-visit.mjs';

test('MEM-01 members directory and player detail render', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  await visitPortal(ownerPage, '/owner/members', { settleMs: 900 });
  await assertFriscoLocationSelected(ownerPage);
  await captureScenarioScreenshot(ownerPage, testInfo, 'members-directory');

  const playerLink = ownerPage.locator('a[href^="/owner/players/"]').first();
  const memberLink = ownerPage.locator('a[href^="/owner/members/"]').first();
  let href = null;
  if ((await playerLink.count()) > 0) href = await playerLink.getAttribute('href');
  else if ((await memberLink.count()) > 0) href = await memberLink.getAttribute('href');
  if (href) {
    await visitPortal(ownerPage, href, { settleMs: 900 });
    await captureScenarioScreenshot(ownerPage, testInfo, 'player-detail');
  }
});

test('MEM-02 billing payments and revenue pages render', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const routes = ['/owner/billing', '/owner/payments', '/owner/failed-payments', '/owner/revenue-reports'];
  for (const route of routes) {
    await visitPortal(ownerPage, route, { settleMs: 800, forbidNan: true });
  }
  const safety = await ownerPage.evaluate(async () => {
    const response = await fetch('/api/owner/payments/safety');
    const body = await response.json().catch(() => ({}));
    return { status: response.status, error: body.error ?? '', notPerformed: body.notPerformed ?? null };
  });
  if (safety.status === 503) {
    if (!/locked|not approved|awaiting/i.test(safety.error) && safety.notPerformed !== true) {
      throw new Error(`MEM-02: billing safety returned 503 without the lock response: ${safety.error}`);
    }
  } else if (safety.status !== 200) {
    throw new Error(`MEM-02: billing safety returned ${safety.status} ${safety.error}`);
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'revenue-reports');
});

test('MEM-03 retention and member health queues render', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const routes = ['/owner/at-risk', '/owner/expiring-packs', '/owner/cancellations', '/owner/retention'];
  for (const route of routes) {
    await visitPortal(ownerPage, route, { settleMs: 800 });
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'retention');
});

test('MEM-04 enrollment kiosk renders step 1', async ({ ownerPage }, testInfo) => {
  test.setTimeout(60_000);
  await visitPortal(ownerPage, '/owner/enroll', {
    settleMs: 900,
    expectText: /Select Offering|Enroll/i,
  });
  await expect(ownerPage.locator('body')).toContainText(/Select Offering/i);
  await captureScenarioScreenshot(ownerPage, testInfo, 'enroll-step-1');
});
