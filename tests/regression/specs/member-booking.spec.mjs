/**
 * BOOK-01. The parent signs in with REGRESSION_MEMBER_PASSWORD and calls
 * create_customer_booking, the same RPC as the mobile Book tab.
 * Parents cannot use the web portal.
 */
import { test } from '@playwright/test';
import { bookOneSession, memberClient, memberCredentialGap } from '../member-session.mjs';

test('BOOK-01 member books one open session through the mobile booking RPC', async () => {
  const creds = memberCredentialGap();
  test.skip(!creds.ok, `BLOCKED BOOK-01: missing ${creds.missing.join(', ')}`);
  const client = await memberClient();
  const result = await bookOneSession(client);
  if (result.blocked) test.skip(true, result.blocked);
  if (!result.bookingId) throw new Error('BOOK-01 create_customer_booking did not return a booking id');
  if (!result.cancelled) throw new Error('BOOK-01 could not cancel the e2e booking');
});
