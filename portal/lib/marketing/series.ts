/**
 * Client-side slices of one fetched insights series.
 * Switching a preset does not call Meta. Reach is shown only when the
 * selected dates are exactly the fetched account window, because reach
 * cannot be added across days. Every other range shows "n/a for custom ranges".
 */
import { isNoDelivery, ratioFromSums, sumNumbers, toMetricBlock } from './metrics';
import type { AdDailyPoint, CampaignDailyPoint, DailyPoint, EntityRow, MetricBlock, ReachWindow } from './types';

export const REACH_UNAVAILABLE = 'n/a for custom ranges';
export const REACH_TOOLTIP = 'Reach is an account total for the synced window. It is not added across days.';

/**
 * Reach and frequency stay on the insights payload. Set this to true to show
 * them on the Marketing KPI grid, campaign table, and details drawer again.
 */
export const SHOW_REACH_FREQUENCY = false;

export interface SeriesSlice {
  summary: MetricBlock;
  daily: DailyPoint[];
  campaigns: EntityRow[];
  reachAvailable: boolean;
  noDelivery: boolean;
}

function inWindow(date: string, from: string, to: string): boolean {
  return date >= from && date <= to;
}

export function aggregateDailyRows(rows: Array<Pick<DailyPoint, 'date' | 'spend_minor' | 'impressions' | 'inline_link_clicks' | 'leads'>>, from: string, to: string): MetricBlock {
  const selected = rows.filter((row) => inWindow(row.date, from, to));
  const leads = selected.map((row) => {
    if (row.leads !== null) return row.leads;
    if (row.spend_minor !== null || row.impressions !== null) return 0;
    return null;
  });
  return toMetricBlock({
    spend_minor: sumNumbers(selected.map((row) => row.spend_minor), 'zero'),
    impressions: sumNumbers(selected.map((row) => row.impressions), 'zero'),
    inline_link_clicks: sumNumbers(selected.map((row) => row.inline_link_clicks), 'zero'),
    leads: sumNumbers(leads, 'null'),
    reach: null,
  });
}

export function aggregateCampaignDaily(rows: CampaignDailyPoint[], from: string, to: string): EntityRow[] {
  const grouped = new Map<string, { name: string; spend: Array<number | null>; impressions: Array<number | null>; clicks: Array<number | null>; leads: Array<number | null> }>();
  for (const row of rows) {
    if (!inWindow(row.date, from, to)) continue;
    const current = grouped.get(row.id) ?? { name: row.name, spend: [], impressions: [], clicks: [], leads: [] };
    current.spend.push(row.spend_minor);
    current.impressions.push(row.impressions);
    current.clicks.push(row.inline_link_clicks);
    current.leads.push(row.leads === null && (row.spend_minor !== null || row.impressions !== null) ? 0 : row.leads);
    grouped.set(row.id, current);
  }
  return [...grouped.entries()].map(([id, row]) => ({
    id,
    name: row.name,
    level: 'campaign' as const,
    parent_id: null,
    ...toMetricBlock({
      spend_minor: sumNumbers(row.spend, 'zero'),
      impressions: sumNumbers(row.impressions, 'zero'),
      inline_link_clicks: sumNumbers(row.clicks, 'zero'),
      leads: sumNumbers(row.leads, 'null'),
      reach: null,
    }),
  })).sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1));
}

export function viewForRange(input: {
  daily: DailyPoint[];
  campaign_daily: CampaignDailyPoint[];
  reach_window: ReachWindow | null;
}, from: string, to: string): SeriesSlice {
  const summary = aggregateDailyRows(input.daily, from, to);
  const reachAvailable = Boolean(input.reach_window && input.reach_window.from === from && input.reach_window.to === to);
  if (reachAvailable && input.reach_window) {
    summary.reach = input.reach_window.reach;
    summary.frequency = ratioFromSums(summary.impressions, summary.reach);
  }
  return {
    summary,
    daily: input.daily.filter((row) => inWindow(row.date, from, to)),
    campaigns: aggregateCampaignDaily(input.campaign_daily, from, to),
    reachAvailable,
    noDelivery: isNoDelivery(summary),
  };
}

export interface RequestedSeriesView {
  /** The dates the caller asked for (or the stored coverage when none were given). */
  window: { from: string; to: string };
  /** Dates the returned daily rows cover. */
  coverage: { from: string; to: string };
  daily: DailyPoint[];
  campaign_daily: CampaignDailyPoint[];
  /** Totals for `window`, summed from the daily rows. */
  summary: MetricBlock;
  /** True when the stored history does not reach every requested day. */
  partial: boolean;
}

/**
 * Shape one stored account series for an explicit request.
 * The window and summary always follow the requested dates. The daily rows
 * are cut to the same dates unless `keepCoverage` is set; the Marketing page
 * keeps the wider history so it can switch presets and compare periods
 * without another request.
 */
export function seriesForRequest(input: {
  daily: DailyPoint[];
  campaign_daily: CampaignDailyPoint[];
  reach_window: ReachWindow | null;
}, stored: { from: string; to: string }, requested: { from: string; to: string } | null, keepCoverage = false): RequestedSeriesView {
  const window = requested ?? stored;
  const view = viewForRange(input, window.from, window.to);
  return {
    window: { ...window },
    coverage: keepCoverage ? { ...stored } : { ...window },
    daily: keepCoverage ? input.daily : view.daily,
    campaign_daily: keepCoverage ? input.campaign_daily : input.campaign_daily.filter((row) => inWindow(row.date, window.from, window.to)),
    summary: view.summary,
    partial: window.from < stored.from || window.to > stored.to,
  };
}

export interface AdSlice {
  id: string;
  name: string;
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  link_ctr: number | null;
  cpc_minor: number | null;
  cpl_minor: number | null;
}

/** Sum ad-days inside the selected range. A delivered day with no lead action counts as 0. */
export function aggregateAdDaily(rows: AdDailyPoint[], from: string, to: string): AdSlice[] {
  const grouped = new Map<string, { name: string; spend: Array<number | null>; impressions: Array<number | null>; clicks: Array<number | null>; leads: Array<number | null> }>();
  for (const row of rows) {
    if (!inWindow(row.date, from, to)) continue;
    const current = grouped.get(row.id) ?? { name: row.name, spend: [], impressions: [], clicks: [], leads: [] };
    current.name = row.name || current.name;
    current.spend.push(row.spend_minor);
    current.impressions.push(row.impressions);
    current.clicks.push(row.inline_link_clicks);
    current.leads.push(row.leads === null && (row.spend_minor !== null || row.impressions !== null) ? 0 : row.leads);
    grouped.set(row.id, current);
  }
  return [...grouped.entries()].map(([id, row]) => {
    const metrics = toMetricBlock({
      spend_minor: sumNumbers(row.spend, 'zero'),
      impressions: sumNumbers(row.impressions, 'zero'),
      inline_link_clicks: sumNumbers(row.clicks, 'zero'),
      leads: sumNumbers(row.leads, 'null'),
      reach: null,
    });
    return {
      id,
      name: row.name,
      spend_minor: metrics.spend_minor,
      impressions: metrics.impressions,
      inline_link_clicks: metrics.inline_link_clicks,
      leads: metrics.leads,
      link_ctr: metrics.link_ctr,
      cpc_minor: metrics.cpc_minor,
      cpl_minor: metrics.cpl_minor,
    };
  });
}

/** Totals already cover one exact range, so they are not sliced by day. */
export function slicesFromAdTotals(rows: Array<Pick<AdDailyPoint, 'id' | 'name' | 'spend_minor' | 'impressions' | 'inline_link_clicks' | 'leads'>>): AdSlice[] {
  return rows.map((row) => {
    const metrics = toMetricBlock({
      spend_minor: row.spend_minor,
      impressions: row.impressions,
      inline_link_clicks: row.inline_link_clicks,
      leads: row.leads,
      reach: null,
    });
    return {
      id: row.id,
      name: row.name,
      spend_minor: metrics.spend_minor,
      impressions: metrics.impressions,
      inline_link_clicks: metrics.inline_link_clicks,
      leads: metrics.leads,
      link_ctr: metrics.link_ctr,
      cpc_minor: metrics.cpc_minor,
      cpl_minor: metrics.cpl_minor,
    };
  });
}

export type AdSortKey = 'spend' | 'leads' | 'cpl' | 'ctr';

/**
 * Spend, leads, and CTR descend. CPL ascends and leaves out ads with no leads,
 * because those ads have no CPL. Null CTR stays last.
 */
export function sortAdSlices(rows: AdSlice[], sort: AdSortKey): AdSlice[] {
  const source = sort === 'cpl'
    ? rows.filter((row) => row.leads !== null && row.leads > 0 && row.cpl_minor !== null)
    : rows;
  return [...source].sort((a, b) => {
    if (sort === 'leads') return (b.leads ?? -1) - (a.leads ?? -1) || (b.spend_minor ?? -1) - (a.spend_minor ?? -1);
    if (sort === 'cpl') return (a.cpl_minor ?? 0) - (b.cpl_minor ?? 0) || (b.spend_minor ?? -1) - (a.spend_minor ?? -1);
    if (sort === 'ctr') {
      if (a.link_ctr === null && b.link_ctr === null) return (b.spend_minor ?? -1) - (a.spend_minor ?? -1);
      if (a.link_ctr === null) return 1;
      if (b.link_ctr === null) return -1;
      return b.link_ctr - a.link_ctr || (b.spend_minor ?? -1) - (a.spend_minor ?? -1);
    }
    return (b.spend_minor ?? -1) - (a.spend_minor ?? -1);
  });
}

/** Ads the Top ads grid shows for a sort: ranked, then rows with no delivery removed. */
export function visibleAdSlices(rows: AdSlice[], sort: AdSortKey): AdSlice[] {
  return sortAdSlices(rows, sort).filter((row) => !(row.spend_minor === 0 && row.impressions === 0));
}

/** One network read. Callers slice presets with viewForRange and do not call this again. */
export async function loadMarketingSeries<T>(fetchImpl: (url: string) => Promise<{ ok: boolean; json: () => Promise<T & { error?: string }> }>, url: string): Promise<T> {
  const response = await fetchImpl(url);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Ads could not be loaded');
  return body;
}
