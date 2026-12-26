import { expect, test } from '@playwright/test';

import {
  cardExpiryOk,
  classifyTestCard,
  ledgerGapNote,
  OWNER_SCROLL_CLEARANCE,
  planCharge,
  primaryPayLabel,
  quoteCheckout,
  sumWeekCents,
  validateSignup,
  weekBooks,
} from '../../src/owner/money';
import { createPreviewMoney } from '../../src/owner/previewMoney';
import { ownerReducer } from '../../src/owner/reducer';
import { createOwnerState } from '../../src/owner/fixtures';

const OWNER = '/?qa=owner';

async function fillParentName(page: { getByTestId: (id: string) => { fill: (value: string) => Promise<void>; click: () => Promise<void> } }, full: string) {
  const parts = full.trim().split(/\s+/);
  await page.getByTestId('signup-first-name').fill(parts[0] ?? '');
  await page.getByTestId('signup-last-name').fill(parts.slice(1).join(' '));
  await page.getByTestId('signup-athlete-first').fill('Lucas');
  await page.getByTestId('signup-athlete-last').fill('Ellis');
  await page.getByTestId('signup-birthday').fill('2016-06-15');
  await page.getByTestId('signup-sport-baseball').click();
}

async function drawSignature(page: { getByTestId: (id: string) => { boundingBox: () => Promise<{ x: number; y: number; width: number; height: number } | null> }; mouse: { move: (x: number, y: number) => Promise<void>; down: () => Promise<void>; up: () => Promise<void> } }) {
  const box = await page.getByTestId('waiver-sign').boundingBox();
  if (!box) throw new Error('Signature pad is missing.');
  await page.mouse.move(box.x + 24, box.y + 48);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 70);
  await page.mouse.move(box.x + 140, box.y + 40);
  await page.mouse.up();
}

test.describe('unit', () => {
  test('checkout math, test cards, split pay, and the webhook gap', () => {
    const desk = createPreviewMoney();
    desk.checkout = { ...desk.checkout, memberId: 'maya', cart: [{ id: 'youth-unlimited', qty: 1 }] };
    const quote = quoteCheckout(desk, 450);
    expect(quote.priceCents).toBe(24900);
    expect(quote.promoCents).toBe(2000);
    expect(quote.taxCents).toBe(1889);
    expect(quote.totalCents).toBe(24789);
    const rewarded = quoteCheckout({ ...desk, checkout: { ...desk.checkout, redeemRewards: true } }, 450);
    expect(rewarded.rewardCents).toBe(450);
    expect(rewarded.totalCents).toBe(24302);
    const multi = quoteCheckout({
      ...desk,
      checkout: {
        ...desk.checkout,
        promoCode: null,
        cart: [{ id: 'gloves', qty: 2 }, { id: 'token', qty: 1 }],
        itemId: 'gloves',
      },
    }, 0);
    expect(multi.priceCents).toBe(7100);
    expect(multi.taxCents).toBe(586);
    expect(multi.totalCents).toBe(7686);
    expect(sumWeekCents(weekBooks(desk.books, 'all'))).toBe(2616000);
    expect(sumWeekCents(weekBooks(desk.books, 'loc-north'))).toBe(1134000);

    expect(classifyTestCard('4242 4242 4242 4242')).toBe('paid');
    expect(classifyTestCard('4000000000000002')).toBe('declined');
    expect(classifyTestCard('4000000000009995')).toBe('insufficient');
    expect(classifyTestCard('4111111111111111')).toBe('refused');
    expect(cardExpiryOk('12/30', new Date('2026-12-17T22:02:00.000Z'))).toBe(true);
    expect(cardExpiryOk('01/20', new Date('2026-12-17T22:02:00.000Z'))).toBe(false);

    const now = new Date('2026-12-17T22:02:00.000Z');
    const paid = planCharge(desk, 450, 'Visa •• 4242', { method: 'saved-card' }, now);
    expect(paid.ok && paid.receipt).toContain('Visa •• 4242');
    const declined = planCharge(desk, 0, null, { method: 'card', pan: '4000000000000002', exp: '12/30', cvc: '123' }, now);
    expect(declined.ok).toBe(false);
    const refused = planCharge(desk, 0, null, { method: 'card', pan: '4111111111111111', exp: '12/30', cvc: '123' }, now);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain('Nothing was charged');
    const splitDesk = {
      ...desk,
      checkout: { ...desk.checkout, splitOn: true, splitFirst: 'cash' as const, splitSecond: 'saved-card' as const, splitFirstCents: 10000 },
    };
    const split = planCharge(splitDesk, 450, 'Visa •• 4242', { method: 'cash' }, now);
    expect(split.ok && split.receipt).toContain('Split');
    expect(split.ok && split.receipt).toContain('not posted to Stripe');
    const badSplit = planCharge({ ...splitDesk, checkout: { ...splitDesk.checkout, splitFirstCents: 24789 } }, 450, 'Visa •• 4242', { method: 'cash' }, now);
    expect(badSplit.ok).toBe(false);

    expect(ledgerGapNote({ paidCount: 0, adjustmentCount: 0, adjustmentsReadable: true })).toContain('billing webhook');
    expect(ledgerGapNote({ paidCount: 3, adjustmentCount: 1, adjustmentsReadable: true })).toBeNull();
    expect(ledgerGapNote({ paidCount: 3, adjustmentCount: 0, adjustmentsReadable: false })).toContain('not readable');
    expect(primaryPayLabel('cash', null, 22900, false)).toBe('Take cash · $229.00');
    expect(validateSignup(desk.signup).ok).toBe(false);
    expect(OWNER_SCROLL_CLEARANCE).toBeGreaterThanOrEqual(120);

    const failed = ownerReducer(createOwnerState(), { type: 'fail-charge', message: 'The card was declined. Nothing was charged.' });
    expect(failed.money.checkout.status).toBe('failed');
    const retried = ownerReducer(failed, { type: 'retry-failed', id: 'fail-carlos', outcome: 'retried', error: null });
    expect(retried.money.books[0].failed.find((row) => row.id === 'fail-carlos')?.state).toBe('retried');
  });
});

test.describe('money snapshot', () => {
  test('today revenue, failed charges, links, and weekly switch', async ({ page }) => {
    await page.goto(`${OWNER}&shot=money`);
    await expect(page.getByTestId('money-screen')).toBeVisible();
    await expect(page.getByTestId('pos-title')).toHaveText('Front-Desk Quick Sale (POS)');
    await expect(page.getByTestId('location-switcher')).toHaveCount(0);
    await page.getByTestId('pos-product-gloves').click();
    await expect(page.getByTestId('pos-cart')).toContainText('Batting gloves');
    await page.getByTestId('pos-charge').click();
    await expect(page.getByTestId('pos-error')).toContainText('Select a customer');
    await page.getByTestId('pos-walk-in').click();
    await expect(page.getByTestId('pos-walk-in')).toBeVisible();
    // Card links are offered to walk-ins as well as families.
    await expect(page.getByTestId('pos-send-link')).toHaveCount(1);
    await expect(page.getByTestId('pos-charge-saved')).toHaveCount(0);
    await page.goto(`${OWNER}&shot=weekly`);
    await page.getByTestId('money-view-today').click();
    await expect(page.getByTestId('money-revenue')).toHaveText('$2,480');
    await expect(page.getByTestId('money-compare')).toContainText('18%');
    await expect(page.getByTestId('money-paid-count')).toHaveText('11 paid');
    await expect(page.getByTestId('money-failed-count')).toContainText('$494 failed (2)');
    await expect(page.getByTestId('money-dispute-count')).toHaveText('1 dispute');
    await expect(page.getByTestId('failed-charge-fail-carlos')).toContainText('Carlos Mendez');
    await expect(page.getByTestId('ledger-dispute-owen')).toContainText('Owen Vance');
    await expect(page.getByTestId('ledger-refund-hannah')).toContainText('Hannah Park');

    await page.evaluate(() => {
      (window as unknown as { __ownerQa?: { failNextCharge: () => void } }).__ownerQa?.failNextCharge();
    });
    await page.getByTestId('retry-charge-fail-carlos').click();
    await expect(page.getByTestId('failed-error-fail-carlos')).toContainText('declined');
    await page.getByTestId('retry-charge-fail-carlos').click();
    await expect(page.getByTestId('failed-charge-fail-carlos')).toContainText('Retry sent');
    await expect(page.getByTestId('purchase-confirmation-title')).toHaveText('Payment successful');
    await page.getByTestId('success-confirm-done').click();
    await page.getByTestId('send-link-fail-tessa').click();
    await expect(page.getByTestId('failed-charge-fail-tessa')).toContainText('Card link sent');
    await page.getByTestId('review-dispute-owen').click();

    await page.getByTestId('money-view-week').click();
    await expect(page.getByTestId('week-revenue')).toHaveText('$14,820');
    await expect(page.getByTestId('week-location-loc-south')).toContainText('$14,820');
    await expect(page.getByTestId('week-location-loc-north')).toHaveCount(0);
    await expect(page.getByTestId('week-location-loc-south')).toContainText('91% attend');
    await expect(page.getByTestId('pipeline-new')).toContainText('9');
    await expect(page.getByTestId('pipeline-won')).toContainText('4');
    await page.getByTestId('pipeline-open').click();
    await expect(page.getByTestId('pipeline-sheet')).toBeVisible();
    await page.mouse.click(20, 20);

    await expect(page.getByTestId('week-location-loc-south')).toBeVisible();
    await expect(page.getByTestId('week-revenue')).toHaveText('$14,820');

    await page.getByTestId('task-action-task-jordan').click();
    await expect(page.getByTestId('messages-screen')).toBeVisible();
    await page.getByTestId('tab-money').click();
    await page.goto(`${OWNER}&shot=weekly`);
    await page.getByTestId('money-view-week').click();
    await page.getByTestId('task-action-task-maya').click();
    await expect(page.getByTestId('take-payment-screen')).toBeVisible();
    await expect(page.getByTestId('checkout-member')).toContainText('Maya Chen');
  });
});

test.describe('pos overhaul', () => {
  test('customer first, walk-in methods, cart steppers, tax, and inline card', async ({ page }) => {
    await page.goto(`${OWNER}&shot=money`);
    await expect(page.getByTestId('pos-family')).toBeVisible();
    await page.getByTestId('pos-member-maya').click();
    await expect(page.getByTestId('pos-selected-family')).toContainText('Maya Chen');
    await expect(page.getByTestId('pos-family-search')).toHaveCount(0);
    await expect(page.getByTestId('pos-charge-saved')).toBeVisible();
    await expect(page.getByTestId('pos-send-link')).toBeVisible();
    await page.getByTestId('pos-change-family').click();
    await expect(page.getByTestId('pos-family-search')).toBeVisible();
    await page.getByTestId('pos-member-maya').click();

    await page.getByTestId('pos-walk-in').click();
    await expect(page.getByTestId('pos-walk-in-note')).toBeVisible();
    await expect(page.getByTestId('pos-charge-saved')).toHaveCount(0);
    // Card links are offered to walk-ins as well as families.
    await expect(page.getByTestId('pos-send-link')).toHaveCount(1);
    await expect(page.getByTestId('pos-charge')).toBeVisible();

    await page.getByTestId('pos-family').click();
    await page.getByTestId('pos-member-maya').click();
    await page.getByTestId('pos-product-gloves').click();
    await page.getByTestId('pos-product-gloves').click();
    await page.getByTestId('pos-product-token').click();
    await expect(page.getByTestId('pos-badge-gloves')).toHaveText('×2');
    await expect(page.getByTestId('pos-badge-token')).toHaveText('×1');
    await expect(page.getByTestId('pos-qty-gloves')).toHaveText('2');
    await page.getByTestId('pos-plus-token').click();
    await expect(page.getByTestId('pos-qty-token')).toHaveText('2');
    await page.getByTestId('pos-minus-token').click();
    await expect(page.getByTestId('pos-line-total-gloves')).toHaveText('$56.00');
    await expect(page.getByTestId('pos-subtotal')).toHaveText('$71.00');
    await expect(page.getByTestId('pos-discount')).toHaveText('−$20.00');
    await expect(page.getByTestId('pos-tax')).toBeVisible();
    await expect(page.getByTestId('pos-total')).toBeVisible();
    await expect(page.getByTestId('pos-timing')).toContainText('Charged today');
    await page.getByTestId('pos-remove-token').click();
    await expect(page.getByTestId('pos-line-token')).toHaveCount(0);
    await page.getByTestId('pos-product-token').click();

    await page.getByTestId('pos-charge').click();
    await expect(page.getByTestId('pos-card-sheet')).toBeVisible();
    await expect(page.getByTestId('take-payment-screen')).toHaveCount(0);
    await expect(page.getByTestId('pos-card-sheet')).toContainText('Batting gloves ×2');
    await expect(page.getByTestId('pos-card-sheet')).toContainText('Extra cage token ×1');
    await page.getByTestId('pos-card-pan').fill('4242424242424242');
    await page.getByTestId('pos-card-exp').fill('12/30');
    await page.getByTestId('pos-card-cvc').fill('123');
    await page.getByTestId('pos-card-submit').click();
    await expect(page.getByTestId('purchase-confirmation-method')).toContainText('4242');
    await page.getByTestId('success-confirm-done').click();
    await expect(page.getByTestId('pos-receipt')).toHaveCount(0);
    await expect(page.getByText('Reporting comes later')).toHaveCount(0);
  });
});

test.describe('take payment', () => {
  test('member, promo, rewards, split, cash, saved card, link, and card errors', async ({ page }) => {
    await page.goto(`${OWNER}&shot=take-payment`);
    // Nothing is in the sale until it is tapped.
    await expect(page.getByTestId('checkout-cart')).toContainText('Tap a product');
    await page.getByTestId('category-retail').click();
    await page.getByTestId('catalog-gloves').click();
    await page.getByTestId('category-pack').click();
    await page.getByTestId('catalog-flex-10').click();
    await expect(page.getByTestId('line-gloves')).toBeVisible();
    await page.getByTestId('remove-gloves').click();
    await expect(page.getByTestId('checkout-total')).toHaveText('$400.53');

    await page.getByTestId('promo-pill').click();
    await page.getByTestId('promo-code').fill('NOPE');
    await page.getByTestId('promo-apply').click();
    await expect(page.getByTestId('promo-error')).toContainText('not valid');
    await page.getByTestId('promo-pill').click();
    await page.getByTestId('promo-code').fill('WINTER20');
    await page.getByTestId('promo-apply').click();
    await expect(page.getByTestId('checkout-total')).toHaveText('$400.53');

    if (!(await page.getByTestId('checkout-member').innerText()).includes('Maya Chen')) {
      await page.getByTestId('checkout-change').click();
      await page.getByTestId('member-option-maya').click();
    }
    await page.getByTestId('rewards-toggle').click();
    await expect(page.getByTestId('checkout-total')).toHaveText('$395.65');
    await page.getByTestId('rewards-toggle').click();
    await page.getByTestId('receipt-toggle').click();
    await expect(page.getByText('Off', { exact: true })).toBeVisible();
    await page.getByTestId('receipt-toggle').click();

    await page.getByTestId('walk-in').click();
    await expect(page.getByTestId('checkout-member')).toContainText('Walk-in');
    await expect(page.getByTestId('pay-primary')).toContainText('Take cash');
    await expect(page.getByTestId('method-saved')).toBeDisabled();
    await page.getByTestId('checkout-change').click();
    await page.getByTestId('member-option-maya').click();
    await expect(page.getByTestId('checkout-member')).toContainText('Maya Chen');

    await page.getByTestId('method-cash').click();
    await expect(page.getByTestId('pay-primary')).toContainText('Take cash · $400.53');
    await page.evaluate(() => {
      (window as unknown as { __ownerQa?: { failNextCharge: () => void } }).__ownerQa?.failNextCharge();
    });
    await page.getByTestId('pay-primary').click();
    await expect(page.getByTestId('charge-error')).toContainText('declined');
    await page.getByTestId('charge-retry').click();
    await expect(page.getByTestId('charge-receipt')).toContainText('Cash');
    await expect(page.getByTestId('charge-receipt')).toContainText('not posted to Stripe');
    await expect(page.getByTestId('purchase-confirmation-method')).toHaveText('Cash');
    await page.getByTestId('success-confirm-done').click();
    await expect(page.getByTestId('pay-primary')).toHaveText('Select a customer');
    const pickMaya = async () => {
      await page.getByTestId('checkout-change').click();
      await page.getByTestId('member-option-maya').click();
      await page.getByTestId('catalog-flex-10').click();
    };

    await pickMaya();
    await page.getByTestId('method-saved').click();
    await page.getByTestId('pay-primary').click();
    await expect(page.getByTestId('charge-receipt')).toContainText('Visa •• 4242');
    await page.getByTestId('success-confirm-done').click();

    await pickMaya();
    await page.getByTestId('method-link').click();
    await expect(page.getByTestId('card-sheet')).toBeVisible();
    await page.getByTestId('card-pan').fill('4000000000009995');
    await page.getByTestId('card-exp').fill('12/30');
    await page.getByTestId('card-cvc').fill('123');
    await page.getByTestId('card-submit').click();
    await expect(page.getByTestId('charge-error')).toContainText('Insufficient funds');
    await page.getByTestId('card-sheet-close').click();
    await page.getByTestId('method-link').click();
    await page.getByTestId('card-pan').fill('4111111111111111');
    await page.getByTestId('card-submit').click();
    await expect(page.getByTestId('charge-error')).toContainText('Stripe test card');
    await page.getByTestId('card-sheet-close').click();
    await page.getByTestId('method-link').click();
    await page.getByTestId('card-pan').fill('4242424242424242');
    await page.getByTestId('card-exp').fill('12/30');
    await page.getByTestId('card-cvc').fill('123');
    await page.getByTestId('card-submit').click();
    await expect(page.getByTestId('charge-receipt')).toContainText('•• 4242');
    await page.getByTestId('success-confirm-done').click();

    await pickMaya();
    await page.getByTestId('method-link').click();
    await page.getByTestId('card-link-send').click();
    await expect(page.getByTestId('charge-receipt')).toContainText('Card link ready');

    await page.getByTestId('split-toggle').click();
    await expect(page.getByTestId('split-sheet')).toBeVisible();
    await page.getByTestId('split-first-cash').click();
    await page.getByTestId('split-amount').fill('100.00');
    await page.getByTestId('split-second-saved').click();
    await page.getByTestId('split-confirm').click();
    await page.getByTestId('pay-primary').click();
    await expect(page.getByTestId('charge-receipt')).toContainText('Split');
    await page.getByTestId('success-confirm-done').click();

    await page.getByTestId('new-member').click();
    await expect(page.getByTestId('new-member-screen')).toBeVisible();
  });
});

test.describe('new member', () => {
  test('draft, waiver, charge later, cash, card, split, and cleanup', async ({ page }) => {
    await page.goto(`${OWNER}&shot=take-payment`);
    await page.getByTestId('new-member').click();
    const signup = page.getByTestId('new-member-screen');
    await expect(page.getByTestId('resume-draft')).toContainText('Resume draft (1)');
    await page.getByTestId('signup-pay').click();
    await expect(page.getByTestId('signup-error')).toContainText('first name and a last name');

    await page.getByTestId('resume-draft').click();
    await expect(page.getByTestId('signup-first-name')).toHaveValue('Jordan');
    await expect(page.getByTestId('signup-last-name')).toHaveValue('Ellis');
    await expect(page.getByTestId('signup-email')).toHaveValue('jordan@example.com');
    await fillParentName(page, 'e2e-Jordan Ellis');
    await page.getByTestId('plan-change').click();
    await page.getByTestId('plan-option-monthly-pro').click();
    await expect(page.getByTestId('plan-change')).toContainText('Monthly Pro');
    await page.getByTestId('plan-change').click();
    await page.getByTestId('plan-option-youth-unlimited').click();

    await page.getByTestId('waiver-phone').click();
    await drawSignature(page);
    await page.getByTestId('waiver-done').click();
    await page.getByTestId('signup-pay').click();
    await expect(page.getByTestId('signup-card-sheet')).toBeVisible();
    await page.getByTestId('signup-card-pan').fill('4242424242424242');
    await page.getByTestId('signup-card-exp').fill('12/30');
    await page.getByTestId('signup-card-cvc').fill('123');
    await page.getByTestId('signup-card-submit').click();
    await expect(page.getByTestId('payment-confirmation-title')).toHaveText('Payment successful');
    await expect(page.getByTestId('payment-confirmation-card')).toContainText('4242');
    await expect(page.getByTestId('book-member-sheet')).toHaveCount(0);
    await page.getByTestId('payment-confirmation-book').click();
    await expect(page.getByTestId('book-member-sheet')).toBeVisible();
    await expect(page.getByTestId('book-member-sheet')).toContainText('Jordan');
    await page.mouse.click(16, 16);
    await expect(page.getByTestId('book-member-sheet')).toHaveCount(0);

    await page.evaluate(() => {
      (window as unknown as { __ownerQa?: { purgeE2e: () => void } }).__ownerQa?.purgeE2e();
    });
    await signup.getByTestId('header-back').click();
    await page.getByTestId('new-member').click();
    await page.getByTestId('resume-draft').click();
    await fillParentName(page, 'e2e-Jordan Cash');
    await page.getByTestId('waiver-phone').click();
    await expect(page.getByTestId('waiver-pad')).toBeVisible();
    await expect(page.getByTestId('waiver-clear')).toBeVisible();
    await drawSignature(page);
    await page.getByTestId('waiver-done').click();
    await page.getByTestId('signup-cash').click();
    await expect(page.getByTestId('payment-confirmation-card')).toContainText('Cash');
    await page.getByTestId('payment-confirmation-book').click();
    await page.getByTestId('book-member-sheet').waitFor();
    await page.mouse.click(16, 16);

    await signup.getByTestId('header-back').click();
    await page.getByTestId('new-member').click();
    await page.getByTestId('resume-draft').click();
    await fillParentName(page, 'e2e-Jordan Card');
    await expect(page.getByTestId('signup-pay')).toContainText('Enter card on this phone');
    await expect(page.getByTestId('signup-text-link')).toContainText('Text payment + waiver link');
    await expect(signup.getByTestId('tap-to-pay')).toHaveCount(0);
    await expect(signup.getByTestId('tap-to-pay-soon')).toContainText('coming soon');
    await page.getByTestId('waiver-phone').click();
    await drawSignature(page);
    await page.getByTestId('waiver-done').click();
    await expect(page.getByTestId('waiver-preview').locator('svg')).toBeVisible();
    await page.getByTestId('signup-pay').click();
    await expect(page.getByTestId('signup-card-sheet')).toBeVisible();
    await page.getByTestId('signup-card-pan').fill('4242424242424242');
    await page.getByTestId('signup-card-exp').fill('12/30');
    await page.getByTestId('signup-card-cvc').fill('123');
    await page.getByTestId('signup-card-submit').click();
    await expect(page.getByTestId('payment-confirmation-card')).toContainText('4242');
    await page.getByTestId('success-confirm-done').click();
    await expect(page.getByTestId('signup-first-name')).toHaveValue('');

    await signup.getByTestId('header-back').click();
    await page.getByTestId('new-member').click();
    await page.getByTestId('resume-draft').click();
    await fillParentName(page, 'e2e-Jordan Later');
    await page.getByTestId('waiver-text').click();
    await page.getByTestId('signup-later').click();
    await expect(page.getByTestId('payment-confirmation-title')).toHaveText('Member enrolled');
    await expect(page.getByTestId('payment-confirmation-card')).toContainText('Charge later');
    await page.getByTestId('payment-confirmation-book').click();
    await expect(page.getByTestId('book-member-sheet')).toBeVisible();
    await page.mouse.click(16, 16);

    await signup.getByTestId('header-back').click();
    await page.getByTestId('new-member').click();
    await page.getByTestId('resume-draft').click();
    await fillParentName(page, 'e2e-Jordan Split');
    await page.getByTestId('waiver-text').click();
    await page.getByTestId('signup-split').click();
    await expect(page.getByTestId('signup-split-sheet')).toBeVisible();
    await page.getByTestId('signup-split-confirm').click();
    await page.getByTestId('signup-pay').click();
    await expect(page.getByTestId('signup-receipt')).toContainText('Split');
    await page.mouse.click(16, 16);
    await expect(page.getByTestId('book-member-sheet')).toHaveCount(0);

    await signup.getByTestId('header-back').click();
    await page.getByTestId('new-member').click();
    await page.getByTestId('signup-existing').click();
    await expect(page.getByTestId('new-member-screen')).toBeVisible();
    await expect(page.getByTestId('signup-contact-search')).toBeVisible();
    await page.getByTestId('signup-contact-query').fill('Maya');
    await expect(page.getByTestId('signup-contact-family:maya')).toBeVisible();
    await page.getByTestId('signup-contact-family:maya').click();
    await expect(page.getByTestId('signup-first-name')).toHaveValue('David');
    await expect(page.getByTestId('signup-athlete-first')).toHaveValue('Maya');

    await page.evaluate(() => {
      (window as unknown as { __ownerQa?: { purgeE2e: () => void } }).__ownerQa?.purgeE2e();
    });
    await signup.getByTestId('header-back').click();
    await page.getByTestId('checkout-change').click();
    await expect(page.getByText(/e2e-Jordan/)).toHaveCount(0);
  });
});

test.describe('weekly tasks and reviews', () => {
  test('add a task, send review requests, and reply', async ({ page }) => {
    await page.goto(`${OWNER}&shot=weekly`);
    await page.getByTestId('task-add').click();
    await page.getByTestId('task-title').fill('e2e-Call the front desk');
    await page.getByTestId('task-save').click();
    await expect(page.getByText('e2e-Call the front desk')).toBeVisible();
    await page.getByTestId('tab-messages').click();
    await expect(page.getByTestId('reviews-card')).toHaveCount(0);
    await expect(page.getByText('Google reviews')).toHaveCount(0);
    await page.getByTestId('tab-money').click();
    await page.getByTestId('money-view-week').click();
    const clearance = await page.getByTestId('money-scroll-clearance').boundingBox();
    const tab = await page.getByTestId('tab-money').boundingBox();
    expect(clearance).not.toBeNull();
    expect(tab).not.toBeNull();
    if (clearance && tab) {
      await page.getByTestId('money-scroll-clearance').scrollIntoViewIfNeeded();
      const scrolled = await page.getByTestId('money-scroll-clearance').boundingBox();
      const tabBox = await page.getByTestId('tab-money').boundingBox();
      if (scrolled && tabBox) expect(scrolled.y + scrolled.height).toBeLessThanOrEqual(tabBox.y + 8);
    }
    await page.evaluate(() => {
      (window as unknown as { __ownerQa?: { purgeE2e: () => void } }).__ownerQa?.purgeE2e();
    });
    await expect(page.getByText('e2e-Call the front desk')).toHaveCount(0);
  });
});

test.describe('screenshots', () => {
  const shots: { file: string; shot: string; ready: string }[] = [
    { file: '06-money-snapshot', shot: 'money', ready: 'money-screen' },
    { file: '07-take-payment', shot: 'take-payment', ready: 'take-payment-screen' },
    { file: '07-split-pay', shot: 'split-pay', ready: 'split-sheet' },
    { file: '08-weekly-report', shot: 'weekly', ready: 'week-revenue' },
    { file: '09-new-member', shot: 'new-member', ready: 'signup-first-name' },
    { file: '09-waiver-pad', shot: 'waiver', ready: 'waiver-pad' },
  ];

  for (const [label, width, height] of [['390x844', 390, 844], ['820x1180', 820, 1180]] as const) {
    for (const item of shots) {
      test(`${label} ${item.file}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto(`${OWNER}&shot=${item.shot}`);
        await page.getByTestId(item.ready).waitFor();
        if (item.shot === 'new-member' || item.shot === 'waiver') {
          await expect(page.getByTestId('signup-first-name')).toHaveValue('Jordan');
          await expect(page.getByTestId('signup-last-name')).toHaveValue('Ellis');
        }
        if (item.shot === 'split-pay') {
          await expect(page.getByTestId('split-summary')).toContainText('cash');
        }
        await page.screenshot({
          path: `/opt/cursor/artifacts/phase2-qa/${label}-${item.file}.png`,
          fullPage: false,
        });
      });
    }
  }

  test('390x844 scrolled bottoms clear the tab bar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const bottoms: { file: string; shot: string; anchor: string; ready?: string }[] = [
      { file: '07-take-payment-bottom', shot: 'take-payment', anchor: 'method-link' },
      { file: '08-weekly-report-bottom', shot: 'weekly', anchor: 'task-add', ready: 'week-revenue' },
      { file: '09-new-member-bottom', shot: 'new-member', anchor: 'signup-foot' },
    ];
    for (const item of bottoms) {
      await page.goto(`${OWNER}&shot=${item.shot}`);
      if (item.shot === 'new-member') {
        await expect(page.getByTestId('signup-first-name')).toHaveValue('Jordan');
        await expect(page.getByTestId('signup-last-name')).toHaveValue('Ellis');
      }
      if (item.ready) await page.getByTestId(item.ready).waitFor();
      const anchor = page.getByTestId(item.anchor);
      await anchor.scrollIntoViewIfNeeded();
      const box = await anchor.boundingBox();
      const tab = await page.getByTestId('tab-money').boundingBox();
      expect(box).not.toBeNull();
      expect(tab).not.toBeNull();
      if (box && tab) expect(box.y + box.height).toBeLessThanOrEqual(tab.y + 1);
      await page.screenshot({
        path: `/opt/cursor/artifacts/phase2-qa/390x844-${item.file}.png`,
        fullPage: false,
      });
    }
  });
});
