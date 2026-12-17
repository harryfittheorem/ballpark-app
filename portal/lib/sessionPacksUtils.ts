/**
 * Pure domain helpers for the Session Packs screen:
 *  - Accurate status derivation (never marking 0-total non-unlimited packs as Active)
 *  - Remaining value proration, progress-bar tone, and expiry formatting
 *  - Filtering (status chips + athlete/parent search), sorting, pagination, and dynamic summary bar
 */

export type PackDerivedStatus =
  | 'active'
  | 'low_balance'
  | 'expiring_soon'
  | 'used_up'
  | 'expired'
  | 'needs_review';

export type PackFilterStatus = 'all' | PackDerivedStatus;

export type PackSortKey =
  | 'athlete'
  | 'parent'
  | 'pack'
  | 'purchased'
  | 'lastUsed'
  | 'sessions'
  | 'expires'
  | 'paid'
  | 'remainingValue'
  | 'status';

export type PackSortDir = 'asc' | 'desc';

export interface SessionPackRow {
  id: string;
  kidId: string | null;
  planName: string;
  kidName: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string | null;
  sessionsRemaining: number;
  sessionsTotal: number;
  isUnlimited?: boolean;
  purchasedAt: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  rawStatus: string;
  amountCents: number;
}

export interface EnrichedSessionPack extends SessionPackRow {
  isUnlimitedPack: boolean;
  derivedStatus: PackDerivedStatus;
  remainingValueCents: number | null;
  daysUntilExpiry: number | null;
  progressTone: 'normal' | 'low' | 'empty' | 'unlimited' | 'review';
  progressPct: number;
}

const DAY_MS = 86_400_000;

export function isPackUnlimited(pack: Pick<SessionPackRow, 'planName' | 'isUnlimited'>): boolean {
  if (typeof pack.isUnlimited === 'boolean') return pack.isUnlimited;
  return /\bunlimited\b/i.test(pack.planName);
}

export function getDaysUntilExpiry(expiresAt: string | null, now = Date.now()): number | null {
  if (!expiresAt) return null;
  const exp = new Date(expiresAt);
  if (Number.isNaN(exp.getTime())) return null;
  // Normalize to start of day for clean calendar-day countdown
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const expDay = new Date(exp);
  expDay.setHours(0, 0, 0, 0);
  return Math.round((expDay.getTime() - startOfToday.getTime()) / DAY_MS);
}

export function derivePackStatus(
  pack: Pick<SessionPackRow, 'planName' | 'isUnlimited' | 'sessionsRemaining' | 'sessionsTotal' | 'expiresAt' | 'rawStatus'>,
  now = Date.now(),
): PackDerivedStatus {
  const unlimited = isPackUnlimited(pack);
  const daysUntil = getDaysUntilExpiry(pack.expiresAt, now);

  if (!unlimited && pack.sessionsTotal <= 0) {
    return 'needs_review';
  }

  if (daysUntil !== null && daysUntil < 0) {
    return 'expired';
  }

  if (!unlimited && pack.sessionsRemaining <= 0) {
    return 'used_up';
  }

  if (daysUntil !== null && daysUntil <= 30) {
    return 'expiring_soon';
  }

  if (!unlimited && pack.sessionsRemaining <= 2) {
    return 'low_balance';
  }

  return 'active';
}

export function computeRemainingValueCents(
  pack: Pick<SessionPackRow, 'planName' | 'isUnlimited' | 'sessionsRemaining' | 'sessionsTotal' | 'amountCents'>,
): number | null {
  if (isPackUnlimited(pack)) return null;
  if (pack.sessionsTotal <= 0) return 0;
  const clampedRemaining = Math.max(0, Math.min(pack.sessionsRemaining, pack.sessionsTotal));
  return Math.round((clampedRemaining / pack.sessionsTotal) * pack.amountCents);
}

export function enrichSessionPack(pack: SessionPackRow, now = Date.now()): EnrichedSessionPack {
  const isUnlimitedPack = isPackUnlimited(pack);
  const derivedStatus = derivePackStatus(pack, now);
  const remainingValueCents = computeRemainingValueCents(pack);
  const daysUntilExpiry = getDaysUntilExpiry(pack.expiresAt, now);

  let progressTone: EnrichedSessionPack['progressTone'];
  let progressPct: number;

  if (isUnlimitedPack) {
    progressTone = 'unlimited';
    progressPct = 100;
  } else if (pack.sessionsTotal <= 0) {
    progressTone = 'review';
    progressPct = 0;
  } else {
    const clamped = Math.max(0, Math.min(pack.sessionsRemaining, pack.sessionsTotal));
    progressPct = Math.round((clamped / pack.sessionsTotal) * 100);
    if (clamped === 0) progressTone = 'empty';
    else if (clamped <= 2) progressTone = 'low';
    else progressTone = 'normal';
  }

  return {
    ...pack,
    isUnlimitedPack,
    derivedStatus,
    remainingValueCents,
    daysUntilExpiry,
    progressTone,
    progressPct,
  };
}

export function formatPackMoney(cents: number): string {
  const dollars = cents / 100;
  return `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatPackDate(iso: string | null, emptyLabel = '—'): string {
  if (!iso) return emptyLabel;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return emptyLabel;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatSessionsLabel(pack: Pick<EnrichedSessionPack, 'isUnlimitedPack' | 'sessionsRemaining' | 'sessionsTotal'>): string {
  if (pack.isUnlimitedPack) return 'Unlimited';
  return `${Math.max(0, pack.sessionsRemaining)} left of ${Math.max(0, pack.sessionsTotal)}`;
}

export const PACK_STATUS_META: Record<
  PackDerivedStatus,
  { label: string; chipColor: 'success' | 'warning' | 'danger' | 'info' | 'default' | 'gold'; sortOrder: number }
> = {
  active:        { label: 'Active',        chipColor: 'success', sortOrder: 1 },
  low_balance:   { label: 'Low balance',   chipColor: 'warning', sortOrder: 2 },
  expiring_soon: { label: 'Expiring soon', chipColor: 'info',    sortOrder: 3 },
  used_up:       { label: 'Used up',       chipColor: 'default', sortOrder: 4 },
  expired:       { label: 'Expired',       chipColor: 'danger',  sortOrder: 5 },
  needs_review:  { label: 'Needs review',  chipColor: 'danger',  sortOrder: 6 },
};

export function countPacksByStatus(packs: EnrichedSessionPack[]): Record<PackFilterStatus, number> {
  const counts: Record<PackFilterStatus, number> = {
    all: packs.length,
    active: 0,
    low_balance: 0,
    expiring_soon: 0,
    used_up: 0,
    expired: 0,
    needs_review: 0,
  };
  for (const p of packs) {
    counts[p.derivedStatus] += 1;
  }
  return counts;
}

export function filterSessionPacks(
  packs: EnrichedSessionPack[],
  statusFilter: PackFilterStatus,
  searchQuery: string,
): EnrichedSessionPack[] {
  const q = searchQuery.trim().toLowerCase();
  return packs.filter((p) => {
    if (statusFilter !== 'all' && p.derivedStatus !== statusFilter) return false;
    if (q) {
      const hay = `${p.kidName} ${p.parentName} ${p.parentEmail} ${p.planName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function toTimestamp(iso: string | null): number {
  if (!iso) return -Infinity;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? -Infinity : t;
}

export function sortSessionPacks(
  packs: EnrichedSessionPack[],
  key: PackSortKey,
  dir: PackSortDir,
): EnrichedSessionPack[] {
  const mult = dir === 'asc' ? 1 : -1;
  return [...packs].sort((a, b) => {
    let cmp = 0;
    switch (key) {
      case 'athlete':
        cmp = a.kidName.localeCompare(b.kidName);
        break;
      case 'parent':
        cmp = a.parentName.localeCompare(b.parentName);
        break;
      case 'pack':
        cmp = a.planName.localeCompare(b.planName);
        break;
      case 'purchased':
        cmp = toTimestamp(a.purchasedAt) - toTimestamp(b.purchasedAt);
        break;
      case 'lastUsed':
        cmp = toTimestamp(a.lastUsedAt) - toTimestamp(b.lastUsedAt);
        break;
      case 'sessions':
        cmp = a.sessionsRemaining - b.sessionsRemaining;
        break;
      case 'expires':
        cmp = toTimestamp(a.expiresAt) - toTimestamp(b.expiresAt);
        break;
      case 'paid':
        cmp = a.amountCents - b.amountCents;
        break;
      case 'remainingValue':
        cmp = (a.remainingValueCents ?? -1) - (b.remainingValueCents ?? -1);
        break;
      case 'status':
        cmp = PACK_STATUS_META[a.derivedStatus].sortOrder - PACK_STATUS_META[b.derivedStatus].sortOrder;
        break;
    }
    return cmp * mult;
  });
}

export interface SessionPacksSummary {
  activePacksCount: number;
  sessionsRemainingTotal: number;
  unusedValueCents: number;
  expiringIn30DaysCount: number;
}

export function computeSessionPacksSummary(packs: EnrichedSessionPack[]): SessionPacksSummary {
  let activePacksCount = 0;
  let sessionsRemainingTotal = 0;
  let unusedValueCents = 0;
  let expiringIn30DaysCount = 0;

  for (const p of packs) {
    if (p.derivedStatus === 'active' || p.derivedStatus === 'low_balance' || p.derivedStatus === 'expiring_soon') {
      activePacksCount += 1;
    }
    if (!p.isUnlimitedPack && p.sessionsTotal > 0 && p.derivedStatus !== 'expired') {
      sessionsRemainingTotal += Math.max(0, p.sessionsRemaining);
    }
    if (p.remainingValueCents !== null && p.derivedStatus !== 'expired') {
      unusedValueCents += p.remainingValueCents;
    }
    if (p.daysUntilExpiry !== null && p.daysUntilExpiry >= 0 && p.daysUntilExpiry <= 30 && p.derivedStatus !== 'used_up') {
      expiringIn30DaysCount += 1;
    }
  }

  return {
    activePacksCount,
    sessionsRemainingTotal,
    unusedValueCents,
    expiringIn30DaysCount,
  };
}
