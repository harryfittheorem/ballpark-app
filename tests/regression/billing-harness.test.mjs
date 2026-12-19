import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { packSizeFromName, stripeSignatureHeader } from './billing-harness.mjs';
import { deleteEnrollmentByEmail } from './enroll-form.mjs';

test('pack size is read from a plan name and nowhere else', () => {
  assert.equal(packSizeFromName('4-Pack Lessons'), 4);
  assert.equal(packSizeFromName('8 pack'), 8);
  assert.equal(packSizeFromName('12 sessions'), 12);
  assert.equal(packSizeFromName('Elite — Unlimited'), null);
  assert.equal(packSizeFromName(''), null);
});

test('webhook signatures use the raw secret and the Stripe t.payload string', () => {
  const body = '{"id":"evt_e2e"}';
  const header = stripeSignatureHeader('whsec_fixture', body, 1_700_000_000);
  const expected = createHmac('sha256', 'whsec_fixture').update(`1700000000.${body}`).digest('hex');
  assert.equal(header, `t=1700000000,v1=${expected}`);
});

test('enrollment cleanup refuses the shared parent and any non-e2e email', async () => {
  await assert.rejects(
    () => deleteEnrollmentByEmail('e2e-parent-plano@ballpark.test'),
    /shared e2e parent/,
  );
  await assert.rejects(
    () => deleteEnrollmentByEmail('parent@example.com'),
    /does not start with e2e-/,
  );
});
