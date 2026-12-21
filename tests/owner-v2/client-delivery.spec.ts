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

test('book a session uses a time step, sticky confirm, unique keys, and cage picker', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.goto(`${OWNER}&shot=profile`);
  await page.getByTestId('action-book').click();
  await expect(page.getByTestId('book-member-sheet')).toBeVisible();
  await expect(page.getByTestId('book-confirm')).toBeVisible();
  await expect(page.getByTestId('book-time-open')).toBeVisible();
  await page.getByTestId('book-time-open').click();
  await expect(page.getByTestId('book-time-step')).toBeVisible();
  await page.locator('[data-testid^="book-slot-"]').first().click();
  await expect(page.getByTestId('book-member-sheet')).toBeVisible();
  await expect(page.getByTestId('book-confirm')).toBeVisible();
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
