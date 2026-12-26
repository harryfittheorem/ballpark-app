import { expect, test } from '@playwright/test';

const OWNER = '/?qa=owner';

async function drawSignature(page: import('@playwright/test').Page) {
  const box = await page.getByTestId('waiver-sign').boundingBox();
  if (!box) throw new Error('Signature pad is missing.');
  await page.mouse.move(box.x + 24, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 70, box.y + 88);
  await page.mouse.move(box.x + 120, box.y + 36);
  await page.mouse.move(box.x + 168, box.y + 92);
  await page.mouse.up();
  await page.mouse.move(box.x + 40, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + 58);
  await page.mouse.up();
}

test('signature draws multiple strokes and the preview is visible after Use this signature', async ({ page }) => {
  await page.goto(`${OWNER}&shot=new-member`);
  await expect(page.getByTestId('new-member-screen')).toBeVisible();
  await page.getByTestId('waiver-phone').click();
  await expect(page.getByTestId('waiver-pad')).toBeVisible();
  await drawSignature(page);
  const strokes = page.getByTestId('waiver-sign').locator('path');
  await expect(strokes).toHaveCount(2);
  await page.getByTestId('waiver-clear').click();
  await expect(page.getByTestId('waiver-sign').locator('path')).toHaveCount(0);
  await drawSignature(page);
  await page.getByTestId('waiver-done').click();
  await expect(page.getByTestId('waiver-preview').locator('svg')).toBeVisible();
  await expect(page.getByTestId('waiver-preview').locator('path')).toHaveCount(2);
});

test('card inputs enforce max length on new member, take payment, and POS', async ({ page }) => {
  await page.goto(`${OWNER}&shot=new-member`);
  await page.getByTestId('signup-pay').click();
  await expect(page.getByTestId('signup-card-sheet')).toBeVisible();
  await expect(page.getByTestId('signup-card-pan')).toHaveAttribute('maxlength', '19');
  await expect(page.getByTestId('signup-card-exp')).toHaveAttribute('maxlength', '7');
  await expect(page.getByTestId('signup-card-cvc')).toHaveAttribute('maxlength', '4');
  await page.getByTestId('signup-card-pan').pressSequentially('42424242424242429999');
  await expect(page.getByTestId('signup-card-pan')).toHaveValue('4242 4242 4242 4242');
  await page.getByTestId('signup-card-sheet-close').click();

  await page.goto(`${OWNER}&shot=take-payment`);
  await page.getByTestId('method-link').click();
  await expect(page.getByTestId('card-pan')).toHaveAttribute('maxlength', '19');
  await page.getByTestId('card-pan').pressSequentially('42424242424242428888');
  await expect(page.getByTestId('card-pan')).toHaveValue('4242 4242 4242 4242');

  await page.goto(`${OWNER}&shot=money`);
  await page.getByTestId('pos-walk-in').click();
  await page.getByTestId('pos-product-gloves').click();
  await page.getByTestId('pos-charge').click();
  await expect(page.getByTestId('pos-card-pan')).toHaveAttribute('maxlength', '19');
  await page.getByTestId('pos-card-cvc').pressSequentially('12345');
  await expect(page.getByTestId('pos-card-cvc')).toHaveValue('1234');
});

test('book a session uses contact search, calendar-first dropdowns, full ordinal dates, closed-day exclusion, and multi-calendar switching', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  const shotsDir = process.env.BOOK_SESSION_SHOTS_DIR;
  const snap = async (name: string) => {
    if (!shotsDir) return;
    await page.screenshot({ path: `${shotsDir}/${name}.png`, fullPage: false });
  };

  // 1. Contact search at the top of Today -> Book Session
  await page.goto(`${OWNER}&shot=today`);
  await page.getByTestId('quick-book-session').click();
  await expect(page.getByTestId('book-pick-sheet')).toBeVisible();
  await expect(page.getByTestId('book-contact-search-input')).toBeVisible();
  await snap('01-contact-search');

  await page.getByTestId('book-contact-search-input').fill('Maya');
  await expect(page.getByTestId('book-pick-kid-maya')).toBeVisible();
  await expect(page.getByTestId('book-pick-kid-liam')).toHaveCount(0);

  await page.getByTestId('book-contact-search-clear').click();
  await expect(page.getByTestId('book-pick-kid-liam')).toBeVisible();

  // Filter by phone digits
  await page.getByTestId('book-contact-search-input').fill('5550148');
  await expect(page.getByTestId('book-pick-kid-maya')).toBeVisible();
  await page.getByTestId('book-pick-kid-maya').click();

  // 2. Calendar-first: NO day or time controls appear before choosing a calendar
  await expect(page.getByTestId('book-member-sheet')).toBeVisible();
  await expect(page.getByTestId('book-calendar-select')).toBeVisible();
  await expect(page.getByTestId('book-day-select')).toHaveCount(0);
  await expect(page.getByTestId('book-time-select')).toHaveCount(0);
  await snap('02-calendar-first');

  // 3. Pick Calendar 1 (Youth Strength & Speed: Mon-Fri 4-7 PM, closed Sat/Sun)
  await page.getByTestId('book-calendar-select').click();
  await expect(page.getByTestId('book-calendar-menu')).toBeVisible();
  await page.getByTestId('book-calendar-option-cal-youth-strength').click();

  // Day & Time dropdowns now appear
  await expect(page.getByTestId('book-day-select')).toBeVisible();
  await expect(page.getByTestId('book-time-select')).toBeVisible();

  // Open Day dropdown: full ordinal dates shown, closed Saturday/Sunday excluded
  await page.getByTestId('book-day-select').click();
  await expect(page.getByTestId('book-day-menu')).toBeVisible();
  await expect(page.getByTestId('book-day-option-2026-12-21')).toContainText('Monday, December 21st, 2026');
  await expect(page.getByTestId('book-day-option-2026-12-19')).toHaveCount(0);
  await expect(page.getByTestId('book-day-option-2026-12-20')).toHaveCount(0);
  await snap('03-calendar1-days');
  await page.getByTestId('book-day-option-2026-12-21').click();
  await expect(page.getByTestId('book-day-select')).toContainText('Monday, December 21st, 2026');

  // Open Time dropdown: shows Youth Strength & Speed 4-6 PM slots
  await page.getByTestId('book-time-select').click();
  await expect(page.getByTestId('book-time-menu')).toBeVisible();
  await expect(page.getByTestId('book-time-menu')).toContainText('4:00 PM');
  await page.locator('[data-testid^="book-slot-"]').first().click();

  // 4. Switch to Calendar 2 (Private Hitting Assessment: Tue/Thu/Sat 9 AM-12 PM, closed Sun/Mon/Wed/Fri)
  await page.getByTestId('book-calendar-select').click();
  await page.getByTestId('book-calendar-option-cal-hitting-eval').click();

  // Prior day & time selections are reset
  await expect(page.getByTestId('book-day-select')).toContainText('Select a day');
  await expect(page.getByTestId('book-time-select')).toContainText('Choose a day first');

  // Day dropdown refreshes to Calendar 2's schedule (Saturday Dec 19 open, Monday Dec 21 & Sunday Dec 20 closed)
  await page.getByTestId('book-day-select').click();
  await expect(page.getByTestId('book-day-option-2026-12-19')).toContainText('Saturday, December 19th, 2026');
  await expect(page.getByTestId('book-day-option-2026-12-20')).toHaveCount(0);
  await expect(page.getByTestId('book-day-option-2026-12-21')).toHaveCount(0);
  await snap('04-calendar2-switched');
  await page.getByTestId('book-day-option-2026-12-19').click();

  await page.getByTestId('book-time-select').click();
  await expect(page.getByTestId('book-time-menu')).toContainText('9:00 AM');
  await page.locator('[data-testid^="book-slot-"]').first().click();

  // 5. Switch to Calendar 3 (Cage Rental) and confirm cage picker + booking
  await page.getByTestId('book-calendar-select').click();
  await page.getByTestId('book-calendar-option-cal-cage-rental').click();
  await page.getByTestId('book-day-select').click();
  await page.getByTestId('book-day-option-2026-12-21').click();
  await page.getByTestId('book-time-select').click();
  await page.locator('[data-testid^="book-slot-"]').first().click();
  // The cage dropdown appears once a time is chosen, with the first free cage selected.
  await expect(page.getByTestId('book-cage-select')).toContainText('Cage 1');
  await expect(page.getByTestId('book-confirm')).toBeVisible();
  await page.getByTestId('book-confirm').click();

  // 6. Booking confirmation pop-up appears with member, calendar, day, start-end time, and Edit option
  await expect(page.getByTestId('booking-confirmation-modal')).toBeVisible();
  await expect(page.getByTestId('booking-confirmation-modal-title')).toHaveText('Booking confirmed');
  await expect(page.getByTestId('confirm-detail-member')).toHaveText('Maya Chen');
  await expect(page.getByTestId('confirm-detail-calendar')).toHaveText('Cage Rental');
  await expect(page.getByTestId('confirm-detail-day')).toHaveText('Monday, December 21st, 2026');
  await expect(page.getByTestId('confirm-detail-time')).toContainText('10:00 AM – 11:00 AM');
  await snap('05-booking-confirmed');

  // 7. Tap Edit booking -> opens Edit booking sheet pre-populated, change calendar/day/time, save -> shows updated details
  await page.getByTestId('success-confirm-edit').click();
  await expect(page.getByTestId('book-member-sheet')).toBeVisible();
  await expect(page.getByTestId('book-confirm')).toContainText('Save changes');
  await snap('06-booking-edit-sheet');

  await page.getByTestId('book-calendar-select').click();
  await page.getByTestId('book-calendar-option-cal-hitting-eval').click();
  await page.getByTestId('book-day-select').click();
  await page.getByTestId('book-day-option-2026-12-19').click();
  await page.getByTestId('book-time-select').click();
  await page.locator('[data-testid^="book-slot-"]').first().click();
  await page.getByTestId('book-confirm').click();

  // 8. Updated confirmation pop-up shows new details
  await expect(page.getByTestId('booking-confirmation-modal')).toBeVisible();
  await expect(page.getByTestId('booking-confirmation-modal-title')).toHaveText('Booking updated');
  await expect(page.getByTestId('confirm-detail-member')).toHaveText('Maya Chen');
  await expect(page.getByTestId('confirm-detail-calendar')).toHaveText('Private Hitting Assessment');
  await expect(page.getByTestId('confirm-detail-day')).toHaveText('Saturday, December 19th, 2026');
  await expect(page.getByTestId('confirm-detail-time')).toContainText('9:00 AM – 9:30 AM');
  await snap('07-booking-updated');

  await page.getByTestId('success-confirm-done').click();
  await expect(page.getByTestId('booking-confirmation-modal')).toHaveCount(0);
  await expect(page.getByTestId('book-member-sheet')).toHaveCount(0);

  expect(errors.filter((text) => /same key/i.test(text))).toEqual([]);
});

test('call sheet opens immediately from profile, messages, and today', async ({ page }) => {
  await page.goto(`${OWNER}&shot=profile`);
  const started = Date.now();
  await page.getByTestId('action-call').click();
  await expect(page.getByTestId('call-sheet')).toBeVisible();
  expect(Date.now() - started).toBeLessThan(1500);
  await page.getByTestId('call-sheet-close').click();

  await page.goto(`${OWNER}&shot=messages`);
  await page.getByTestId('message-call').click();
  await expect(page.getByTestId('call-sheet')).toBeVisible();
  await page.getByTestId('call-sheet-close').click();

  await page.goto(`${OWNER}&shot=today`);
  await page.getByTestId('stat-calls').click();
  await page.locator('[data-testid^="call-due-call-"]').first().click();
  await expect(page.getByTestId('call-sheet')).toBeVisible();
});
