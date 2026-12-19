import { addIsoDays, parseIsoDate, resolveReportRange } from '@/lib/marketing/metrics';

/** Facilities run on Central time, so report days are Central calendar days. */
export const REPORT_TIME_ZONE = 'America/Chicago';

export const REVENUE_RANGE_LABELS = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This week (Sun - Today)',
  last_week: 'Last week (Sun - Sat)',
  last_7: 'Last 7 days',
  last_30: 'Last 30 days',
  mtd: 'This month',
  last_month: 'Last month',
  last_90: 'Last 90 days',
  qtd: 'Quarter to date',
  ytd: 'This year (Jan - Today)',
  last_year: 'Last calendar year',
  custom: 'Custom',
} as const;

export type RevenueRangeId = keyof typeof REVENUE_RANGE_LABELS;

export const REVENUE_RANGE_IDS = Object.keys(REVENUE_RANGE_LABELS) as RevenueRangeId[];

export const DEFAULT_REVENUE_RANGE: RevenueRangeId = 'last_30';

export type RevenueRange = { id: RevenueRangeId; from: string; to: string };

/** 0 = Sunday. */
function weekday(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

/** Resolve a preset or custom range against `today` (YYYY-MM-DD). */
export function resolveRevenueRange(
  id: RevenueRangeId,
  today: string,
  custom?: { from?: string | null; to?: string | null },
): RevenueRange | { error: string } {
  if (id === 'this_week') return { id, from: addIsoDays(today, -weekday(today)), to: today };
  if (id === 'last_week') {
    const to = addIsoDays(today, -weekday(today) - 1);
    return { id, from: addIsoDays(to, -6), to };
  }
  if (id === 'last_year') {
    const year = Number(today.slice(0, 4)) - 1;
    return { id, from: `${year}-01-01`, to: `${year}-12-31` };
  }
  // `today` is already a local calendar day, so resolve it in UTC at midday.
  const resolved = resolveReportRange(id, 'UTC', new Date(`${today}T12:00:00Z`), {
    from: custom?.from ?? null,
    to: custom?.to ?? null,
  });
  if ('error' in resolved) return resolved;
  return { id, from: resolved.from, to: resolved.to };
}

/** Read `?range=&start=&end=`. Anything invalid falls back to the default range. */
export function parseRevenueRange(
  params: { range?: string; start?: string; end?: string },
  today: string,
): RevenueRange {
  // Links made before presets existed carry only start and end.
  const requested = params.range ?? (params.start && params.end ? 'custom' : DEFAULT_REVENUE_RANGE);
  const id = (REVENUE_RANGE_IDS as string[]).includes(requested) ? requested as RevenueRangeId : DEFAULT_REVENUE_RANGE;
  const resolved = resolveRevenueRange(id, today, { from: params.start, to: params.end });
  if (!('error' in resolved)) return resolved;
  return resolveRevenueRange(DEFAULT_REVENUE_RANGE, today) as RevenueRange;
}

export type TrendPoint = { key: string; label: string; eft: number; otc: number; total: number };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatRangeDay(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

/**
 * Chart buckets covering every day of the range, including empty ones:
 * daily up to 31 days, weekly (from Sunday) up to 120 days, monthly beyond.
 * `events` carry the local calendar day of each payment.
 */
export function buildRevenueTrend(
  events: Array<{ day: string; amount: number; planType: string }>,
  from: string,
  to: string,
): TrendPoint[] {
  if (!parseIsoDate(from) || !parseIsoDate(to) || from > to) return [];
  const days: string[] = [];
  for (let day = from; day <= to; day = addIsoDays(day, 1)) days.push(day);

  const unit = days.length <= 31 ? 'day' : days.length <= 120 ? 'week' : 'month';
  const spansYears = from.slice(0, 4) !== to.slice(0, 4);
  const keyOf = (day: string) =>
    unit === 'day' ? day : unit === 'week' ? addIsoDays(day, -weekday(day)) : day.slice(0, 7);
  const labelOf = (day: string) => {
    const [year, month, date] = day.split('-').map(Number);
    if (unit !== 'month') return `${MONTHS[month - 1]} ${date}`;
    return spansYears ? `${MONTHS[month - 1]} ${String(year).slice(2)}` : MONTHS[month - 1];
  };

  const buckets = new Map<string, TrendPoint>();
  for (const day of days) {
    const key = keyOf(day);
    if (!buckets.has(key)) buckets.set(key, { key, label: labelOf(day), eft: 0, otc: 0, total: 0 });
  }
  for (const event of events) {
    const bucket = buckets.get(keyOf(event.day));
    if (!bucket || event.day < from || event.day > to) continue;
    if (event.planType === 'eft') bucket.eft += event.amount;
    else bucket.otc += event.amount;
    bucket.total += event.amount;
  }
  return [...buckets.values()];
}
