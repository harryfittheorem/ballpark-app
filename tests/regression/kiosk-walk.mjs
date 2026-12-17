/**
 * Walks the staff kiosk from Family & Athlete through the Payment step.
 * A missing card field is a failure. The caller submits and asserts the outcome.
 */
import { expect } from '@playwright/test';
import { fillTestCard } from './test-cards.mjs';
import { kioskInput } from './enroll-form.mjs';

const FRISCO_NAME = 'Frisco Academy';

function card(page) {
  return page.locator('.gx-kiosk-card').last();
}

async function clickNamed(page, name) {
  const button = card(page).getByRole('button', { name });
  await expect(button, `kiosk button "${name}" was not on the page`).toBeEnabled();
  await button.click();
}

async function signWaiver(page) {
  const canvas = card(page).locator('canvas');
  await expect(canvas, 'kiosk signature pad was not on the page').toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('kiosk signature pad has no box');
  await page.mouse.move(box.x + 24, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(180, box.width - 10), box.y + 90, { steps: 12 });
  await page.mouse.up();
}

async function paymentFrame(page) {
  const frames = card(page).locator('iframe');
  const count = await frames.count();
  for (let i = 0; i < count; i += 1) {
    const frame = card(page).frameLocator('iframe').nth(i);
    const number = frame.locator('input[name="number"], input[name="cardnumber"], input[autocomplete="cc-number"]');
    if (await number.count()) return { frame, number };
  }
  return null;
}

/**
 * Fills the Stripe Payment Element. Throws if the card number field never appears.
 */
export async function fillKioskCard(page, cardName) {
  const found = await paymentFrame(page);
  if (!found) {
    throw new Error('kiosk Payment step has no Stripe card field. The spec cannot pass or skip without it.');
  }
  const cardTab = found.frame.getByRole('button', { name: 'Card', exact: true });
  if (await cardTab.count()) await cardTab.click();
  await fillTestCard(found.number, cardName);
  const expiry = found.frame.locator('input[name="expiry"]');
  if (await expiry.count()) await expiry.fill('1234');
  const cvc = found.frame.locator('input[name="cvc"]');
  if (await cvc.count()) await cvc.fill('123');
  const postal = found.frame.locator('input[name="postalCode"], input[name="postal"]');
  if (await postal.count()) await postal.fill('75034');
}

/**
 * Family, Frisco location, a plan, the waiver, then the Payment step.
 * `plan` is `monthly` (EFT) or `pack` (one-time OTC). Charge later and split
 * stay off, so a pack is paid in full today.
 * Returns once the card field is visible. Throws otherwise.
 */
export async function walkKioskToPayment(page, { firstName, lastName, email, athlete, plan = 'monthly' }) {
  await page.goto('/owner/enroll');
  await expect(page).toHaveURL(/\/owner\/enroll/);
  await expect(card(page)).toBeVisible();
  const location = card(page).locator('select').filter({ hasText: FRISCO_NAME });
  await expect(location, 'Frisco Academy is not in the kiosk location list').toHaveCount(1);
  await location.selectOption({ label: FRISCO_NAME });
  await kioskInput(page, 'Parent / Guardian', 'Carlos').fill(firstName);
  await kioskInput(page, 'Parent / Guardian', 'Martinez').fill(lastName);
  await kioskInput(page, 'Parent / Guardian', 'carlos@email.com').fill(email);
  await kioskInput(page, 'Athlete', 'Jake').fill(athlete);
  await clickNamed(page, 'Next: Choose Plan');
  await expect(card(page).getByRole('heading', { name: 'Choose a Plan' })).toBeVisible();
  if (plan === 'pack') {
    const labels = card(page).getByText(/·\s*OTC/);
    await expect(labels.first(), 'no one-time pack (OTC) plan is on the kiosk').toBeVisible();
    const count = await labels.count();
    let index = 0;
    for (let i = 0; i < count; i += 1) {
      const tileText = await labels.nth(i).locator('xpath=ancestor::div[2]').innerText();
      if (/\d+\s*[- ]?(?:pack|session|lesson)/i.test(tileText)) {
        index = i;
        break;
      }
    }
    await labels.nth(index).click();
  } else {
    const eft = card(page).getByText(/\/mo\s*·\s*EFT|Monthly EFT/i).first();
    await expect(eft, 'no monthly EFT plan is on the kiosk').toBeVisible();
    await eft.click();
  }
  await clickNamed(page, 'Next: Agreement');
  await signWaiver(page);
  await clickNamed(page, /I Agree & Sign/);
  await expect(card(page).getByRole('heading', { name: 'Payment' })).toBeVisible({ timeout: 20_000 });
  const proceed = card(page).getByRole('button', { name: 'Proceed to Payment' });
  if (await proceed.count()) await proceed.click();
  await expect.poll(async () => Boolean(await paymentFrame(page)), {
    timeout: 25_000,
    message: 'kiosk Payment step has no Stripe card field',
  }).toBe(true);
}

export async function submitKioskPayment(page) {
  const button = card(page).getByRole('button', { name: /Authorize & Activate|Save Card & Activate|Pay & Activate|Pay \$/ });
  await expect(button, 'kiosk payment submit button was not on the page').toBeVisible();
  await button.click();
}
