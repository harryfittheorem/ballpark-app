import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PROCESSING_FEE_CONFIG,
  buildStatementDescriptorSuffix,
  calculateOneOffApplicationFeeCents,
  formatProcessingFeeSummary,
  getRecurringApplicationFeePercent,
  normalizeProcessingFeeConfig,
  validateProcessingFeeConfigInput,
} from '../lib/stripe/processingFees';
import {
  buildAccountSessionParams,
  buildOptionAAccountParams,
} from '../lib/stripe/connectAccount';

test('Option A blended processing fee defaults and math', () => {
  assert.deepEqual(DEFAULT_PROCESSING_FEE_CONFIG, {
    one_off_percent: 3.49,
    one_off_fixed_cents: 30,
    recurring_percent: 3.5,
  });

  // $100.00 one-off card charge -> 3.49% ($3.49) + $0.30 = $3.79 (379 cents)
  assert.equal(calculateOneOffApplicationFeeCents(10000, DEFAULT_PROCESSING_FEE_CONFIG), 379);
  // $250.00 one-off -> round(25000 * 0.0349) + 30 = 873 + 30 = 903 cents
  assert.equal(calculateOneOffApplicationFeeCents(25000, DEFAULT_PROCESSING_FEE_CONFIG), 903);
  // Never exceeds the charge amount and handles zero/negative safely
  assert.equal(calculateOneOffApplicationFeeCents(20, DEFAULT_PROCESSING_FEE_CONFIG), 20);
  assert.equal(calculateOneOffApplicationFeeCents(0, DEFAULT_PROCESSING_FEE_CONFIG), 0);
  assert.equal(calculateOneOffApplicationFeeCents(-500, DEFAULT_PROCESSING_FEE_CONFIG), 0);

  // Recurring subscription default is 3.50% flat
  assert.equal(getRecurringApplicationFeePercent(DEFAULT_PROCESSING_FEE_CONFIG), 3.5);
  assert.equal(
    formatProcessingFeeSummary(DEFAULT_PROCESSING_FEE_CONFIG),
    '3.49% + $0.30 one-off · 3.50% recurring',
  );
});

test('processing fee normalization and validation guardrails', () => {
  assert.deepEqual(normalizeProcessingFeeConfig(null), DEFAULT_PROCESSING_FEE_CONFIG);
  assert.deepEqual(
    normalizeProcessingFeeConfig({ one_off_percent: '2.9', one_off_fixed_cents: '25', recurring_percent: 3.25 }),
    { one_off_percent: 2.9, one_off_fixed_cents: 25, recurring_percent: 3.25 },
  );
  // Out-of-range values fall back to defaults on normalize
  assert.deepEqual(
    normalizeProcessingFeeConfig({ one_off_percent: 99, one_off_fixed_cents: -1, recurring_percent: -5 }),
    DEFAULT_PROCESSING_FEE_CONFIG,
  );

  // Validation rejects invalid values explicitly
  const badPct = validateProcessingFeeConfigInput({ one_off_percent: 30, one_off_fixed_cents: 30, recurring_percent: 3.5 });
  assert.equal(badPct.ok, false);
  const badFixed = validateProcessingFeeConfigInput({ one_off_percent: 3.49, one_off_fixed_cents: 30.5, recurring_percent: 3.5 });
  assert.equal(badFixed.ok, false);
  const good = validateProcessingFeeConfigInput({ one_off_percent: 3.25, one_off_fixed_cents: 25, recurring_percent: 3.4 });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.deepEqual(good.config, { one_off_percent: 3.25, one_off_fixed_cents: 25, recurring_percent: 3.4 });
  }
});

test('buildStatementDescriptorSuffix enforces Stripe ASCII and 22-char rules', () => {
  assert.equal(buildStatementDescriptorSuffix('Clearwater'), 'Clearwater');
  assert.equal(
    buildStatementDescriptorSuffix('Infinite Hitting — Clearwater North Facility'),
    'Infinite Hitting Clear',
  );
  assert.equal(buildStatementDescriptorSuffix('IH <Tampa> * "West"'), 'IH Tampa West');
  assert.equal(buildStatementDescriptorSuffix('12345'), undefined);
  assert.equal(buildStatementDescriptorSuffix(''), undefined);
  assert.equal(buildStatementDescriptorSuffix(null), undefined);
});

test('Option A connected account and Account Session params match embedded Clubhouse Payments spec', () => {
  const acctParams = buildOptionAAccountParams({
    tenantId: 'tenant-1',
    locationId: 'loc-1',
    locationName: 'Clearwater',
    ownerEmail: 'owner@example.com',
  });
  assert.equal(acctParams.get('country'), 'US');
  assert.equal(acctParams.get('capabilities[card_payments][requested]'), 'true');
  assert.equal(acctParams.get('capabilities[transfers][requested]'), 'true');
  assert.equal(acctParams.get('controller[fees][payer]'), 'application');
  assert.equal(acctParams.get('controller[losses][payments]'), 'application');
  assert.equal(acctParams.get('controller[stripe_dashboard][type]'), 'none');
  assert.equal(acctParams.get('controller[requirement_collection]'), 'stripe');
  assert.equal(acctParams.get('business_profile[name]'), 'Clearwater');
  assert.equal(acctParams.get('email'), 'owner@example.com');

  const onboardingSession = buildAccountSessionParams('acct_123', 'onboarding');
  assert.equal(onboardingSession.get('account'), 'acct_123');
  assert.equal(onboardingSession.get('components[account_onboarding][enabled]'), 'true');
  assert.equal(onboardingSession.get('components[notification_banner][enabled]'), 'true');
  assert.equal(onboardingSession.get('components[payouts][enabled]'), null);

  const dashboardSession = buildAccountSessionParams('acct_123', 'dashboard', true);
  assert.equal(dashboardSession.get('components[balances][enabled]'), 'true');
  assert.equal(dashboardSession.get('components[payouts][enabled]'), 'true');
  assert.equal(dashboardSession.get('components[documents][enabled]'), 'true');
  assert.equal(dashboardSession.get('components[account_management][enabled]'), 'true');

  const legacyFallbackSession = buildAccountSessionParams('acct_123', 'dashboard', false);
  assert.equal(legacyFallbackSession.get('components[balances][enabled]'), 'true');
  assert.equal(legacyFallbackSession.get('components[account_management][enabled]'), null);
});

test('structural invariants: no external Stripe dashboard links, Destination Charges on subscriptions, payout/dispute webhooks', () => {
  const repoRoot = path.resolve(__dirname, '../..');

  const paymentsContent = fs.readFileSync(
    path.join(repoRoot, 'portal/app/owner/payments/PaymentsContent.tsx'),
    'utf8',
  );
  assert.doesNotMatch(paymentsContent, /dashboard\.stripe\.com/);
  assert.match(paymentsContent, /EmbeddedConnectWorkspace/);

  const createSub = fs.readFileSync(
    path.join(repoRoot, 'supabase/functions/stripe-create-subscription/index.ts'),
    'utf8',
  );
  assert.match(createSub, /getRecurringApplicationFeePercent/);
  assert.match(createSub, /'on_behalf_of': connectedAccountId/);
  assert.match(createSub, /'transfer_data\[destination\]': connectedAccountId/);
  assert.match(createSub, /agreementIfSchemaReady/);
  assert.doesNotMatch(createSub, /fee_percent.*6/);

  const webhook = fs.readFileSync(
    path.join(repoRoot, 'supabase/functions/stripe-webhook/index.ts'),
    'utf8',
  );
  assert.match(webhook, /payout\.paid/);
  assert.match(webhook, /payout\.failed/);
  assert.match(webhook, /syncLocationDisputeAlert/);

  const billingSafety = fs.readFileSync(
    path.join(repoRoot, 'supabase/functions/_shared/billing-safety.ts'),
    'utf8',
  );
  assert.doesNotMatch(billingSafety, /refund_application_fee\s*:\s*['"]?true/);
});
