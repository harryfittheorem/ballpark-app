import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chargeToolNames,
  cleanBookingBlock,
  parseCollectedDollars,
  sumPaidCents,
  weeklyVisitAward,
  assertFriscoStripeUnchanged,
} from './batch-2b.mjs';

test('a checked-in visit awards 2, then 3, then 5 points', () => {
  assert.equal(weeklyVisitAward(1), 2);
  assert.equal(weeklyVisitAward(2), 3);
  assert.equal(weeklyVisitAward(3), 5);
  assert.equal(weeklyVisitAward(6), 5);
});

test('paused and overdue booking failures are the clean block', () => {
  assert.equal(cleanBookingBlock('membership_paused'), 'membership_paused');
  assert.equal(cleanBookingBlock({ reason: 'membership_payment_overdue', eligible: false }), 'membership_payment_overdue');
  assert.equal(cleanBookingBlock('slot_not_available'), null);
  assert.equal(cleanBookingBlock('no_session_credits'), null);
});

test('portal session tools that charge are named and propose tools are not', () => {
  assert.deepEqual(
    chargeToolNames(['propose_create_booking', 'get_schedule', 'payment_retry', 'payment_waive', 'pos_checkout', 'refund_payment']),
    ['payment_retry', 'payment_waive', 'pos_checkout', 'refund_payment'],
  );
  assert.deepEqual(chargeToolNames(['propose_pause_membership', 'propose_update_member_details']), []);
});

test('the payments ledger sum ignores unpaid rows and rejects NaN', () => {
  assert.equal(sumPaidCents([
    { status: 'paid', amount_cents: 2500 },
    { status: 'failed', amount_cents: 9000 },
    { status: 'paid', amount_cents: 500 },
  ]), 3000);
  assert.throws(() => sumPaidCents([{ status: 'paid', amount_cents: 'nope' }]), /not a number/);
  assert.equal(parseCollectedDollars('Total Collected\n$30.00'), 30);
  assert.equal(parseCollectedDollars('Total Collected\n$1,250.50'), 1250.5);
  assert.equal(parseCollectedDollars('Total Collected\n$NaN'), null);
});

test('a Frisco Connect snapshot mismatch is refused without printing the account id', () => {
  const before = { stripe_account_id: 'acct_test_hidden', stripe_onboarding_status: 'connected' };
  assert.doesNotThrow(() => assertFriscoStripeUnchanged(before, { ...before }));
  assert.throws(
    () => assertFriscoStripeUnchanged(before, { ...before, stripe_account_id: 'acct_other' }),
    (error) => {
      assert.match(error.message, /Stripe Connect fields changed/);
      assert.equal(error.message.includes('acct_'), false);
      return true;
    },
  );
});
