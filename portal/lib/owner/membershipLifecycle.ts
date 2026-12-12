/**
 * Pure date and pricing helpers for Member Profile lifecycle actions:
 * - Pause duration & resumption date calculation (by number of months)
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
