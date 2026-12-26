export type MemberChurnRisk = 'low' | 'medium' | 'high';

export type MemberRiskStatus =
  | 'active'
  | 'at-risk'
  | 'paused'
  | 'cancelled'
  | 'payment_overdue'
  | 'pending_enrollment';

export type MemberRiskInput = {
  rawStatus: string;
  lastSessionAt: string | null;
  hasFailedPayment: boolean;
  failedPaymentCode?: string | null;
  lastReevalDate: string | null;
  reviewLeft: boolean;
  lastActiveAt: string | null;
  /** ISO timestamp when the membership started; used for the 21-day new-member grace period. */
  startedAt?: string | null;
  /** Optional precomputed recent-session signal from loadAtRiskSignals for exact parity. */
  hasRecentSession?: boolean;
  now?: number;
};

export type MemberRiskEvaluation = {
  memberStatus: MemberRiskStatus;
  atRisk: boolean;
  churnRisk: MemberChurnRisk;
  engagementScore: number;
  riskReasons: string[];
  riskReason: string | undefined;
  noReeval: boolean;
  daysSinceLastSession: number | null;
  daysSinceReeval: number | null;
  daysSinceAppOpen: number | null;
};

export type RiskDetails = {
  level: MemberChurnRisk;
  shortReason: string;
  reasons: string[];
  recommendation: string | null;
  fullText: string;
};

const DAY_MS = 86_400_000;
const MISSING_DAYS = 9999;

/** A member is at risk after this many days without a completed session. */
export const AT_RISK_NO_SESSION_DAYS = 21;
/** A failed payment within this many days makes a member at risk. */
export const FAILED_PAYMENT_WINDOW_DAYS = 30;

/**
 * True when the membership started fewer than AT_RISK_NO_SESSION_DAYS ago,
 * so having no completed session yet does not flag the member At Risk.
 */
export function isWithinNewMemberGracePeriod(
  startedAt: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!startedAt) return false;
  const startedMs = new Date(startedAt).getTime();
  if (Number.isNaN(startedMs)) return false;
  return now - startedMs < AT_RISK_NO_SESSION_DAYS * DAY_MS;
}

/**
 * The one at-risk rule for the overview count, Members page, member detail,
 * mobile member record, retention follow-up list and every tool that reports
 * them: an active or paused membership (never cancelled or pending) with a
 * failed payment in the last FAILED_PAYMENT_WINDOW_DAYS days, or no completed
 * session in the last AT_RISK_NO_SESSION_DAYS days once the plan is at least
 * AT_RISK_NO_SESSION_DAYS old.
 */
export function isAtRiskMembership(input: {
  status: string;
  hasRecentSession: boolean;
  hasRecentFailedPayment: boolean;
  startedAt?: string | null;
  now?: number;
}): boolean {
  if (input.status !== 'active' && input.status !== 'paused') return false;
  if (input.hasRecentFailedPayment) return true;
  if (input.hasRecentSession) return false;
  if (isWithinNewMemberGracePeriod(input.startedAt, input.now)) return false;
  return true;
}

const DECLINE_CODE_LABELS: Record<string, string> = {
  insufficient_funds:      'Insufficient funds',
  card_declined:           'Card declined',
  expired_card:            'Card expired',
  incorrect_cvc:           'Incorrect CVC',
  lost_card:               'Card reported lost',
  stolen_card:             'Card reported stolen',
  do_not_honor:            'Card declined',
  generic_decline:         'Card declined',
  fraudulent:              'Flagged as fraudulent',
  pickup_card:             'Card declined',
  restricted_card:         'Card restricted',
  security_violation:      'Security violation',
  service_not_allowed:     'Service not allowed',
  stop_payment_order:      'Stop payment order',
  transaction_not_allowed: 'Transaction not allowed',
  card_velocity_exceeded:  'Too many recent transactions',
  invalid_account:         'Invalid account',
  no_checking_account:     'No checking account',
  not_permitted:           'Not permitted',
  authentication_required: 'Authentication required',
  currency_not_supported:  'Currency not supported',
  duplicate_transaction:   'Duplicate transaction',
  invalid_amount:          'Invalid amount',
};

export function formatDeclineCode(code: string | null | undefined): string | null {
  if (!code) return null;
  return DECLINE_CODE_LABELS[code] ?? code.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function daysSinceTimestamp(ts: string | null | undefined, now: number): number | null {
  if (!ts) return null;
  const parsed = new Date(ts).getTime();
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, Math.floor((now - parsed) / DAY_MS));
}

function computeEngagementScore(
  daysSinceLastSession: number,
  daysSinceAppOpen: number | null,
  daysSinceReeval: number,
): number {
  const recency   = Math.max(0, 40 - daysSinceLastSession * 2.5);
  const frequency = daysSinceLastSession < 7 ? 30 : daysSinceLastSession < 14 ? 20 : daysSinceLastSession < 30 ? 10 : 0;
  const app       = daysSinceAppOpen === null ? 10 : daysSinceAppOpen < 7 ? 20 : daysSinceAppOpen < 14 ? 15 : daysSinceAppOpen < 30 ? 5 : 0;
  const reeval    = daysSinceReeval <= 30 ? 10 : daysSinceReeval <= 60 ? 5 : 0;
  return Math.round(Math.min(100, recency + frequency + app + reeval));
}

export function evaluateMemberRisk(input: MemberRiskInput): MemberRiskEvaluation {
  const now = input.now ?? Date.now();
  const daysSinceLastSession = daysSinceTimestamp(input.lastSessionAt, now);
  const daysSinceReeval = daysSinceTimestamp(input.lastReevalDate, now);
  const daysSinceAppOpen = daysSinceTimestamp(input.lastActiveAt, now);

  const sessionDays = daysSinceLastSession ?? MISSING_DAYS;
  const reevalDays = daysSinceReeval ?? MISSING_DAYS;

  const isPendingEnrollment = input.rawStatus === 'pending_enrollment';
  const isCancelled = input.rawStatus === 'cancelled';
  const isPaused = input.rawStatus === 'paused';
  const noReeval = reevalDays > 30;
  const appInactive = daysSinceAppOpen !== null && daysSinceAppOpen > 14;
  const hasRecentSession =
    input.hasRecentSession !== undefined
      ? input.hasRecentSession
      : daysSinceLastSession !== null && daysSinceLastSession <= AT_RISK_NO_SESSION_DAYS;
  const inGracePeriod = isWithinNewMemberGracePeriod(input.startedAt, now);

  const atRisk = isAtRiskMembership({
    status: input.rawStatus,
    hasRecentSession,
    hasRecentFailedPayment: input.hasFailedPayment,
    startedAt: input.startedAt,
    now,
  });

  // Pending-enrollment and cancelled members are never At Risk.
  const churnRisk: MemberChurnRisk = isPendingEnrollment || isCancelled
    ? 'low'
    : atRisk
    ? 'high'
    : (daysSinceLastSession !== null && daysSinceLastSession > 7) || noReeval || !input.reviewLeft || appInactive
    ? 'medium'
    : 'low';

  const memberStatus: MemberRiskStatus = isPendingEnrollment
    ? 'pending_enrollment'
    : input.rawStatus === 'active' && atRisk ? 'at-risk'
    : (input.rawStatus as MemberRiskStatus);

  const engagementScore = isPendingEnrollment
    ? 0
    : computeEngagementScore(sessionDays, daysSinceAppOpen, reevalDays);

  const riskReasons: string[] = [];
  if (atRisk) {
    // Reasons shown under At Risk match the shared rule that flagged the member.
    if (input.hasFailedPayment) {
      const declineLabel = formatDeclineCode(input.failedPaymentCode);
      riskReasons.push(declineLabel ? `Last payment failed — ${declineLabel}` : 'Last payment failed');
    }
    if (!hasRecentSession && !inGracePeriod) {
      if (daysSinceLastSession === null) {
        riskReasons.push('No completed sessions yet');
      } else {
        riskReasons.push(`No session in ${daysSinceLastSession} day${daysSinceLastSession !== 1 ? 's' : ''}`);
      }
    }
  } else if (!isPendingEnrollment && !isCancelled && churnRisk === 'medium') {
    if (daysSinceLastSession !== null && daysSinceLastSession > 7) {
      riskReasons.push(`No session in ${daysSinceLastSession} day${daysSinceLastSession !== 1 ? 's' : ''}`);
    }
    if (isPaused) {
      riskReasons.push('Account is paused');
    }
    if (noReeval) {
      if (daysSinceReeval === null) {
        riskReasons.push('No re-evaluation recorded');
      } else {
        riskReasons.push(`No re-evaluation in ${daysSinceReeval} day${daysSinceReeval !== 1 ? 's' : ''}`);
      }
    }
    if (appInactive && daysSinceAppOpen !== null) {
      riskReasons.push(`App not opened in ${daysSinceAppOpen} day${daysSinceAppOpen !== 1 ? 's' : ''}`);
    }
    if (!input.reviewLeft) {
      riskReasons.push('No Google review left');
    }
  }

  const recommendation = churnRisk === 'high' ? 'Call within 48 hours.' : 'Send an engagement message.';
  const riskReason = riskReasons.length > 0
    ? `${riskReasons.join(' · ')}. ${recommendation}`
    : undefined;

  return {
    memberStatus,
    atRisk,
    churnRisk,
    engagementScore,
    riskReasons,
    riskReason,
    noReeval,
    daysSinceLastSession,
    daysSinceReeval,
    daysSinceAppOpen,
  };
}

const KNOWN_RECOMMENDATIONS = [
  'Call within 48 hours.',
  'Send an engagement message.',
];

function parseRiskReasonString(raw: string): { reasons: string[]; recommendation: string | null } {
  let body = raw.trim();
  let recommendation: string | null = null;
  for (const rec of KNOWN_RECOMMENDATIONS) {
    if (body.endsWith(rec)) {
      recommendation = rec;
      body = body.slice(0, -rec.length).trim();
      break;
    }
  }
  const cleanedBody = body.replace(/\.+$/, '').trim();
  const reasons = cleanedBody
    ? cleanedBody.split(' · ').map(part => part.trim()).filter(Boolean)
    : [];
  return { reasons, recommendation };
}

function summarizePrimaryReason(primary: string, extraCount: number): string {
  const base = primary.startsWith('Last payment failed — ')
    ? 'Last payment failed'
    : primary.length > 44
    ? `${primary.slice(0, 41).trimEnd()}…`
    : primary;
  return extraCount > 0 ? `${base} (+${extraCount} more)` : base;
}

export type RiskSummaryMember = {
  status: string;
  churnRisk: MemberChurnRisk;
  engagementScore: number;
  riskReason?: string;
  riskReasons?: string[];
};

export function getRiskDetails(
  member: RiskSummaryMember,
  options?: { isAtRisk?: boolean },
): RiskDetails | null {
  if (member.status === 'pending_enrollment') return null;

  const isAtRisk = Boolean(options?.isAtRisk) || member.status === 'at-risk';
  const hasElevatedRisk = member.churnRisk === 'high' || member.churnRisk === 'medium';
  if (!isAtRisk && !hasElevatedRisk) return null;

  let reasons: string[] = [];
  let recommendation: string | null = null;

  if (member.riskReasons && member.riskReasons.length > 0) {
    reasons = member.riskReasons.map(r => r.trim()).filter(Boolean);
    recommendation = member.churnRisk === 'high'
      ? 'Call within 48 hours.'
      : member.churnRisk === 'medium'
      ? 'Send an engagement message.'
      : null;
  } else if (member.riskReason && member.riskReason.trim().length > 0) {
    const parsed = parseRiskReasonString(member.riskReason);
    reasons = parsed.reasons;
    recommendation = parsed.recommendation;
  }

  if (reasons.length === 0) {
    if (isAtRisk) {
      reasons = ['No completed session in 21+ days'];
      recommendation = 'Call within 48 hours.';
    } else {
      reasons = [member.churnRisk === 'high' ? 'High churn risk' : 'Medium churn risk'];
      recommendation = member.churnRisk === 'high'
        ? 'Call within 48 hours.'
        : 'Send an engagement message.';
    }
  }

  const joined = reasons.join(' · ');
  const fullText = recommendation
    ? `${joined}${joined.endsWith('.') ? '' : '.'} ${recommendation}`
    : joined;

  return {
    level: member.churnRisk,
    shortReason: summarizePrimaryReason(reasons[0], reasons.length - 1),
    reasons,
    recommendation,
    fullText,
  };
}
