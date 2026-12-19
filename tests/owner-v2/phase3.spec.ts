import { expect, test, type Page } from '@playwright/test';

import { reviewAsk } from '../../src/owner/ask';
import { createOwnerState } from '../../src/owner/fixtures';
import { TAP_TO_PAY_SHEET_BODY, tapToPayStatus } from '../../src/owner/tapToPay';
import { VOICE_UNAVAILABLE, voiceInputAvailable } from '../../src/owner/voiceInput';

const OWNER = '/?qa=owner';
const SHOTS = '/cursor/stores/bc-ea92060b-d534-55d4-8dc5-d71be64f64db/artifacts/phase3-qa';
const DEVELOPER_WORDS = ['stripe-terminal', 'EAS', 'entitlement', 'App Store', 'simulated', '@stripe'];

async function fresh(page: Page, shot = 'today') {
  await page.goto(`${OWNER}&shot=${shot}`);
  await expect(page.getByTestId('ask-bar')).toHaveAttribute('aria-label', 'fresh');
}

test.describe('unit', () => {
  test('ask commands, full class, and tap to pay stay honest', () => {
    const state = createOwnerState();
    const swap = reviewAsk('Swap Marcus for Elena at 6 PM', state);
    expect(swap.kind).toBe('confirm');
    expect(swap.confirmLabel).toBe('Confirm Swap');
    expect(swap.command).toEqual({ type: 'swap-coach', sessionId: 'adult-6pm', coachId: 'elena' });
    expect(swap.summary).toContain('Nobody is texted');
    expect(swap.summary).toContain('Elena Soto');

    const full = reviewAsk('Add Maya to 6 PM Adult Conditioning', state);
    expect(full.kind).toBe('error');
    expect(full.command).toBeNull();
    expect(full.summary).toContain('full');
    expect(full.summary).toContain('Nothing was changed');

    const add = reviewAsk('Add Carlos to 4 PM Youth Strength', state);
    expect(add.kind).toBe('confirm');
    expect(add.command).toEqual({ type: 'book-member', sessionId: 'youth-4pm', memberId: 'carlos' });

    const retry = reviewAsk("Retry Carlos's card", state);
    expect(retry.kind).toBe('confirm');
    expect(retry.command).toEqual({ type: 'retry-card', chargeId: 'fail-carlos' });
    expect(retry.summary).toContain('$297.00');

    const missing = reviewAsk('Retry Jordan card', state);
    expect(missing.kind).toBe('error');
    expect(missing.summary).toContain('Nothing was charged');

    const unknown = reviewAsk('Order pizza', state);
    expect(unknown.kind).toBe('error');
    expect(unknown.command).toBeNull();

    const empty = reviewAsk('   ', state);
    expect(empty.kind).toBe('error');

    const here = reviewAsk("Who's here", state);
    expect(here.kind).toBe('info');
    expect(here.command).toBeNull();
    expect(here.summary).toContain('Liam Henderson');
    expect(here.summary).toContain('Nothing was changed');

    const ambiguous = reviewAsk('Promote Noah', state);
    expect(ambiguous.kind).toBe('error');
    expect(ambiguous.summary).toContain('more than one');

    const promoteFull = reviewAsk('Promote Noah at 6 PM', state);
    expect(promoteFull.kind).toBe('error');
    expect(promoteFull.summary).toContain('waitlist');

    const promote = reviewAsk('Promote Noah at 4 PM', state);
    expect(promote.kind).toBe('error');
    expect(promote.command).toBeNull();
    expect(promote.summary).toContain('Nobody was added');

    const tap = tapToPayStatus();
    expect(tap.available).toBe(false);
    expect(TAP_TO_PAY_SHEET_BODY).toBe("Tap to Pay isn't available on this device. Nothing was charged. You can charge the saved card, take cash, or use Enter Card / Link.");
    for (const word of DEVELOPER_WORDS) expect(TAP_TO_PAY_SHEET_BODY).not.toContain(word);
    expect(VOICE_UNAVAILABLE).toContain('Nothing was changed');
    expect(voiceInputAvailable()).toBe(false);
  });
});

test.describe('ask bar', () => {
  test('confirmation, cancel, and confirm for a coach swap', async ({ page }) => {
    await fresh(page);
    const session = page.getByTestId('session-adult-6pm');
    await expect(session).toContainText('Marcus Rivera');
    await page.getByTestId('ask-input').fill('Swap Marcus for Elena at 6 PM');
    await page.getByTestId('ask-go').click();
    await expect(page.getByTestId('ask-sheet')).toBeVisible();
    await expect(page.getByTestId('ask-quote')).toContainText('Swap Marcus for Elena at 6 PM');
    await expect(page.getByTestId('ask-summary')).toContainText('Nobody is texted');
    await expect(page.getByTestId('ask-confirm')).toHaveText('Confirm Swap');
    await expect(session).toContainText('Marcus Rivera');

    await page.getByTestId('ask-cancel').click();
    await expect(page.getByTestId('ask-sheet')).toHaveCount(0);
    await expect(session).toContainText('Marcus Rivera');
    await expect(session).not.toContainText('Elena Soto');

    await page.getByTestId('ask-go').click();
    await page.getByTestId('ask-edit').click();
    await expect(page.getByTestId('ask-sheet')).toHaveCount(0);
    await expect(session).toContainText('Marcus Rivera');

    await page.getByTestId('ask-go').click();
    await page.getByTestId('ask-confirm').click();
    await expect(page.getByTestId('ask-sheet')).toHaveCount(0);
    await expect(session).toContainText('Elena Soto');
    await expect(session).not.toContainText('Marcus Rivera');

    const action = page.getByTestId('session-attendance-youth-4pm');
    await action.scrollIntoViewIfNeeded();
    const actionBox = await action.boundingBox();
    const askBox = await page.getByTestId('ask-bar').boundingBox();
    expect(actionBox).not.toBeNull();
    expect(askBox).not.toBeNull();
    if (actionBox && askBox) expect(actionBox.y + actionBox.height).toBeLessThanOrEqual(askBox.y + 1);
  });

  test('full class, unknown command, and voice do not change the floor', async ({ page }) => {
    await fresh(page);
    const adult = page.getByTestId('session-adult-6pm');
    const before = await adult.innerText();
    await page.getByTestId('ask-input').fill('Add Maya to 6 PM Adult Conditioning');
    await page.getByTestId('ask-go').click();
    await expect(page.getByTestId('ask-error')).toContainText('full');
    await expect(page.getByTestId('ask-confirm')).toHaveCount(0);
    await page.getByTestId('ask-dismiss').click();
    expect(await adult.innerText()).toBe(before);

    await page.getByTestId('ask-input').fill('Order pizza');
    await page.getByTestId('ask-go').click();
    await expect(page.getByTestId('ask-error')).toContainText('Nothing was changed');
    await page.getByTestId('ask-dismiss').click();

    await page.getByTestId('ask-mic').click();
    await expect(page.getByTestId('ask-error')).toContainText('Voice input');
    await expect(page.getByTestId('ask-error')).toContainText('Nothing was changed');
    await page.getByTestId('ask-dismiss').click();
    expect(await adult.innerText()).toBe(before);
  });

  test('retry confirms before the charge changes, and a failed retry stays unpaid', async ({ page }) => {
    await fresh(page, 'money');
    await page.getByTestId('pos-reports').click();
    await expect(page.getByTestId('failed-charge-fail-carlos')).toContainText('Carlos Mendez');
    await expect(page.getByTestId('failed-charge-fail-carlos')).not.toContainText('Retry sent');
    await page.getByTestId('ask-input').fill("Retry Carlos's card");
    await page.getByTestId('ask-go').click();
    await expect(page.getByTestId('ask-summary')).toContainText('$297.00');
    await expect(page.getByTestId('failed-charge-fail-carlos')).not.toContainText('Retry sent');
    await page.getByTestId('ask-cancel').click();
    await expect(page.getByTestId('failed-charge-fail-carlos')).not.toContainText('Retry sent');

    await page.evaluate(() => {
      (window as unknown as { __ownerQa?: { failNextCharge: () => void } }).__ownerQa?.failNextCharge();
    });
    await page.getByTestId('ask-go').click();
    await page.getByTestId('ask-confirm').click();
    await expect(page.getByTestId('failed-error-fail-carlos')).toContainText('declined');
    await expect(page.getByTestId('failed-charge-fail-carlos')).not.toContainText('Retry sent');

    await page.getByTestId('ask-go').click();
    await page.getByTestId('ask-confirm').click();
    await expect(page.getByTestId('failed-charge-fail-carlos')).toContainText('Retry sent');
  });

  test('check-in and add only happen after confirm', async ({ page }) => {
    await fresh(page, 'attendance');
    await expect(page.getByTestId('checkin-maya')).toBeVisible();
    await page.getByTestId('ask-input').fill('Check in Maya');
    await page.getByTestId('ask-go').click();
    await expect(page.getByTestId('ask-summary')).toContainText('Maya Chen');
    await expect(page.getByTestId('checkin-maya')).toBeVisible();
    await page.getByTestId('ask-cancel').click();
    await expect(page.getByTestId('checkin-maya')).toBeVisible();
    await page.getByTestId('ask-go').click();
    await page.getByTestId('ask-confirm').click();
    await expect(page.getByTestId('checkin-maya')).toHaveCount(0);

    await page.getByTestId('ask-input').fill('Add Carlos to 4 PM Youth Strength');
    await page.getByTestId('ask-go').click();
    await page.getByTestId('ask-cancel').click();
    await expect(page.getByTestId('roster-carlos')).toHaveCount(0);
    await page.getByTestId('ask-go').click();
    await page.getByTestId('ask-confirm').click();
    await expect(page.getByTestId('roster-carlos')).toBeVisible();
  });
});

test.describe('tap to pay', () => {
  test('take payment explains the gap and does not mark the sale paid', async ({ page }) => {
    await fresh(page, 'take-payment');
    await page.getByTestId('method-link').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('tap-to-pay-state')).toHaveText('Unavailable on this phone');
    await expect(page.getByTestId('charge-receipt')).toHaveCount(0);
    await page.getByTestId('tap-to-pay').click();
    await expect(page.getByTestId('tap-to-pay-sheet')).toBeVisible();
    await expect(page.getByTestId('tap-to-pay-sheet')).toContainText("Tap to Pay isn't available");
    await expect(page.getByTestId('tap-to-pay-honest')).toHaveText(TAP_TO_PAY_SHEET_BODY);
    const sheetText = await page.getByTestId('tap-to-pay-sheet').innerText();
    for (const word of DEVELOPER_WORDS) expect(sheetText).not.toContain(word);
    await expect(page.getByTestId('tap-to-pay-close')).toHaveText('Close');
    await page.getByTestId('tap-to-pay-close').click();
    await expect(page.getByTestId('charge-receipt')).toHaveCount(0);
    await expect(page.getByTestId('checkout-member')).toContainText('Maya Chen');

    const saved = await page.getByTestId('method-saved').boundingBox();
    const cash = await page.getByTestId('method-cash').boundingBox();
    const link = await page.getByTestId('method-link').boundingBox();
    expect(saved && cash && link).toBeTruthy();
    if (saved && cash && link) {
      expect(Math.abs(saved.height - cash.height)).toBeLessThanOrEqual(2);
      expect(Math.abs(link.height - cash.height)).toBeLessThanOrEqual(2);
    }
    await expect(page.getByTestId('method-link')).toHaveText('Enter Card / Link');
  });

  test('new member athlete label stays one line and tap does not enroll', async ({ page }) => {
    await fresh(page, 'new-member');
    await expect(page.getByTestId('signup-first-name')).toHaveValue('Jordan');
    await expect(page.getByTestId('signup-last-name')).toHaveValue('Ellis');
    const label = page.getByText('Athlete · optional', { exact: true });
    const box = await label.boundingBox();
    expect(box).not.toBeNull();
    if (box) expect(box.height).toBeLessThanOrEqual(22);
    await expect(page.getByTestId('signup-created')).toHaveCount(0);
    await page.getByTestId('tap-to-pay').click();
    await expect(page.getByTestId('tap-to-pay-honest')).toHaveText(TAP_TO_PAY_SHEET_BODY);
    await page.getByTestId('tap-to-pay-close').click();
    await expect(page.getByTestId('signup-created')).toHaveCount(0);
    await expect(page.getByTestId('signup-error')).toHaveCount(0);
  });
});

test.describe('screenshots', () => {
  const sizes = [
    ['390x844', 390, 844],
    ['820x1180', 820, 1180],
  ] as const;

  for (const [label, width, height] of sizes) {
    test(`${label} ask bar and confirmation`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await fresh(page);
      await page.screenshot({ path: `${SHOTS}/${label}-01-ask-bar.png`, fullPage: false });
      await page.getByTestId('session-attendance-youth-4pm').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/${label}-01-today-session.png`, fullPage: false });
      await page.getByTestId('today-scroll-clearance').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/${label}-01-today-bottom.png`, fullPage: false });
      await page.getByTestId('ask-input').fill('Swap Marcus for Elena at 6 PM');
      await page.getByTestId('ask-go').click();
      await expect(page.getByTestId('ask-confirm')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/${label}-03-confirm-swap.png`, fullPage: false });
      await page.getByTestId('ask-cancel').click();
      await page.getByTestId('ask-input').fill('Add Maya to 6 PM Adult Conditioning');
      await page.getByTestId('ask-go').click();
      await expect(page.getByTestId('ask-error')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/${label}-03-ask-error.png`, fullPage: false });
      await page.getByTestId('ask-dismiss').click();
      await page.getByTestId('ask-mic').click();
      await expect(page.getByTestId('ask-error')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/${label}-03-voice-unavailable.png`, fullPage: false });
    });

    test(`${label} tap to pay and payment labels`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await fresh(page, 'take-payment');
      await page.screenshot({ path: `${SHOTS}/${label}-07-take-payment.png`, fullPage: false });
      await page.getByTestId('method-link').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/${label}-07-take-payment-bottom.png`, fullPage: false });
      await page.getByTestId('tap-to-pay').scrollIntoViewIfNeeded();
      await page.getByTestId('tap-to-pay').click();
      await expect(page.getByTestId('tap-to-pay-honest')).toHaveText(TAP_TO_PAY_SHEET_BODY);
      await page.screenshot({ path: `${SHOTS}/${label}-07-tap-to-pay.png`, fullPage: false });
      await page.getByTestId('tap-to-pay-close').click();

      await page.goto(`${OWNER}&shot=new-member`);
      await expect(page.getByTestId('signup-first-name')).toHaveValue('Jordan');
    await expect(page.getByTestId('signup-last-name')).toHaveValue('Ellis');
      await page.screenshot({ path: `${SHOTS}/${label}-09-new-member.png`, fullPage: false });
      await page.getByTestId('signup-foot').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/${label}-09-new-member-bottom.png`, fullPage: false });
    });
  }
});
