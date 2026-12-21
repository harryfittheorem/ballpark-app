/**
 * BOOK-02. The parent signs in through Supabase and calls join_waitlist,
 * then leave_waitlist. The slot key is <coach_id>_<ISO start, no ms>.
 * Parents cannot use the web portal.
 *
 * Joining twice from one family returns the existing entry, so this spec
 * does not assert a third-join rejection. That case needs two more e2e
 * families, which are not approved.
 */
import { test } from '../fixtures.mjs';
import { joinAndLeaveWaitlist, memberClient, memberCredentialGap } from '../member-session.mjs';

test('BOOK-02 member joins and leaves a Frisco waitlist through the mobile RPCs', async ({ page }) => {
  const creds = memberCredentialGap();
  test.skip(!creds.ok, `BLOCKED BOOK-02: missing ${creds.missing.join(', ')}`);
  const client = await memberClient();
  const result = await joinAndLeaveWaitlist(client);
  if (result.blocked) test.skip(true, result.blocked);
  if (!result.entryId) throw new Error('BOOK-02 join_waitlist did not return an entry id');
  await page.goto('/api/health');
});

test('BOOK-02 a third family joining a full waitlist is rejected', async () => {
  test.skip(true, 'BLOCKED BOOK-02: the two-spot cap counts entries across families, and joining twice from one family returns the existing entry. Asserting a rejected third join needs two more e2e families, which are not approved.');
});
