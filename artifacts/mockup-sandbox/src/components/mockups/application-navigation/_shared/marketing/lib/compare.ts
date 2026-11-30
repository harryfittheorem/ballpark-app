/**
 * Previous-period comparison sliced from a cached daily series.
 * Ratios are recomputed from summed numerators and denominators.
 * Reach is never summed. A previous window outside coverage has no delta.
 */
import { ratioFromSums, addIsoDays, inclusiveDayCount } from './metrics';
import { aggregateDailyRows } from './series';
import type { DailyPoint, MetricBlock } from './types';

export interface DateWindow {
  from: string;
  to: string;
}

/** The equal-length window immediately before [from, to], inclusive. */
export function previousWindow(from: string, to: string): DateWindow {
  const days = inclusiveDayCount(from, to);
  const end = addIsoDays(from, -1);
  return { from: addIsoDays(end, -(days - 1)), to: end };
}

export function windowInside(coverage: DateWindow | null | undefined, from: string, to: string): boolean {
  if (!coverage) return false;
  return from >= coverage.from && to <= coverage.to;
}

/**
 * Relative change, as a percent. A decrease is negative.
 * Null when either side is null, or when the previous value is 0 and the current one is not.
 * Both zeros are a 0 change.
 */
export function percentChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export interface PeriodDelta {
  spend: number | null;
  leads: number | null;
  cpl: number | null;
  ctr: number | null;
  cpc: number | null;
  clicks: number | null;
  impressions: number | null;
}

export const EMPTY_DELTA: PeriodDelta = {
  spend: null,
  leads: null,
  cpl: null,
  ctr: null,
  cpc: null,
  clicks: null,
  impressions: null,
};

/** CPL, CTR, and CPC compare the window ratios, never an average of daily ratios. */
export function deltasFor(current: MetricBlock, previous: MetricBlock | null): PeriodDelta {
  if (!previous) return { ...EMPTY_DELTA };
  return {
    spend: percentChange(current.spend_minor, previous.spend_minor),
    leads: percentChange(current.leads, previous.leads),
    cpl: percentChange(current.cpl_minor, previous.cpl_minor),
    ctr: percentChange(current.link_ctr, previous.link_ctr),
    cpc: percentChange(current.cpc_minor, previous.cpc_minor),
    clicks: percentChange(current.inline_link_clicks, previous.inline_link_clicks),
    impressions: percentChange(current.impressions, previous.impressions),
  };
}

/** Whole percent for the KPI card. Null stays null. */
export function roundedPercent(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round(value);
}

export function kpiDeltaProps(value: number | null): { delta?: number; deltaLabel?: string } {
  const rounded = roundedPercent(value);
  if (rounded === null) return {};
  return { delta: rounded, deltaLabel: 'vs previous period' };
}

export interface PeriodComparison {
  current: MetricBlock;
  previous: MetricBlock | null;
  previousWindow: DateWindow;
  deltas: PeriodDelta;
}

/**
 * Slice both windows from one cached series. Previous is null when that window
 * sits outside coverage, and every delta is then null.
 */
export function comparePeriods(input: {
  daily: DailyPoint[];
  coverage: DateWindow | null;
  from: string;
  to: string;
}): PeriodComparison {
  const earlier = previousWindow(input.from, input.to);
  const current = aggregateDailyRows(input.daily, input.from, input.to);
  const previous = windowInside(input.coverage, earlier.from, earlier.to)
    ? aggregateDailyRows(input.daily, earlier.from, earlier.to)
    : null;
  return {
    current,
    previous,
    previousWindow: earlier,
    deltas: deltasFor(current, previous),
  };
}

/** That day's spend / leads. Null when leads are missing or zero, never a fake 0 CPL. */
export function dailyCpl(day: { spend_minor: number | null; leads: number | null }): number | null {
  return ratioFromSums(day.spend_minor, day.leads);
}
