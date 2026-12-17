/**
 * BOOK-02. The parent signs in with REGRESSION_MEMBER_PASSWORD and calls
 * join_waitlist, the same RPC as the mobile app. The web portal is not used.
 * The entry is left afterwards.
 */
import { test } from '@playwright/test';
import { joinWaitlistOnce, memberClient, memberCredentialGap } from '../member-session.mjs';

test('BOOK-02 waitlist join uses the mobile RPC and does not pass position 2', async () => {
  const creds = memberCredentialGap();
  test.skip(!creds.ok, `BLOCKED BOOK-02: missing ${creds.missing.join(', ')}`);
  const client = await memberClient();
  const result = await joinWaitlistOnce(client);
  if (result.blocked) test.skip(true, result.blocked);
  if (!result.thirdRejected) throw new Error('BOOK-02 a third join was accepted past the two-spot cap');
});
