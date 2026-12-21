import { addDays, localDate, localMinutes, parseHHMM, zonedTimeToUtc } from './time';

/**
 * Quiet hours: no bot message is sent inside the window, in the location's
 * time zone. Default 21:00 to 08:00 (approved 2026-12-17; confirm the Texas
 * rules with compliance). A window may wrap midnight. start === end means no
 * quiet hours.
 */

export interface QuietHours {
  enabled: boolean;
  start: string;
  end: string;
  timezone: string;
}

export function isQuietTime(now: Date, quiet: QuietHours): boolean {
  if (!quiet.enabled) return false;
  const start = parseHHMM(quiet.start);
  const end = parseHHMM(quiet.end);
  if (start === end) return false;
  const minute = localMinutes(now, quiet.timezone);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

const STEP_MS = 15 * 60_000;

/**
 * When quiet hours end, or null when it is not quiet now. On DST change days
 * the result is never early: it steps forward until the window is over.
 */
export function quietHoursEnd(now: Date, quiet: QuietHours): Date | null {
  if (!isQuietTime(now, quiet)) return null;
  const end = parseHHMM(quiet.end);
  const minute = localMinutes(now, quiet.timezone);
  // The window ends today if we are before its end time, else tomorrow.
  const today = localDate(now, quiet.timezone);
  let candidate = zonedTimeToUtc(minute < end ? today : addDays(today, 1), end, quiet.timezone);
  for (let i = 0; i < 200 && isQuietTime(candidate, quiet); i += 1) {
    candidate = new Date(candidate.getTime() + STEP_MS);
  }
  return candidate;
}
