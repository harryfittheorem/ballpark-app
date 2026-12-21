/**
 * Shared booking entitlement helpers for the direct web booking page and
 * front desk scheduling lookup / forms.
 */

export type BookingEligibilityReason =
  | 'no_active_membership'
  | 'membership_paused'
  | 'membership_cancelled'
  | 'pack_expired'
  | 'booking_past_pack_expiration'
  | 'no_session_credits'
  | 'membership_payment_overdue'
  | 'membership_pending';

export type AthleteMembershipBadgeStatus =
  | 'active'
  | 'paused'
  | 'cancelled'
  | 'expired'
  | 'payment_overdue'
  | 'pending_enrollment'
  | 'none';

export interface BookingEligibility {
  eligible: boolean;
  reason: BookingEligibilityReason | null;
  membership_id: string | null;
  plan_name: string | null;
  plan_type: 'eft' | 'otc' | null;
  status: string;
  sessions_remaining: number | null;
  sessions_total: number | null;
  weekly_remaining: number | null;
  weekly_total: number | null;
  expires_at: string | null;
  pause_start: string | null;
  pause_end: string | null;
  cancel_effective_at: string | null;
}

export interface AthleteMembershipSummary {
  status: AthleteMembershipBadgeStatus;
  planName: string | null;
  planType: 'eft' | 'otc' | null;
  sessionsRemaining: number | null;
  sessionsTotal: number | null;
  weeklyRemaining: number | null;
  weeklyTotal: number | null;
  expiresAt: string | null;
  pauseStart: string | null;
  pauseEnd: string | null;
  cancelEffectiveAt: string | null;
  eligible: boolean;
  blockReason: string | null;
}

export interface SchedulingAthlete {
  id: string;
  name: string;
  membership?: AthleteMembershipSummary;
}

export interface RawMembershipRow {
  id: string;
  kid_id: string | null;
  plan_name: string | null;
  plan_type: string | null;
  status: string | null;
  sessions_total: number | null;
  sessions_remaining: number | null;
  sessions_per_week: number | null;
  weekly_sessions_used: number | null;
  weekly_period_start: string | null;
  expires_at: string | null;
  pause_start: string | null;
  pause_end: string | null;
  cancel_effective_at: string | null;
  started_at: string | null;
}

export function formatPackDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? new Date(`${iso}T12:00:00Z`)
    : new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(parsed);
  } catch {
    return iso.slice(0, 10);
  }
}

function chicagoDateYmd(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback below
  }
  return date.toISOString().slice(0, 10);
}

function currentMondayYmd(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

function inPauseWindow(
  targetYmd: string,
  pauseStart: string | null,
  pauseEnd: string | null,
): boolean {
  if (!pauseStart) return false;
  if (targetYmd < pauseStart) return false;
  if (pauseEnd && targetYmd > pauseEnd) return false;
  return true;
}

export function membershipBadgeMeta(status: AthleteMembershipBadgeStatus): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  switch (status) {
    case 'active':
      return { label: 'Active', tone: 'success' };
    case 'paused':
      return { label: 'Paused', tone: 'warning' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'danger' };
    case 'expired':
      return { label: 'Expired', tone: 'danger' };
    case 'payment_overdue':
      return { label: 'Past Due', tone: 'danger' };
    case 'pending_enrollment':
      return { label: 'Pending', tone: 'warning' };
    case 'none':
    default:
      return { label: 'No Membership', tone: 'neutral' };
  }
}

export function formatMembershipCreditsSummary(
  m: Pick<
    AthleteMembershipSummary,
    'planType' | 'sessionsRemaining' | 'sessionsTotal' | 'weeklyRemaining' | 'weeklyTotal' | 'expiresAt'
  >,
): string | null {
  const exp = formatPackDate(m.expiresAt);
  if (m.planType === 'otc' && m.sessionsRemaining != null) {
    const base =
      m.sessionsTotal != null
        ? `${m.sessionsRemaining}/${m.sessionsTotal} credits`
        : `${m.sessionsRemaining} credit${m.sessionsRemaining === 1 ? '' : 's'}`;
    return exp ? `${base} · Exp ${exp}` : base;
  }
  if (m.planType === 'eft') {
    if (m.weeklyTotal != null && m.weeklyRemaining != null) {
      return `${m.weeklyRemaining}/${m.weeklyTotal} this week`;
    }
    return 'Unlimited';
  }
  return exp ? `Exp ${exp}` : null;
}

export function summarizeAthleteMembership(
  rows: RawMembershipRow[],
  nowInput?: Date,
): AthleteMembershipSummary {
  const now = nowInput ?? new Date();
  const todayChicago = chicagoDateYmd(now);
  const monday = currentMondayYmd(now);

  if (!rows || rows.length === 0) {
    return {
      status: 'none',
      planName: null,
      planType: null,
      sessionsRemaining: null,
      sessionsTotal: null,
      weeklyRemaining: null,
      weeklyTotal: null,
      expiresAt: null,
      pauseStart: null,
      pauseEnd: null,
      cancelEffectiveAt: null,
      eligible: false,
      blockReason: 'No active membership or session pack on file.',
    };
  }

  const sorted = [...rows].sort((a, b) => {
    const activeDiff = Number(b.status === 'active') - Number(a.status === 'active');
    if (activeDiff !== 0) return activeDiff;
    return (b.started_at ?? '').localeCompare(a.started_at ?? '');
  });

  const weeklyRemFor = (row: RawMembershipRow): number | null => {
    if (row.plan_type !== 'eft' || row.sessions_per_week == null) return null;
    const used =
      row.weekly_period_start && row.weekly_period_start >= monday
        ? (row.weekly_sessions_used ?? 0)
        : 0;
    return Math.max(0, row.sessions_per_week - used);
  };

  const isEligibleRow = (row: RawMembershipRow): boolean => {
    if (row.status !== 'active') return false;
    if (inPauseWindow(todayChicago, row.pause_start, row.pause_end)) return false;
    if (row.cancel_effective_at && new Date(row.cancel_effective_at) <= now) return false;
    if (row.expires_at && new Date(row.expires_at) <= now) return false;
    if (row.plan_type === 'otc' && row.sessions_remaining != null && row.sessions_remaining <= 0) {
      return false;
    }
    const wRem = weeklyRemFor(row);
    if (wRem !== null && wRem <= 0) return false;
    return true;
  };

  // Match SQL priority: eligible active OTC first, then eligible active EFT
  const eligibleOtc = sorted.find(r => r.plan_type === 'otc' && isEligibleRow(r));
  const eligibleEft = sorted.find(r => r.plan_type === 'eft' && isEligibleRow(r));
  const chosen = eligibleOtc ?? eligibleEft;

  if (chosen) {
    const planType = chosen.plan_type === 'otc' ? 'otc' : chosen.plan_type === 'eft' ? 'eft' : null;
    return {
      status: 'active',
      planName: chosen.plan_name,
      planType,
      sessionsRemaining: planType === 'otc' ? chosen.sessions_remaining : null,
      sessionsTotal: planType === 'otc' ? chosen.sessions_total : null,
      weeklyRemaining: weeklyRemFor(chosen),
      weeklyTotal: planType === 'eft' ? chosen.sessions_per_week : null,
      expiresAt: chosen.expires_at,
      pauseStart: chosen.pause_start,
      pauseEnd: chosen.pause_end,
      cancelEffectiveAt: chosen.cancel_effective_at,
      eligible: true,
      blockReason: null,
    };
  }

  // Otherwise explain why the most relevant membership is blocked
  const top = sorted[0];
  const planType = top.plan_type === 'otc' ? 'otc' : top.plan_type === 'eft' ? 'eft' : null;
  const wRem = weeklyRemFor(top);
  const expLabel = formatPackDate(top.expires_at);
  const pauseStartLabel = formatPackDate(top.pause_start);
  const pauseEndLabel = formatPackDate(top.pause_end);

  let status: AthleteMembershipBadgeStatus = 'none';
  let blockReason = 'No active membership or session pack on file.';

  if (top.status === 'active') {
    if (inPauseWindow(todayChicago, top.pause_start, top.pause_end)) {
      status = 'paused';
      blockReason =
        pauseStartLabel && pauseEndLabel
          ? `Membership is paused (${pauseStartLabel} – ${pauseEndLabel}).`
          : 'Membership is currently paused.';
    } else if (top.cancel_effective_at && new Date(top.cancel_effective_at) <= now) {
      status = 'cancelled';
      blockReason = 'Membership has been cancelled.';
    } else if (top.expires_at && new Date(top.expires_at) <= now) {
      status = 'expired';
      blockReason = expLabel
        ? `Session pack expired on ${expLabel}.`
        : 'Session pack has expired.';
    } else {
      status = 'active';
      blockReason =
        planType === 'eft' && top.sessions_per_week != null
          ? 'Weekly session credit limit reached (0 credits remaining this week).'
          : '0 session credits remaining on this pack.';
    }
  } else if (top.status === 'paused') {
    status = 'paused';
    blockReason = pauseEndLabel
      ? `Membership is paused until ${pauseEndLabel}.`
      : 'Membership is paused.';
  } else if (top.status === 'cancelled') {
    status = 'cancelled';
    blockReason = 'Membership is cancelled.';
  } else if (top.status === 'payment_overdue') {
    status = 'payment_overdue';
    blockReason = 'Membership payment is past due.';
  } else if (top.status === 'pending_enrollment') {
    status = 'pending_enrollment';
    blockReason = 'Membership enrollment is pending payment.';
  }

  return {
    status,
    planName: top.plan_name,
    planType,
    sessionsRemaining: planType === 'otc' ? top.sessions_remaining : null,
    sessionsTotal: planType === 'otc' ? top.sessions_total : null,
    weeklyRemaining: wRem,
    weeklyTotal: planType === 'eft' ? top.sessions_per_week : null,
    expiresAt: top.expires_at,
    pauseStart: top.pause_start,
    pauseEnd: top.pause_end,
    cancelEffectiveAt: top.cancel_effective_at,
    eligible: false,
    blockReason,
  };
}

/**
 * Checks whether an otherwise-eligible athlete is blocked for a specific
 * target booking timestamp (e.g., past pack expiration or inside a scheduled pause).
 */
export function getAthleteBookingBlockReason(
  summary: AthleteMembershipSummary | undefined,
  targetIsoList?: (string | null | undefined)[],
): string | null {
  if (!summary) return null;
  if (!summary.eligible) {
    return summary.blockReason ?? 'Member is not eligible to book.';
  }
  const dates = (targetIsoList ?? []).filter((d): d is string => Boolean(d));
  for (const iso of dates) {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) continue;
    const ymd = chicagoDateYmd(dt);
    if (inPauseWindow(ymd, summary.pauseStart, summary.pauseEnd)) {
      const pStart = formatPackDate(summary.pauseStart);
      const pEnd = formatPackDate(summary.pauseEnd);
      return pStart && pEnd
        ? `Selected date falls inside the member's scheduled pause (${pStart} – ${pEnd}).`
        : "Selected date falls inside the member's scheduled pause window.";
    }
    if (summary.cancelEffectiveAt && dt >= new Date(summary.cancelEffectiveAt)) {
      const cDate = formatPackDate(summary.cancelEffectiveAt);
      return cDate
        ? `Selected date is after the membership cancellation date (${cDate}).`
        : 'Selected date is after the membership cancellation date.';
    }
    if (summary.expiresAt && dt > new Date(summary.expiresAt)) {
      const exp = formatPackDate(summary.expiresAt);
      return exp
        ? `Selected date is past the session pack expiration date (${exp}).`
        : 'Selected date is past the session pack expiration date.';
    }
  }
  return null;
}

export function formatEligibilityBanner(eligibility: BookingEligibility): string {
  const expDate = formatPackDate(eligibility.expires_at);
  const pauseStart = formatPackDate(eligibility.pause_start);
  const pauseEnd = formatPackDate(eligibility.pause_end);
  const isEftLimited = eligibility.plan_type === 'eft' && eligibility.weekly_total != null;

  switch (eligibility.reason) {
    case 'membership_paused':
      if (pauseStart && pauseEnd) {
        return `Your membership is paused (${pauseStart} – ${pauseEnd}) and cannot be used to book during this window.`;
      }
      if (pauseEnd) {
        return `Your membership is paused until ${pauseEnd}. Contact the facility to resume before booking.`;
      }
      return 'Your membership is currently paused. Contact the facility to resume before booking.';
    case 'membership_cancelled':
      return 'Your membership has been cancelled. Contact the facility to reactivate or purchase a session pack.';
    case 'pack_expired':
      return expDate
        ? `Your session pack expired on ${expDate}. Contact the facility to renew or purchase a new pack.`
        : 'Your session pack has expired. Contact the facility to renew or purchase a new pack.';
    case 'booking_past_pack_expiration':
      return expDate
        ? `This session is after your pack expires on ${expDate}. Please choose an earlier date.`
        : 'This session date is past your session pack expiration date. Please choose an earlier date.';
    case 'no_session_credits':
      return isEftLimited
        ? 'You have used all your session credits for this week. Credits reset on Monday.'
        : 'You have 0 session credits remaining. Contact the facility to add a new session pack.';
    case 'membership_payment_overdue':
      return 'Your membership payment is past due. Please update your payment method or contact the facility.';
    case 'membership_pending':
      return 'Your membership enrollment is pending payment. Please complete enrollment or contact the facility.';
    case 'no_active_membership':
    default:
      return 'An active membership or session pack is required to book member classes. Contact the facility to get started.';
  }
}

export function formatPortalBookingError(
  raw: string | null | undefined,
  opts?: { expiresAt?: string | null; isEftLimited?: boolean },
): string {
  const msg = raw ?? '';
  const expDate = formatPackDate(opts?.expiresAt);

  if (msg.includes('membership_paused')) {
    return 'Cannot book: this membership is paused for the selected date.';
  }
  if (msg.includes('membership_cancelled')) {
    return 'Cannot book: this membership has been cancelled.';
  }
  if (msg.includes('booking_past_pack_expiration')) {
    return expDate
      ? `Cannot book: this session date is past the pack expiration date (${expDate}).`
      : 'Cannot book: this session date is past the session pack expiration date.';
  }
  if (msg.includes('pack_expired')) {
    return expDate
      ? `Cannot book: this session pack expired on ${expDate}.`
      : 'Cannot book: this session pack has expired.';
  }
  if (msg.includes('no_session_credits')) {
    return opts?.isEftLimited
      ? 'Cannot book: all weekly session credits have been used.'
      : 'Cannot book: 0 session credits remaining.';
  }
  if (msg.includes('membership_payment_overdue')) {
    return 'Cannot book: membership payment is past due.';
  }
  if (msg.includes('membership_pending')) {
    return 'Cannot book: membership enrollment is still pending payment.';
  }
  if (msg.includes('no_active_membership')) {
    return 'Cannot book: an active membership or session pack is required.';
  }
  if (msg.includes('slot_not_available')) {
    return 'This time slot was just taken — please choose another time.';
  }
  if (msg.includes('rental_resource_not_available')) {
    return 'No rental cage is available for this time — please choose another time.';
  }
  if (msg.includes('camp_or_clinic_event_workflow_required')) {
    return 'This session belongs to a camp or clinic event and must be booked through Camps & Clinics.';
  }
  if (msg.includes('event_or_appointment_workflow_required')) {
    return 'This session type must be booked through its dedicated scheduling workflow.';
  }
  if (msg.includes('family_not_found')) {
    return 'Account setup incomplete. Please contact the facility.';
  }
  return msg || 'Booking could not be completed. Please try again.';
}
