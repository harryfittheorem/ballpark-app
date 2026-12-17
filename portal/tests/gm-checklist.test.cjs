const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const portal = path.resolve(__dirname, '..');
const repo = path.resolve(portal, '..');

function load(file) {
  const filename = path.join(portal, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(require, mod, mod.exports);
  return mod.exports;
}

const logic = load('lib/checklist/logic.ts');
const {
  SOURCE_KEYS, effectiveRules, parseRuleParams, RuleParamError, buildDesiredItems, planItemWrites,
  shouldGenerate, localClock, isAutopayMembership, packNeedsRenewal, reevalMilestone, matchAppointments,
  matchDeclines, matchFirstDays, RULE_CATALOGUE,
} = logic;

const locationId = '44444444-4444-4444-8444-444444444444';
const now = new Date('2026-12-12T12:00:00Z'); // 6:00 AM America/Chicago
const zone = 'America/Chicago';
const localDate = '2026-12-12';

function rule(source, params, extra = {}) {
  const entry = RULE_CATALOGUE[source];
  return {
    sourceKey: source, label: entry.label, section: extra.section || entry.section,
    priority: extra.priority || entry.priority, enabled: extra.enabled !== false, locked: extra.locked === true,
    overridden: false, params: parseRuleParams(source, params), sortOrder: entry.sortOrder,
    hqRuleId: extra.hqRuleId || null, locationRuleId: null, summary: entry.summary,
  };
}

function stored(source, extra = {}) {
  const entry = RULE_CATALOGUE[source];
  return {
    id: extra.id || `hq-${source}`, tenantId: extra.tenantId ?? null, locationId: extra.locationId ?? null,
    sourceKey: source, section: extra.section || entry.section, priority: extra.priority || entry.priority,
    enabled: extra.enabled !== false, locked: extra.locked === true, params: extra.params || {}, sortOrder: entry.sortOrder,
  };
}

test('catalogue is the five closed sources with autopay packs as nice-to-have', () => {
  assert.deepEqual(SOURCE_KEYS, [
    'appointments_to_confirm', 'declined_payments', 'first_day_members', 'reeval_due', 'pack_renewals',
  ]);
  assert.equal(RULE_CATALOGUE.pack_renewals.priority, 'nice_to_have');
  assert.equal(parseRuleParams('pack_renewals', {}).sessions_remaining_lte, 1);
  assert.equal(parseRuleParams('declined_payments', {}).window_days, 7);
  assert.equal(parseRuleParams('reeval_due', {}).lead_days, 5);
  assert.deepEqual(parseRuleParams('first_day_members', {}).visit_numbers, [1]);
  assert.equal(parseRuleParams('appointments_to_confirm', {}).horizon_hours, 48);
});

test('rule parameters reject anything outside the catalogue', () => {
  assert.throws(() => parseRuleParams('not_a_rule', {}), RuleParamError);
  assert.throws(() => parseRuleParams('first_day_members', { visit_numbers: [3] }), /1 and 2/);
  assert.throws(() => parseRuleParams('reeval_due', { milestones: [45] }), /30, 60, and 90/);
  assert.throws(() => parseRuleParams('appointments_to_confirm', { horizon_hours: 0 }), /horizon_hours/);
  assert.throws(() => parseRuleParams('declined_payments', { window_days: 90 }), /window_days/);
  assert.deepEqual(parseRuleParams('first_day_members', { visit_numbers: [2, 1] }).visit_numbers, [1, 2]);
});

test('a locked HQ rule ignores the location override', () => {
  const rules = effectiveRules([
    stored('declined_payments', { locked: true, params: { window_days: 7 } }),
    stored('declined_payments', { id: 'loc', tenantId: 't', locationId, enabled: false, params: { window_days: 1 } }),
    stored('pack_renewals', { params: { sessions_remaining_lte: 1 } }),
    stored('pack_renewals', { id: 'pack', tenantId: 't', locationId, priority: 'must_do', params: { sessions_remaining_lte: 2, expiring_within_days: 0 } }),
  ], locationId);
  const declined = rules.find(item => item.sourceKey === 'declined_payments');
  assert.equal(declined.locked, true);
  assert.equal(declined.enabled, true);
  assert.equal(declined.params.window_days, 7);
  assert.equal(declined.overridden, false);
  const packs = rules.find(item => item.sourceKey === 'pack_renewals');
  assert.equal(packs.priority, 'must_do');
  assert.equal(packs.params.sessions_remaining_lte, 2);
  assert.equal(packs.overridden, true);
  assert.equal(rules.length, 5);
});

test('6 AM local generation, with a later catch-up if that hour was missed', () => {
  assert.equal(localClock(now, zone).date, localDate);
  assert.equal(localClock(now, zone).hour, 6);
  assert.equal(shouldGenerate({ hour: 5, hasRun: false, force: false }), false);
  assert.equal(shouldGenerate({ hour: 6, hasRun: false, force: false }), true);
  assert.equal(shouldGenerate({ hour: 6, hasRun: true, force: false }), true);
  assert.equal(shouldGenerate({ hour: 9, hasRun: false, force: false }), true);
  assert.equal(shouldGenerate({ hour: 9, hasRun: true, force: false }), false);
  assert.equal(shouldGenerate({ hour: 5, hasRun: true, force: true }), true);
});

test('appointments to confirm are upcoming assessments that the family has not confirmed', () => {
  const appointments = matchAppointments(rule('appointments_to_confirm', { horizon_hours: 48 }), [
    { bookingId: 'b1', kidId: 'k1', familyId: 'f1', player: 'Alex Brooks', sessionName: 'Assessment', scheduledStart: '2026-12-12T15:00:00Z', leadAppointmentId: 'a1', prospectId: null, evaluationService: false, confirmedWithFamilyAt: null, status: 'confirmed' },
    { bookingId: 'b2', kidId: 'k2', familyId: 'f2', player: 'Sam Lee', sessionName: 'Private lesson', scheduledStart: '2026-12-12T16:00:00Z', leadAppointmentId: null, prospectId: null, evaluationService: false, confirmedWithFamilyAt: null, status: 'confirmed' },
    { bookingId: 'b3', kidId: 'k3', familyId: 'f3', player: 'Pat Kim', sessionName: 'Assessment', scheduledStart: '2026-12-12T18:00:00Z', leadAppointmentId: 'a3', prospectId: null, evaluationService: false, confirmedWithFamilyAt: '2026-12-11T12:00:00Z', status: 'confirmed' },
    { bookingId: 'b4', kidId: 'k4', familyId: 'f4', player: 'Rio Diaz', sessionName: 'Evaluation', scheduledStart: '2026-12-20T15:00:00Z', leadAppointmentId: null, prospectId: null, evaluationService: true, confirmedWithFamilyAt: null, status: 'pending' },
  ], now, zone);
  assert.deepEqual(appointments.map(item => item.bookingId), ['b1']);
  assert.equal(appointments[0].priority, 'must_do');
  assert.match(appointments[0].title, /Alex Brooks/);
});

test('declined payments keep the latest unresolved failure per membership inside the window', () => {
  const items = matchDeclines(rule('declined_payments', { window_days: 7 }), [
    { paymentEventId: 'p1', membershipId: 'm1', kidId: 'k1', familyId: 'f1', player: 'Alex Brooks', planName: 'Monthly', amountCents: 28000, failedAt: '2026-12-10T12:00:00Z', errorCode: 'card_declined', resolved: false },
    { paymentEventId: 'p2', membershipId: 'm1', kidId: 'k1', familyId: 'f1', player: 'Alex Brooks', planName: 'Monthly', amountCents: 28000, failedAt: '2026-12-11T12:00:00Z', errorCode: 'insufficient_funds', resolved: false },
    { paymentEventId: 'p3', membershipId: 'm2', kidId: 'k2', familyId: 'f2', player: 'Sam Lee', planName: 'Monthly', amountCents: 28000, failedAt: '2026-12-11T12:00:00Z', errorCode: null, resolved: true },
    { paymentEventId: 'p4', membershipId: 'm3', kidId: 'k3', familyId: 'f3', player: 'Pat Kim', planName: 'Monthly', amountCents: 1000, failedAt: '2026-11-01T12:00:00Z', errorCode: null, resolved: false },
  ], now);
  assert.equal(items.length, 1);
  assert.equal(items[0].paymentEventId, 'p2');
  assert.equal(items[0].entityKey, 'membership:m1');
});

test('first-day members are computed from completed visits before today', () => {
  const rows = [
    { kidId: 'k1', familyId: 'f1', player: 'Alex Brooks', bookingId: 'b1', sessionName: 'Private', scheduledStart: '2026-12-12T15:00:00Z', priorCompleted: 0 },
    { kidId: 'k2', familyId: 'f2', player: 'Sam Lee', bookingId: 'b2', sessionName: 'Private', scheduledStart: '2026-12-12T16:00:00Z', priorCompleted: 1 },
    { kidId: 'k1', familyId: 'f1', player: 'Alex Brooks', bookingId: 'b3', sessionName: 'Private', scheduledStart: '2026-12-12T18:00:00Z', priorCompleted: 0 },
  ];
  const first = matchFirstDays(rule('first_day_members', { visit_numbers: [1] }), rows, zone);
  assert.deepEqual(first.map(item => item.kidId), ['k1']);
  assert.equal(first[0].bookingId, 'b1');
  const both = matchFirstDays(rule('first_day_members', { visit_numbers: [1, 2] }), rows, zone);
  assert.deepEqual(both.map(item => item.kidId).sort(), ['k1', 'k2']);
});

test('re-eval is day 30/60/90 from membership start unless a future re-eval is booked', () => {
  const params = parseRuleParams('reeval_due', { milestones: [30, 60, 90], lead_days: 5 });
  const due = { membershipId: 'm1', kidId: 'k1', familyId: 'f1', player: 'Alex Brooks', planName: 'Monthly', startedOn: '2026-11-17', hasFutureReevalBooking: false };
  const early = { ...due, membershipId: 'm2', startedOn: '2026-11-20' };
  const booked = { ...due, membershipId: 'm3', hasFutureReevalBooking: true };
  const day60 = { ...due, membershipId: 'm4', kidId: 'k4', startedOn: '2026-10-18' };
  assert.equal(reevalMilestone(due, params, localDate), 30);
  assert.equal(daysOf(due.startedOn), 25);
  assert.equal(reevalMilestone(early, params, localDate), null);
  assert.equal(reevalMilestone(booked, params, localDate), null);
  assert.equal(reevalMilestone(day60, params, localDate), 60);
  const items = buildDesiredItems([rule('reeval_due', params)], { appointments: [], declines: [], visits: [], reevals: [due, early, booked, day60], packs: [] }, now, zone, localDate);
  assert.deepEqual(items.map(item => item.membershipId), ['m1', 'm4']);
  assert.match(items[0].detail, /no future re-eval booked/);
});

function daysOf(start) {
  return logic.daysBetween(start, localDate);
}

test('pack renewals exclude autopay memberships and subscriptions', () => {
  const params = parseRuleParams('pack_renewals', { sessions_remaining_lte: 1, expiring_within_days: 14 });
  const pack = { membershipId: 'm1', kidId: 'k1', familyId: 'f1', player: 'Alex Brooks', planName: '8-Pack', planType: 'otc', stripeSubscriptionId: null, status: 'active', sessionsRemaining: 1, expiresAt: null };
  const eft = { ...pack, membershipId: 'm2', planType: 'eft', planName: 'Monthly', sessionsRemaining: 0 };
  const subscribed = { ...pack, membershipId: 'm3', stripeSubscriptionId: 'sub_123' };
  const full = { ...pack, membershipId: 'm4', sessionsRemaining: 6, expiresAt: '2026-12-20T18:00:00Z' };
  const later = { ...pack, membershipId: 'm5', sessionsRemaining: 6, expiresAt: '2027-02-01T18:00:00Z' };
  assert.equal(isAutopayMembership(eft), true);
  assert.equal(isAutopayMembership(subscribed), true);
  assert.equal(isAutopayMembership(pack), false);
  assert.equal(packNeedsRenewal(pack, params, localDate, zone), 'low');
  assert.equal(packNeedsRenewal(eft, params, localDate, zone), null);
  assert.equal(packNeedsRenewal(subscribed, params, localDate, zone), null);
  assert.equal(packNeedsRenewal(full, params, localDate, zone), 'expiring');
  assert.equal(packNeedsRenewal(later, params, localDate, zone), null);
  const items = buildDesiredItems(
    [rule('pack_renewals', params)],
    { appointments: [], declines: [], visits: [], reevals: [], packs: [pack, eft, subscribed, full, later] },
    now, zone, localDate,
  );
  assert.deepEqual(items.map(item => item.membershipId).sort(), ['m1', 'm4']);
});

test('regeneration keeps checked items and drops stale open ones', () => {
  const desired = [{
    sourceKey: 'declined_payments', section: 'Payments', priority: 'must_do', entityKey: 'membership:m1',
    title: 'Declined payment: Alex Brooks', detail: 'Monthly', kidId: 'k1', familyId: 'f1', membershipId: 'm1',
    bookingId: null, paymentEventId: 'p1', sortOrder: 1,
  }];
  const plan = planItemWrites([
    { id: 'open-stale', sourceKey: 'declined_payments', entityKey: 'membership:old', completedAt: null, completedBy: null },
    { id: 'kept', sourceKey: 'first_day_members', entityKey: 'kid:k9', completedAt: '2026-12-12T13:00:00Z', completedBy: 'user' },
    { id: 'existing', sourceKey: 'declined_payments', entityKey: 'membership:m1', completedAt: '2026-12-12T13:00:00Z', completedBy: 'user' },
  ], desired);
  assert.deepEqual(plan.deleteIds, ['open-stale']);
  assert.deepEqual(plan.preservedIds, ['kept']);
  assert.equal(plan.inserts.length, 0);
  assert.equal(plan.updates[0].id, 'existing');
  assert.equal(plan.updates[0].completedAt, '2026-12-12T13:00:00Z');
  assert.equal(plan.updates[0].completedBy, 'user');
});

test('migration, rollback, assistant routes, and edge function stay in step', () => {
  const migration = fs.readFileSync(path.join(repo, 'supabase/migrations/20261222000000_gm_checklist.sql'), 'utf8');
  const rollback = fs.readFileSync(path.join(repo, 'supabase/rollbacks/20261222_gm_checklist.sql'), 'utf8');
  for (const table of ['gm_checklist_rules', 'gm_checklist_runs', 'gm_checklist_items', 'gm_checklist_rule_audit']) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`));
    assert.match(rollback, new RegExp(`DROP TABLE IF EXISTS public\\.${table}`));
  }
  assert.match(migration, /confirmed_with_family_at/);
  assert.match(migration, /confirmed_with_family_by/);
  assert.match(rollback, /DROP COLUMN IF EXISTS confirmed_with_family_at/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON public\.gm_checklist_rules/);
  assert.match(migration, /generate-gm-checklists/);
  assert.match(migration, /cron\.schedule/);
  for (const source of SOURCE_KEYS) assert.match(migration, new RegExp(`'${source}'`));
  assert.doesNotMatch(migration, /release-approvals|billing-safety|crm-channels/);

  const queries = fs.readFileSync(path.join(portal, 'lib/checklist/queries.ts'), 'utf8');
  assert.match(queries, /plan_type', 'otc'/);
  assert.match(queries, /stripe_subscription_id', null/);
  assert.match(queries, /memberships\.started_at|started_at/);

  // Ask or jump and MCP agents both reach the checklist writes through the shared dispatch table.
  const dispatchSource = fs.readFileSync(path.join(portal, 'lib/agent/dispatch.ts'), 'utf8');
  for (const route of ['checklist\\\\/rules', 'checklist\\\\/regenerate', 'checklist\\\\/items']) {
    assert.match(dispatchSource, new RegExp(route));
  }
  const tools = fs.readFileSync(path.join(portal, 'lib/assistant/tools.ts'), 'utf8');
  assert.match(tools, /CHECKLIST_TOOLS/);

  function normalize(file) {
    return fs.readFileSync(file, 'utf8').replaceAll(".ts'", "'");
  }
  for (const file of ['db.ts', 'logic.ts', 'queries.ts', 'generate.ts']) {
    assert.equal(
      normalize(path.join(repo, 'supabase/functions/generate-gm-checklists', file)),
      normalize(path.join(portal, 'lib/checklist', file)),
      `${file} drifted from the portal engine`,
    );
  }
});
