/**
 * Playwright fixtures for the three regression roles.
 * Each fixture refuses a production target and skips when staging
 * credentials for that role are not configured.
 */
import { test as base } from '@playwright/test';
import {
  assertSafeRegressionEnvironment,
  regressionReadiness,
  roleCredentialStatus,
} from './env-guard.mjs';
import { cookiesForRole, ROLE_FIXTURES } from './auth.mjs';

export { ROLE_FIXTURES };

async function pageForRole(browser, role, use, testInfo) {
  assertSafeRegressionEnvironment(process.env);
  const readiness = regressionReadiness(process.env);
  testInfo.skip(!readiness.configured, readiness.notice);
  const creds = roleCredentialStatus(role, process.env);
  testInfo.skip(!creds.ok, `Skipping ${role}: missing ${creds.missing.join(', ')}`);
  const baseURL = process.env.REGRESSION_BASE_URL;
  const context = await browser.newContext();
  await context.addCookies(await cookiesForRole(role, baseURL, process.env));
  const page = await context.newPage();
  await use(page);
  await context.close();
}

export const test = base.extend({
  ownerPage: async ({ browser }, use, testInfo) => {
    await pageForRole(browser, 'owner', use, testInfo);
  },
  frontDeskPage: async ({ browser }, use, testInfo) => {
    await pageForRole(browser, 'front_desk', use, testInfo);
  },
  memberPage: async ({ browser }, use, testInfo) => {
    await pageForRole(browser, 'member', use, testInfo);
  },
});

export const expect = test.expect;
