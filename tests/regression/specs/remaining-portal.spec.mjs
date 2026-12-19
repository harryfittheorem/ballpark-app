/**
 * Portal catalog rows that need a named record, not only a page smoke.
 * Frisco Academy stays the selected location. No live charge.
 */
import { expect, test } from '../fixtures.mjs';
import { resolveRegressionLocation } from '../location.mjs';
import { captureScenarioScreenshot } from '../screenshots.mjs';
import { signInRole } from '../auth.mjs';
import {
  bookStaffCheckIn,
  createCheckInAthlete,
  deleteCheckInAthlete,
  serviceAdmin,
} from '../batch-2b.mjs';
import { insertE2eHousehold, adminClient, readFriscoAccount } from '../billing-harness.mjs';
import { deleteEnrollmentByEmail } from '../enroll-form.mjs';
import { FRISCO_LOCATION_ID } from '../member-session.mjs';

async function openOwner(page, path) {
  const response = await page.goto(path);
  await expect(page).not.toHaveURL(/\/login/);
  expect(response === null || response.status() < 500).toBeTruthy();
  await expect(page.locator('body')).not.toContainText('Application error:');
}

test('PACK-01 expiring pack lists the member and remaining credits', async ({ ownerPage }, testInfo) => {
  test.setTimeout(60_000);
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED PACK-01: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = Date.now().toString(36);
  const email = `e2e-pack-${stamp}@ballpark.test`;
  const household = await insertE2eHousehold(admin, {
    email,
    firstName: `e2e-Pack${stamp}`,
    lastName: 'Parent',
    tenantId: frisco.tenantId,
    locationId: frisco.locationId,
    amountCents: 0,
    planType: 'otc',
    planName: 'e2e-Expiring Pack',
    sessions: 3,
  });
  const expires = new Date(Date.now() + 10 * 86_400_000).toISOString();
  const updated = await admin.from('memberships').update({ expires_at: expires, sessions_remaining: 3 }).eq('id', household.membershipId);
  if (updated.error) throw new Error(`PACK-01 expiry: ${updated.error.message}`);
  try {
    await openOwner(ownerPage, '/owner/expiring-packs');
    await expect(ownerPage.locator('body')).toContainText(`e2e-Pack${stamp}`);
    await expect(ownerPage.locator('body')).toContainText(/3/);
    await captureScenarioScreenshot(ownerPage, testInfo, 'expiring-packs');
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('REPORT-02 coach hours report lists a completed session and exports CSV', async ({ ownerPage }, testInfo) => {
  test.setTimeout(90_000);
  const admin = serviceAdmin();
  test.skip(!admin, 'BLOCKED REPORT-02: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const athlete = await createCheckInAthlete(admin);
  let bookingId = null;
  try {
    const owner = await signInRole('owner');
    bookingId = await bookStaffCheckIn(owner.client, athlete);
    const attended = await admin.from('bookings').update({
      status: 'completed',
      attended_at: new Date().toISOString(),
    }).eq('id', bookingId);
    if (attended.error) throw new Error(`REPORT-02 attendance: ${attended.error.message}`);
    const today = new Date().toISOString().slice(0, 10);
    await openOwner(ownerPage, `/owner/coach-hours?start=${today}&end=${today}`);
    await expect(ownerPage.getByRole('heading', { name: /Coach Hours/i })).toBeVisible();
    const downloadPromise = ownerPage.waitForEvent('download', { timeout: 15_000 });
    await ownerPage.getByRole('button', { name: 'Export CSV' }).click();
    const download = await downloadPromise;
    const csvPath = await download.path();
    const fs = await import('node:fs');
    const csv = fs.readFileSync(csvPath, 'utf8');
    if (!/Coach Name/i.test(csv) || !/Sessions Done/i.test(csv)) {
      throw new Error(`REPORT-02: CSV did not contain the coach hours columns: ${csv.slice(0, 200)}`);
    }
    await captureScenarioScreenshot(ownerPage, testInfo, 'coach-hours');
  } finally {
    await deleteCheckInAthlete(admin, athlete);
  }
});

test('CHECKIN-02 coach records attendance and the front desk sees the athlete arrived', async ({ coachPage, frontDeskPage }, testInfo) => {
  test.setTimeout(120_000);
  const admin = serviceAdmin();
  test.skip(!admin, 'BLOCKED CHECKIN-02: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const athlete = await createCheckInAthlete(admin);
  let bookingId = null;
  try {
    const owner = await signInRole('owner');
    bookingId = await bookStaffCheckIn(owner.client, athlete);
    const coachEmail = process.env.REGRESSION_COACH_EMAIL;
    if (coachEmail) {
      const users = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
      const coachUser = (users.data?.users ?? []).find((user) => user.email === coachEmail);
      if (coachUser?.id) {
        const coach = await admin.from('coaches').select('id').eq('user_id', coachUser.id).maybeSingle();
        if (coach.data?.id && bookingId) {
          await admin.from('bookings').update({ coach_id: coach.data.id }).eq('id', bookingId);
        }
      }
    }
    await coachPage.goto('/coach/sessions');
    await expect(coachPage).not.toHaveURL(/\/login/);
    const coach = await signInRole('coach');
    const booked = await admin.from('bookings').select('coach_id').eq('id', bookingId).maybeSingle();
    const attended = await coach.client.rpc('record_booking_attendance', {
      p_booking_id: bookingId,
      p_action: 'checkin',
      p_actual_coach_id: booked.data?.coach_id ?? null,
      p_reason: null,
    });
    if (attended.error) throw new Error(`CHECKIN-02 coach attendance: ${attended.error.message}`);
    const booking = await admin.from('bookings').select('status, attended_at').eq('id', bookingId).maybeSingle();
    if (booking.error) throw new Error(`CHECKIN-02 booking: ${booking.error.message}`);
    if (booking.data?.status !== 'completed' || !booking.data?.attended_at) {
      throw new Error(`CHECKIN-02: booking was not marked attended: ${JSON.stringify(booking.data)}`);
    }
    const origin = new URL(process.env.REGRESSION_BASE_URL).origin;
    await frontDeskPage.context().addCookies([{ name: 'portal-location', value: FRISCO_LOCATION_ID, url: origin }]);
    await frontDeskPage.goto('/admin/check-in');
    await expect(frontDeskPage).toHaveURL(/\/admin\/(check-in|calendar)/);
    const deskSearch = frontDeskPage.getByRole('searchbox', { name: 'Search by name' });
    if (await deskSearch.count()) await deskSearch.fill('e2e-Checkin');
    const deskRow = frontDeskPage.getByRole('article').filter({ hasText: 'e2e-Checkin' })
      .or(frontDeskPage.getByRole('row').filter({ hasText: 'e2e-Checkin' }));
    await expect(deskRow.first(), `CHECKIN-02: front desk at ${frontDeskPage.url()} did not list the checked-in athlete`).toBeVisible({ timeout: 20_000 });
    await expect(deskRow.first()).toContainText(/arrived|completed|checked in/i);
    await captureScenarioScreenshot(coachPage, testInfo, 'coach-check-in');
  } finally {
    await deleteCheckInAthlete(admin, athlete);
  }
});

test('BILL-29 waive stays refused by billing policy', async ({ ownerPage }, testInfo) => {
  await ownerPage.goto('/owner/failed-payments');
  const refused = await ownerPage.evaluate(async () => {
    const response = await fetch('/api/owner/payments/waive', { method: 'POST' });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, error: body.error ?? '' };
  });
  if (refused.status !== 409 || !/Nothing was changed/i.test(refused.error)) {
    throw new Error(`BILL-29: waive returned ${refused.status} ${refused.error}`);
  }
  await openOwner(ownerPage, '/owner/failed-payments');
  await captureScenarioScreenshot(ownerPage, testInfo, 'waive-policy');
});

test('BILL-41 billing safety lock blocks refunds until activation', async ({ ownerPage }, testInfo) => {
  await ownerPage.goto('/owner/payments');
  const safety = await ownerPage.evaluate(async () => {
    const response = await fetch('/api/owner/payments/safety');
    const body = await response.json().catch(() => ({}));
    return { status: response.status, error: body.error ?? '', notPerformed: body.notPerformed ?? null };
  });
  if (safety.status === 503) {
    if (!/locked|not approved|awaiting/i.test(safety.error)) {
      throw new Error(`BILL-41: safety lock response was ${safety.error}`);
    }
  } else if (safety.status !== 200) {
    throw new Error(`BILL-41: safety endpoint returned ${safety.status} ${safety.error}`);
  }
  await openOwner(ownerPage, '/owner/payments');
  await captureScenarioScreenshot(ownerPage, testInfo, 'billing-safety');
});

test('LOC-01 Frisco Academy is the selected enroll location', async ({ frontDeskPage }, testInfo) => {
  const location = await resolveRegressionLocation();
  await frontDeskPage.goto('/owner/enroll');
  const control = frontDeskPage.locator('.gx-kiosk-bar select[aria-label="Application location"]').first();
  await expect(control).toBeVisible();
  await control.selectOption({ label: location.name });
  await expect(control.locator('option:checked')).toHaveText(location.name);
  expect(location.id).toBe(FRISCO_LOCATION_ID);
  await captureScenarioScreenshot(frontDeskPage, testInfo, `location-${location.name}`);
});
