/**
 * Plain-English booking entitlement helpers shared across the mobile Book tab
 * and SummarySection.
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

export type BookingEligibility = {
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
};

export function formatShortDate(iso: string | null | undefined): string | null {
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

export function extractBookingErrorCode(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  if (typeof err === 'object') {
    const o = err as Record<string, unknown>;
    for (const key of ['message', 'details', 'hint', 'code']) {
      if (typeof o[key] === 'string' && o[key]) return o[key] as string;
    }
  }
  return '';
}

export function formatEligibilityBlockMessage(
  eligibility: Pick<
    BookingEligibility,
    'reason' | 'plan_type' | 'weekly_total' | 'expires_at' | 'pause_start' | 'pause_end'
  >,
): string {
  const expDate = formatShortDate(eligibility.expires_at);
  const pauseStart = formatShortDate(eligibility.pause_start);
  const pauseEnd = formatShortDate(eligibility.pause_end);
  const isEftLimited = eligibility.plan_type === 'eft' && eligibility.weekly_total != null;

  switch (eligibility.reason) {
    case 'membership_paused':
      if (pauseStart && pauseEnd) {
        return `Your membership is paused (${pauseStart} – ${pauseEnd}) and cannot be used to book during this window.`;
      }
      if (pauseEnd) {
        return `Your membership is paused until ${pauseEnd}. Resume your membership or contact the front desk to book.`;
      }
      return 'Your membership is currently paused. Resume your membership or contact the front desk to book.';
    case 'membership_cancelled':
      return 'Your membership has been cancelled. Contact the front desk to reactivate or purchase a session pack.';
    case 'pack_expired':
      return expDate
        ? `Your session pack expired on ${expDate}. Contact the front desk to renew or purchase a new pack.`
        : 'Your session pack has expired. Contact the front desk to renew or purchase a new pack.';
    case 'booking_past_pack_expiration':
      return expDate
        ? `This session is after your pack expires on ${expDate}. Choose an earlier date or contact the front desk.`
        : 'This session date is past your session pack expiration date. Choose an earlier date.';
    case 'no_session_credits':
      return isEftLimited
        ? "You've used all your credits for this week. Come back Monday!"
        : "You've used all your session credits. Contact the front desk to add more.";
    case 'membership_payment_overdue':
      return 'Your membership payment is past due. Update your payment method or contact the front desk to book.';
    case 'membership_pending':
      return 'Your membership enrollment is pending payment. Complete enrollment or contact the front desk to book.';
    case 'no_active_membership':
    default:
      return 'An active membership or session pack is required to book member classes. Contact the front desk to get started.';
  }
}

export function formatBookingErrorMessage(
  err: unknown,
  opts?: { isEftLimited?: boolean; expiresAt?: string | null; isBaf?: boolean },
): string | null {
  const raw = extractBookingErrorCode(err);
  if (!raw) return null;

  const expDate = formatShortDate(opts?.expiresAt);

  if (raw.includes('membership_paused')) {
    return 'Your membership is paused for this date. Resume your membership or contact the front desk to book.';
  }
  if (raw.includes('membership_cancelled')) {
    return 'Your membership has been cancelled. Contact the front desk to reactivate or purchase a session pack.';
  }
  if (raw.includes('booking_past_pack_expiration')) {
    return expDate
      ? `This session is after your pack expires on ${expDate}. Choose an earlier date or contact the front desk.`
      : 'This session date is past your session pack expiration date. Choose an earlier date.';
  }
  if (raw.includes('pack_expired')) {
    return expDate
      ? `Your session pack expired on ${expDate}. Contact the front desk to renew or purchase a new pack.`
      : 'Your session pack has expired. Contact the front desk to renew or purchase a new pack.';
  }
  if (raw.includes('no_session_credits')) {
    if (opts?.isBaf) {
      return 'Not enough credits for Bring-a-Friend (2 credits required).';
    }
    return opts?.isEftLimited
      ? "You've used all your credits for this week. Come back Monday!"
      : "You've used all your session credits. Contact the front desk to add more.";
  }
  if (raw.includes('membership_payment_overdue')) {
    return 'Your membership payment is past due. Update your payment method or contact the front desk to book.';
  }
  if (raw.includes('membership_pending')) {
    return 'Your membership enrollment is pending payment. Complete enrollment or contact the front desk to book.';
  }
  if (raw.includes('no_active_membership')) {
    return 'An active membership or session pack is required to book. Contact the front desk to get started.';
  }
  if (raw.includes('slot_not_available')) {
    return 'This time slot was just taken — please choose another time.';
  }
  if (raw.includes('rental_resource_not_available')) {
    return 'No rental cage is available for this time — please choose another time.';
  }

  return null;
}
