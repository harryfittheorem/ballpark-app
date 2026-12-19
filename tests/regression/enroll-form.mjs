/**
 * The kiosk enroll card is the only place these placeholders are filled.
 * getByPlaceholder('Carlos') also matches "Carlos Martinez" elsewhere on the
 * portal, and a retry can see the previous page plus the new one.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { cancelTestSubscription, deleteTestCustomer } from './stripe-test.mjs';

/** Shared booking fixture. Cleanup must never remove this parent. */
const PROTECTED_PARENT_EMAIL = 'e2e-parent-plano@ballpark.test';

export function kioskSection(page, label) {
  return page.locator('.gx-kiosk-card').last()
    .getByText(label, { exact: true })
    .locator('xpath=following-sibling::*[1]');
}

export function kioskInput(page, sectionLabel, placeholder) {
  return kioskSection(page, sectionLabel).locator(`input[placeholder="${placeholder}"]`);
}

export async function membershipStatusesForEmail(email, env = process.env) {
  const url = env.REGRESSION_SUPABASE_URL;
  const key = env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !email) return [];
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data: families, error } = await admin.from('families').select('id').eq('parent_email', email);
  if (error) throw new Error(`membership lookup: ${error.message}`);
  const statuses = [];
  for (const family of families ?? []) {
    const { data, error: membershipError } = await admin.from('memberships').select('id, status').eq('family_id', family.id);
    if (membershipError) throw new Error(`membership lookup: ${membershipError.message}`);
    statuses.push(...(data ?? []));
  }
  return statuses;
}

function adminClient(env = process.env) {
  const url = env.REGRESSION_SUPABASE_URL;
  const key = env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

export async function paymentEventsForEmail(email, env = process.env) {
  const admin = adminClient(env);
  if (!admin || !email) return [];
  const { data: families, error } = await admin.from('families').select('id').eq('parent_email', email);
  if (error) throw new Error(`payment_events lookup: ${error.message}`);
  const events = [];
  for (const family of families ?? []) {
    const { data, error: eventError } = await admin.from('payment_events')
      .select('id, status, amount_cents, stripe_invoice_id, stripe_payment_intent_id, membership_id')
      .eq('family_id', family.id);
    if (eventError) throw new Error(`payment_events lookup: ${eventError.message}`);
    events.push(...(data ?? []));
  }
  return events;
}

export async function adjustmentsForPaymentEvents(paymentEventIds, env = process.env) {
  const admin = adminClient(env);
  if (!admin || !paymentEventIds?.length) return [];
  const { data, error } = await admin.from('billing_adjustments')
    .select('id, kind, amount_cents, state, stripe_object_id, payment_event_id, reason')
    .in('payment_event_id', paymentEventIds);
  if (error) throw new Error(`billing_adjustments lookup: ${error.message}`);
  return data ?? [];
}

export async function billingContextForEmail(email, env = process.env) {
  const admin = adminClient(env);
  if (!admin || !email) return null;
  const { data: families, error } = await admin.from('families')
    .select('id, primary_location_id, stripe_connected_customer_id')
    .eq('parent_email', email);
  if (error) throw new Error(`billing lookup: ${error.message}`);
  const family = families?.[0];
  if (!family) return null;
  let account = null;
  if (family.primary_location_id) {
    const { data: location, error: locationError } = await admin.from('locations')
      .select('stripe_account_id')
      .eq('id', family.primary_location_id)
      .maybeSingle();
    if (locationError) throw new Error(`billing lookup: ${locationError.message}`);
    account = location?.stripe_account_id ?? null;
  }
  const { data: memberships, error: membershipError } = await admin.from('memberships')
    .select('id, status, plan_type, plan_name, amount_cents, sessions_total, sessions_remaining, stripe_subscription_id')
    .eq('family_id', family.id);
  if (membershipError) throw new Error(`billing lookup: ${membershipError.message}`);
  return {
    familyId: family.id,
    account,
    customerId: family.stripe_connected_customer_id,
    memberships: memberships ?? [],
  };
}

async function cancelFamilySubscriptions(admin, family) {
  const { data: memberships, error } = await admin.from('memberships')
    .select('id, stripe_subscription_id')
    .eq('family_id', family.id);
  if (error) throw new Error(`cleanup memberships: ${error.message}`);
  const subscriptionIds = (memberships ?? []).map((row) => row.stripe_subscription_id).filter(Boolean);
  if (!subscriptionIds.length) return;
  let account = null;
  if (family.primary_location_id) {
    const { data: location, error: locationError } = await admin.from('locations')
      .select('stripe_account_id')
      .eq('id', family.primary_location_id)
      .maybeSingle();
    if (locationError) throw new Error(`cleanup location: ${locationError.message}`);
    account = location?.stripe_account_id ?? null;
  }
  if (!account) {
    throw new Error(`cleanup: subscriptions ${subscriptionIds.join(', ')} have no Stripe connected account`);
  }
  for (const subscriptionId of subscriptionIds) {
    await cancelTestSubscription(account, subscriptionId);
  }
}

export async function deleteEnrollmentByEmail(email, env = process.env) {
  if (!email) return;
  if (email === PROTECTED_PARENT_EMAIL) {
    throw new Error('refusing to delete the shared e2e parent fixture');
  }
  if (!String(email).startsWith('e2e-')) {
    throw new Error('refusing to delete an enrollment whose email does not start with e2e-');
  }
  const admin = adminClient(env);
  if (!admin) return;
  const { data: families, error } = await admin.from('families')
    .select('id, primary_location_id, stripe_connected_customer_id, parent_user_id')
    .eq('parent_email', email);
  if (error) throw new Error(`cleanup families: ${error.message}`);
  for (const family of families ?? []) {
    const customerId = family.stripe_connected_customer_id;
    let account = null;
    if (family.primary_location_id && customerId) {
      const { data: location, error: locationError } = await admin.from('locations')
        .select('stripe_account_id')
        .eq('id', family.primary_location_id)
        .maybeSingle();
      if (locationError) throw new Error(`cleanup location: ${locationError.message}`);
      account = location?.stripe_account_id ?? null;
    }
    await cancelFamilySubscriptions(admin, family);
    const charges = await admin.from('scheduled_charges').delete().eq('family_id', family.id);
    if (charges.error) throw new Error(`cleanup scheduled_charges: ${charges.error.message}`);
    // billing_adjustments cannot be deleted, and they reference the paid receipt.
    // Leave that receipt, its membership, the family, and the Stripe customer.
    const { data: payments, error: paymentReadError } = await admin.from('payment_events')
      .select('id')
      .eq('family_id', family.id);
    if (paymentReadError) throw new Error(`cleanup payment_events: ${paymentReadError.message}`);
    const paymentIds = (payments ?? []).map((row) => row.id);
    let keptForAdjustments = false;
    if (paymentIds.length) {
      const adjustments = await admin.from('billing_adjustments').select('id').in('payment_event_id', paymentIds);
      const missingTable = adjustments.error
        && /schema cache|Could not find the table|does not exist/i.test(adjustments.error.message);
      if (adjustments.error && !missingTable) {
        throw new Error(`cleanup billing_adjustments: ${adjustments.error.message}`);
      }
      keptForAdjustments = !missingTable && (adjustments.data ?? []).length > 0;
    }
    if (keptForAdjustments) {
      console.log(`cleanup left family ${family.id} because billing_adjustments retain its paid receipt`);
      continue;
    }
    const payment = await admin.from('payment_events').delete().eq('family_id', family.id);
    if (payment.error && /billing_adjustments_payment_event_id_fkey/.test(payment.error.message)) {
      // A refund webhook can write the adjustment after the first lookup.
      console.log(`cleanup left family ${family.id} because billing_adjustments retain its paid receipt`);
      continue;
    }
    if (payment.error) throw new Error(`cleanup payment_events: ${payment.error.message}`);
    const memberships = await admin.from('memberships').delete().eq('family_id', family.id);
    if (memberships.error) throw new Error(`cleanup memberships: ${memberships.error.message}`);
    const kids = await admin.from('kids').delete().eq('family_id', family.id);
    if (kids.error) throw new Error(`cleanup kids: ${kids.error.message}`);
    const removed = await admin.from('families').delete().eq('id', family.id);
    if (removed.error) throw new Error(`cleanup family: ${removed.error.message}`);
    if (customerId) {
      if (!account) throw new Error(`cleanup: customer ${customerId} has no Stripe connected account`);
      await deleteTestCustomer(account, customerId);
    }
    if (family.parent_user_id) {
      const { error: userError } = await admin.auth.admin.deleteUser(family.parent_user_id);
      if (userError && !/not found/i.test(userError.message)) {
        throw new Error(`cleanup auth user: ${userError.message}`);
      }
    }
  }
}
