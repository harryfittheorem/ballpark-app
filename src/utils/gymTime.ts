/**
 * Bookings happen on the gym's clock, so families see that clock wherever
 * their phone is.
 */

export const DEFAULT_GYM_ZONE = 'America/Chicago';

/**
 * The same clock reading as at the gym, expressed in the phone's zone, so
 * ordinary local date formatting shows gym time. For display only: never save
 * the result or compare it with the current instant.
 */
export function gymWallDate(value: string | number | Date, timeZone?: string | null): Date {
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return instant;
  try {
    const parts: Record<string, string> = {};
    for (const part of new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || DEFAULT_GYM_ZONE, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(instant)) parts[part.type] = part.value;
    // Some engines write midnight as hour 24.
    return new Date(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  } catch {
    return instant;
  }
}
