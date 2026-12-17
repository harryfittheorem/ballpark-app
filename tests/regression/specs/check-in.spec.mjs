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
  bookStaffCheckIn,
  createCheckInAthlete,
  deleteCheckInAthlete,
  friscoStripeSnapshot,
  serviceAdmin,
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
    .select('id, delta, reason, reference_id')
    .eq('kid_id', kidId);
  if (ledger.error) throw new Error(`points ledger: ${ledger.error.message}`);
  return { balance: kid.data?.points_balance ?? 0, rows: ledger.data ?? [] };
}

function ledgerSum(rows) {
  return rows.reduce((sum, row) => sum + Number(row.delta), 0);
}

function visitRows(rows, bookingId) {
  return rows.filter((row) => row.reason === 'weekly_visit_bonus' && row.reference_id === bookingId);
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
    bookingId = await bookStaffCheckIn(owner.client, athlete);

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
    const visit = visitRows(awarded.rows, bookingId);
    if (visit.length !== 1 || visit[0].delta <= 0) {
      throw new Error(`REWARD-01: expected one positive weekly_visit_bonus row, found ${visit.length}`);
    }
    if (delta !== ledgerSum(awarded.rows) - ledgerSum(before.rows)) {
      throw new Error(`REWARD-01: balance moved by ${delta} and the ledger moved by ${ledgerSum(awarded.rows) - ledgerSum(before.rows)}`);
    }

    await attend('undo');
    await expect.poll(async () => {
      const row = await admin.from('bookings').select('status').eq('id', bookingId).maybeSingle();
      return row.data?.status ?? '';
    }, { timeout: 15_000 }).not.toBe('completed');
    const undone = await pointsFor(admin, athlete.kidId);
    if (visitRows(undone.rows, bookingId).length !== 0) {
      throw new Error('CHECKIN-01: undo left the weekly visit award in place');
    }
    if (undone.balance !== before.balance + ledgerSum(undone.rows) - ledgerSum(before.rows)) {
      throw new Error(`CHECKIN-01: undo left balance ${undone.balance}`);
    }

    await attend('checkin');
    await expect.poll(async () => {
      const row = await admin.from('bookings').select('status').eq('id', bookingId).maybeSingle();
      return row.data?.status ?? '';
    }, { timeout: 15_000 }).toBe('completed');
    const again = await pointsFor(admin, athlete.kidId);
    const againVisit = visitRows(again.rows, bookingId);
    if (againVisit.length !== 1) {
      throw new Error(`REWARD-01: the second check-in left ${againVisit.length} weekly visit rows`);
    }
    if (again.balance !== before.balance + ledgerSum(again.rows) - ledgerSum(before.rows)) {
      throw new Error(`REWARD-01: the second check-in left balance ${again.balance}`);
    }
    if ((await paymentCount(admin)) !== paymentsBefore) {
      throw new Error('REWARD-01: check-in created a payment_events row');
    }
  } finally {
    await deleteCheckInAthlete(admin, athlete);
    assertFriscoStripeUnchanged(stripeBefore, await friscoStripeSnapshot(admin));
  }
});
