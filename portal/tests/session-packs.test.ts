import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeRemainingValueCents,
  computeSessionPacksSummary,
  countPacksByStatus,
  derivePackStatus,
  enrichSessionPack,
  filterSessionPacks,
  formatPackDate,
  formatPackMoney,
  formatSessionsLabel,
  sortSessionPacks,
  type SessionPackRow,
} from '../lib/sessionPacksUtils';

const NOW = new Date('2026-06-01T12:00:00.000Z').getTime();

const SAMPLE_PACKS: SessionPackRow[] = [
  {
    id: 'p1', kidId: 'k1', planName: '10-Pack Hitting', kidName: 'Jake Martinez', parentName: 'Carlos Martinez',
    parentEmail: 'carlos@example.com', parentPhone: null, sessionsRemaining: 7, sessionsTotal: 10,
    purchasedAt: '2026-05-01T10:00:00.000Z', lastUsedAt: '2026-05-28T16:00:00.000Z', expiresAt: '2026-10-01',
    rawStatus: 'active', amountCents: 100000,
  },
  {
    id: 'p2', kidId: 'k2', planName: '8-Pack Pitching', kidName: 'Owen Murphy', parentName: 'Patrick Murphy',
    parentEmail: 'patrick@example.com', parentPhone: null, sessionsRemaining: 2, sessionsTotal: 8,
    purchasedAt: '2026-04-10T10:00:00.000Z', lastUsedAt: '2026-05-30T15:00:00.000Z', expiresAt: null,
    rawStatus: 'active', amountCents: 80000,
  },
  {
    id: 'p3', kidId: 'k3', planName: '6-Pack Fielding', kidName: 'Noah Patel', parentName: 'Raj Patel',
    parentEmail: 'raj@example.com', parentPhone: null, sessionsRemaining: 4, sessionsTotal: 6,
    purchasedAt: '2026-03-01T10:00:00.000Z', lastUsedAt: '2026-05-20T14:00:00.000Z', expiresAt: '2026-06-15',
    rawStatus: 'active', amountCents: 60000,
  },
  {
    id: 'p4', kidId: 'k4', planName: '4-Pack Lessons', kidName: 'Ella Johnson', parentName: 'Maya Johnson',
    parentEmail: 'maya@example.com', parentPhone: null, sessionsRemaining: 0, sessionsTotal: 4,
    purchasedAt: '2026-02-01T10:00:00.000Z', lastUsedAt: '2026-05-15T12:00:00.000Z', expiresAt: '2026-09-01',
    rawStatus: 'active', amountCents: 40000,
  },
  {
    id: 'p5', kidId: 'k5', planName: '8-Pack Hitting', kidName: 'Liam Perez', parentName: 'Ana Perez',
    parentEmail: 'ana@example.com', parentPhone: null, sessionsRemaining: 3, sessionsTotal: 8,
    purchasedAt: '2025-05-01T10:00:00.000Z', lastUsedAt: '2026-01-12T12:00:00.000Z', expiresAt: '2026-05-10',
    rawStatus: 'active', amountCents: 80000,
  },
  {
    id: 'p6', kidId: 'k6', planName: 'Legacy Pack', kidName: 'Zero Data', parentName: 'Test Parent',
    parentEmail: 'zero@example.com', parentPhone: null, sessionsRemaining: 0, sessionsTotal: 0,
    purchasedAt: '2026-05-05T10:00:00.000Z', lastUsedAt: null, expiresAt: null,
    rawStatus: 'active', amountCents: 0,
  },
  {
    id: 'p7', kidId: 'k7', planName: 'Unlimited Summer Cages', kidName: 'Zane Harris', parentName: 'Terry Harris',
    parentEmail: 'terry@example.com', parentPhone: null, sessionsRemaining: 0, sessionsTotal: 0,
    purchasedAt: '2026-05-20T10:00:00.000Z', lastUsedAt: '2026-05-31T18:00:00.000Z', expiresAt: '2026-09-01',
    rawStatus: 'active', amountCents: 50000,
  },
];

test('derivePackStatus never marks 0-total non-unlimited pack as Active and derives all 6 statuses accurately', () => {
  const enriched = SAMPLE_PACKS.map((p) => enrichSessionPack(p, NOW));
  const byId = Object.fromEntries(enriched.map((p) => [p.id, p]));

  assert.equal(byId.p1.derivedStatus, 'active');
  assert.equal(byId.p1.progressTone, 'normal');

  assert.equal(byId.p2.derivedStatus, 'low_balance');
  assert.equal(byId.p2.progressTone, 'low');

  assert.equal(byId.p3.derivedStatus, 'expiring_soon');

  assert.equal(byId.p4.derivedStatus, 'used_up');
  assert.equal(byId.p4.progressTone, 'empty');

  assert.equal(byId.p5.derivedStatus, 'expired');

  // 0 total non-unlimited pack must NEVER show Active
  assert.equal(byId.p6.derivedStatus, 'needs_review');
  assert.notEqual(derivePackStatus(SAMPLE_PACKS[5], NOW), 'active');

  // Unlimited pack with 0 total shows Active + "Unlimited"
  assert.equal(byId.p7.derivedStatus, 'active');
  assert.equal(formatSessionsLabel(byId.p7), 'Unlimited');
});

test('sessions label, expiry fallback, and remaining value proration format accurately', () => {
  const enriched = SAMPLE_PACKS.map((p) => enrichSessionPack(p, NOW));
  assert.equal(formatSessionsLabel(enriched[0]), '7 left of 10');
  assert.equal(formatPackDate(enriched[1].expiresAt, 'No expiry'), 'No expiry');
  assert.equal(computeRemainingValueCents(SAMPLE_PACKS[0]), 70000);
  assert.equal(computeRemainingValueCents(SAMPLE_PACKS[1]), 20000);
  assert.equal(computeRemainingValueCents(SAMPLE_PACKS[6]), null);
  assert.equal(formatPackMoney(70000), '$700.00');
});

test('filter chips, search, sorting, and dynamic summary bar work accurately', () => {
  const enriched = SAMPLE_PACKS.map((p) => enrichSessionPack(p, NOW));
  const counts = countPacksByStatus(enriched);
  assert.equal(counts.all, 7);
  assert.equal(counts.active, 2);
  assert.equal(counts.low_balance, 1);
  assert.equal(counts.expiring_soon, 1);
  assert.equal(counts.used_up, 1);
  assert.equal(counts.expired, 1);
  assert.equal(counts.needs_review, 1);

  const byParent = filterSessionPacks(enriched, 'all', 'Patrick Murphy');
  assert.equal(byParent.length, 1);
  assert.equal(byParent[0].id, 'p2');

  const sortedByPaid = sortSessionPacks(enriched, 'paid', 'desc');
  assert.equal(sortedByPaid[0].id, 'p1');

  const fullSummary = computeSessionPacksSummary(enriched);
  assert.equal(fullSummary.activePacksCount, 4); // p1, p2, p3, p7
  assert.equal(fullSummary.sessionsRemainingTotal, 13); // 7 + 2 + 4 (expired p5 excluded)
  assert.equal(fullSummary.unusedValueCents, 130000); // 700 + 200 + 400
  assert.equal(fullSummary.expiringIn30DaysCount, 1); // p3

  const lowOnlySummary = computeSessionPacksSummary(filterSessionPacks(enriched, 'low_balance', ''));
  assert.equal(lowOnlySummary.activePacksCount, 1);
  assert.equal(lowOnlySummary.sessionsRemainingTotal, 2);
  assert.equal(lowOnlySummary.unusedValueCents, 20000);
});

test('Session Packs screen wires required columns, row actions, confirmation guardrails, and pagination', () => {
  const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const contentSrc = fs.readFileSync(path.join(portalRoot, 'app/owner/packs/PacksContent.tsx'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(portalRoot, 'app/api/owner/packs/[id]/route.ts'), 'utf8');

  for (const required of [
    'Purchased',
    'Last used',
    'Remaining value',
    'Log session',
    'View usage history',
    'Extend expiry',
    'Add sessions',
    'Send renewal reminder',
    'Refund',
    'PlayerLink',
    'ConfirmDialog',
    'Idempotency-Key',
    'Showing',
  ]) {
    assert.ok(contentSrc.includes(required), `PacksContent.tsx missing "${required}"`);
  }

  assert.match(apiSrc, /claimIdempotencyKey/);
  assert.match(apiSrc, /consumeActionLimit/);
  assert.match(apiSrc, /log_session/);
  assert.match(apiSrc, /extend_expiry/);
  assert.match(apiSrc, /add_sessions/);
});
