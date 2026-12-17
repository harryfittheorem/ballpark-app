/**
 * BOOK-01. The parent signs in through Supabase and calls the mobile RPCs.
 * Parents cannot use the web portal. The booking is cancelled before the
 * test returns.
 */
import { test } from '@playwright/test';
import { bookOneSession, memberClient, memberCredentialGap } from '../member-session.mjs';

test('BOOK-01 member books one open Plano session through create_customer_booking', async () => {
  const creds = memberCredentialGap();
  test.skip(!creds.ok, `BLOCKED BOOK-01: missing ${creds.missing.join(', ')}`);
  const client = await memberClient();
  const result = await bookOneSession(client);
  if (result.blocked) test.skip(true, result.blocked);
  if (!result.bookingId) throw new Error('BOOK-01 create_customer_booking did not return a booking id');
});
