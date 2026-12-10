'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '../..');

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(require, mod, mod.exports);
  return mod.exports;
}

const { validateFutureChargeDate } = loadTsModule('portal/lib/futureChargeDate.ts');

test('validateFutureChargeDate accepts 1 through 90 days out and computes noon UTC trial_end', () => {
  const now = new Date('2026-12-10T23:55:00Z');

  const tomorrow = validateFutureChargeDate('2026-12-11', { label: 'First charge date', now });
  assert.equal(tomorrow.ok, true);
  assert.equal(tomorrow.dateStr, '2026-12-11');
  assert.equal(tomorrow.diffDays, 1);
  assert.equal(tomorrow.trialEndTimestamp, Math.floor(Date.UTC(2026, 11, 11, 12, 0, 0) / 1000));

  const day90 = validateFutureChargeDate('2027-03-10', { label: 'First charge date', now });
  assert.equal(day90.ok, true);
  assert.equal(day90.diffDays, 90);
});

test('validateFutureChargeDate rejects today, past dates, >90 days, bad formats, and non-existent calendar dates', () => {
  const now = new Date('2026-12-10T10:00:00Z');

  assert.equal(validateFutureChargeDate('2026-12-10', { now }).ok, false);
  assert.equal(validateFutureChargeDate('2026-12-09', { now }).ok, false);
  assert.equal(validateFutureChargeDate('2027-03-11', { now }).ok, false); // 91 days
  assert.equal(validateFutureChargeDate('2026-02-30', { now }).ok, false); // invalid calendar date
  assert.equal(validateFutureChargeDate('12/15/2026', { now }).ok, false);
  assert.equal(validateFutureChargeDate('', { now }).ok, false);
  assert.equal(validateFutureChargeDate(null, { now }).ok, false);
});

test('stripe-create-subscription passes trial_end without billing_cycle_anchor and proration_behavior=none', () => {
  const src = fs.readFileSync(path.join(ROOT, 'supabase/functions/stripe-create-subscription/index.ts'), 'utf8');
  assert.match(src, /first_charge_date/);
  assert.match(src, /subParams\['trial_end'\]\s*=\s*firstChargeTrialEndTs/);
  assert.match(src, /subParams\['proration_behavior'\]\s*=\s*'none'/);
  assert.match(src, /else if \(mem\.billing_anchor_day\)/);
  assert.match(src, /stripeStatus === 'active' \|\| stripeStatus === 'trialing'/);
});

test('scheduled-charges PATCH endpoint enforces role, tenant isolation, pending-only guard, audit log, and email', () => {
  const src = fs.readFileSync(path.join(ROOT, 'portal/app/api/owner/scheduled-charges/[id]/route.ts'), 'utf8');
  assert.match(src, /role !== 'owner' && role !== 'admin'/);
  assert.match(src, /\.eq\('id', chargeId\)\s*\.eq\('tenant_id', tenantId\)/);
  assert.match(src, /charge\.status !== 'pending'/);
  assert.match(src, /scheduled_charge_rescheduled/);
  assert.match(src, /scheduled_charge_cancelled/);
  assert.match(src, /membership_admin_events/);
  assert.match(src, /sendResendEmail/);
});

test('migration allows cancelled status on scheduled_charges', () => {
  const sql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20261216020000_scheduled_charges_cancelled_status.sql'),
    'utf8',
  );
  assert.match(sql, /'pending', 'paid', 'failed', 'cancelled'/);
});
