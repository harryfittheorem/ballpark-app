/**
 * Walks the staff kiosk from Select Offering through the Payment step.
 * The location is the header "Application location" control. Frisco Academy
 * is the default. A missing card field is a failure.
 */
import { expect } from '@playwright/test';
import { fillTestCard } from './test-cards.mjs';
import { resolveRegressionLocation } from './location.mjs';
import { captureScenarioScreenshot } from './screenshots.mjs';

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

export async function selectRegressionLocation(page, testInfo) {
  const location = await resolveRegressionLocation();
  const control = page.getByLabel('Application location');
  await expect(control, `${location.name} is not in the header Application location list`).toBeVisible();
  await expect(
    control.locator('option', { hasText: location.name }),
    `${location.name} is not in the header Application location list`,
  ).toHaveCount(1);
  await control.selectOption({ label: location.name });
  await expect(control).toHaveValue(location.id);
  await expect(control.locator('option:checked')).toHaveText(location.name);
  if (testInfo) {
    await captureScenarioScreenshot(page, testInfo, `location-${location.name}`);
  }
  return location;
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

async function chooseOffering(page, { plan = 'monthly', planName } = {}) {
  await expect(card(page).getByRole('heading', { name: 'Select Offering' })).toBeVisible({ timeout: 20_000 });
  const type = card(page).locator('#offering-type');
  await expect(type, 'Offering Type is not on the Select Offering step').toBeVisible();
  if (plan === 'pack') {
    await type.selectOption('package');
    const name = planName ?? 'e2e-4-Pack';
    const pack = card(page).getByRole('radio', { name: new RegExp(name) }).or(card(page).getByText(name, { exact: true }));
    await expect(pack.first(), `one-time pack "${name}" is not on the kiosk`).toBeVisible();
    await pack.first().click();
    return;
  }
  await type.selectOption('membership');
  const plans = card(page).getByRole('radiogroup', { name: 'Membership Plans' });
  await expect(plans, 'no membership plans are on the kiosk').toBeVisible();
  const eft = plans.getByText(/Recurring monthly|\/mo/i).first();
  await expect(eft, 'no monthly EFT plan is on the kiosk').toBeVisible();
  await eft.click();
}

async function fillFamily(page, { firstName, lastName, email, athlete }) {
  await expect(card(page).getByRole('heading', { name: 'Family & Athlete' })).toBeVisible();
  const addNew = card(page).getByRole('tab', { name: /Add New Contact/i });
  if (await addNew.count()) await addNew.click();
  await card(page).locator('#parent-first-name').fill(firstName);
  await card(page).locator('#parent-last-name').fill(lastName);
  await card(page).locator('#parent-email').fill(email);
  await card(page).locator('#kid-first-name').fill(athlete);
}

/**
 * Select Offering, the configured location (Frisco Academy by default),
 * Family & Athlete, Review, the waiver, then Payment.
 * `plan` is `monthly` (EFT) or `pack` (one-time).
 */
export async function walkKioskToPayment(page, { firstName, lastName, email, athlete, plan = 'monthly', planName }, testInfo) {
  await page.goto('/owner/enroll');
  await expect(page).toHaveURL(/\/owner\/enroll/);
  await expect(card(page)).toBeVisible();
  await selectRegressionLocation(page, testInfo ?? null);
  await chooseOffering(page, { plan, planName });
  await clickNamed(page, 'Continue: Family & Athlete');
  await fillFamily(page, { firstName, lastName, email, athlete });
  await clickNamed(page, 'Continue: Review Selection');
  await expect(card(page).getByRole('heading', { name: 'Review Selection' })).toBeVisible();
  await clickNamed(page, 'Continue: Agreement');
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

export async function fillKioskFamily(page, person, testInfo) {
  await page.goto('/owner/enroll');
  await expect(page).toHaveURL(/\/owner\/enroll/);
  await expect(card(page)).toBeVisible();
  await selectRegressionLocation(page, testInfo ?? null);
  await chooseOffering(page, person);
  await clickNamed(page, 'Continue: Family & Athlete');
  await fillFamily(page, person);
}

export async function fillKioskThroughWaiver(page, person, testInfo) {
  await fillKioskFamily(page, person, testInfo);
  await clickNamed(page, 'Continue: Review Selection');
  await expect(card(page).getByRole('heading', { name: 'Review Selection' })).toBeVisible();
  await clickNamed(page, 'Continue: Agreement');
  await signWaiver(page);
}

export async function submitKioskPayment(page) {
  const button = card(page).getByRole('button', { name: /Authorize & Activate|Save Card & Activate|Pay & Activate|Pay \$/ });
  await expect(button, 'kiosk payment submit button was not on the page').toBeVisible();
  await button.click();
}
