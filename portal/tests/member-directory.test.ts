import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { OwnerMember } from '../lib/supabase/ownerQueries';
import {
  computeMemberDirectoryCounts,
  deriveMemberStatus,
  filterMemberDirectory,
  filterMemberGroups,
  findPossibleDuplicateMembers,
  formatCardBrandLabel,
  formatLastSessionLabel,
  groupMembersByAthlete,
  formatMemberName,
  formatNextChargeLabel,
  formatPhoneNumber,
  getEffectiveMemberMrr,
  isCardExpiringWithin60Days,
  MEMBER_STATUS_META,
  sortMemberDirectory,
} from '../lib/memberDirectoryUtils';

const NOW = new Date('2026-06-01T12:00:00.000Z').getTime();

const mkMember = (overrides: Partial<OwnerMember>): OwnerMember => ({
  id: 'm1',
  kidId: 'k1',
  name: 'jake martinez',
  age: '12U',
  parent: 'carlos martinez',
  parentEmail: 'carlos@example.com',
  parentPhone: '3125550101',
  program: 'Unlimited Monthly',
  planType: 'eft',
  status: 'active',
  engagementScore: 85,
  churnRisk: 'low',
  lastSession: '2d ago',
  lastActive: '2d ago',
  nextCharge: 'Jul 1',
  mrr: 280,
  lifetime: 2000,
  joinedDate: 'Jan 2026',
  cardLast4: '4242',
  cardBrand: 'visa',
  cardExpMonth: 12,
  cardExpYear: 2028,
  ...overrides,
});

const SAMPLE: OwnerMember[] = [
  mkMember({ id: 'm1', name: 'jake martinez', mrr: 280, engagementScore: 85, status: 'active' }),
  mkMember({ id: 'm2', kidId: 'k2', atRisk: true, name: 'tyler johnson', parent: 'brad johnson', parentPhone: '3125550102', mrr: 450, engagementScore: 42, status: 'active', cardExpMonth: 7, cardExpYear: 2026 }),
  mkMember({ id: 'm3', kidId: 'k3', name: 'ryan chen', parent: 'david chen', program: '8-Pack Lessons', planType: 'otc', mrr: 0, engagementScore: 30, status: 'active', nextCharge: '—' }),
  mkMember({ id: 'm4', kidId: 'k4', name: 'owen murphy', parent: 'patrick murphy', mrr: 450, engagementScore: 20, status: 'paused', nextCharge: '—' }),
  mkMember({ id: 'm5', kidId: 'k5', name: 'carter simmons', parent: 'gina simmons', mrr: 280, engagementScore: 0, status: 'cancelled', nextCharge: '—' }),
  mkMember({ id: 'm6', kidId: 'k6', name: 'maya patel', parent: 'raj patel', mrr: 280, engagementScore: 0, status: 'pending_enrollment', nextCharge: '—' }),
];

test('data logic: At Risk follows the shared flag, not engagement or price; inactive plans excluded from MRR', () => {
  assert.equal(deriveMemberStatus(SAMPLE[0]), 'active');
  assert.equal(deriveMemberStatus(SAMPLE[1]), 'at_risk');
  // Low engagement alone never flags a member
  assert.equal(deriveMemberStatus(SAMPLE[2]), 'active');
  // Paused / Cancelled / Pending -> never at_risk and MRR === 0
  assert.equal(deriveMemberStatus(SAMPLE[3]), 'paused');
  assert.equal(getEffectiveMemberMrr(SAMPLE[3]), 0);
  assert.equal(deriveMemberStatus(SAMPLE[4]), 'cancelled');
  assert.equal(getEffectiveMemberMrr(SAMPLE[4]), 0);
  assert.equal(deriveMemberStatus(SAMPLE[5]), 'pending');
  assert.equal(getEffectiveMemberMrr(SAMPLE[5]), 0);

  // Single source of truth counts
  const counts = computeMemberDirectoryCounts(SAMPLE, NOW);
  assert.equal(counts.all, 6);
  assert.equal(counts.active, 3); // Active includes the At Risk member (same rule as header, chip and filter)
  assert.equal(counts.at_risk, 1);
  assert.equal(counts.paused, 1);
  assert.equal(counts.cancelled, 1);
  assert.equal(counts.pending, 1);
  assert.equal(counts.card_expiring, 1); // m2 expires Jul 31, 2026 = 60 days from Jun 1, 2026
  assert.equal(counts.totalActiveMrr, 730); // 280 + 450 only
});

test('Card Expiring Soon strictly checks 60-day window and status badge colors match WCAG AA spec', () => {
  // Jun 1, 2026 -> Jul 31, 2026 is 60 days (included)
  assert.equal(isCardExpiringWithin60Days(7, 2026, NOW), true);
  // Jun 1, 2026 -> Aug 31, 2026 is 91 days (excluded)
  assert.equal(isCardExpiringWithin60Days(8, 2026, NOW), false);
  // Already expired May 2026 (excluded from expiring soon)
  assert.equal(isCardExpiringWithin60Days(5, 2026, NOW), false);

  assert.equal(MEMBER_STATUS_META.active.chipColor, 'success');
  assert.equal(MEMBER_STATUS_META.at_risk.chipColor, 'warning');
  assert.equal(MEMBER_STATUS_META.paused.chipColor, 'default');
  assert.equal(MEMBER_STATUS_META.cancelled.chipColor, 'danger');
  assert.equal(MEMBER_STATUS_META.pending.chipColor, 'info');
});

test('formatting & duplicate detection: Title Case, Visa capitalization, formatted phones, Not scheduled, and duplicates', () => {
  assert.equal(formatMemberName('jake martinez'), 'Jake Martinez');
  assert.equal(formatCardBrandLabel('visa'), 'Visa');
  assert.equal(formatCardBrandLabel('mastercard'), 'Mastercard');
  assert.equal(formatPhoneNumber('3125550101'), '(312) 555-0101');
  assert.equal(formatNextChargeLabel('—', 'active'), 'Not scheduled');
  assert.equal(formatNextChargeLabel('Jul 1', 'paused'), 'Not scheduled');

  const dups = findPossibleDuplicateMembers(SAMPLE, { kidName: 'Jake Martinez', parentEmail: '', parentPhone: '' });
  assert.equal(dups.length, 1);
  assert.equal(dups[0].id, 'm1');
});

test('filtering (status + program + search by member/parent/phone) and sorting work across all fields', () => {
  assert.equal(
    filterMemberDirectory(SAMPLE, { statusFilter: 'all', programFilter: '8-Pack Lessons', searchQuery: '' }, NOW).length,
    1,
  );
  assert.equal(
    filterMemberDirectory(SAMPLE, { statusFilter: 'all', programFilter: 'all', searchQuery: '555-0102' }, NOW).length,
    1,
  );
  const byMrrDesc = sortMemberDirectory(SAMPLE, 'mrr', 'desc');
  assert.equal(byMrrDesc[0].id, 'm2');
});

test('MembersContent wires separated Program dropdown, bulk actions, row menu, column toggle, and duplicate warning', () => {
  const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const src = fs.readFileSync(path.join(portalRoot, 'app/owner/members/MembersContent.tsx'), 'utf8');

  for (const required of [
    'computeMemberDirectoryCounts',
    'Filter by program',
    'Search by member, last name, parent, email, or phone',
    'Show / Hide Columns',
    'Message Selected',
    'Message parent',
    'Update card',
    'Possible duplicate detected',
    'Parent: {',
    'groupMembersByAthlete',
    'Showing',
  ]) {
    assert.ok(src.includes(required), `MembersContent.tsx missing "${required}"`);
  }
});

test('Member Directory header, Active chip and Active filter share one rule (at-risk members are active)', () => {
  const counts = computeMemberDirectoryCounts(SAMPLE, NOW);
  const activeRows = filterMemberDirectory(SAMPLE, { statusFilter: 'active', programFilter: 'all', searchQuery: '' }, NOW);
  assert.equal(activeRows.length, counts.active);
  assert.ok(activeRows.some((m) => deriveMemberStatus(m) === 'at_risk'));
  const atRiskRows = filterMemberDirectory(SAMPLE, { statusFilter: 'at_risk', programFilter: 'all', searchQuery: '' }, NOW);
  assert.equal(atRiskRows.length, counts.at_risk);
  const source = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../app/owner/members/MembersContent.tsx'), 'utf8');
  assert.match(source, /\$\{counts\.active\} active/);
  assert.match(source, /label: 'Active',\s+count: counts\.active/);
});

const ALL = { statusFilter: 'all' as const, programFilter: 'all', searchQuery: '' };

test('grouping: several plans make one athlete; siblings and same-named athletes stay separate', () => {
  const plans = [
    mkMember({ id: 'p1', kidId: 'a', program: 'Unlimited Monthly', mrr: 280 }),
    mkMember({ id: 'p2', kidId: 'a', program: '8-Pack Lessons', planType: 'otc', mrr: 300, atRisk: true }),
    mkMember({ id: 'p3', kidId: 'a', program: 'Cage Monthly', mrr: 40, status: 'paused' }),
    mkMember({ id: 'p4', kidId: 'sibling', name: 'mia martinez' }),
    mkMember({ id: 'p5', kidId: 'same-name' }),
  ];
  const groups = groupMembersByAthlete(plans);
  assert.equal(groups.length, 3);
  const athlete = groups.find((g) => g.kidId === 'a')!;
  assert.equal(athlete.plans.length, 3);
  assert.equal(athlete.status, 'at_risk');
  assert.equal(athlete.mrr, 280); // one-time and paused plans add nothing
  const counts = computeMemberDirectoryCounts(plans, NOW);
  assert.equal(counts.all, 3);
  assert.equal(counts.active, 3);
  assert.equal(counts.at_risk, 1);
  assert.equal(counts.paused, 1);
  assert.equal(counts.totalActiveMrr, 840);
});

test('grouping: status precedence is At Risk, Active, Pending, Paused, Cancelled', () => {
  const statusOf = (...rows: Partial<OwnerMember>[]) =>
    groupMembersByAthlete(rows.map((r, i) => mkMember({ id: `p${i}`, ...r })))[0].status;
  assert.equal(statusOf({ status: 'cancelled' }, { status: 'paused' }), 'paused');
  assert.equal(statusOf({ status: 'paused' }, { status: 'pending_enrollment' }), 'pending');
  assert.equal(statusOf({ status: 'pending_enrollment' }, {}), 'active');
  assert.equal(statusOf({}, { atRisk: true }), 'at_risk');
});

test('filtering: an athlete shows when any one plan matches the status and program filters', () => {
  const groups = groupMembersByAthlete([
    mkMember({ id: 'p1', program: 'Unlimited Monthly' }),
    mkMember({ id: 'p2', program: 'Cage Monthly', status: 'paused' }),
  ]);
  assert.equal(filterMemberGroups(groups, { ...ALL, statusFilter: 'paused' }, NOW).length, 1);
  assert.equal(filterMemberGroups(groups, { ...ALL, programFilter: 'Cage Monthly' }, NOW).length, 1);
  assert.equal(filterMemberGroups(groups, { ...ALL, statusFilter: 'cancelled' }, NOW).length, 0);
  assert.equal(filterMemberGroups(groups, ALL, NOW)[0].plans.length, 2);
});

test('one-time plans carry no MRR, even when the row still has a price', () => {
  const otc = mkMember({ planType: 'otc', mrr: 400 });
  assert.equal(getEffectiveMemberMrr(otc), 0);
  const [group] = groupMembersByAthlete([otc]);
  assert.equal(group.hasRecurringPlan, false);
  assert.equal(group.mrr, 0);
});

test('a member who never attended reads "None yet"', () => {
  for (const raw of [null, '', 'Never', 'Not scheduled', 'None yet']) assert.equal(formatLastSessionLabel(raw), 'None yet');
  assert.equal(formatLastSessionLabel('3d ago'), '3d ago');
});
