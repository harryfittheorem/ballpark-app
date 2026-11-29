/**
 * Client-side slices of one fetched insights series.
 * Switching a preset does not call Meta. Reach is shown only when the
 * selected dates are exactly the fetched account window, because reach
 * cannot be added across days. Every other range shows "n/a for custom ranges".
 */
import { isNoDelivery, ratioFromSums, sumNumbers, toMetricBlock } from './metrics';
import type { CampaignDailyPoint, DailyPoint, EntityRow, MetricBlock, ReachWindow } from './types';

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

/** One network read. Callers slice presets with viewForRange and do not call this again. */
export async function loadMarketingSeries<T>(fetchImpl: (url: string) => Promise<{ ok: boolean; json: () => Promise<T & { error?: string }> }>, url: string): Promise<T> {
  const response = await fetchImpl(url);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Ads could not be loaded');
  return body;
}
