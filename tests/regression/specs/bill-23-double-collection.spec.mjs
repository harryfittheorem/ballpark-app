/**
 * BILL-23. P0. Success card 4242 4242 4242 4242 only, if a charge is created.
 * https://docs.stripe.com/testing
 *
 * Collects one scheduled charge by id. The family email or parent name must
 * start with e2e-. The no-argument daily job is never called from this spec.
 * Stays blocked until the regression secrets exist and Harry has deployed
 * the single-charge parameter (REGRESSION_SINGLE_CHARGE_DEPLOYED=true).
 */
import { test } from '@playwright/test';
import { missingGithubSecrets } from '../env-guard.mjs';

const FUNCTION_PATH = '/functions/v1/collect-scheduled-charges';

test('BILL-23 collecting one e2e scheduled charge twice does not charge it again', async ({ request }) => {
  const missing = missingGithubSecrets(process.env).map((secret) => secret.name);
  const deployed = process.env.REGRESSION_SINGLE_CHARGE_DEPLOYED === 'true';
  const reasons = [];
  if (missing.length) reasons.push(`missing ${missing.join(', ')}`);
  if (!deployed) reasons.push('REGRESSION_SINGLE_CHARGE_DEPLOYED is not true (the single-charge parameter is not deployed)');
  test.skip(reasons.length > 0, `BLOCKED BILL-23: ${reasons.join('; ')}. POST ${FUNCTION_PATH} with {"scheduled_charge_id":"<e2e- charge uuid>"} only. Do not POST {}.`);

  const chargeId = process.env.REGRESSION_E2E_SCHEDULED_CHARGE_ID;
  test.skip(!chargeId, 'BLOCKED BILL-23: REGRESSION_E2E_SCHEDULED_CHARGE_ID is not set. It must be one pending scheduled_charges id whose family email or parent name starts with e2e-.');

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
  if (first.status() === 403 || second.status() === 403) {
    throw new Error(`BILL-23 refused: ${JSON.stringify(firstBody)} ${JSON.stringify(secondBody)}`);
  }
  const collected = (firstBody.collected ?? 0) + (secondBody.collected ?? 0);
  if (collected > 1) {
    throw new Error(`BILL-23 charged more than once: first=${firstBody.collected} second=${secondBody.collected}`);
  }
});
