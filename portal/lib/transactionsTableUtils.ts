import { formatAdjustmentAmount, formatDisputeBadgeLabel } from '@/lib/billing/adjustments';

export type TransactionStatus = 'paid' | 'failed' | 'refunded' | 'waived';
export type TransactionStatusFilter = 'all' | TransactionStatus | 'disputed' | 'refunded_or_disputed';

export interface NormalizedTransaction {
  id: string;
  kidId?: string | null;
  membershipId?: string | null;
  posOrderId?: string | null;
  revenueCategory?: string;
  date: string;
  createdAt?: string;
  member: string;
  package: string;
  planType?: string;
  amount: number;
  method: string;
  cardBrand?: string | null;
  cardLast4?: string | null;
  parentEmail?: string | null;
  stripePaymentIntentId?: string | null;
  status: TransactionStatus;
  /** Dollars refunded via billing_adjustments on this payment (original payment remains 'paid'). */
  refundedAmount?: number;
  /** Latest Stripe dispute status on this payment, if any. */
  disputeState?: string | null;
  /** Dollars currently disputed or lost (excludes won disputes). */
  disputedAmount?: number;
}

export interface TransactionBadge {
  label: string;
  color: 'success' | 'danger' | 'warning' | 'default';
}

export type TransactionSortKey = 'date' | 'member' | 'amount' | 'status';
export type SortDirection = 'asc' | 'desc';

export interface TransactionFilterState {
  search: string;
  status: TransactionStatusFilter;
  method: string; // 'all' or specific uppercase method
  pkg: string;    // 'all' or specific package name
  datePreset: 'all' | 'today' | 'mtd' | 'custom';
  dateFrom: string; // YYYY-MM-DD
  dateTo: string;   // YYYY-MM-DD
}

export interface TransactionSummary {
  totalCount: number;
  totalCollected: number;
  totalRefunded: number;
  totalDisputed: number;
  totalNet: number;
  paidCount: number;
  failedCount: number;
  refundedCount: number;
  disputedCount: number;
  waivedCount: number;
}

export function isTransactionRefunded(tx: NormalizedTransaction): boolean {
  return tx.status === 'refunded' || (tx.refundedAmount ?? 0) > 0;
}

export function isTransactionDisputed(tx: NormalizedTransaction): boolean {
  return Boolean(tx.disputeState);
}

export function getTransactionBadges(tx: NormalizedTransaction): TransactionBadge[] {
  const badges: TransactionBadge[] = [];

  if (tx.disputeState) {
    const label = formatDisputeBadgeLabel(tx.disputeState);
    const color: TransactionBadge['color'] =
      tx.disputeState === 'won' || tx.disputeState === 'warning_closed'
        ? 'success'
        : tx.disputeState === 'under_review' || tx.disputeState === 'warning_under_review'
        ? 'warning'
        : 'danger';
    badges.push({ label, color });
  }

  const refunded = tx.refundedAmount ?? 0;
  if (refunded > 0) {
    if (tx.amount > 0 && refunded >= tx.amount) {
      badges.push({ label: 'Refunded', color: 'warning' });
    } else {
      badges.push({ label: `Partially refunded ${formatAdjustmentAmount(refunded)}`, color: 'warning' });
    }
  }

  if (badges.length > 0) return badges;

  if (tx.status === 'paid') return [{ label: 'Paid', color: 'success' }];
  if (tx.status === 'failed') return [{ label: 'Failed', color: 'danger' }];
  if (tx.status === 'refunded') return [{ label: 'Refunded', color: 'warning' }];
  return [{ label: 'Waived', color: 'default' }];
}

/**
 * Converts a person's name into Title Case while preserving punctuation such as
 * hyphens ("Anne-Marie") and apostrophes ("O'Brien"). Leaves placeholder dashes untouched.
 */
export function toTitleCase(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '—' || trimmed === '-') return trimmed || '—';
  return trimmed
    .toLowerCase()
    .replace(/(^|[\s\-'])([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Formats a short, scannable Transaction ID (e.g. TXN-A1B2C3D4).
 */
export function formatShortTxId(id: string, stripePi?: string | null): string {
  if (stripePi && stripePi.startsWith('pi_')) {
    return `PI-${stripePi.slice(-8).toUpperCase()}`;
  }
  const clean = id.replace(/[^a-zA-Z0-9]/g, '');
  if (clean.length <= 10) return clean.toUpperCase();
  return `TXN-${clean.slice(0, 8).toUpperCase()}`;
}

/**
 * Formats date and time cleanly (e.g., "May 12, 2026 · 2:14 PM").
 * Falls back to the date string when no timestamp is available.
 */
export function formatTransactionDateTime(createdAt?: string, fallbackDate?: string): { datePart: string; timePart: string | null } {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (createdAt) {
    const d = new Date(createdAt);
    if (!Number.isNaN(d.getTime())) {
      const datePart = `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
      const h = d.getHours();
      const m = String(d.getMinutes()).padStart(2, '0');
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      return { datePart, timePart: `${h12}:${m} ${ampm}` };
    }
  }
  return { datePart: fallbackDate || '—', timePart: null };
}

export function formatCurrency(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatCardMethod(method: string, cardBrand?: string | null, cardLast4?: string | null): { primary: string; detail: string | null } {
  const normalizedMethod = (method || 'Unavailable').toUpperCase();
  if (cardBrand && cardLast4) {
    return { primary: normalizedMethod, detail: `${toTitleCase(cardBrand)} ···· ${cardLast4}` };
  }
  if (cardLast4) {
    return { primary: normalizedMethod, detail: `Card ···· ${cardLast4}` };
  }
  return { primary: normalizedMethod, detail: null };
}

export function getTransactionTimestamp(tx: NormalizedTransaction): number {
  const parsed = new Date(tx.createdAt ?? tx.date).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function filterTransactions(
  transactions: NormalizedTransaction[],
  filters: TransactionFilterState,
  now: Date = new Date(),
): NormalizedTransaction[] {
  const query = filters.search.trim().toLowerCase();
  return transactions.filter(tx => {
    if (filters.status !== 'all') {
      if (filters.status === 'refunded') {
        if (!isTransactionRefunded(tx)) return false;
      } else if (filters.status === 'disputed') {
        if (!isTransactionDisputed(tx)) return false;
      } else if (filters.status === 'refunded_or_disputed') {
        if (!isTransactionRefunded(tx) && !isTransactionDisputed(tx)) return false;
      } else if (tx.status !== filters.status) {
        return false;
      }
    }
    if (filters.method !== 'all' && tx.method.toUpperCase() !== filters.method.toUpperCase()) return false;
    if (filters.pkg !== 'all' && tx.package !== filters.pkg) return false;

    if (query) {
      const shortId = formatShortTxId(tx.id, tx.stripePaymentIntentId).toLowerCase();
      const haystacks = [
        tx.member.toLowerCase(),
        tx.id.toLowerCase(),
        shortId,
        (tx.stripePaymentIntentId ?? '').toLowerCase(),
      ];
      if (!haystacks.some(h => h.includes(query))) return false;
    }

    if (filters.datePreset !== 'all') {
      const txDate = new Date(tx.createdAt ?? tx.date);
      if (Number.isNaN(txDate.getTime())) return false;
      if (filters.datePreset === 'today') {
        if (
          txDate.getFullYear() !== now.getFullYear() ||
          txDate.getMonth() !== now.getMonth() ||
          txDate.getDate() !== now.getDate()
        ) return false;
      } else if (filters.datePreset === 'mtd') {
        if (txDate.getFullYear() !== now.getFullYear() || txDate.getMonth() !== now.getMonth()) return false;
      } else if (filters.datePreset === 'custom') {
        if (filters.dateFrom) {
          const start = new Date(`${filters.dateFrom}T00:00:00`);
          if (!Number.isNaN(start.getTime()) && txDate < start) return false;
        }
        if (filters.dateTo) {
          const end = new Date(`${filters.dateTo}T23:59:59.999`);
          if (!Number.isNaN(end.getTime()) && txDate > end) return false;
        }
      }
    }

    return true;
  });
}

export function sortTransactions(
  transactions: NormalizedTransaction[],
  sortKey: TransactionSortKey,
  sortDir: SortDirection,
): NormalizedTransaction[] {
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...transactions].sort((a, b) => {
    let cmp = 0;
    if (sortKey === 'date') {
      cmp = getTransactionTimestamp(a) - getTransactionTimestamp(b);
    } else if (sortKey === 'member') {
      cmp = toTitleCase(a.member).localeCompare(toTitleCase(b.member));
    } else if (sortKey === 'amount') {
      const aEffective = a.status === 'waived' ? 0 : a.amount;
      const bEffective = b.status === 'waived' ? 0 : b.amount;
      cmp = aEffective - bEffective;
    } else if (sortKey === 'status') {
      cmp = a.status.localeCompare(b.status);
    }
    if (cmp !== 0) return cmp * dir;
    // Stable tie-breaker: newest first
    return getTransactionTimestamp(b) - getTransactionTimestamp(a);
  });
}

export function computeTransactionSummary(transactions: NormalizedTransaction[]): TransactionSummary {
  let totalCollected = 0;
  let totalRefunded = 0;
  let totalDisputed = 0;
  let paidCount = 0;
  let failedCount = 0;
  let refundedCount = 0;
  let disputedCount = 0;
  let waivedCount = 0;

  for (const tx of transactions) {
    if (tx.status === 'paid') {
      paidCount += 1;
      totalCollected += tx.amount;
      if ((tx.refundedAmount ?? 0) > 0) {
        refundedCount += 1;
        totalRefunded += tx.refundedAmount!;
      }
    } else if (tx.status === 'failed') {
      failedCount += 1;
    } else if (tx.status === 'refunded') {
      refundedCount += 1;
      totalRefunded += (tx.refundedAmount ?? 0) > 0 ? tx.refundedAmount! : tx.amount;
    } else if (tx.status === 'waived') {
      waivedCount += 1;
    }

    if (tx.disputeState) {
      disputedCount += 1;
      totalDisputed += tx.disputedAmount ?? 0;
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const collected = round2(totalCollected);
  const refunded = round2(totalRefunded);
  const disputed = round2(totalDisputed);
  const net = round2(collected - refunded - disputed);

  return {
    totalCount: transactions.length,
    totalCollected: collected,
    totalRefunded: refunded,
    totalDisputed: disputed,
    totalNet: net,
    paidCount,
    failedCount,
    refundedCount,
    disputedCount,
    waivedCount,
  };
}

/**
 * Returns 1-based page numbers and `'ellipsis'` markers for compact pagination.
 */
export function getPaginationWindow(currentPage1: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, currentPage1 - 1);
  const right = Math.min(totalPages - 1, currentPage1 + 1);
  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}
