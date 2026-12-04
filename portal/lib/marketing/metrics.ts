/**
 * Integer money and ratio helpers for Meta reporting.
 * Missing inputs stay null. A verified zero is a real zero.
 * Ratios are recomputed from summed numerators and denominators.
 */

const MINOR_EXPONENTS: Record<string, number> = {
  USD: 2, EUR: 2, GBP: 2, CAD: 2, AUD: 2, NZD: 2, MXN: 2,
  JPY: 0, KRW: 0,
  BHD: 3, KWD: 3, OMR: 3,
};

export function minorExponent(currency: string | null | undefined): number | null {
  if (!currency) return null;
  const exp = MINOR_EXPONENTS[currency.toUpperCase()];
  return exp === undefined ? null : exp;
}

/** Parse a Graph decimal string into integer minor units. Null when the value or currency exponent is unknown. */
export function toMinorUnits(value: unknown, currency: string | null): number | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const exp = minorExponent(currency);
  if (exp === null) return null;
  const negative = text.startsWith('-');
  const [whole, frac = ''] = text.replace('-', '').split('.');
  const padded = frac + '0'.repeat(exp + 1);
  const digits = padded.slice(0, exp);
  const roundDigit = padded.slice(exp, exp + 1);
  const minor = Number(whole) * 10 ** exp + (digits === '' ? 0 : Number(digits));
  if (!Number.isSafeInteger(minor)) return null;
  const rounded = roundDigit >= '5' ? minor + 1 : minor;
  return negative ? -rounded : rounded;
}

/** Counts and action values. Null when the field is absent or not a finite number. Never coerces missing to 0. */
export function parseCount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return null;
  return Math.trunc(parsed);
}

/** Keeps the fractional part. Frequency above 3 must not be truncated down to 3. */
export function parseRatio(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Sum additive numbers. Any null poisons the sum (unknown is not zero).
 * An empty list is a verified zero for metrics Meta omits by leaving the row out,
 * or null for leads, where an absent typed action is "unavailable".
 */
export function sumNumbers(values: Array<number | null>, empty: 'zero' | 'null'): number | null {
  if (values.length === 0) return empty === 'zero' ? 0 : null;
  if (values.some((value) => value === null)) return null;
  return (values as number[]).reduce((total, value) => total + value, 0);
}

export interface MetricParts {
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  reach: number | null;
  frequency: number | null;
  link_ctr: number | null;
  cpc_minor: number | null;
  cpl_minor: number | null;
}

/** Null when either side is null or the denominator is 0. A zero numerator with a positive denominator is 0. */
export function ratioFromSums(numerator: number | null, denominator: number | null): number | null {
  if (numerator === null || denominator === null) return null;
  if (denominator === 0) return null;
  return numerator / denominator;
}

export function toMetricBlock(parts: {
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  reach: number | null;
}): MetricParts {
  return {
    spend_minor: parts.spend_minor,
    impressions: parts.impressions,
    inline_link_clicks: parts.inline_link_clicks,
    leads: parts.leads,
    reach: parts.reach,
    link_ctr: ratioFromSums(parts.inline_link_clicks, parts.impressions),
    cpc_minor: ratioFromSums(parts.spend_minor, parts.inline_link_clicks),
    cpl_minor: ratioFromSums(parts.spend_minor, parts.leads),
    frequency: ratioFromSums(parts.impressions, parts.reach),
  };
}

export function unifyCurrency(currencies: Array<string | null>): string | null {
  const present = currencies.filter((currency): currency is string => Boolean(currency));
  if (present.length === 0) return null;
  const first = present[0];
  return present.every((currency) => currency === first) ? first : null;
}

export function formatMinor(amount: number | null, currency: string | null): string {
  if (amount === null || !currency) return 'unavailable';
  const exp = minorExponent(currency);
  if (exp === null) return 'unavailable';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: exp,
      maximumFractionDigits: exp,
    }).format(amount / 10 ** exp);
  } catch {
    return 'unavailable';
  }
}

export function formatCount(value: number | null): string {
  if (value === null) return 'unavailable';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);
}

export function formatPercent(ratio: number | null): string {
  if (ratio === null) return 'unavailable';
  return `${(ratio * 100).toFixed(2)}%`;
}

export function formatFrequency(value: number | null): string {
  if (value === null) return 'unavailable';
  return value.toFixed(2);
}

export function formatSyncedAt(iso: string, timeZone: string | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Synced from Meta';
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
  return `Synced from Meta at ${formatted}`;
}

export function formatIsoDate(iso: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 'unavailable';
  const [year, month, day] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function parseIsoDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return null;
  return value;
}

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function inclusiveDayCount(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

export function formatDateInTimeZone(now: Date, timeZone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const year = parts.find((part) => part.type === 'year')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    const day = parts.find((part) => part.type === 'day')?.value;
    if (!year || !month || !day) return null;
    return `${year}-${month}-${day}`;
  } catch {
    return null;
  }
}

/** Yesterday's calendar date in the ad account timezone. */
export function yesterdayInTimeZone(timeZone: string, now = new Date()): string | null {
  const today = formatDateInTimeZone(now, timeZone);
  if (!today) return null;
  return addIsoDays(today, -1);
}

export function completePresetWindow(days: number, timeZone: string, now = new Date()): { from: string; to: string } | null {
  const to = yesterdayInTimeZone(timeZone, now);
  if (!to) return null;
  return { from: addIsoDays(to, -(days - 1)), to };
}

export function windowIncludesOpenDay(to: string, lastComplete: string | null): boolean {
  if (!lastComplete) return false;
  return to > lastComplete;
}

export function resolveWindow(input: {
  preset: string | null;
  from: string | null;
  to: string | null;
  timeZone: string | null;
  now?: Date;
}): { from: string; to: string; usedUtcFallback: boolean } | { error: string } {
  if (input.preset && input.preset !== 'custom') {
    if (input.preset !== '7' && input.preset !== '28' && input.preset !== '90') {
      return { error: 'Date preset must be 7, 28, or 90 days' };
    }
    const usedUtcFallback = !input.timeZone;
    const window = completePresetWindow(Number(input.preset), input.timeZone ?? 'UTC', input.now);
    if (!window) return { error: 'Could not resolve the date window' };
    return { ...window, usedUtcFallback };
  }
  const from = parseIsoDate(input.from);
  const to = parseIsoDate(input.to);
  if (!from || !to) return { error: 'Custom dates must be YYYY-MM-DD' };
  if (from > to) return { error: 'The start date must be on or before the end date' };
  if (inclusiveDayCount(from, to) > 90) return { error: 'Date range cannot exceed 90 days' };
  return { from, to, usedUtcFallback: false };
}

/** CPL is an em dash when leads are a verified zero. Missing inputs stay unavailable. */
export function formatCpl(spendMinor: number | null, leads: number | null, currency: string | null): string {
  if (leads === 0 && spendMinor !== null) return '\u2014';
  if (spendMinor === null || leads === null) return 'unavailable';
  return formatMinor(ratioFromSums(spendMinor, leads), currency);
}

/** Spend and impressions are both a verified zero, including an empty insights result. */
export function isNoDelivery(summary: { spend_minor: number | null; impressions: number | null } | null): boolean {
  if (!summary) return false;
  return summary.spend_minor === 0 && summary.impressions === 0;
}

export const REPORT_RANGE_IDS = [
  'today',
  'yesterday',
  'last_7',
  'last_14',
  'last_30',
  'last_90',
  'mtd',
  'last_month',
  'qtd',
  'ytd',
  'custom',
] as const;

export type ReportRangeId = (typeof REPORT_RANGE_IDS)[number];

export const REPORT_RANGE_LABELS: Record<ReportRangeId, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last_7: 'Last 7 days',
  last_14: 'Last 14 days',
  last_30: 'Last 30 days',
  last_90: 'Last 90 days',
  mtd: 'Month to date',
  last_month: 'Last month',
  qtd: 'Quarter to date',
  ytd: 'Year to date',
  custom: 'Custom range',
};

const PARTIAL_RANGES = new Set<ReportRangeId>(['today', 'mtd', 'qtd', 'ytd']);

export function parseReportRangeId(value: string | null | undefined): ReportRangeId | null {
  if (!value) return null;
  return (REPORT_RANGE_IDS as readonly string[]).includes(value) ? value as ReportRangeId : null;
}

/** Today and the to-date presets include the open account day. */
export function rangeIsPartial(id: ReportRangeId): boolean {
  return PARTIAL_RANGES.has(id);
}

export const PARTIAL_RANGE_LABEL = 'partial, today still updating';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Shift a calendar date by whole months, clamping the day to the target month. */
export function shiftIsoMonths(iso: string, delta: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const index = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  return `${nextYear}-${pad2(nextMonth)}-${pad2(Math.min(day, lastDay))}`;
}

export interface ResolvedRange {
  id: ReportRangeId;
  from: string;
  to: string;
  partial: boolean;
}

/**
 * Presets other than Today and the to-date ranges end yesterday in `timeZone`.
 * Last 30 days matches Meta's last_30d (30 days ending yesterday).
 */
export function resolveReportRange(
  id: ReportRangeId,
  timeZone: string,
  now = new Date(),
  custom?: { from: string | null; to: string | null } | null,
): ResolvedRange | { error: string } {
  const today = formatDateInTimeZone(now, timeZone);
  if (!today) return { error: 'Could not resolve the account date' };
  const yesterday = addIsoDays(today, -1);
  if (id === 'today') return { id, from: today, to: today, partial: true };
  if (id === 'yesterday') return { id, from: yesterday, to: yesterday, partial: false };
  if (id === 'last_7' || id === 'last_14' || id === 'last_30' || id === 'last_90') {
    const days = id === 'last_7' ? 7 : id === 'last_14' ? 14 : id === 'last_30' ? 30 : 90;
    return { id, from: addIsoDays(yesterday, -(days - 1)), to: yesterday, partial: false };
  }
  if (id === 'mtd') return { id, from: `${today.slice(0, 7)}-01`, to: today, partial: true };
  if (id === 'last_month') {
    const [year, month] = today.split('-').map(Number);
    const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
    const from = `${previous.year}-${pad2(previous.month)}-01`;
    return { id, from, to: addIsoDays(`${today.slice(0, 7)}-01`, -1), partial: false };
  }
  if (id === 'qtd') {
    const [year, month] = today.split('-').map(Number);
    const startMonth = Math.floor((month - 1) / 3) * 3 + 1;
    return { id, from: `${year}-${pad2(startMonth)}-01`, to: today, partial: true };
  }
  if (id === 'ytd') return { id, from: `${today.slice(0, 4)}-01-01`, to: today, partial: true };
  const from = parseIsoDate(custom?.from);
  const to = parseIsoDate(custom?.to);
  if (!from || !to) return { error: 'Custom dates must be YYYY-MM-DD' };
  if (from > to) return { error: 'The start date must be on or before the end date' };
  if (inclusiveDayCount(from, to) > 800) return { error: 'Date range cannot exceed 800 days' };
  return { id: 'custom', from, to, partial: false };
}

/** At least the past 13 months through today, widened when a custom range sticks out. */
export function coverageWindow(
  timeZone: string,
  now = new Date(),
  custom?: { from: string; to: string } | null,
): { from: string; to: string } | { error: string } {
  const today = formatDateInTimeZone(now, timeZone);
  if (!today) return { error: 'Could not resolve the account date' };
  let from = shiftIsoMonths(today, -13);
  let to = today;
  if (custom) {
    if (custom.from < from) from = custom.from;
    if (custom.to > to) to = custom.to;
  }
  if (inclusiveDayCount(from, to) > 800) return { error: 'Date range cannot exceed 800 days' };
  return { from, to };
}

/** Daily ad insights cover this many days back from today, which includes last_90. */
export const AD_DAILY_DAYS = 90;

export const AD_RANGE_NOTE = 'loaded for this range';

/**
 * Today plus the previous 90 days. last_90 ends yesterday, so the extra day
 * keeps that preset inside the slice and still includes today.
 */
export function adDailyCoverage(timeZone: string, now = new Date()): { from: string; to: string } | { error: string } {
  const today = formatDateInTimeZone(now, timeZone);
  if (!today) return { error: 'Could not resolve the account date' };
  return { from: addIsoDays(today, -AD_DAILY_DAYS), to: today };
}

/** True when the selected dates stick out of the loaded daily ad window. */
export function adRangeOutsideDaily(coverage: { from: string; to: string } | null, from: string, to: string): boolean {
  if (!coverage || !from || !to) return false;
  return from < coverage.from || to > coverage.to;
}

/** The 90-day ad series is fetched once. Preset changes inside it do not refetch. */
export function needsAdDailyFetch(loaded: { from: string; to: string } | null, refresh: boolean): boolean {
  return refresh || !loaded;
}

export function needsSeriesFetch(
  loaded: { from: string; to: string } | null,
  request: { rangeId: string; from: string | null; to: string | null; refresh: boolean },
): boolean {
  if (request.refresh || !loaded) return true;
  if (request.rangeId !== 'custom' || !request.from || !request.to) return false;
  return request.from < loaded.from || request.to > loaded.to;
}

export function eachIsoDate(from: string, to: string): string[] {
  const dates: string[] = [];
  let cursor = from;
  const guard = inclusiveDayCount(from, to);
  for (let i = 0; i < guard; i += 1) {
    dates.push(cursor);
    cursor = addIsoDays(cursor, 1);
  }
  return dates;
}
