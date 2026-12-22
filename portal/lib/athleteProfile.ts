export const SPORT_OPTIONS = [
  { value: 'baseball', label: 'Baseball' },
  { value: 'softball', label: 'Softball' },
  { value: 'both', label: 'Both (Baseball & Softball)' },
] as const;

export type AthleteSport = (typeof SPORT_OPTIONS)[number]['value'];

export const AGE_GROUP_OPTIONS = ['8U', '10U', '12U', '14U', 'HS', 'College'] as const;

const VALID_SPORTS = new Set<string>(SPORT_OPTIONS.map((o) => o.value));
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const FUTURE_BIRTHDAY_ERROR = 'Birthday cannot be in the future.';
export const INVALID_BIRTHDAY_ERROR = 'Please enter a valid birthday.';
export const INVALID_SPORT_ERROR = 'Please select a valid sport.';
export const INVALID_AGE_GROUP_ERROR = 'Please choose an age group: 8U, 10U, 12U, 14U, HS or College.';

/** Return today's date in YYYY-MM-DD using local calendar components. */
export function getTodayIsoDate(referenceDate: Date = new Date()): string {
  const y = referenceDate.getFullYear();
  const m = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const d = String(referenceDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Validate an optional athlete birthday (YYYY-MM-DD).
 * Empty / null / undefined values are allowed and normalize to `null`.
 * Rejects malformed calendar dates, dates before 1900-01-01, and future dates.
 */
export function validateAthleteBirthday(
  raw: unknown,
  referenceDate: Date = new Date(),
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: INVALID_BIRTHDAY_ERROR };

  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };

  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return { ok: false, error: INVALID_BIRTHDAY_ERROR };

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, error: INVALID_BIRTHDAY_ERROR };
  }

  // Verify the calendar date actually exists (e.g., reject 2020-02-31)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return { ok: false, error: INVALID_BIRTHDAY_ERROR };
  }

  const todayIso = getTodayIsoDate(referenceDate);
  if (trimmed > todayIso) {
    return { ok: false, error: FUTURE_BIRTHDAY_ERROR };
  }

  return { ok: true, value: trimmed };
}

/**
 * Validate an optional athlete sport (`'baseball' | 'softball' | 'both'`).
 * Empty / null / undefined values are allowed and normalize to `null`.
 */
export function validateAthleteSport(
  raw: unknown,
): { ok: true; value: AthleteSport | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: INVALID_SPORT_ERROR };

  const normalized = raw.trim().toLowerCase();
  if (!normalized) return { ok: true, value: null };

  if (!VALID_SPORTS.has(normalized)) {
    return { ok: false, error: INVALID_SPORT_ERROR };
  }

  return { ok: true, value: normalized as AthleteSport };
}

/**
 * Compute the youth baseball/softball age group (`8U`, `10U`, `12U`, `14U`,
 * `HS`, `College`) from a valid non-future ISO birthday string.
 */
export function deriveAgeGroupFromBirthday(
  birthdayIso: string | null | undefined,
  referenceDate: Date = new Date(),
): string | null {
  const checked = validateAthleteBirthday(birthdayIso, referenceDate);
  if (!checked.ok || !checked.value) return null;

  const [yStr, mStr, dStr] = checked.value.split('-');
  const birthYear = Number(yStr);
  const birthMonth = Number(mStr);
  const birthDay = Number(dStr);

  let age = referenceDate.getFullYear() - birthYear;
  const curMonth = referenceDate.getMonth() + 1;
  const curDay = referenceDate.getDate();
  if (curMonth < birthMonth || (curMonth === birthMonth && curDay < birthDay)) {
    age -= 1;
  }

  if (age <= 8) return '8U';
  if (age <= 10) return '10U';
  if (age <= 12) return '12U';
  if (age <= 14) return '14U';
  if (age <= 18) return 'HS';
  return 'College';
}

/**
 * Format an ISO YYYY-MM-DD birthday for display without UTC day-shift bugs.
 */
export function formatAthleteBirthday(iso: string | null | undefined): string {
  if (!iso) return '—';
  const match = ISO_DATE_RE.exec(iso.trim());
  if (!match) {
    const fallback = new Date(iso);
    if (Number.isNaN(fallback.getTime())) return '—';
    return fallback.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** Format a stored `sport_type` value for display. */
export function formatAthleteSport(sport: string | null | undefined): string {
  if (!sport) return '—';
  const normalized = sport.trim().toLowerCase();
  const match = SPORT_OPTIONS.find((o) => o.value === normalized);
  if (match) return match.label;
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}
