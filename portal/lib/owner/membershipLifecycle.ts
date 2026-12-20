/**
 * Pure date and pricing helpers for Member Profile lifecycle actions:
 * - Pause duration & resumption date calculation (by number of months)
 * - Membership renewal end-date calculation (early extension vs expired/unset)
 * - Cancellation date parsing & validation
 * - Recurring billing price parsing
 */

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type PauseCalculation = {
  pauseStartDate: string;
  pauseMonths: number;
  expectedResumeDate: string;
  durationDays: number;
};

export type RenewalCalculation = {
  previousEndDate: string | null;
  baseDate: string;
  newEndDate: string;
  newExpiresAtIso: string;
  extendedFrom: 'current_end_date' | 'today';
  addedDays: number;
};

export const RENEWAL_DURATION_PRESET_MONTHS = [1, 3, 6, 12] as const;

/**
 * Parse a strict YYYY-MM-DD calendar date and reject rolled-over dates like 2026-02-30.
 */
export function parseIsoDate(dateStr: string): { year: number; month: number; day: number } | null {
  const m = ISO_DATE_RE.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function formatUtcIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calculate the resumption date and exact day count when pausing a membership
 * starting on `pauseStartDate` (YYYY-MM-DD) for `pauseMonths` whole months (1–12).
 * Clamps end-of-month dates (e.g. Jan 31 + 1 month -> Feb 28/29).
 */
export function calculatePauseSchedule(
  pauseStartDate: string,
  pauseMonths: number,
): PauseCalculation | null {
  const parsed = parseIsoDate(pauseStartDate);
  if (!parsed) return null;
  if (!Number.isInteger(pauseMonths) || pauseMonths < 1 || pauseMonths > 12) return null;

  const totalMonths = parsed.year * 12 + (parsed.month - 1) + pauseMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12; // 0-based
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(parsed.day, daysInTargetMonth);

  const startMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
  const endMs = Date.UTC(targetYear, targetMonthIndex, targetDay);
  const durationDays = Math.round((endMs - startMs) / 86_400_000);

  return {
    pauseStartDate: formatUtcIsoDate(parsed.year, parsed.month, parsed.day),
    pauseMonths,
    expectedResumeDate: formatUtcIsoDate(targetYear, targetMonthIndex + 1, targetDay),
    durationDays,
  };
}

/**
 * Format a YYYY-MM-DD date string for human display (e.g. "January 12, 2027").
 */
export function formatIsoDateLong(dateStr: string): string {
  const parsed = parseIsoDate(dateStr);
  if (!parsed) return dateStr;
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return `${months[parsed.month - 1]} ${parsed.day}, ${parsed.year}`;
}

/**
 * Return local YYYY-MM-DD for a Date (defaults to now).
 */
export function toLocalIsoDate(date: Date = new Date()): string {
  return formatUtcIsoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/**
 * Extract YYYY-MM-DD from an ISO timestamp or date string if valid.
 */
export function extractIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const direct = value.slice(0, 10);
  if (parseIsoDate(direct)) return direct;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  return formatUtcIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * Parse a dollar amount string into positive integer cents (max $100,000.00).
 */
export function parseDollarInputToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 10_000_000) return null;
  return cents;
}

/**
 * Add whole calendar months to a YYYY-MM-DD date, clamping end-of-month dates
 * (e.g. Jan 31 + 1 month -> Feb 28/29).
 */
export function addMonthsToIsoDate(dateStr: string, months: number): string | null {
  const parsed = parseIsoDate(dateStr);
  if (!parsed) return null;
  if (!Number.isInteger(months) || months < 1 || months > 60) return null;

  const totalMonths = parsed.year * 12 + (parsed.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(parsed.day, daysInTargetMonth);
  return formatUtcIsoDate(targetYear, targetMonthIndex + 1, targetDay);
}

/**
 * Add whole days to a YYYY-MM-DD date.
 */
export function addDaysToIsoDate(dateStr: string, days: number): string | null {
  const parsed = parseIsoDate(dateStr);
  if (!parsed) return null;
  if (!Number.isInteger(days) || days < 1 || days > 1825) return null;

  const target = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return formatUtcIsoDate(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate());
}

/**
 * Compute the new end date for an internal staff membership renewal.
 *
 * - If the current end date is strictly in the future (after `todayIso`),
 *   the renewal extends from that existing end date so the member keeps all
 *   remaining days.
 * - If the current end date is today, in the past (expired), or unset,
 *   the renewal extends from `todayIso`.
 * - An explicit `customEndDate` must strictly move forward past the base date
 *   (i.e. after the existing future end date, or after today when expired/unset).
 */
export function calculateRenewalEndDate(params: {
  currentExpiresAt?: string | null;
  todayIso: string;
  durationMonths?: number;
  durationDays?: number;
  customEndDate?: string;
}): { ok: true; value: RenewalCalculation } | { ok: false; error: string } {
  const parsedToday = parseIsoDate(params.todayIso);
  if (!parsedToday) {
    return { ok: false, error: 'Invalid reference date.' };
  }
  const todayIso = formatUtcIsoDate(parsedToday.year, parsedToday.month, parsedToday.day);
  const previousEndDate = extractIsoDate(params.currentExpiresAt);

  const isFutureEnd = Boolean(previousEndDate && previousEndDate > todayIso);
  const baseDate = isFutureEnd && previousEndDate ? previousEndDate : todayIso;
  const extendedFrom: RenewalCalculation['extendedFrom'] = isFutureEnd ? 'current_end_date' : 'today';

  let newEndDate: string | null = null;

  if (typeof params.customEndDate === 'string' && params.customEndDate.trim().length > 0) {
    const parsedCustom = parseIsoDate(params.customEndDate);
    if (!parsedCustom) {
      return { ok: false, error: 'Custom end date must be a valid calendar date (YYYY-MM-DD).' };
    }
    const normalizedCustom = formatUtcIsoDate(parsedCustom.year, parsedCustom.month, parsedCustom.day);
    if (normalizedCustom <= baseDate) {
      return {
        ok: false,
        error: isFutureEnd && previousEndDate
          ? `New end date must be after the current end date (${formatIsoDateLong(previousEndDate)}).`
          : `New end date must be after today (${formatIsoDateLong(todayIso)}).`,
      };
    }
    newEndDate = normalizedCustom;
  } else if (params.durationMonths !== undefined) {
    if (!Number.isInteger(params.durationMonths) || params.durationMonths < 1 || params.durationMonths > 60) {
      return { ok: false, error: 'Renewal duration must be between 1 and 60 months.' };
    }
    newEndDate = addMonthsToIsoDate(baseDate, params.durationMonths);
  } else if (params.durationDays !== undefined) {
    if (!Number.isInteger(params.durationDays) || params.durationDays < 1 || params.durationDays > 1825) {
      return { ok: false, error: 'Renewal duration must be between 1 and 1825 days.' };
    }
    newEndDate = addDaysToIsoDate(baseDate, params.durationDays);
  } else {
    return { ok: false, error: 'Specify a renewal duration or custom end date.' };
  }

  if (!newEndDate) {
    return { ok: false, error: 'Could not calculate the new membership end date.' };
  }

  const parsedBase = parseIsoDate(baseDate)!;
  const parsedNew = parseIsoDate(newEndDate)!;
  const baseMs = Date.UTC(parsedBase.year, parsedBase.month - 1, parsedBase.day);
  const newMs = Date.UTC(parsedNew.year, parsedNew.month - 1, parsedNew.day);
  const addedDays = Math.round((newMs - baseMs) / 86_400_000);

  if (addedDays <= 0) {
    return { ok: false, error: 'New end date must move coverage forward.' };
  }

  return {
    ok: true,
    value: {
      previousEndDate,
      baseDate,
      newEndDate,
      newExpiresAtIso: `${newEndDate}T23:59:59.000Z`,
      extendedFrom,
      addedDays,
    },
  };
}
