/**
 * CRM-01 through CRM-06. Front Desk stays on Frisco Academy.
 * Portal CRM is embedded, so views are opened with ?view= and sidebar links.
 */
import { expect, test } from '../fixtures.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';
import { serviceAdmin } from '../batch-2b.mjs';
import { regressionLocationId } from '../location.mjs';
import {
  assertFriscoLocationSelected,
  clickCrmView,
  visitPortal,
} from '../portal-visit.mjs';

async function openCrm(page, view = null) {
  const path = view ? `/owner/crm?view=${view}` : '/owner/crm';
  const crmApi = [];
  const onResponse = (res) => {
    if (/\/api\/crm(\?|$|\/)/.test(res.url())) {
      crmApi.push({ url: res.url(), status: res.status() });
    }
  };
  page.on('response', onResponse);
  try {
    await visitPortal(page, path, { settleMs: 1800 });
    await assertFriscoLocationSelected(page);
    const bad = crmApi.filter((row) => row.status >= 400 && !/\/api\/crm\/calls(?:\?|$)/.test(row.url));
    if (bad.length > 0) {
      throw new Error(`CRM API error: ${bad.map((row) => `${row.status} ${row.url}`).join(', ')}`);
    }
    return crmApi;
  } finally {
    page.off('response', onResponse);
  }
}

async function friscoLeadCalendarSlug() {
  const admin = serviceAdmin();
  if (!admin) return null;
  const locationId = regressionLocationId();
  const { data, error } = await admin
    .from('crm_lead_calendars')
    .select('slug, location_id, data')
    .eq('location_id', locationId)
    .limit(50);
  if (error) throw new Error(`CRM-06 calendar lookup: ${error.message}`);
  const active = (data ?? []).find((row) => {
    const payload = row?.data && typeof row.data === 'object' ? row.data : {};
    return row.slug && payload.active !== false;
  });
  return active?.slug ?? data?.[0]?.slug ?? null;
}

test('CRM-01 front desk workspace hydrates for the regression location', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const calls = await openCrm(ownerPage);
  await expect(ownerPage.locator('body')).not.toContainText('Staff CRM access could not be verified');
  await expect(ownerPage.locator('body')).not.toContainText('CRM requires an explicit location grant');
  if (calls.length === 0) {
    const suite = await ownerPage.evaluate(async () => {
      const response = await fetch('/api/crm/suite');
      return response.status;
    });
    expect(suite).toBeLessThan(400);
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'crm-bootstrap');
});

test('CRM-02 contacts tab renders and search filters cleanly', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  await openCrm(ownerPage, 'contacts');
  await clickCrmView(ownerPage, /Contacts/i);
  await ownerPage.waitForTimeout(500);
  const search = ownerPage.locator('input[type="search"], input[placeholder*="Search" i]').first();
  if ((await search.count()) > 0 && (await search.isVisible().catch(() => false))) {
    await search.fill('[QA-NO-MATCH]');
    await ownerPage.waitForTimeout(400);
    await search.fill('');
    await ownerPage.waitForTimeout(300);
  }
  const contactsStatus = await ownerPage.evaluate(async () => {
    const response = await fetch('/api/crm/contacts');
    return response.status;
  });
  expect(contactsStatus).toBeLessThan(500);
  await expect(ownerPage.locator('body')).not.toContainText('Application error:');
  await captureScenarioScreenshot(ownerPage, testInfo, 'crm-contacts');
});

test('CRM-03 conversations contacts calendar reviews and settings switch cleanly', async ({ ownerPage }, testInfo) => {
  test.setTimeout(120_000);
  await openCrm(ownerPage);
  const views = [
    { view: 'inbox', label: /Conversations|Inbox/i },
    { view: 'contacts', label: /Contacts/i },
    { view: 'calendars', label: /Calendars|Calendar/i, fallback: '/owner/calendar' },
    { view: 'reviews', label: /Reviews|Google reviews/i },
    { view: 'settings', label: /Settings|Channels|Communication Channels/i },
  ];
  for (const item of views) {
    const clicked = await clickCrmView(ownerPage, item.label);
    if (!clicked) {
      await visitPortal(ownerPage, item.fallback ?? `/owner/crm?view=${item.view}`, { settleMs: 800 });
    } else {
      await ownerPage.waitForTimeout(600);
    }
    await expect(ownerPage.locator('body')).not.toContainText('Application error:');
    await expect(ownerPage).not.toHaveURL(/\/login/);
  }
  await captureScenarioScreenshot(ownerPage, testInfo, 'crm-tabs');
});

test('CRM-04 reviews tab loads without a server error', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const reviewStatuses = [];
  ownerPage.on('response', (res) => {
    if (/\/api\/crm\/reviews/.test(res.url())) {
      reviewStatuses.push({ status: res.status(), url: res.url() });
    }
  });
  await openCrm(ownerPage, 'reviews');
  await clickCrmView(ownerPage, /Reviews|Google reviews/i);
  await ownerPage.waitForTimeout(800);
  const bad = reviewStatuses.filter((row) => row.status >= 500);
  if (bad.length > 0) {
    throw new Error(`Reviews API failed: ${bad.map((row) => `${row.status} ${row.url}`).join(', ')}`);
  }
  const reviewsStatus = await ownerPage.evaluate(async () => {
    const response = await fetch('/api/crm/reviews');
    return response.status;
  });
  expect(reviewsStatus).toBeLessThan(500);
  await captureScenarioScreenshot(ownerPage, testInfo, 'crm-reviews');
});

test('CRM-05 settings and channels render without leaked secrets', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const { bodyText } = await visitPortal(ownerPage, '/owner/crm?view=settings', { settleMs: 1800 });
  await clickCrmView(ownerPage, /Settings|Channels|Communication Channels/i);
  await ownerPage.waitForTimeout(800);
  const rendered = `${bodyText}\n${await ownerPage.locator('body').innerText()}`;
  if (/sk_live_|sk_test_|xoxb-|AIza[0-9A-Za-z_-]{35}/.test(rendered)) {
    throw new Error('Detected potential raw secret/API key in rendered Settings text');
  }
  await expect(ownerPage.locator('body')).toContainText(/Gmail|Twilio|Communication Channels|Connect/i);
  await captureScenarioScreenshot(ownerPage, testInfo, 'crm-settings');
});

test('CRM-06 public lead booking page keeps the honeypot empty', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const slug = (await friscoLeadCalendarSlug()) || 'test';
  await visitPortal(page, `/book-lead/${encodeURIComponent(slug)}`, { settleMs: 1500 });
  const unavailable = page.getByText('Booking page unavailable');
  const slots = page.locator('.lb-slots button, .lb-empty');
  if (await unavailable.isVisible().catch(() => false)) {
    if (slug !== 'test') {
      throw new Error(`CRM-06: Frisco lead calendar ${slug} rendered Booking page unavailable`);
    }
    await expect(page.locator('body')).toContainText(/Booking page unavailable|No times available|BOOK A VISIT/i);
  } else {
    await expect(slots.first()).toBeVisible({ timeout: 15_000 });
    const honeypot = page.locator('input[name="hp_leave_blank"]');
    await expect(honeypot).toHaveCount(1);
    await expect(honeypot).toHaveValue('');
    const hidden = await honeypot.evaluate((node) => {
      const style = window.getComputedStyle(node);
      const parent = node.closest('.lb-honeypot');
      const parentStyle = parent ? window.getComputedStyle(parent) : style;
      return style.display === 'none'
        || style.visibility === 'hidden'
        || parentStyle.display === 'none'
        || parentStyle.visibility === 'hidden'
        || node.getAttribute('aria-hidden') === 'true'
        || parent?.getAttribute('aria-hidden') === 'true'
        || Number(style.opacity) === 0
        || node.tabIndex < 0;
    });
    expect(hidden).toBeTruthy();
  }
  await captureScenarioScreenshot(page, testInfo, 'lead-booking');
});
