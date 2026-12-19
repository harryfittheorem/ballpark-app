/**
 * BILL-23. P0. Success card 4242 4242 4242 4242.
 * https://docs.stripe.com/testing
 *
 * Posts one e2e- scheduled_charge_id twice. Never posts {}.
 * The first call must collect a succeeded test PaymentIntent and mark the
 * charge paid. The second call must not collect again.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { test } from '../fixtures.mjs';
import { missingGithubSecrets } from '../env-guard.mjs';
import { MEMBER_FAMILY_ID, MEMBER_MEMBERSHIP_ID, regressionLocationId } from '../member-session.mjs';
import { testCard } from '../test-cards.mjs';

const FUNCTION_PATH = '/functions/v1/collect-scheduled-charges';
const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const AMOUNT_CENTS = 100;

function adminClient() {
  return createClient(process.env.REGRESSION_SUPABASE_URL, process.env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

function redact(value) {
  return JSON.stringify(value).replace(/[sr]k_(?:live|test)_[A-Za-z0-9]+/g, '[redacted]');
}

async function stripeForm(path, account, body) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('BILL-23: STRIPE_SECRET_KEY is not set');
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Account': account,
    },
    body: new URLSearchParams(body),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`BILL-23 Stripe ${path} failed: ${payload?.error?.message ?? response.status}`);
  }
  return payload;
}

async function stripeGet(path, account) {
  const key = process.env.STRIPE_SECRET_KEY;
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${key}`, 'Stripe-Account': account },
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`BILL-23 Stripe read ${path} failed: ${payload?.error?.message ?? response.status}`);
  }
  return payload;
}

test('BILL-23 collecting one e2e scheduled charge twice does not charge it again', async ({ request, page }) => {
  test.setTimeout(90_000);
  const missing = missingGithubSecrets(process.env).map((secret) => secret.name);
  const deployed = process.env.REGRESSION_SINGLE_CHARGE_DEPLOYED === 'true';
  const reasons = [];
  if (missing.length) reasons.push(`missing ${missing.join(', ')}`);
  if (!deployed) reasons.push('REGRESSION_SINGLE_CHARGE_DEPLOYED is not true (the single-charge parameter is not deployed)');
  test.skip(reasons.length > 0, `BLOCKED BILL-23: ${reasons.join('; ')}. POST ${FUNCTION_PATH} with {"scheduled_charge_id":"<e2e- charge uuid>"} only. Do not POST {}.`);

  const admin = adminClient();
  const startedAt = new Date().toISOString();
  const { data: family, error: familyError } = await admin
    .from('families')
    .select('stripe_connected_customer_id')
    .eq('id', MEMBER_FAMILY_ID)
    .single();
  if (familyError) throw new Error(`BILL-23 family: ${familyError.message}`);
  const previousCustomer = family.stripe_connected_customer_id;
  let account = null;
  const { data: before } = await admin.from('memberships').select('status, payment_failed_at').eq('id', MEMBER_MEMBERSHIP_ID).maybeSingle();
  const { data: location, error: locationError } = await admin
    .from('locations')
    .select('stripe_account_id')
    .eq('id', regressionLocationId())
    .single();
  if (locationError || !location?.stripe_account_id) {
    throw new Error('BILL-23: the regression location has no Stripe connected account');
  }
  account = location.stripe_account_id;
  testCard('success');
  let chargeId = null;
  let customerId = null;
  let paymentIntentId = null;

  try {
    // tok_visa is Stripe's test token for 4242424242424242. Raw PANs are rejected by the API.
    const paymentMethod = await stripeForm('payment_methods', account, {
      type: 'card',
      'card[token]': 'tok_visa',
    });
    const customer = await stripeForm('customers', account, {
      email: 'e2e-parent-plano@ballpark.test',
      name: 'e2e-Parent Plano',
    });
    customerId = customer.id;
    await stripeForm(`payment_methods/${paymentMethod.id}/attach`, account, { customer: customerId });
    await stripeForm(`customers/${customerId}`, account, {
      'invoice_settings[default_payment_method]': paymentMethod.id,
    });
    const linked = await admin.from('families').update({ stripe_connected_customer_id: customerId }).eq('id', MEMBER_FAMILY_ID);
    if (linked.error) throw new Error(`BILL-23 family link: ${linked.error.message}`);

    const inserted = await admin.from('scheduled_charges').insert({
      tenant_id: TENANT_ID,
      family_id: MEMBER_FAMILY_ID,
      membership_id: MEMBER_MEMBERSHIP_ID,
      amount_cents: AMOUNT_CENTS,
      charge_date: new Date().toISOString().slice(0, 10),
      status: 'pending',
    }).select('id').single();
    if (inserted.error) throw new Error(`BILL-23 charge insert: ${inserted.error.message}`);
    chargeId = inserted.data.id;

    const url = `${process.env.REGRESSION_SUPABASE_URL}${FUNCTION_PATH}`;
    const headers = {
      Authorization: `Bearer ${process.env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    };
    const payload = JSON.stringify({ scheduled_charge_id: chargeId });
    const first = await request.post(url, { headers, data: payload });
    const second = await request.post(url, { headers, data: payload });
    const firstBody = await first.json();
    const secondBody = await second.json();
    console.log(`BILL-23 first status=${first.status()} body=${redact(firstBody)}`);
    console.log(`BILL-23 second status=${second.status()} body=${redact(secondBody)}`);

    const row = await admin.from('scheduled_charges').select('status, stripe_payment_intent_id').eq('id', chargeId).single();
    if (row.error) throw new Error(`BILL-23 charge read: ${row.error.message}`);
    paymentIntentId = row.data.stripe_payment_intent_id;
    console.log(`BILL-23 charge status=${row.data.status} payment_intent=${paymentIntentId ?? 'none'}`);

    if (first.status() !== 200 || firstBody.collected !== 1) {
      throw new Error(`BILL-23 first call did not collect: status=${first.status()} body=${redact(firstBody)}`);
    }
    if (row.data.status !== 'paid' || !paymentIntentId) {
      throw new Error(`BILL-23 charge was not marked paid: status=${row.data.status} payment_intent=${paymentIntentId ?? 'none'}`);
    }
    const intent = await stripeGet(`payment_intents/${paymentIntentId}`, account);
    console.log(`BILL-23 payment_intent=${intent.id} stripe_status=${intent.status}`);
    if (intent.status !== 'succeeded') {
      throw new Error(`BILL-23 PaymentIntent ${intent.id} status is ${intent.status}`);
    }
    const secondCollected = secondBody.collected ?? 0;
    if (second.status() === 200 && secondCollected > 0) {
      throw new Error(`BILL-23 second call collected again: status=${second.status()} body=${redact(secondBody)}`);
    }
  } finally {
    if (chargeId) {
      await admin.from('payment_events').delete().eq('family_id', MEMBER_FAMILY_ID).eq('amount_cents', AMOUNT_CENTS).gte('created_at', startedAt);
      await admin.from('scheduled_charges').delete().eq('id', chargeId);
    }
    if (before) {
      await admin.from('memberships').update({
        status: before.status,
        payment_failed_at: before.payment_failed_at,
      }).eq('id', MEMBER_MEMBERSHIP_ID);
    }
    await admin.from('families').update({ stripe_connected_customer_id: previousCustomer }).eq('id', MEMBER_FAMILY_ID);
    if (paymentIntentId && account && process.env.STRIPE_SECRET_KEY) {
      const refundResponse = await fetch('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Stripe-Account': account,
        },
        body: new URLSearchParams({ payment_intent: paymentIntentId }),
      });
      const refundPayload = await refundResponse.json().catch(() => null);
      if (!refundResponse.ok) {
        const message = refundPayload?.error?.message ?? refundResponse.statusText;
        throw new Error(`BILL-23 cleanup refund failed for ${paymentIntentId}: status=${refundResponse.status} ${message}`);
      }
    }
    if (customerId && account && process.env.STRIPE_SECRET_KEY) {
      await fetch(`https://api.stripe.com/v1/customers/${customerId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
          'Stripe-Account': account,
        },
      }).catch(() => {});
    }
    await page.goto('/api/health');
  }
});
