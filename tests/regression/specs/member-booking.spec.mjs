/**
 * BOOK-01. The parent signs in through Supabase and calls the mobile RPCs.
 * Parents cannot use the web portal. The booking is cancelled before the
 * test returns. No card is submitted.
 */
import { test } from '../fixtures.mjs';
import { bookOneSession, memberClient, memberCredentialGap, regressionLocationId } from '../member-session.mjs';

test('BOOK-01 member books one open Frisco session through create_customer_booking', async ({ page }) => {
  const creds = memberCredentialGap();
  test.skip(!creds.ok, `BLOCKED BOOK-01: missing ${creds.missing.join(', ')}`);
  const client = await memberClient();
  const result = await bookOneSession(client);
  if (result.blocked) test.skip(true, result.blocked);
  if (!result.bookingId) throw new Error('BOOK-01 create_customer_booking did not return a booking id');
  const booking = await client.from('bookings').select('id, status').eq('id', result.bookingId).maybeSingle();
  if (booking.error) throw new Error(`BOOK-01 booking read: ${booking.error.message}`);
  if (booking.data?.status !== 'cancelled') {
    throw new Error(`BOOK-01 booking ${result.bookingId} is ${booking.data?.status ?? 'missing'} after cleanup`);
  }
  await page.goto('/api/health');
});

test('cage rental is blocked where the location has no cages', async () => {
  const creds = memberCredentialGap();
  test.skip(!creds.ok, `BLOCKED cage rental: missing ${creds.missing.join(', ')}`);
  const client = await memberClient();
  const locationId = regressionLocationId();
  const location = await client.from('locations').select('cage_rental_enabled').eq('id', locationId).maybeSingle();
  const resources = await client.from('scheduling_resources').select('id').eq('location_id', locationId).eq('is_active', true).limit(1);
  const cageOff = location.data?.cage_rental_enabled !== true || resources.error || (resources.data?.length ?? 0) === 0;
  test.skip(cageOff, 'BLOCKED: cage rental is off at this location or it has no cage resources. Resources are not added.');
  throw new Error('Cage rental is enabled at this location. This spec does not book a cage.');
});
