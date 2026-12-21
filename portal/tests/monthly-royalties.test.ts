import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ROYALTY_RATE,
  buildRoyaltyAchPaymentIntentParams,
  buildRoyaltyAchSetupIntentParams,
  buildRoyaltyIdempotencyKey,
  checkChargeEligibility,
  computeLocationRoyaltyNumbers,
  deriveFranchisorAccountStatus,
  deriveStatementStatus,
  formatCentsUsd,
  getDefaultBillingMonth,
  isStatementEditable,
  parseBillingMonth,
  resolveRoyaltyRate,
  shiftBillingMonth,
} from '../lib/royalties/calculations';

test('parseBillingMonth, getDefaultBillingMonth, and shiftBillingMonth handle UTC boundaries', () => {
  const now = new Date('2026-12-20T15:00:00.000Z');
  assert.equal(getDefaultBillingMonth(now), '2026-11');

  const nov = parseBillingMonth('2026-11', now);
  assert.ok(nov);
  assert.equal(nov.periodStartIso, '2026-11-01T00:00:00.000Z');
  assert.equal(nov.periodEndIso, '2026-12-01T00:00:00.000Z');
  assert.equal(nov.label, 'November 2026');
  assert.equal(nov.isClosed, true);

  const dec = parseBillingMonth('2026-12', now);
  assert.ok(dec);
  assert.equal(dec.periodStartIso, '2026-12-01T00:00:00.000Z');
  assert.equal(dec.periodEndIso, '2027-01-01T00:00:00.000Z');
  assert.equal(dec.isClosed, false);

  assert.equal(shiftBillingMonth('2026-01', -1), '2025-12');
  assert.equal(shiftBillingMonth('2026-12', 1), '2027-01');
  assert.equal(parseBillingMonth('2026-13', now), null);
  assert.equal(parseBillingMonth('invalid', now), null);
});

test('resolveRoyaltyRate defaults to 6% and ignores legacy per_transaction 2.5% config', () => {
  assert.equal(DEFAULT_ROYALTY_RATE, 0.06);

  // Legacy per_transaction seed should not override monthly 6% default
  assert.equal(
    resolveRoyaltyRate({
      overrideRate: null,
      tenantRoyaltyConfig: { model: 'per_transaction', rate: 0.025 },
    }),
    0.06,
  );

  // Explicit tenant_config override wins
  assert.equal(
    resolveRoyaltyRate({
      overrideRate: 0.075,
      tenantRoyaltyConfig: { model: 'monthly_gross', rate: 0.05 },
      defaultRate: 0.06,
    }),
    0.075,
  );

  // monthly_gross model on tenants.royalty_config applies when no override
  assert.equal(
    resolveRoyaltyRate({
      overrideRate: null,
      tenantRoyaltyConfig: { model: 'monthly_gross', rate: 0.055 },
      defaultRate: 0.06,
    }),
    0.055,
  );

  // HQ default rate applies otherwise
  assert.equal(
    resolveRoyaltyRate({
      overrideRate: null,
      tenantRoyaltyConfig: null,
      defaultRate: 0.065,
    }),
    0.065,
  );
});

test('computeLocationRoyaltyNumbers calculates net eligible, 6% royalty, and adjustments accurately', () => {
  // $10,000.00 gross, $500.00 refunds => $9,500.00 net eligible => 6% = $570.00
  const base = computeLocationRoyaltyNumbers({
    grossRevenueCents: 1_000_000,
    refundsCents: 50_000,
    royaltyRate: 0.06,
    adjustmentCents: 0,
  });
  assert.equal(base.netEligibleRevenueCents, 950_000);
  assert.equal(base.calculatedRoyaltyCents, 57_000);
  assert.equal(base.totalDueCents, 57_000);

  // Credit adjustment (-$70.00) reduces total due to $500.00
  const withCredit = computeLocationRoyaltyNumbers({
    grossRevenueCents: 1_000_000,
    refundsCents: 50_000,
    royaltyRate: 0.06,
    adjustmentCents: -7_000,
  });
  assert.equal(withCredit.totalDueCents, 50_000);

  // Excessive credit floors total due at $0.00 (never negative)
  const floored = computeLocationRoyaltyNumbers({
    grossRevenueCents: 10_000,
    refundsCents: 20_000,
    royaltyRate: 0.06,
    adjustmentCents: -5_000,
  });
  assert.equal(floored.netEligibleRevenueCents, 0);
  assert.equal(floored.calculatedRoyaltyCents, 0);
  assert.equal(floored.totalDueCents, 0);

  assert.equal(formatCentsUsd(57_000), '$570.00');
  assert.equal(formatCentsUsd(-7_000), '-$70.00');
});

test('deriveStatementStatus and checkChargeEligibility enforce double-charge protection', () => {
  assert.equal(
    deriveStatementStatus({
      currentStatus: 'paid',
      totalDueCents: 1000,
      hasActiveMandate: false,
      hasFranchisorAccount: false,
    }),
    'paid',
  );
  assert.equal(
    deriveStatementStatus({
      currentStatus: 'processing',
      totalDueCents: 1000,
      hasActiveMandate: false,
      hasFranchisorAccount: false,
    }),
    'processing',
  );
  assert.equal(
    deriveStatementStatus({
      currentStatus: 'draft',
      totalDueCents: 5000,
      hasActiveMandate: true,
      hasFranchisorAccount: true,
    }),
    'ready',
  );
  assert.equal(isStatementEditable('draft'), true);
  assert.equal(isStatementEditable('ready'), true);
  assert.equal(isStatementEditable('failed'), true);
  assert.equal(isStatementEditable('processing'), false);
  assert.equal(isStatementEditable('paid'), false);

  const paidCheck = checkChargeEligibility({
    status: 'paid',
    totalDueCents: 5000,
    hasFranchisorAccount: true,
    mandateStatus: 'active',
    hasStripeCustomer: true,
    hasStripePaymentMethod: true,
  });
  assert.equal(paidCheck.eligible, false);
  if (!paidCheck.eligible) assert.equal(paidCheck.code, 'already_paid');

  const procCheck = checkChargeEligibility({
    status: 'processing',
    totalDueCents: 5000,
    hasFranchisorAccount: true,
    mandateStatus: 'active',
    hasStripeCustomer: true,
    hasStripePaymentMethod: true,
  });
  assert.equal(procCheck.eligible, false);
  if (!procCheck.eligible) assert.equal(procCheck.code, 'already_processing');

  const missingMandate = checkChargeEligibility({
    status: 'draft',
    totalDueCents: 5000,
    hasFranchisorAccount: true,
    mandateStatus: 'not_connected',
    hasStripeCustomer: false,
    hasStripePaymentMethod: false,
  });
  assert.equal(missingMandate.eligible, false);
  if (!missingMandate.eligible) assert.equal(missingMandate.code, 'missing_ach_mandate');

  const retryEligible = checkChargeEligibility({
    status: 'failed',
    totalDueCents: 5000,
    hasFranchisorAccount: true,
    mandateStatus: 'active',
    hasStripeCustomer: true,
    hasStripePaymentMethod: true,
  });
  assert.equal(retryEligible.eligible, true);
});

test('Stripe ACH PaymentIntent, SetupIntent, idempotency key, and franchisor account status helpers', () => {
  const key = buildRoyaltyIdempotencyKey({
    locationId: 'loc-123',
    billingMonth: '2026-11',
    attemptNumber: 1,
  });
  assert.equal(key, 'royalty-ach:loc-123:2026-11:attempt-1');

  const piParams = buildRoyaltyAchPaymentIntentParams({
    amountCents: 57_000,
    stripeCustomerId: 'cus_123',
    stripePaymentMethodId: 'pm_ach_123',
    stripeMandateId: 'mandate_123',
    franchisorStripeAccountId: 'acct_franchisor_hq',
    statementId: 'stmt_1',
    attemptId: 'att_1',
    locationId: 'loc-123',
    tenantId: 'ten-123',
    billingMonth: '2026-11',
    locationName: 'Clearwater',
  });
  assert.equal(piParams.get('amount'), '57000');
  assert.equal(piParams.get('currency'), 'usd');
  assert.equal(piParams.get('payment_method_types[0]'), 'us_bank_account');
  assert.equal(piParams.get('confirm'), 'true');
  assert.equal(piParams.get('off_session'), 'true');
  assert.equal(piParams.get('mandate'), 'mandate_123');
  assert.equal(piParams.get('transfer_data[destination]'), 'acct_franchisor_hq');
  assert.equal(piParams.get('metadata[type]'), 'franchisor_royalty_ach');
  assert.equal(piParams.get('metadata[statement_id]'), 'stmt_1');

  const siParams = buildRoyaltyAchSetupIntentParams({
    stripeCustomerId: 'cus_123',
    tenantId: 'ten-123',
    locationId: 'loc-123',
    locationName: 'Clearwater',
  });
  assert.equal(siParams.get('payment_method_types[0]'), 'us_bank_account');
  assert.equal(siParams.get('usage'), 'off_session');
  assert.equal(siParams.get('metadata[purpose]'), 'franchisor_royalty_ach');

  assert.equal(
    deriveFranchisorAccountStatus({ payouts_enabled: true, capabilities: { transfers: 'active' } }),
    'connected',
  );
  assert.equal(
    deriveFranchisorAccountStatus({ payouts_enabled: false, requirements: { disabled_reason: 'requirements.past_due' } }),
    'restricted',
  );
  assert.equal(
    deriveFranchisorAccountStatus({ payouts_enabled: false, capabilities: { transfers: 'pending' } }),
    'pending',
  );
});

test('structural invariants: migration uniqueness, webhook reconciliation, HQ & owner UI', () => {
  const repoRoot = path.resolve(__dirname, '../..');

  const migration = fs.readFileSync(
    path.join(repoRoot, 'supabase/migrations/20270106000000_hq_monthly_royalties.sql'),
    'utf8',
  );
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.hq_royalty_config/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.location_royalty_payment_methods/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.royalty_statements/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.royalty_statement_adjustments/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.royalty_collection_attempts/);
  assert.match(migration, /UNIQUE \(location_id, billing_month\)/);

  const webhook = fs.readFileSync(
    path.join(repoRoot, 'supabase/functions/stripe-webhook/index.ts'),
    'utf8',
  );
  assert.match(webhook, /franchisor_royalty_ach/);
  assert.match(webhook, /handleRoyaltyPaymentIntentEvent/);
  assert.match(webhook, /sendRoyaltyStatusEmail/);
  assert.match(webhook, /setup_intent\.succeeded/);

  const chargeRoute = fs.readFileSync(
    path.join(repoRoot, 'portal/app/api/hq/royalties/charge/route.ts'),
    'utf8',
  );
  assert.match(chargeRoute, /Idempotency-Key/);
  assert.match(chargeRoute, /buildRoyaltyAchPaymentIntentParams/);

  const hqShell = fs.readFileSync(
    path.join(repoRoot, 'portal/components/hq/HQShell.tsx'),
    'utf8',
  );
  assert.match(hqShell, /\/hq\/royalties/);

  const ownerPayments = fs.readFileSync(
    path.join(repoRoot, 'portal/app/owner/payments/PaymentsContent.tsx'),
    'utf8',
  );
  assert.match(ownerPayments, /OwnerRoyaltiesSection/);
});
