/**
 * BILL-23. P0. Success card 4242 4242 4242 4242 only, if a charge is created.
 * https://docs.stripe.com/testing
 *
 * Posts one e2e- scheduled_charge_id twice. Never posts {}.
 * Stays blocked until REGRESSION_SINGLE_CHARGE_DEPLOYED=true.
 * When REGRESSION_E2E_SCHEDULED_CHARGE_ID is unset, the spec inserts one
 * pending charge for the e2e parent and deletes it afterwards.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { test } from '@playwright/test';
import { missingGithubSecrets } from '../env-guard.mjs';
import { MEMBER_FAMILY_ID, MEMBER_MEMBERSHIP_ID } from '../member-session.mjs';

const FUNCTION_PATH = '/functions/v1/collect-scheduled-charges';
const TENANT_ID = '00000000-0000-0000-0000-000000000001';

function adminClient() {
  return createClient(process.env.REGRESSION_SUPABASE_URL, process.env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

test('BILL-23 collecting one e2e scheduled charge twice does not charge it again', async ({ request }) => {
  const missing = missingGithubSecrets(process.env).map((secret) => secret.name);
  const deployed = process.env.REGRESSION_SINGLE_CHARGE_DEPLOYED === 'true';
  const reasons = [];
  if (missing.length) reasons.push(`missing ${missing.join(', ')}`);
  if (!deployed) reasons.push('REGRESSION_SINGLE_CHARGE_DEPLOYED is not true (the single-charge parameter is not deployed)');
  test.skip(reasons.length > 0, `BLOCKED BILL-23: ${reasons.join('; ')}. POST ${FUNCTION_PATH} with {"scheduled_charge_id":"<e2e- charge uuid>"} only. Do not POST {}.`);

  const admin = adminClient();
  const startedAt = new Date().toISOString();
  const existingId = process.env.REGRESSION_E2E_SCHEDULED_CHARGE_ID;
  let chargeId = existingId;
  let createdHere = false;
  const { data: before } = await admin.from('memberships').select('status, payment_failed_at').eq('id', MEMBER_MEMBERSHIP_ID).maybeSingle();

  try {
    if (!chargeId) {
      const { data, error } = await admin.from('scheduled_charges').insert({
        tenant_id: TENANT_ID,
        family_id: MEMBER_FAMILY_ID,
        membership_id: MEMBER_MEMBERSHIP_ID,
        amount_cents: 100,
        charge_date: new Date().toISOString().slice(0, 10),
        status: 'pending',
      }).select('id').single();
      if (error) throw new Error(`BILL-23 could not insert an e2e scheduled charge: ${error.message}`);
      chargeId = data.id;
      createdHere = true;
    }

    const url = `${process.env.REGRESSION_SUPABASE_URL}${FUNCTION_PATH}`;
    const headers = {
      Authorization: `Bearer ${process.env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    };
    const body = JSON.stringify({ scheduled_charge_id: chargeId });
    const first = await request.post(url, { headers, data: body });
    const second = await request.post(url, { headers, data: body });
    const firstBody = await first.json();
    const secondBody = await second.json();
    if (first.status() === 401 || second.status() === 401) {
      throw new Error(`BILL-23 unauthorized: ${JSON.stringify(firstBody)} ${JSON.stringify(secondBody)}`);
    }
    if (first.status() === 403 || second.status() === 403) {
      throw new Error(`BILL-23 refused: ${JSON.stringify(firstBody)} ${JSON.stringify(secondBody)}`);
    }
    const collected = (firstBody.collected ?? 0) + (secondBody.collected ?? 0);
    if (collected > 1) {
      throw new Error(`BILL-23 charged more than once: first=${firstBody.collected} second=${secondBody.collected}`);
    }
  } finally {
    if (createdHere && chargeId) {
      await admin.from('payment_events').delete().eq('membership_id', MEMBER_MEMBERSHIP_ID).eq('family_id', MEMBER_FAMILY_ID).eq('amount_cents', 100).eq('status', 'failed').gte('created_at', startedAt);
      await admin.from('scheduled_charges').delete().eq('id', chargeId);
    }
    if (before && createdHere) {
      await admin.from('memberships').update({
        status: before.status,
        payment_failed_at: before.payment_failed_at,
      }).eq('id', MEMBER_MEMBERSHIP_ID);
    }
  }
});
