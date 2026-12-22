import type { MemberDetailData, MemberProfile } from './types';

export type StatusTone = 'success' | 'warning' | 'danger' | 'quiet' | 'gold';

export interface StatusBadge {
  label: string;
  tone: StatusTone;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const RENEWAL_PRESET_MONTHS = [1, 3, 6, 12] as const;

export const PAUSE_REASONS = [
  { value: 'travel', label: 'Travel / Out of town' },
  { value: 'injury', label: 'Injury / Medical' },
  { value: 'school', label: 'School / Exams' },
  { value: 'financial', label: 'Financial hardship' },
  { value: 'other', label: 'Other' },
] as const;

export const SPORT_OPTIONS = [
  { value: 'baseball', label: 'Baseball' },
  { value: 'softball', label: 'Softball' },
  { value: 'both', label: 'Both' },
] as const;

/**
 * Resolve the primary member status badge with exact web admin parity:
 * Active, At Risk, Paused, Pending Enrollment, Payment Overdue, Cancelled.
 */
export function resolveMemberStatusBadge(
  detail: Pick<MemberDetailData, 'status'> | null,
  fallbackStatus: MemberProfile['status'],
): StatusBadge {
  // Same field as the web member page chip.
  const raw = detail?.status ?? fallbackStatus;
  if (raw === 'payment_overdue') return { label: 'Payment Overdue', tone: 'danger' };
  if (raw === 'pending' || raw === 'pending_enrollment') return { label: 'Pending Enrollment', tone: 'gold' };
  if (raw === 'cancelled') return { label: 'Cancelled', tone: 'danger' };
  if (raw === 'paused') return { label: 'Paused', tone: 'warning' };
  if (raw === 'at-risk') return { label: 'At Risk', tone: 'warning' };
  return { label: 'Active', tone: 'success' };
}

/**
 * Secondary lifecycle badges displayed under the header / membership card:
 * At Risk, Pause scheduled, Pending cancel.
 */
export function resolveLifecycleBadges(detail: MemberDetailData | null): StatusBadge[] {
  if (!detail) return [];
  const badges: StatusBadge[] = [];
  const primary = resolveMemberStatusBadge(detail, 'active');

  if ((detail.atRisk || detail.derivedStatus === 'at_risk') && primary.label !== 'At Risk') {
    badges.push({ label: 'At Risk', tone: 'warning' });
  }
  if (detail.pauseScheduled && detail.pauseStart) {
    badges.push({ label: `Pause scheduled · ${formatIsoDateShort(detail.pauseStart)}`, tone: 'warning' });
  }
  const cancelDate = detail.cancelEffectiveAt ?? detail.cancelAt;
  if (cancelDate && detail.rawStatus !== 'cancelled') {
    badges.push({ label: `Cancels ${formatIsoDateShort(extractIsoDate(cancelDate))}`, tone: 'danger' });
  } else if (detail.cancelRequestedAt && detail.rawStatus !== 'cancelled') {
    badges.push({ label: 'Pending cancel', tone: 'danger' });
  }
  return badges;
}

/** Matches portal/lib/memberDirectoryUtils.ts getEngagementBand exactly. */
export function getEngagementBand(score: number): { label: 'High' | 'Medium' | 'Low'; tone: 'success' | 'warning' | 'danger' } {
  if (score >= 70) return { label: 'High', tone: 'success' };
  if (score >= 50) return { label: 'Medium', tone: 'warning' };
  return { label: 'Low', tone: 'danger' };
}

export function parseIsoDate(dateStr: string): { year: number; month: number; day: number } | null {
  const m = ISO_DATE_RE.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year
    || probe.getUTCMonth() !== month - 1
    || probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function formatUtcIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function toLocalIsoDate(date: Date = new Date()): string {
  return formatUtcIsoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function extractIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const direct = value.slice(0, 10);
  if (parseIsoDate(direct)) return direct;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return formatUtcIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function formatIsoDateShort(isoDate: string | null | undefined): string {
  const extracted = extractIsoDate(isoDate);
  if (!extracted) return '—';
  const parsed = parseIsoDate(extracted);
  if (!parsed) return extracted;
  return `${MONTHS_SHORT[parsed.month - 1]} ${parsed.day}, ${parsed.year}`;
}

export function formatIsoDateLong(isoDate: string | null | undefined): string {
  const extracted = extractIsoDate(isoDate);
  if (!extracted) return '—';
  const parsed = parseIsoDate(extracted);
  if (!parsed) return extracted;
  return `${MONTHS_LONG[parsed.month - 1]} ${parsed.day}, ${parsed.year}`;
}

export function calculatePauseSchedule(pauseStartDate: string, pauseMonths: number): {
  pauseStartDate: string;
  pauseMonths: number;
  expectedResumeDate: string;
  durationDays: number;
} | null {
  const parsed = parseIsoDate(pauseStartDate);
  if (!parsed || !Number.isInteger(pauseMonths) || pauseMonths < 1 || pauseMonths > 12) return null;
  const totalMonths = parsed.year * 12 + (parsed.month - 1) + pauseMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(parsed.day, daysInTargetMonth);
  const startMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
  const endMs = Date.UTC(targetYear, targetMonthIndex, targetDay);
  return {
    pauseStartDate: formatUtcIsoDate(parsed.year, parsed.month, parsed.day),
    pauseMonths,
    expectedResumeDate: formatUtcIsoDate(targetYear, targetMonthIndex + 1, targetDay),
    durationDays: Math.round((endMs - startMs) / 86_400_000),
  };
}

export function addMonthsToIsoDate(dateStr: string, months: number): string | null {
  const parsed = parseIsoDate(dateStr);
  if (!parsed || !Number.isInteger(months) || months < 1 || months > 60) return null;
  const totalMonths = parsed.year * 12 + (parsed.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(parsed.day, daysInTargetMonth);
  return formatUtcIsoDate(targetYear, targetMonthIndex + 1, targetDay);
}

export function calculateRenewalPreview(params: {
  currentExpiresAt?: string | null;
  todayIso: string;
  durationMonths?: number;
  customEndDate?: string;
}): { ok: true; previousEndDate: string | null; newEndDate: string; extendedFrom: 'current_end_date' | 'today'; addedDays: number } | { ok: false; error: string } {
  const parsedToday = parseIsoDate(params.todayIso);
  if (!parsedToday) return { ok: false, error: 'Invalid reference date.' };
  const todayIso = formatUtcIsoDate(parsedToday.year, parsedToday.month, parsedToday.day);
  const previousEndDate = extractIsoDate(params.currentExpiresAt);
  const isFutureEnd = Boolean(previousEndDate && previousEndDate > todayIso);
  const baseDate = isFutureEnd && previousEndDate ? previousEndDate : todayIso;
  const extendedFrom = isFutureEnd ? 'current_end_date' : 'today';

  let newEndDate: string | null = null;
  if (typeof params.customEndDate === 'string' && params.customEndDate.trim()) {
    const parsedCustom = parseIsoDate(params.customEndDate);
    if (!parsedCustom) return { ok: false, error: 'Enter a valid date (YYYY-MM-DD).' };
    const normalized = formatUtcIsoDate(parsedCustom.year, parsedCustom.month, parsedCustom.day);
    if (normalized <= baseDate) {
      return {
        ok: false,
        error: isFutureEnd && previousEndDate
          ? `New end date must be after ${formatIsoDateShort(previousEndDate)}.`
          : `New end date must be after today.`,
      };
    }
    newEndDate = normalized;
  } else if (params.durationMonths !== undefined) {
    newEndDate = addMonthsToIsoDate(baseDate, params.durationMonths);
  }
  if (!newEndDate) return { ok: false, error: 'Choose a renewal duration or end date.' };

  const parsedBase = parseIsoDate(baseDate)!;
  const parsedNew = parseIsoDate(newEndDate)!;
  const addedDays = Math.round(
    (Date.UTC(parsedNew.year, parsedNew.month - 1, parsedNew.day) - Date.UTC(parsedBase.year, parsedBase.month - 1, parsedBase.day)) / 86_400_000,
  );
  if (addedDays <= 0) return { ok: false, error: 'New end date must move coverage forward.' };

  return { ok: true, previousEndDate, newEndDate, extendedFrom, addedDays };
}

export function parseDollarInputToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 10_000_000) return null;
  return cents;
}

export function formatDisputeLabel(state: string | null | undefined): string {
  switch (state) {
    case 'needs_response':
    case 'warning_needs_response':
      return 'Dispute · Needs response';
    case 'under_review':
    case 'warning_under_review':
      return 'Dispute · Under review';
    case 'won':
    case 'warning_closed':
      return 'Dispute · Won';
    case 'lost':
      return 'Dispute · Lost';
    default:
      return 'Dispute';
  }
}

/**
 * Build a complete MemberDetailData object for preview/demo mode so all
 * sections (status, KPIs, payments, re-evaluations) render cleanly offline.
 */
export function detailFromPreviewMember(member: MemberProfile): MemberDetailData {
  const kidParts = member.name.trim().split(/\s+/);
  const parentParts = member.parentName.trim().split(/\s+/);
  const isOtc = member.credits != null;
  const cardParts = member.cardLabel?.split('••').map((s) => s.trim()) ?? [];

  const measurements = [
    { id: 'prev-m1', recordedOn: '2026-12-10', averageEv: 68.4, peakEv: 75.8, avgDistanceFt: 238, unit: 'mph', source: 'manual' },
    { id: 'prev-m2', recordedOn: '2026-11-08', averageEv: 65.2, peakEv: 72.1, avgDistanceFt: 220, unit: 'mph', source: 'manual' },
  ];

  const paymentHistory = member.purchases.map((p) => {
    const numeric = Number(p.amount.replace(/[^0-9.]/g, '')) || 0;
    return {
      id: p.id,
      date: p.when.split('·')[0]?.trim() || p.when,
      amount: numeric,
      plan: p.title,
      reference: p.reference ?? undefined,
      status: 'paid' as const,
      method: p.when.split('·')[1]?.trim().toUpperCase() || 'CARD',
      errorCode: null,
      refundedAmount: 0,
      disputeState: null,
      disputedAmount: 0,
      adjustments: [],
    };
  });

  return {
    membershipId: member.membershipId,
    kidId: member.kidId,
    familyId: member.familyId ?? member.id,
    kidFirstName: kidParts[0] ?? member.name,
    kidLastName: kidParts.slice(1).join(' ') || null,
    parentFirstName: parentParts[0] ?? member.parentName,
    parentLastName: parentParts.slice(1).join(' ') || null,
    parentEmail: member.email ?? '',
    parentPhone: member.phone,
    birthday: null,
    sportType: 'baseball',
    ageGroup: '12U',
    pointsBalance: member.points,
    waiverStatus: member.waiverSigned ? 'signed' : 'unsigned',
    waiverSignedAt: null,
    rawStatus: member.status === 'pending' ? 'pending_enrollment' : member.status,
    status: member.status === 'pending'
      ? 'pending_enrollment'
      : member.atRisk && member.status === 'active' ? 'at-risk' : member.status,
    derivedStatus: member.status === 'pending'
      ? 'pending'
      : member.status === 'paused'
        ? 'paused'
        : member.status === 'cancelled'
          ? 'cancelled'
          : member.atRisk
            ? 'at_risk'
            : 'active',
    subscriptionStatus: member.status === 'cancelled'
      ? 'cancelled'
      : member.status === 'paused'
        ? 'paused'
        : member.status === 'payment_overdue'
          ? 'payment_overdue'
          : isOtc
            ? 'none'
            : 'active',
    stripeSubscriptionId: isOtc ? null : `sub_preview_${member.id}`,
    program: member.packName,
    planType: isOtc ? 'otc' : 'eft',
    mrr: isOtc ? 0 : 199,
    lifetime: member.lifetimeCents / 100,
    joinedDate: 'Jun 2026',
    tenureMonths: 6,
    nextCharge: member.status === 'active' && !isOtc ? 'Jan 1' : '—',
    nextBillingAt: null,
    expiresAt: null,
    sessionsRemaining: member.credits,
    sessionsTotal: member.credits != null ? Math.max(member.credits, 10) : null,
    weeklySessionsUsed: null,
    weeklyTotal: null,
    weeklyPeriodStart: null,
    pauseStart: member.status === 'paused' ? '2026-12-10' : null,
    pauseEnd: member.status === 'paused' ? '2027-01-10' : null,
    pausedAt: null,
    pauseScheduled: false,
    cancelAt: null,
    cancelRequestedAt: member.cancelling ? '2026-12-15T00:00:00Z' : null,
    cancelEffectiveAt: null,
    atRisk: member.atRisk,
    churnRisk: member.atRisk ? 'high' : 'low',
    riskReason: member.atRisk ? 'No completed session in 21+ days' : null,
    riskReasons: member.atRisk ? ['No completed session in 21+ days'] : [],
    cardBrand: cardParts[0] || null,
    cardLast4: cardParts[1] || null,
    cardExpMonth: null,
    cardExpYear: null,
    hasDeclinedPayment: member.status === 'payment_overdue',
    latestFailedPayment: null,
    paymentHistory,
    bookingCount: member.visits.length,
    engagementScore: member.atRisk ? 42 : 84,
    bestVeloMph: 75.8,
    lastSession: member.visits[0]?.when ?? 'Never',
    measurements,
    measurementCount: measurements.length,
    daysSinceLastMeasurement: 7,
    bestPeakEv: 75.8,
    bestDistanceFt: 238,
  };
}

/** The web member page's EV Performance card: same values and unit label. Null hides the section. */
export function evPerformance(detail: Pick<MemberDetailData, 'measurements' | 'measurementCount'>) {
  const { measurements, measurementCount } = detail;
  if (!measurements?.length) return null;
  const latest = measurements[0].averageEv;
  const best = measurements.reduce<number | null>(
    (top, row) => (row.peakEv != null && (top == null || row.peakEv > top) ? row.peakEv : top),
    null,
  );
  return {
    averageEv: latest != null ? `${latest} mph` : '—',
    bestPeakEv: best != null ? `${best} mph` : '—',
    sessions: measurementCount,
  };
}
