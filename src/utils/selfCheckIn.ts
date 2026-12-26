import { errorMessage } from '@/utils/error';

/**
 * Off: check-in is staff-only, as on the web portal, and the database function
 * behind the parent button is not installed.
 */
export const PARENT_SELF_CHECK_IN_ENABLED = false;

/** Members can self check in starting 30 minutes before scheduled start. */
export const SELF_CHECK_IN_EARLY_MS = 30 * 60 * 1000;

/** Members can self check in up to 15 minutes after scheduled start. */
export const SELF_CHECK_IN_LATE_MS = 15 * 60 * 1000;

/**
 * Returns true when `nowMs` falls inside the member self check-in arrival
 * window: `[scheduled_start - 30 min, scheduled_start + 15 min]`.
 */
export function isWithinSelfCheckInWindow(
  scheduledStart: string,
  nowMs: number = Date.now(),
): boolean {
  const startMs = Date.parse(scheduledStart);
  if (!Number.isFinite(startMs)) return false;
  return (
    nowMs >= startMs - SELF_CHECK_IN_EARLY_MS &&
    nowMs <= startMs + SELF_CHECK_IN_LATE_MS
  );
}

/**
 * Returns true when a member booking is eligible to show the self check-in
 * button right now.
 */
export function canMemberSelfCheckIn(
  booking: { status: string | null; scheduled_start: string },
  nowMs: number = Date.now(),
): boolean {
  if (booking.status !== 'confirmed' && booking.status !== 'pending') {
    return false;
  }
  return isWithinSelfCheckInWindow(booking.scheduled_start, nowMs);
}

export function isBookingCheckedIn(
  booking: { status: string | null; attended_at?: string | null },
): boolean {
  return booking.status === 'completed';
}

const SELF_CHECK_IN_ERROR_MESSAGES: Record<string, string> = {
  CHECK_IN_TOO_EARLY: 'Self check-in opens 30 minutes before your session starts.',
  CHECK_IN_WINDOW_CLOSED:
    'Self check-in closed 15 minutes after start time. Please check in at the front desk.',
  INVALID_STATUS: 'This booking can no longer be checked in.',
  PERMISSION_DENIED: 'You do not have permission to check in for this booking.',
  BOOKING_NOT_FOUND: 'This booking could not be found.',
};

export function formatSelfCheckInError(error: unknown): string {
  const raw = errorMessage(error);
  for (const [code, friendly] of Object.entries(SELF_CHECK_IN_ERROR_MESSAGES)) {
    if (raw.includes(code)) return friendly;
  }
  return raw;
}
