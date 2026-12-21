/**
 * Pure domain helpers for the Members (Member Directory) screen:
 *  - Single source of truth for header counts & status chip counts
 *  - At Risk = active paying members with low engagement
 *  - Card Expiring Soon = card expiring within 60 calendar days
 *  - Cancelled & Paused excluded from active MRR ($0 / greyed out)
 *  - Title Case names, Visa/card brand capitalization, formatted phone numbers, duplicate detection
 */

import type { OwnerMember } from './supabase/ownerQueries';
import { memberSearchMatches } from './memberSearch';
import { toTitleCase } from './transactionsTableUtils';

export type MemberDerivedStatus = 'active' | 'at_risk' | 'paused' | 'cancelled' | 'pending';

export type MemberStatusFilter = 'all' | MemberDerivedStatus | 'card_expiring';

export type MemberSortKey =
  | 'name'
  | 'program'
  | 'status'
  | 'payment'
  | 'engagement'
  | 'lastSession'
  | 'nextCharge'
  | 'mrr';

export type MemberSortDir = 'asc' | 'desc';

export type MemberColumnId =
  | 'program'
  | 'status'
  | 'payment'
  | 'engagement'
  | 'lastSession'
  | 'nextCharge'
  | 'mrr';

const DAY_MS = 86_400_000;

export function formatMemberName(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return '—';
  return toTitleCase(raw);
}

export function formatCardBrandLabel(brand: string | null | undefined): string {
  if (!brand || !brand.trim()) return 'Card';
  const b = brand.trim().toLowerCase();
  if (b === 'visa') return 'Visa';
  if (b === 'mastercard' || b === 'mc') return 'Mastercard';
  if (b === 'amex' || b === 'american_express' || b === 'american express') return 'Amex';
  if (b === 'discover') return 'Discover';
  return b.charAt(0).toUpperCase() + b.slice(1);
}

export function formatPhoneNumber(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return raw.trim();
}

export function getCardExpiryDays(expMonth: number | null | undefined, expYear: number | null | undefined, now = Date.now()): number | null {
  if (!expMonth || !expYear) return null;
  // Last day of the card's expiration month
  const endOfExpMonth = new Date(expYear, expMonth, 0, 23, 59, 59, 999);
  if (Number.isNaN(endOfExpMonth.getTime())) return null;
  return Math.floor((endOfExpMonth.getTime() - now) / DAY_MS);
}

/** True strictly when a card expires within the next 60 calendar days (0..60 days). */
export function isCardExpiringWithin60Days(
  expMonth: number | null | undefined,
  expYear: number | null | undefined,
  now = Date.now(),
): boolean {
  const days = getCardExpiryDays(expMonth, expYear, now);
  return days !== null && days >= 0 && days <= 60;
}

export function isCardAlreadyExpired(
  expMonth: number | null | undefined,
  expYear: number | null | undefined,
  now = Date.now(),
): boolean {
  const days = getCardExpiryDays(expMonth, expYear, now);
  return days !== null && days < 0;
}

/** Active MRR excludes Cancelled, Paused, and Pending Enrollment members. */
export function getEffectiveMemberMrr(member: Pick<OwnerMember, 'status' | 'mrr'>): number {
  if (
    member.status === 'cancelled' ||
    member.status === 'paused' ||
    member.status === 'pending_enrollment'
  ) {
    return 0;
  }
  return Math.max(0, Number(member.mrr) || 0);
}

/**
 * Recurring monthly revenue only. A one-time pack (OTC) is paid up front, so it is never monthly revenue,
 * even though `mrr` carries its price for the price-change screens.
 */
export function getRecurringMemberMrr(member: Pick<OwnerMember, 'status' | 'mrr' | 'planType'>): number {
  return member.planType === 'eft' ? getEffectiveMemberMrr(member) : 0;
}

/**
 * Single source of truth for derived member status:
 *  - Pending: pending_enrollment
 *  - Cancelled: cancelled
 *  - Paused: paused
 *  - At Risk: ONLY active paying members (effective MRR > 0) with low engagement (< 60)
 *  - Active: all other active members
 */
export function deriveMemberStatus(
  member: Pick<OwnerMember, 'status' | 'mrr' | 'engagementScore' | 'churnRisk'>,
): MemberDerivedStatus {
  if (member.status === 'pending_enrollment') return 'pending';
  if (member.status === 'cancelled') return 'cancelled';
  if (member.status === 'paused') return 'paused';

  const activeMrr = getEffectiveMemberMrr(member);
  const lowEngagement = member.engagementScore < 60;
  if (activeMrr > 0 && lowEngagement) {
    return 'at_risk';
  }
  return 'active';
}

export function getEngagementBand(score: number): { label: 'High' | 'Medium' | 'Low'; tone: 'success' | 'warning' | 'danger' } {
  if (score >= 70) return { label: 'High', tone: 'success' };
  if (score >= 50) return { label: 'Medium', tone: 'warning' };
  return { label: 'Low', tone: 'danger' };
}

export function formatNextChargeLabel(raw: string | null | undefined, status: MemberDerivedStatus): string {
  if (status === 'cancelled' || status === 'paused' || status === 'pending') {
    return 'Not scheduled';
  }
  if (!raw || raw.trim() === '' || raw.trim() === '—' || raw.trim() === '-') {
    return 'Not scheduled';
  }
  return raw.trim();
}

export function formatLastSessionLabel(raw: string | null | undefined): string {
  if (!raw || raw.trim() === '' || raw.trim() === '—' || raw.trim() === '-' || raw.trim().toLowerCase() === 'never') {
    return 'Not scheduled';
  }
  return raw.trim();
}

/**
 * WCAG AA status badge mapping:
 *  Active -> green (success)
 *  At Risk -> amber (warning)
 *  Paused -> grey (default)
 *  Cancelled -> red (danger)
 *  Pending -> blue (info)
 */
export const MEMBER_STATUS_META: Record<
  MemberDerivedStatus,
  { label: string; chipColor: 'success' | 'warning' | 'default' | 'danger' | 'info'; sortOrder: number }
> = {
  active:    { label: 'Active',    chipColor: 'success', sortOrder: 1 },
  at_risk:   { label: 'At Risk',   chipColor: 'warning', sortOrder: 2 },
  paused:    { label: 'Paused',    chipColor: 'default', sortOrder: 3 },
  cancelled: { label: 'Cancelled', chipColor: 'danger',  sortOrder: 4 },
  pending:   { label: 'Pending',   chipColor: 'info',    sortOrder: 5 },
};

export interface MemberDirectoryCounts {
  all: number;
  /** Every member with an active membership, including those flagged At Risk (isActiveDirectoryMember). */
  active: number;
  at_risk: number;
  paused: number;
  cancelled: number;
  pending: number;
  card_expiring: number;
  totalActiveMrr: number;
}

/**
 * The one "Active" rule for the Member Directory header, the Active chip and
 * the Active filter: an active membership, whether or not it is flagged At
 * Risk. At Risk is a subset of Active, matching the owner overview's active
 * member count.
 */
export function isActiveDirectoryMember(derived: MemberDerivedStatus): boolean {
  return derived === 'active' || derived === 'at_risk';
}

/** Single source of truth used by BOTH the page header subtitle and the filter chips. */
export function computeMemberDirectoryCounts(members: OwnerMember[], now = Date.now()): MemberDirectoryCounts {
  const counts: MemberDirectoryCounts = {
    all: members.length,
    active: 0,
    at_risk: 0,
    paused: 0,
    cancelled: 0,
    pending: 0,
    card_expiring: 0,
    totalActiveMrr: 0,
  };

  for (const m of members) {
    const derived = deriveMemberStatus(m);
    if (isActiveDirectoryMember(derived)) counts.active += 1;
    if (derived !== 'active') counts[derived] += 1;
    counts.totalActiveMrr += getEffectiveMemberMrr(m);
    if (derived !== 'cancelled' && derived !== 'pending' && isCardExpiringWithin60Days(m.cardExpMonth, m.cardExpYear, now)) {
      counts.card_expiring += 1;
    }
  }

  return counts;
}

export function filterMemberDirectory(
  members: OwnerMember[],
  params: {
    statusFilter: MemberStatusFilter;
    programFilter: string;
    searchQuery: string;
  },
  now = Date.now(),
): OwnerMember[] {
  const q = params.searchQuery.trim().toLowerCase();

  return members.filter((m) => {
    const derived = deriveMemberStatus(m);
    if (params.statusFilter === 'card_expiring') {
      if (derived === 'cancelled' || derived === 'pending') return false;
      if (!isCardExpiringWithin60Days(m.cardExpMonth, m.cardExpYear, now)) return false;
    } else if (params.statusFilter === 'active') {
      if (!isActiveDirectoryMember(derived)) return false;
    } else if (params.statusFilter !== 'all' && derived !== params.statusFilter) {
      return false;
    }

    if (params.programFilter !== 'all' && m.program !== params.programFilter) {
      return false;
    }

    if (q && !memberSearchMatches(m, q)) return false;

    return true;
  });
}

function parseRelativeDays(label: string): number {
  const lower = label.trim().toLowerCase();
  if (lower === 'today') return 0;
  if (lower === 'yesterday') return 1;
  const dMatch = lower.match(/^(\d+)\s*d/);
  if (dMatch) return parseInt(dMatch[1], 10);
  const wMatch = lower.match(/^(\d+)\s*w/);
  if (wMatch) return parseInt(wMatch[1], 10) * 7;
  const mMatch = lower.match(/^(\d+)\s*mo/);
  if (mMatch) return parseInt(mMatch[1], 10) * 30;
  return 99_999;
}

export function sortMemberDirectory(
  members: OwnerMember[],
  sortKey: MemberSortKey,
  sortDir: MemberSortDir,
): OwnerMember[] {
  const mult = sortDir === 'asc' ? 1 : -1;
  return [...members].sort((a, b) => {
    let cmp = 0;
    switch (sortKey) {
      case 'name':
        cmp = a.name.localeCompare(b.name);
        break;
      case 'program':
        cmp = a.program.localeCompare(b.program);
        break;
      case 'status':
        cmp = MEMBER_STATUS_META[deriveMemberStatus(a)].sortOrder - MEMBER_STATUS_META[deriveMemberStatus(b)].sortOrder;
        break;
      case 'payment':
        cmp = `${a.cardBrand ?? ''}${a.cardLast4 ?? ''}`.localeCompare(`${b.cardBrand ?? ''}${b.cardLast4 ?? ''}`);
        break;
      case 'engagement':
        cmp = a.engagementScore - b.engagementScore;
        break;
      case 'lastSession':
        cmp = parseRelativeDays(a.lastSession) - parseRelativeDays(b.lastSession);
        break;
      case 'nextCharge':
        cmp = formatNextChargeLabel(a.nextCharge, deriveMemberStatus(a)).localeCompare(
          formatNextChargeLabel(b.nextCharge, deriveMemberStatus(b)),
        );
        break;
      case 'mrr':
        cmp = getEffectiveMemberMrr(a) - getEffectiveMemberMrr(b);
        break;
    }
    return cmp * mult;
  });
}

/** Detect possible duplicate members when enrolling/inviting by email, athlete name, or phone digits. */
export function findPossibleDuplicateMembers(
  existing: OwnerMember[],
  candidate: { kidName: string; parentEmail: string; parentPhone?: string },
): OwnerMember[] {
  const normEmail = candidate.parentEmail.trim().toLowerCase();
  const normKid = candidate.kidName.trim().toLowerCase();
  const normPhone = (candidate.parentPhone ?? '').replace(/\D/g, '');

  if (!normEmail && normKid.length < 2 && normPhone.length < 7) return [];

  return existing.filter((m) => {
    if (normEmail && m.parentEmail.trim().toLowerCase() === normEmail) return true;
    if (normKid.length >= 2 && m.name.trim().toLowerCase() === normKid) return true;
    if (normPhone.length >= 7 && (m.parentPhone ?? '').replace(/\D/g, '') === normPhone) return true;
    return false;
  });
}
