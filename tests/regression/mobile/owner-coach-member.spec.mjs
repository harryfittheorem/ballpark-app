/**
 * Mobile UI regression. Owner/Manager V2 screens run through the compile-time
 * QA surface. Member and coach flows open the Expo web sign-in screen and,
 * when credentials exist, the signed-in tabs. Screenshots are labeled with
 * the scenario id. Passwords are cleared before capture.
 */
import { test, expect } from '@playwright/test';
import { captureScenarioScreenshot } from '../screenshots.mjs';

const ownerShots = [
  ['MOBILE-OWN-01', 'today', 'today-screen', 'GM Checklist'],
  ['MOBILE-OWN-02', 'attendance', 'attendance-screen', 'Check In'],
  ['MOBILE-OWN-03', 'people', 'people-screen', null],
  ['MOBILE-OWN-04', 'profile', 'profile-screen', null],
  ['MOBILE-OWN-05', 'messages', 'messages-screen', null],
  ['MOBILE-OWN-06', 'money', 'money-screen', null],
  ['MOBILE-OWN-07', 'take-payment', 'take-payment-screen', null],
  ['MOBILE-OWN-08', 'new-member', 'new-member-screen', null],
];

for (const [id, shot, testId, text] of ownerShots) {
  test(`${id} owner V2 ${shot} screen renders`, async ({ page }, testInfo) => {
    await page.goto(`/?qa=owner&shot=${shot}`);
    await expect(page.locator('#root')).not.toBeEmpty({ timeout: 45_000 });
    await expect(page.getByTestId(testId)).toBeVisible({ timeout: 30_000 });
    if (text) await expect(page.getByText(text)).toBeVisible();
    const location = page.getByTestId('location-switcher');
    if (await location.count()) {
      await expect(location).toContainText('Frisco Academy');
    } else {
      await page.goto('/?qa=owner&shot=today');
      await expect(page.getByTestId('location-switcher')).toContainText('Frisco Academy');
      await page.goto(`/?qa=owner&shot=${shot}`);
      await expect(page.getByTestId(testId)).toBeVisible({ timeout: 30_000 });
    }
    await captureScenarioScreenshot(page, testInfo, shot);
  });
}

test('MOBILE-OWN-09 signature preview, card limits, booking time step, and call sheet', async ({ page }, testInfo) => {
  await page.goto('/?qa=owner&shot=new-member');
  await expect(page.getByTestId('new-member-screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('waiver-phone').click();
  const box = await page.getByTestId('waiver-sign').boundingBox();
  if (!box) throw new Error('Signature pad is missing.');
  await page.mouse.move(box.x + 20, box.y + 36);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 90);
  await page.mouse.move(box.x + 140, box.y + 40);
  await page.mouse.up();
  await page.getByTestId('waiver-done').click();
  await expect(page.getByTestId('waiver-preview').locator('svg')).toBeVisible();
  await page.getByTestId('signup-pay').click();
  await expect(page.getByTestId('signup-card-pan')).toHaveAttribute('maxlength', '19');
  await captureScenarioScreenshot(page, testInfo, 'owner-card-limits');

  await page.goto('/?qa=owner&shot=profile');
  await page.getByTestId('action-book').click();
  await expect(page.getByTestId('book-time-open')).toBeVisible();
  await expect(page.getByTestId('book-confirm')).toBeVisible();
  await captureScenarioScreenshot(page, testInfo, 'owner-book-session');

  await page.goto('/?qa=owner&shot=profile');
  await page.getByTestId('action-call').click();
  await expect(page.getByTestId('call-sheet')).toBeVisible();
  await captureScenarioScreenshot(page, testInfo, 'owner-call-sheet');
});

test('MOBILE-GM-01 GM checklist opens from Owner Today', async ({ page }, testInfo) => {
  await page.goto('/?qa=owner&shot=today');
  await expect(page.locator('#root')).not.toBeEmpty({ timeout: 45_000 });
  await expect(page.getByTestId('today-screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('checklist-open').click();
  await expect(page.getByTestId('checklist-sheet')).toBeVisible();
  await expect(page.getByText('Frisco Academy').first()).toBeVisible();
  await captureScenarioScreenshot(page, testInfo, 'gm-checklist');
});

async function openSignIn(page) {
  await page.goto('/');
  await expect(page.locator('#root')).not.toBeEmpty({ timeout: 45_000 });
  const signInLink = page.getByTestId('signup-go-to-signin');
  await expect(signInLink.or(page.getByTestId('signin-submit')).first()).toBeVisible({ timeout: 30_000 });
  if (await signInLink.count()) await signInLink.click();
  await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('signin-submit')).toBeVisible();
}

test('MOBILE-MEM-01 member sign-in screen renders', async ({ page }, testInfo) => {
  await openSignIn(page);
  await captureScenarioScreenshot(page, testInfo, 'member-signin');
});

async function signIn(page, email, password) {
  await openSignIn(page);
  await page.getByLabel('Email').filter({ visible: true }).fill(email);
  await page.getByLabel('Password').filter({ visible: true }).fill(password);
  await page.getByTestId('signin-submit').click();
}

test('MOBILE-COACH-01 coach home renders after sign-in', async ({ page }, testInfo) => {
  const email = process.env.REGRESSION_COACH_EMAIL;
  const password = process.env.REGRESSION_COACH_PASSWORD;
  test.skip(!email || !password, 'BLOCKED MOBILE-COACH-01: REGRESSION_COACH_PASSWORD is required for the coach mobile sign-in.');
  await signIn(page, email, password);
  await expect(page.getByText(/Inbox|Sessions|Coach/i).first()).toBeVisible({ timeout: 30_000 });
  await captureScenarioScreenshot(page, testInfo, 'coach-home');
});

test('MOBILE-MEM-02 parent home renders after sign-in', async ({ page }, testInfo) => {
  const email = process.env.REGRESSION_MEMBER_EMAIL;
  const password = process.env.REGRESSION_MEMBER_PASSWORD;
  test.skip(!email || !password, 'BLOCKED MOBILE-MEM-02: REGRESSION_MEMBER_PASSWORD is required for the parent mobile sign-in.');
  await signIn(page, email, password);
  await expect(page.getByText(/Home|Book|Earn|Me/i).first()).toBeVisible({ timeout: 30_000 });
  await captureScenarioScreenshot(page, testInfo, 'member-home');
});
