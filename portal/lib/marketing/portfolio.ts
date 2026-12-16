/**
 * One row per location for the HQ and multi-location portfolio.
 * Totals add spend, leads, clicks, and impressions. Reach is not added.
 * CPL, CTR, and CPC are ratios of those sums. Each account is fetched on
 * its own, with a concurrency cap, and a failed account stays on its row.
 */
import { comparePeriods, EMPTY_DELTA, windowInside, type PeriodDelta } from './compare';
import {
  addIsoDays,
  formatDateInTimeZone,
  isNoDelivery,
  needsSeriesFetch,
  sumNumbers,
  toMetricBlock,
} from './metrics';
import { aggregateDailyRows } from './series';
import type { DailyPoint, MarketingMetaResponse, MetricBlock } from './types';

/** A location CPL above this multiple of the portfolio CPL is flagged. */
export const CPL_ATTENTION_MULTIPLE = 1.5;

export const PORTFOLIO_FETCH_CONCURRENCY = 4;

export type AttentionFlag =
  | 'high_cpl'
  | 'spend_no_leads'
  | 'no_recent_delivery'
  | 'sync_error'
  | 'not_linked';

export const ATTENTION_LABELS: Record<AttentionFlag, string> = {
  high_cpl: 'High CPL',
  spend_no_leads: 'Spend, no leads',
  no_recent_delivery: 'No delivery in 7 days',
  sync_error: 'Sync error',
  not_linked: 'Not linked',
};

export interface PortfolioLocation {
  id: string;
  name: string;
  tenant_name?: string | null;
  connection: string;
}

/** Fields the portfolio reads off a cached insights response. */
export interface PortfolioReport {
  mode: 'sample' | 'live';
  currency: string | null;
  timezone: string | null;
  fetched_at: string;
  coverage: { from: string; to: string };
  daily: DailyPoint[];
}

export interface FetchRequest {
  rangeId: string;
  from: string | null;
  to: string | null;
  refresh: boolean;
}

/** Locations that still need a network read. Not-linked rows are never fetched. */
export function locationsToFetch(
  locations: Array<{ id: string; connection: string }>,
  cache: { get(id: string): { coverage?: { from: string; to: string } } | undefined },
  request: FetchRequest,
): string[] {
  return locations
    .filter((location) => location.connection !== 'not_connected')
    .filter((location) => needsSeriesFetch(cache.get(location.id)?.coverage ?? null, request))
    .map((location) => location.id);
}

/**
 * Same URL for every preset inside the cached window. Custom dates are added
 * only when the caller asks for a range, which is what widens coverage.
 */
export function seriesRequestUrl(input: {
  locationId: string;
  preview: boolean;
  refresh: boolean;
  rangeId: string;
  from: string | null;
  to: string | null;
}): string {
  const params = new URLSearchParams();
  if (input.preview) params.set('preview', '1');
  if (input.locationId) params.set('location', input.locationId);
  if (input.rangeId === 'custom' && input.from && input.to) {
    params.set('from', input.from);
    params.set('to', input.to);
    params.set('coverage', 'full');
  }
  if (input.refresh) params.set('refresh', '1');
  return `/api/owner/marketing/meta?${params.toString()}`;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Concurrency must be a positive integer');
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

export interface LocationLoad {
  id: string;
  skipped: boolean;
  aborted?: boolean;
  report?: MarketingMetaResponse;
  error?: string;
}

/**
 * Fetch the accounts that are not covered by the cache. One failure is that
 * location's error. The other locations still resolve.
 */
export async function loadLocationReports(input: {
  locations: Array<{ id: string; connection: string }>;
  cache: Map<string, MarketingMetaResponse>;
  request: FetchRequest;
  concurrency?: number;
  fetchReport: (id: string) => Promise<MarketingMetaResponse>;
}): Promise<LocationLoad[]> {
  const wanted = new Set(locationsToFetch(input.locations, input.cache, input.request));
  const pending = input.locations.filter((location) => wanted.has(location.id));
  const loaded = await mapWithConcurrency(
    pending,
    input.concurrency ?? PORTFOLIO_FETCH_CONCURRENCY,
    async (location) => {
      try {
        const report = await input.fetchReport(location.id);
        input.cache.set(location.id, report);
        return { id: location.id, skipped: false, report };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return { id: location.id, skipped: true, aborted: true };
        }
        const message = error instanceof Error && error.message ? error.message : 'Meta sync failed';
        return { id: location.id, skipped: false, error: message };
      }
    },
  );
  const byId = new Map(loaded.map((row) => [row.id, row]));
  return input.locations.map((location) => byId.get(location.id) ?? {
    id: location.id,
    skipped: true,
    report: input.cache.get(location.id),
  });
}

export interface CountedBlock extends MetricBlock {
  currency: string | null;
}

const EMPTY_BLOCK: MetricBlock = {
  spend_minor: null,
  impressions: null,
  inline_link_clicks: null,
  leads: null,
  reach: null,
  frequency: null,
  link_ctr: null,
  cpc_minor: null,
  cpl_minor: null,
};

/** Sum the rows. Mixed currencies drop the money fields. Reach stays null. */
export function portfolioTotals(rows: CountedBlock[]): MetricBlock {
  if (rows.length === 0) return { ...EMPTY_BLOCK };
  const currencies = rows.map((row) => row.currency);
  const sameMoney = currencies.every((currency) => currency !== null && currency === currencies[0]);
  return toMetricBlock({
    spend_minor: sameMoney ? sumNumbers(rows.map((row) => row.spend_minor), 'zero') : null,
    impressions: sumNumbers(rows.map((row) => row.impressions), 'zero'),
    inline_link_clicks: sumNumbers(rows.map((row) => row.inline_link_clicks), 'zero'),
    leads: sumNumbers(rows.map((row) => row.leads), 'null'),
    reach: null,
  });
}

/** Seven account dates ending today. Unknown timezone uses UTC. */
export function recentDeliveryWindow(timeZone: string | null, now: Date): { from: string; to: string } | null {
  const today = formatDateInTimeZone(now, timeZone || 'UTC');
  if (!today) return null;
  return { from: addIsoDays(today, -6), to: today };
}

export function recentWindowHasNoDelivery(report: PortfolioReport, now: Date): boolean {
  const window = recentDeliveryWindow(report.timezone, now);
  if (!window || !windowInside(report.coverage, window.from, window.to)) return false;
  return isNoDelivery(aggregateDailyRows(report.daily, window.from, window.to));
}

export function attentionFlags(input: {
  linked: boolean;
  error: string | null;
  summary: MetricBlock | null;
  portfolioCpl: number | null;
  recentNoDelivery: boolean;
}): AttentionFlag[] {
  if (!input.linked) return ['not_linked'];
  const flags: AttentionFlag[] = [];
  if (input.error) {
    flags.push('sync_error');
    return flags;
  }
  if (!input.summary) return flags;
  const cpl = input.summary.cpl_minor;
  if (
    cpl !== null
    && input.portfolioCpl !== null
    && input.portfolioCpl > 0
    && cpl > input.portfolioCpl * CPL_ATTENTION_MULTIPLE
  ) {
    flags.push('high_cpl');
  }
  if ((input.summary.spend_minor ?? 0) > 0 && input.summary.leads === 0) flags.push('spend_no_leads');
  if (input.recentNoDelivery) flags.push('no_recent_delivery');
  return flags;
}

export interface PortfolioRow {
  locationId: string;
  locationName: string;
  tenantName: string | null;
  linked: boolean;
  error: string | null;
  currency: string | null;
  fetchedAt: string | null;
  mode: 'sample' | 'live' | null;
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  link_ctr: number | null;
  cpc_minor: number | null;
  cpl_minor: number | null;
  deltas: PeriodDelta;
  flags: AttentionFlag[];
}

export type PortfolioSortKey = 'location' | 'spend' | 'leads' | 'cpl' | 'ctr' | 'cpc' | 'synced';

function sortValue(row: PortfolioRow, key: PortfolioSortKey): number | string | null {
  if (key === 'location') return row.locationName;
  if (key === 'spend') return row.spend_minor;
  if (key === 'leads') return row.leads;
  if (key === 'cpl') return row.cpl_minor;
  if (key === 'ctr') return row.link_ctr;
  if (key === 'cpc') return row.cpc_minor;
  return row.fetchedAt;
}

/** Nulls stay at the bottom in either direction. */
export function sortPortfolioRows(rows: PortfolioRow[], key: PortfolioSortKey, direction: 'asc' | 'desc'): PortfolioRow[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = sortValue(a, key);
    const bv = sortValue(b, key);
    if (av === null && bv === null) return a.locationName.localeCompare(b.locationName);
    if (av === null) return 1;
    if (bv === null) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor;
    return String(av).localeCompare(String(bv)) * factor;
  });
}

export function buildPortfolioRows(input: {
  locations: PortfolioLocation[];
  reports: Record<string, PortfolioReport | undefined>;
  errors: Record<string, string | undefined>;
  from: string;
  to: string;
  now?: Date;
}): { rows: PortfolioRow[]; portfolioCpl: number | null; totals: MetricBlock } {
  const now = input.now ?? new Date();
  const drafts = input.locations.map((location) => {
    const linked = location.connection !== 'not_connected';
    const error = input.errors[location.id] ?? null;
    const report = input.reports[location.id];
    if (!linked || error || !report || !input.from || !input.to) {
      return {
        location,
        linked,
        error,
        summary: null as MetricBlock | null,
        deltas: { ...EMPTY_DELTA },
        recentNoDelivery: false,
        currency: null,
        fetchedAt: report?.fetched_at ?? null,
        mode: report?.mode ?? null,
      };
    }
    const comparison = comparePeriods({
      daily: report.daily,
      coverage: report.coverage,
      from: input.from,
      to: input.to,
    });
    return {
      location,
      linked,
      error: null,
      summary: comparison.current,
      deltas: comparison.deltas,
      recentNoDelivery: recentWindowHasNoDelivery(report, now),
      currency: report.currency,
      fetchedAt: report.fetched_at,
      mode: report.mode,
    };
  });

  const counted: CountedBlock[] = drafts
    .filter((draft) => draft.summary && draft.linked && !draft.error)
    .map((draft) => ({ ...draft.summary!, currency: draft.currency }));
  const totals = portfolioTotals(counted);
  const portfolioCpl = totals.spend_minor === null ? null : totals.cpl_minor;

  const rows = drafts.map((draft) => {
    const summary = draft.summary;
    return {
      locationId: draft.location.id,
      locationName: draft.location.name,
      tenantName: draft.location.tenant_name ?? null,
      linked: draft.linked,
      error: draft.error,
      currency: draft.currency,
      fetchedAt: draft.fetchedAt,
      mode: draft.mode,
      spend_minor: summary?.spend_minor ?? null,
      impressions: summary?.impressions ?? null,
      inline_link_clicks: summary?.inline_link_clicks ?? null,
      leads: summary?.leads ?? null,
      link_ctr: summary?.link_ctr ?? null,
      cpc_minor: summary?.cpc_minor ?? null,
      cpl_minor: summary?.cpl_minor ?? null,
      deltas: draft.deltas,
      flags: attentionFlags({
        linked: draft.linked,
        error: draft.error,
        summary,
        portfolioCpl,
        recentNoDelivery: draft.recentNoDelivery,
      }),
    };
  });
  return { rows, portfolioCpl, totals };
}
