/**
 * BILL-18. A paused member and a payment-overdue member cannot book.
 * The parent is an e2e- record with no Stripe customer and no card.
 * Frisco Stripe Connect fields are not written.
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { test } from '@playwright/test';
import { assertSafeRegressionEnvironment } from '../env-guard.mjs';
import {
  assertFriscoStripeUnchanged,
  cleanBookingBlock,
  createBlockedParent,
  deleteBlockedParent,
  friscoStripeSnapshot,
  serviceAdmin,
} from '../batch-2b.mjs';
import { memberClient, memberCredentialGap, nextOpenPrivateSlot } from '../member-session.mjs';

const BLOCKED_STATUS = {
  paused: 'membership_paused',
  payment_overdue: 'membership_payment_overdue',
};

function parentClient(email, password) {
  assertSafeRegressionEnvironment(process.env);
  const url = process.env.REGRESSION_SUPABASE_URL;
  const anon = process.env.REGRESSION_SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  const client = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  return client.auth.signInWithPassword({ email, password }).then(({ data, error }) => {
    if (error || !data.session) throw new Error(`BILL-18 sign-in: ${error?.message ?? 'no session'}`);
    return client;
  });
}

test('BILL-18 overdue or paused member is blocked before a booking or a charge', async () => {
  const creds = memberCredentialGap();
  const admin = serviceAdmin();
  test.skip(!creds.ok || !admin, `BLOCKED BILL-18: missing ${creds.ok ? 'REGRESSION_SUPABASE_SERVICE_ROLE_KEY' : creds.missing.join(', ')}`);
  const stripeBefore = await friscoStripeSnapshot(admin);
  const record = await createBlockedParent(admin);
  const member = await memberClient();
  try {
    const parent = await parentClient(record.email, record.password);
    const open = await nextOpenPrivateSlot(member);
    for (const status of ['paused', 'payment_overdue']) {
      const updated = await admin.from('memberships').update({ status }).eq('id', record.membershipId);
      if (updated.error) throw new Error(`BILL-18 membership ${status}: ${updated.error.message}`);
      const eligibility = await parent.rpc('check_booking_eligibility', { p_kid_id: record.kidId });
      const reason = cleanBookingBlock(eligibility.data) || cleanBookingBlock(eligibility.error?.message);
      if (reason !== BLOCKED_STATUS[status]) {
        throw new Error(`BILL-18 ${status}: eligibility was ${reason ?? eligibility.error?.message ?? JSON.stringify(eligibility.data)} instead of ${BLOCKED_STATUS[status]}`);
      }
      if (eligibility.data?.eligible === true) {
        throw new Error(`BILL-18 ${status}: check_booking_eligibility said the member can book`);
      }
      if (open.slot) {
        const booked = await parent.rpc('create_customer_booking', {
          p_kid_id: record.kidId,
          p_location_id: open.locationId,
          p_session_type_id: open.slot.sessionTypeId,
          p_scheduled_start: open.slot.start,
          p_request_id: randomUUID(),
          p_coach_id: open.slot.coachId,
        });
        const bookingId = booked.data?.booking?.id ?? null;
        if (bookingId) {
          await parent.rpc('cancel_booking', { p_booking_id: bookingId, p_reason: 'e2e regression cleanup', p_override: false });
          throw new Error(`BILL-18 ${status}: create_customer_booking created ${bookingId}`);
        }
        const bookReason = cleanBookingBlock(booked.error?.message);
        if (booked.error && !bookReason && !/slot_not_available/.test(booked.error.message)) {
          throw new Error(`BILL-18 ${status}: create_customer_booking: ${booked.error.message}`);
        }
      }
      const rows = await admin.from('bookings').select('id').eq('kid_id', record.kidId);
      if (rows.error) throw new Error(`BILL-18 bookings: ${rows.error.message}`);
      if (rows.data?.length) throw new Error(`BILL-18 ${status}: a booking row was left behind`);
    }
    const charges = await admin.from('payment_events').select('id').eq('family_id', record.familyId);
    if (charges.error) throw new Error(`BILL-18 payments: ${charges.error.message}`);
    if (charges.data?.length) throw new Error('BILL-18: the blocked booking created a payment_events row');
    const family = await admin.from('families').select('stripe_connected_customer_id').eq('id', record.familyId).maybeSingle();
    if (family.error) throw new Error(`BILL-18 family: ${family.error.message}`);
    if (family.data?.stripe_connected_customer_id) {
      throw new Error('BILL-18: the blocked parent has a Stripe customer');
    }
  } finally {
    await deleteBlockedParent(admin, record);
    assertFriscoStripeUnchanged(stripeBefore, await friscoStripeSnapshot(admin));
  }
});
