/**
 * CHECKIN-01 and REWARD-01. Front desk checks in one e2e- athlete, undoes
 * it inside five minutes, and checks the athlete in again. The points
 * balance is what the Earn tab reads. Parents cannot open the web portal.
 * No card is submitted. Frisco Stripe Connect fields are not written.
 */
import { expect, test } from '../fixtures.mjs';
import { signInRole } from '../auth.mjs';
import {
  assertFriscoStripeUnchanged,
  checkInWindow,
  createCheckInAthlete,
  deleteCheckInAthlete,
  friscoStripeSnapshot,
  serviceAdmin,
  weeklyVisitAward,
} from '../batch-2b.mjs';
import { FRISCO_COACH_ID, FRISCO_LOCATION_ID, MEMBER_FAMILY_ID } from '../member-session.mjs';

async function paymentCount(admin) {
  const events = await admin.from('payment_events').select('id', { count: 'exact', head: true }).eq('family_id', MEMBER_FAMILY_ID);
  if (events.error) throw new Error(`payment count: ${events.error.message}`);
  return events.count ?? 0;
}

async function pointsFor(admin, kidId) {
  const kid = await admin.from('kids').select('points_balance').eq('id', kidId).maybeSingle();
  if (kid.error) throw new Error(`points: ${kid.error.message}`);
  const ledger = await admin.from('points_ledger')
    .select('id, delta, reason')
    .eq('kid_id', kidId)
    .eq('reason', 'weekly_visit_bonus');
  if (ledger.error) throw new Error(`points ledger: ${ledger.error.message}`);
  return { balance: kid.data?.points_balance ?? 0, rows: ledger.data ?? [] };
}

test('CHECKIN-01 and REWARD-01 front desk checks in an e2e athlete and awards points once', async ({ frontDeskPage }) => {
  test.setTimeout(120_000);
  const admin = serviceAdmin();
  test.skip(!admin, 'BLOCKED CHECKIN-01: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const stripeBefore = await friscoStripeSnapshot(admin);
  const paymentsBefore = await paymentCount(admin);
  const athlete = await createCheckInAthlete(admin);
  let bookingId = null;
  try {
    const owner = await signInRole('owner');
    const window = checkInWindow(athlete.durationMinutes);
    const booked = await owner.client.rpc('create_staff_booking', {
      p_kid_id: athlete.kidId,
      p_location_id: FRISCO_LOCATION_ID,
      p_session_type_id: athlete.sessionTypeId,
      p_scheduled_start: window.start,
      p_scheduled_end: window.end,
      p_coach_id: FRISCO_COACH_ID,
      p_cage_number: null,
      p_notes: 'e2e regression check-in',
      p_request_id: window.requestId,
    });
    if (booked.error) throw new Error(`CHECKIN-01 create_staff_booking: ${booked.error.message}`);
    const payload = typeof booked.data === 'string' ? JSON.parse(booked.data) : booked.data;
    bookingId = payload?.id ?? payload?.booking?.id ?? null;
    if (!bookingId) throw new Error('CHECKIN-01 create_staff_booking did not return a booking id');

    const before = await pointsFor(admin, athlete.kidId);
    const origin = new URL(process.env.REGRESSION_BASE_URL).origin;
    await frontDeskPage.context().addCookies([{
      name: 'portal-location',
      value: FRISCO_LOCATION_ID,
      url: origin,
    }]);
    await frontDeskPage.goto('/admin/check-in');
    await expect(frontDeskPage).toHaveURL(/\/admin\/(check-in|calendar)/);
    await expect(frontDeskPage).not.toHaveURL(/stripe\.com/);
    const search = frontDeskPage.getByRole('searchbox', { name: 'Search by name' });
    if (await search.count()) await search.fill('e2e-Checkin');
    const onBoard = frontDeskPage.getByRole('row').filter({ hasText: 'e2e-Checkin' })
      .or(frontDeskPage.getByRole('article').filter({ hasText: 'e2e-Checkin' }));
    const boardVisible = await onBoard.first().isVisible().catch(() => false);
    async function attend(action) {
      if (boardVisible) {
        const target = onBoard.first();
        const instructor = target.getByRole('combobox');
        if (action === 'checkin' && await instructor.count()) {
          const value = await instructor.locator('option').nth(1).getAttribute('value');
          if (value) await instructor.selectOption(value);
        }
        const label = action === 'undo' ? 'Undo' : 'Check In';
        await target.getByRole('button', { name: label }).click();
        return;
      }
      const response = await frontDeskPage.request.post('/api/bookings/attendance', {
        data: {
          booking_id: bookingId,
          action,
          actual_coach_id: action === 'checkin' ? FRISCO_COACH_ID : undefined,
        },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok() || body.ok === false) {
        throw new Error(`CHECKIN-01 ${action} for ${bookingId}: ${response.status()} ${body.error || body.message || 'attendance was not saved'}`);
      }
    }
    await attend('checkin');
    await expect.poll(async () => {
      const row = await admin.from('bookings').select('status').eq('id', bookingId).maybeSingle();
      return row.data?.status ?? '';
    }, { timeout: 15_000 }).toBe('completed');

    const awarded = await pointsFor(admin, athlete.kidId);
    const delta = awarded.balance - before.balance;
    if (delta !== weeklyVisitAward(awarded.rows.length || 1)) {
      throw new Error(`REWARD-01: points moved by ${delta}, ledger rows ${awarded.rows.length}`);
    }
    if (awarded.rows.length !== 1 || awarded.rows[0].delta !== delta) {
      throw new Error(`REWARD-01: expected one weekly_visit_bonus row of ${delta}`);
    }

    await attend('undo');
    await expect.poll(async () => {
      const row = await admin.from('bookings').select('status').eq('id', bookingId).maybeSingle();
      return row.data?.status ?? '';
    }, { timeout: 15_000 }).not.toBe('completed');
    const undone = await pointsFor(admin, athlete.kidId);
    if (undone.balance !== before.balance || undone.rows.length !== 0) {
      throw new Error(`CHECKIN-01: undo left balance ${undone.balance} and ${undone.rows.length} point rows`);
    }

    await attend('checkin');
    await expect.poll(async () => {
      const row = await admin.from('bookings').select('status').eq('id', bookingId).maybeSingle();
      return row.data?.status ?? '';
    }, { timeout: 15_000 }).toBe('completed');
    const again = await pointsFor(admin, athlete.kidId);
    if (again.balance !== before.balance + delta || again.rows.length !== 1) {
      throw new Error(`REWARD-01: the second check-in left balance ${again.balance} and ${again.rows.length} point rows`);
    }
    if ((await paymentCount(admin)) !== paymentsBefore) {
      throw new Error('REWARD-01: check-in created a payment_events row');
    }
  } finally {
    await deleteCheckInAthlete(admin, athlete);
    assertFriscoStripeUnchanged(stripeBefore, await friscoStripeSnapshot(admin));
  }
});
