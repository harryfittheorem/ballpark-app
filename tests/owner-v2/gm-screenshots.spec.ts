import { expect, test } from '@playwright/test';

const OWNER = '/?qa=owner';
const SHOTS = '/opt/cursor/artifacts/gm-people';

test.describe('GM requested flows', () => {
  test('capture People, profile, Ask, voice, lead, Sell, replies, and recap', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto(`${OWNER}&shot=people`);
    await expect(page.getByTestId('people-idle')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/01-people-before-search.png`, fullPage: false });

    await page.getByTestId('people-search').fill('Chen');
    await expect(page.getByTestId('person-maya')).toBeVisible();
    await expect(page.getByTestId('person-leo')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/02-people-search-results.png`, fullPage: false });

    await page.getByTestId('person-maya').click();
    await expect(page.getByTestId('profile-timeline')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/03-customer-profile.png`, fullPage: false });

    await page.getByTestId('action-call').click();
    await page.getByTestId('call-start').click();
    await page.getByTestId('call-done').click();
    await expect(page.getByTestId('call-recap')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/04-call-recap.png`, fullPage: false });
    await page.getByTestId('call-close').click();
    await expect(page.getByTestId('profile-timeline')).toContainText('Call recap');
    await page.screenshot({ path: `${SHOTS}/05-profile-call-timeline.png`, fullPage: false });

    await page.getByTestId('action-sell').click();
    await expect(page.getByTestId('take-payment-screen')).toBeVisible();
    await expect(page.getByTestId('checkout-member')).toContainText('Maya Chen');
    await page.screenshot({ path: `${SHOTS}/06-sell-take-payment.png`, fullPage: false });

    await page.goto(`${OWNER}&shot=people`);
    await page.getByTestId('people-add').click();
    await page.getByTestId('lead-name').fill('Pat Lee');
    await page.getByTestId('lead-phone').fill('5125550199');
    await page.getByTestId('lead-save').click();
    await page.getByTestId('people-search').fill('Pat Lee');
    await expect(page.getByText('Pat Lee', { exact: true })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/07-saved-lead.png`, fullPage: false });

    await page.goto(`${OWNER}&shot=today`);
    await expect(page.getByTestId('ask-bar')).toBeVisible();
    await page.getByTestId('ask-input').fill('Who is Maya Chen and how many credits are left?');
    await page.getByTestId('ask-go').click();
    await expect(page.getByTestId('ask-summary')).toContainText('Maya Chen');
    await page.screenshot({ path: `${SHOTS}/08-ask-open-question.png`, fullPage: false });
    await page.getByTestId('ask-dismiss').click();

    await page.getByTestId('ask-mic').click();
    await expect(page.getByTestId('ask-voice-state')).toContainText('Listening');
    await page.screenshot({ path: `${SHOTS}/09-voice-input.png`, fullPage: false });
    await page.getByTestId('ask-dismiss').click();

    await page.goto(`${OWNER}&shot=messages`);
    await page.getByTestId('lead-open').click();
    await page.getByTestId('suggest-reply').click();
    await expect(page.getByTestId('message-input')).not.toHaveValue('');
    await page.screenshot({ path: `${SHOTS}/10-suggested-reply.png`, fullPage: false });

    await page.goto(`${OWNER}&shot=today`);
    await expect(page.getByTestId('today-screen')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/11-today-waitlist-home.png`, fullPage: false });
  });
});
