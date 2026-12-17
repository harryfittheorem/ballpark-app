/**
 * BILL-23. P0. Success card 4242 4242 4242 4242 only, if a charge is created.
 * https://docs.stripe.com/testing
 *
 * The daily collector charges every due balance in the project. Invoking it
 * would touch families that are not part of this run, so the spec stays blocked
 * until there is a trigger for one e2e- scheduled charge.
 */
import { test } from '@playwright/test';

test('BILL-23 a second collection of one e2e balance does not charge it again', async () => {
  test.skip(true, 'BLOCKED BILL-23: collect-scheduled-charges has no single-charge id. Running the daily job would collect non-e2e balances. Needs a trigger that accepts one e2e- scheduled_charges id and uses Stripe test mode only.');
});
