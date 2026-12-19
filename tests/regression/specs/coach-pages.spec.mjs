/**
 * COACH-01 and COACH-02. Coach portal routes render for the coach fixture.
 */
import { test } from '../fixtures.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';
import { visitPortal } from '../portal-visit.mjs';

test('COACH-01 coach sessions schedule and inbox render', async ({ coachPage }, testInfo) => {
  test.setTimeout(90_000);
  const routes = ['/coach/sessions', '/coach/schedule', '/coach/inbox'];
  for (const route of routes) {
    await visitPortal(coachPage, route, { settleMs: 800 });
  }
  await captureScenarioScreenshot(coachPage, testInfo, 'coach-inbox');
});

test('COACH-02 coach assignments families and redemptions render', async ({ coachPage }, testInfo) => {
  test.setTimeout(90_000);
  const routes = ['/coach/assignments', '/coach/families', '/coach/redemptions'];
  for (const route of routes) {
    await visitPortal(coachPage, route, { settleMs: 800 });
  }
  await captureScenarioScreenshot(coachPage, testInfo, 'coach-families');
});
