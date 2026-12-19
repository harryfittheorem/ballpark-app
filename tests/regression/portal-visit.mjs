/**
 * Shared portal visit checks for the regression Playwright specs.
 * Tracks uncaught page errors and HTTP 5xx responses. The CRM calling
 * endpoint may return 503 when Twilio Voice is not configured; that
 * response is ignored the same way the e2e harness ignores it.
 */
import { expect } from '@playwright/test';
import { resolveRegressionLocation } from './location.mjs';

const FORBIDDEN = [
  'Application error:',
  'Unhandled Runtime Error',
  'This page could not be found',
];

export function attachPortalTracker(page) {
  const tracker = {
    pageErrors: [],
    serverErrors: [],
  };
  page.on('pageerror', (err) => {
    tracker.pageErrors.push(err?.message || String(err));
  });
  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    if (status < 500) return;
    if (status === 503 && /\/api\/crm\/calls(?:\?|$)/.test(url)) return;
    if (status === 503 && /\/api\/owner\/payments\/safety(?:\?|$)/.test(url)) {
      tracker.pendingSafety = (tracker.pendingSafety ?? Promise.resolve()).then(async () => {
        const body = await res.json().catch(() => ({}));
        const locked = body?.notPerformed === true || /locked|not approved|awaiting/i.test(String(body?.error ?? ''));
        if (!locked) tracker.serverErrors.push(`${status} ${res.request().method()} ${url}`);
      }).catch(() => {
        tracker.serverErrors.push(`${status} ${res.request().method()} ${url}`);
      });
      return;
    }
    tracker.serverErrors.push(`${status} ${res.request().method()} ${url}`);
  });
  return tracker;
}

export async function assertNoPortalFaults(tracker, routePath) {
  if (tracker.pendingSafety) await tracker.pendingSafety;
  if (tracker.pageErrors.length > 0) {
    throw new Error(`Uncaught browser exception(s) on ${routePath}: ${tracker.pageErrors.join(' | ')}`);
  }
  if (tracker.serverErrors.length > 0) {
    throw new Error(`HTTP 5xx response(s) on ${routePath}: ${tracker.serverErrors.join(' | ')}`);
  }
}

export async function visitPortal(page, routePath, {
  expectText = null,
  forbidText = FORBIDDEN,
  allowRedirectTo = null,
  settleMs = 600,
  forbidNan = false,
} = {}) {
  const tracker = page.__portalTracker ?? attachPortalTracker(page);
  page.__portalTracker = tracker;
  tracker.pageErrors = [];
  tracker.serverErrors = [];
  tracker.pendingSafety = Promise.resolve();

  let response = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await page.goto(routePath, { waitUntil: 'load', timeout: 25_000 });
      break;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (attempt === 0 && /ERR_ABORTED/i.test(message)) {
        await page.waitForTimeout(400);
        continue;
      }
      throw err;
    }
  }
  if (settleMs > 0) await page.waitForTimeout(settleMs);

  const finalUrl = page.url();
  if (allowRedirectTo) {
    const matches = allowRedirectTo instanceof RegExp
      ? allowRedirectTo.test(finalUrl)
      : finalUrl.includes(allowRedirectTo);
    if (!matches) {
      throw new Error(`Expected ${routePath} to redirect to ${allowRedirectTo}, but landed on ${finalUrl}`);
    }
  } else {
    const status = response?.status() ?? 0;
    if (status >= 400) {
      throw new Error(`Route ${routePath} returned HTTP ${status} (final URL: ${finalUrl})`);
    }
    if (finalUrl.includes('/login')) {
      throw new Error(`Route ${routePath} unexpectedly redirected to login (${finalUrl})`);
    }
  }

  const bodyText = (await page.locator('body').innerText().catch(() => '')).trim();
  if (!bodyText && !allowRedirectTo) {
    throw new Error(`Route ${routePath} rendered an empty body`);
  }
  for (const forbidden of forbidText) {
    if (bodyText.includes(forbidden)) {
      throw new Error(`Route ${routePath} rendered forbidden error text: "${forbidden}"`);
    }
  }
  if (forbidNan && (/\bNaN\b/.test(bodyText) || /\bundefined\b/.test(bodyText))) {
    throw new Error(`Route ${routePath} rendered NaN or undefined`);
  }
  if (expectText) {
    const patterns = Array.isArray(expectText) ? expectText : [expectText];
    for (const pattern of patterns) {
      const ok = pattern instanceof RegExp
        ? pattern.test(bodyText)
        : bodyText.toLowerCase().includes(String(pattern).toLowerCase());
      if (!ok) {
        throw new Error(`Route ${routePath} missing expected content: ${pattern}`);
      }
    }
  }

  await assertNoPortalFaults(tracker, routePath);
  return { finalUrl, bodyText, response };
}

export async function assertFriscoLocationSelected(page) {
  const location = await resolveRegressionLocation();
  const switcher = page.locator('select[aria-label="Location"], select[aria-label="Select facility"], select[aria-label="Application location"]');
  const count = await switcher.count();
  if (count > 0) {
    const selected = switcher.first().locator('option:checked');
    await expect(selected, `${location.name} should stay the selected regression location`).toHaveText(location.name);
    return location;
  }
  await expect(page.locator('body')).toContainText(location.name);
  return location;
}

export async function clickCrmView(page, labelRegex) {
  const candidates = [
    page.getByRole('link', { name: labelRegex }).first(),
    page.getByRole('tab', { name: labelRegex }).first(),
    page.getByRole('button', { name: labelRegex }).first(),
  ];
  for (const locator of candidates) {
    if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
      await locator.click();
      return true;
    }
  }
  return false;
}
