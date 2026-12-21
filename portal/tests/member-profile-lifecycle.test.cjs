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

const {
  calculatePauseSchedule,
  parseIsoDate,
  extractIsoDate,
  parseDollarInputToCents,
} = loadTsModule('portal/lib/owner/membershipLifecycle.ts');

test('calculatePauseSchedule computes resume date and exact days across normal, year-rollover, and end-of-month clamping', () => {
  const oneMonth = calculatePauseSchedule('2026-12-12', 1);
  assert.deepEqual(oneMonth, {
    pauseStartDate: '2026-12-12',
    pauseMonths: 1,
    expectedResumeDate: '2027-01-12',
    durationDays: 31,
  });

  const threeMonths = calculatePauseSchedule('2026-06-15', 3);
  assert.deepEqual(threeMonths, {
    pauseStartDate: '2026-06-15',
    pauseMonths: 3,
    expectedResumeDate: '2026-09-15',
    durationDays: 92,
  });

  // End-of-month clamping: Jan 31 + 1 month -> Feb 28 (non-leap) or Feb 29 (leap)
  const nonLeapClamp = calculatePauseSchedule('2026-01-31', 1);
  assert.equal(nonLeapClamp.expectedResumeDate, '2026-02-28');
  assert.equal(nonLeapClamp.durationDays, 28);

  const leapClamp = calculatePauseSchedule('2028-01-31', 1);
  assert.equal(leapClamp.expectedResumeDate, '2028-02-29');
  assert.equal(leapClamp.durationDays, 29);
});

test('calculatePauseSchedule rejects invalid dates and out-of-range month counts', () => {
  assert.equal(calculatePauseSchedule('2026-02-30', 1), null);
  assert.equal(calculatePauseSchedule('2026-12-12', 0), null);
  assert.equal(calculatePauseSchedule('2026-12-12', -2), null);
  assert.equal(calculatePauseSchedule('2026-12-12', 13), null);
  assert.equal(calculatePauseSchedule('2026-12-12', 1.5), null);
  assert.equal(calculatePauseSchedule('', 1), null);
});

test('parseDollarInputToCents parses valid dollar amounts and rejects invalid values', () => {
  assert.equal(parseDollarInputToCents('175'), 17500);
  assert.equal(parseDollarInputToCents('175.50'), 17550);
  assert.equal(parseDollarInputToCents('$1,250.99'), 125099);
  assert.equal(parseDollarInputToCents('0.01'), 1);

  assert.equal(parseDollarInputToCents('0'), null);
  assert.equal(parseDollarInputToCents('-50'), null);
  assert.equal(parseDollarInputToCents('100.123'), null);
  assert.equal(parseDollarInputToCents('abc'), null);
  assert.equal(parseDollarInputToCents('200000'), null);
});

test('parseIsoDate and extractIsoDate validate calendar dates strictly', () => {
  assert.deepEqual(parseIsoDate('2026-12-12'), { year: 2026, month: 12, day: 12 });
  assert.equal(parseIsoDate('2026-02-29'), null);
  assert.equal(extractIsoDate('2027-01-15T12:00:00.000Z'), '2027-01-15');
  assert.equal(extractIsoDate(null), null);
});

test('per-member price route enforces auth, tenant isolation, billing safety, no proration, DB update, and audit log', () => {
  const src = fs.readFileSync(path.join(ROOT, 'portal/app/api/owner/memberships/[id]/price/route.ts'), 'utf8');
  assert.match(src, /role !== 'owner' && role !== 'admin'/);
  assert.match(src, /\.eq\('id', membershipId\)\s*\.eq\('tenant_id', tenantId\)/);
  assert.match(src, /billingSafetyEnabled\(\)/);
  assert.match(src, /agreementIfSchemaReady\(supabase, membershipId, tenantId\)/);
  assert.match(src, /proration_behavior:\s*'none'/);
  assert.match(src, /amount_cents:\s*amountCents/);
  assert.match(src, /event_type:\s*'billing_price_changed'/);
  assert.match(src, /membership_admin_events/);
});

test('pause route supports pauseMonths calculation and writes valid audit note', () => {
  const src = fs.readFileSync(path.join(ROOT, 'portal/app/api/owner/memberships/pause/route.ts'), 'utf8');
  assert.match(src, /calculatePauseSchedule\(pauseStartDate, pauseMonths\)/);
  assert.match(src, /pause_end:\s*resolvedResumeDate/);
  assert.match(src, /membership_admin_events/);
  assert.match(src, /note:\s*noteParts\.join/);
});

test('cancel proxy and Edge Function support explicit cancel_date, immediate cancel, and persist cancel_effective_at', () => {
  const proxySrc = fs.readFileSync(path.join(ROOT, 'portal/app/api/stripe/subscription/cancel/route.ts'), 'utf8');
  assert.match(proxySrc, /cancel_date/);
  assert.match(proxySrc, /parseIsoDate\(body\.cancel_date\)/);
  assert.match(proxySrc, /payload\.cancel_date = body\.cancel_date/);

  const fnSrc = fs.readFileSync(path.join(ROOT, 'supabase/functions/stripe-cancel-subscription/index.ts'), 'utf8');
  assert.match(fnSrc, /stripeDelete/);
  assert.match(fnSrc, /resolveCancelTiming/);
  assert.match(fnSrc, /cancel_at:\s*futureCancelAtUnix/);
  assert.match(fnSrc, /cancel_effective_at:\s*cancelAt/);
  assert.match(fnSrc, /cancel_effective_at:\s*nowIso/);
  assert.match(fnSrc, /BILLING_SAFETY_ENABLED/);
});

test('stripe-cancel-subscription resolveCancelTiming respects immediate=false during US evening hours when cancel_date === todayUtc', () => {
  // Load parseIsoDate + resolveCancelTiming directly from the Edge Function source
  const fnSrc = fs.readFileSync(path.join(ROOT, 'supabase/functions/stripe-cancel-subscription/index.ts'), 'utf8');
  const start = fnSrc.indexOf('function parseIsoDate(');
  const end = fnSrc.indexOf('Deno.serve(');
  assert.ok(start > 0 && end > start, 'Expected helper functions before Deno.serve');
  const snippet = fnSrc.slice(start, end);
  const transpiled = ts.transpileModule(snippet, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function('exports', 'module', transpiled)(mod.exports, mod);
  const { resolveCancelTiming } = mod.exports;

  // US evening: 8:00 PM EST on Dec 12 = 2026-12-13T01:00:00Z (todayUtc is 2026-12-13)
  const usEveningNow = new Date('2026-12-13T01:00:00Z');

  // Staff picks local tomorrow (2026-12-13), UI sends immediate: false -> must schedule cancel_at, NOT delete immediately
  const nextDayScheduled = resolveCancelTiming('2026-12-13', false, usEveningNow);
  assert.equal(nextDayScheduled.isImmediate, false);
  assert.equal(nextDayScheduled.futureCancelIso, '2026-12-13T23:59:59.000Z');
  assert.equal(nextDayScheduled.futureCancelAtUnix, Math.floor(Date.UTC(2026, 11, 13, 23, 59, 59) / 1000));

  // Staff picks local today (2026-12-12), UI sends immediate: true -> must cancel immediately
  const localTodayImmediate = resolveCancelTiming('2026-12-12', true, usEveningNow);
  assert.equal(localTodayImmediate.isImmediate, true);
  assert.equal(localTodayImmediate.futureCancelAtUnix, null);

  // If immediate: false is sent for a date whose end-of-day UTC is already in the past -> falls back to immediate
  const pastEndOfDay = resolveCancelTiming('2026-12-12', false, usEveningNow);
  assert.equal(pastEndOfDay.isImmediate, true);

  // When immediate is omitted and cancel_date <= todayUtc -> falls back to immediate
  const omittedTodayUtc = resolveCancelTiming('2026-12-13', undefined, usEveningNow);
  assert.equal(omittedTodayUtc.isImmediate, true);

  // When immediate is omitted and cancel_date > todayUtc -> schedules cancel_at
  const omittedFuture = resolveCancelTiming('2026-12-20', undefined, usEveningNow);
  assert.equal(omittedFuture.isImmediate, false);
  assert.equal(omittedFuture.futureCancelIso, '2026-12-20T23:59:59.000Z');
});

test('MemberDetailContent includes Change Price modal, Cancel date modal, month-based Pause modal, and removes Game Stats', () => {
  const src = fs.readFileSync(path.join(ROOT, 'portal/app/owner/members/[id]/MemberDetailContent.tsx'), 'utf8');
  assert.match(src, /Change Recurring Billing Price/);
  assert.match(src, /\/api\/owner\/memberships\/\$\{member\.id\}\/price/);
  assert.match(src, /Cancel Membership/);
  assert.match(src, /id="cancel-membership-date"/);
  assert.match(src, /NUMBER OF MONTHS TO PAUSE/);
  assert.match(src, /calculatePauseSchedule\(startDate, parsedMonths\)/);
  assert.doesNotMatch(src, /GameStatsSection/);
  assert.doesNotMatch(src, /Log Game Stats/);
  assert.doesNotMatch(src, /Cancel this subscription at the end of the current billing period/);
});
