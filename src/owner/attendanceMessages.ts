import { errorMessage } from '@/utils/error';

export type AttendanceVerb = 'checkin' | 'noshow' | 'cancel' | 'undo' | 'undo_noshow';

export interface AttendanceFailure {
  ok: false;
  /** Null when there is nothing to show, such as a second tap while saving. */
  message: string | null;
  needsInstructor?: boolean;
}

export type AttendanceResult = { ok: true; message: string } | AttendanceFailure;

const KNOWN: [RegExp, string, boolean?][] = [
  [/actual_instructor_required/, 'Choose who taught this lesson.', true],
  [/instructor_not_eligible_at_location/, 'That instructor is not set up at this location. Choose who taught this lesson.', true],
  [/use_instructor_correction/, 'This booking was already checked in somewhere else.'],
  [/INVALID_STATUS/, 'This booking changed somewhere else, so nothing was saved.'],
  [/PERMISSION_DENIED|not authorized|do not have access|forbidden/i, 'You do not have permission to do that for this booking.'],
  [/UNDO_WINDOW_EXPIRED/, 'A check-in can only be undone within 5 minutes.'],
  [/NOT_CHECKED_IN/, 'This booking is not checked in.'],
  [/NOT_NO_SHOW/, 'This booking is no longer marked as a no-show.'],
  [/NO_SHOW_UNDO_EXPIRED/, 'A no-show can only be undone on the day of the session.'],
  [/athlete_already_booked/, 'This athlete has already been booked again for this time.'],
  [/slot_not_available|resource_not_available|capacity_policy_required/, 'That spot is no longer free, so the no-show stays.'],
  [/ALREADY_CANCELLED/, 'This booking was already cancelled or marked no-show.'],
  [/ALREADY_COMPLETED/, 'This booking is already checked in, so it cannot be cancelled.'],
  [/NOT_FOUND/, 'This booking could not be found.'],
  [/camp_cancellation_policy_required/, 'Camp bookings are cancelled from the camp roster in the web portal.'],
  [/Outcome not valid/i, 'This appointment cannot be updated that way. Check In and No-show open once it starts.'],
  [/network request failed|failed to fetch|abort|timed out|could not reach/i, 'No connection, so we could not confirm that it saved. Pull to refresh before trying again.'],
  [/sign-?in|unauthorized|jwt/i, 'Your sign-in has expired. Sign in again, then retry.'],
];

/** Plain language for staff. Database and server codes are never shown. */
export function attendanceFailure(error: unknown, verb: AttendanceVerb): AttendanceFailure {
  const raw = errorMessage(error);
  const known = KNOWN.find(([pattern]) => pattern.test(raw));
  if (known) return { ok: false, message: known[1], needsInstructor: known[2] === true };
  const action = verb === 'checkin' ? 'Check In' : verb === 'noshow' ? 'No-show' : verb === 'cancel' ? 'Cancel' : verb === 'undo_noshow' ? 'Undo no-show' : 'Undo';
  return { ok: false, message: `${action} did not save. Please try again.` };
}

/** Says whether the cancellation policy returned a credit. */
export function cancelledMessage(name: string, kind: 'member' | 'lead', creditRestored: boolean | null): string {
  if (kind === 'lead') return `${name}’s appointment is cancelled.`;
  if (creditRestored === null) return `${name}’s booking is cancelled. Check the pack to see whether a credit was returned.`;
  return creditRestored
    ? `${name}’s booking is cancelled. 1 session credit was returned.`
    : `${name}’s booking is cancelled. No session credit was returned.`;
}
