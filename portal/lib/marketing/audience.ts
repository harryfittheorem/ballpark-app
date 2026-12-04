/**
 * Audience breakdown rows. Reach is omitted on purpose: Meta reach cannot be
 * added across age, region, placement, or device rows.
 */
import { sumNumbers, toMetricBlock } from './metrics';
import type { AudienceGroupId, AudienceSegment, MetricBlock } from './types';

export const AUDIENCE_GROUPS = ['age_gender', 'region', 'placement', 'device'] as const;

export interface AudienceGroup {
  id: AudienceGroupId;
  title: string;
  rows: AudienceSegment[];
}

const TITLES: Record<AudienceGroupId, string> = {
  age_gender: 'Age and gender',
  region: 'Region',
  placement: 'Placement',
  device: 'Device',
};

export function audienceGroupTitle(id: AudienceGroupId): string {
  return TITLES[id];
}

/** Delivery metrics only. A reach value on the input is ignored. */
export function toAudienceRow(input: {
  label: string;
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  reach?: number | null;
}): AudienceSegment {
  const metrics: MetricBlock = toMetricBlock({
    spend_minor: input.spend_minor,
    impressions: input.impressions,
    inline_link_clicks: input.inline_link_clicks,
    leads: input.leads,
    reach: null,
  });
  return {
    label: input.label.trim() || 'Unknown',
    spend_minor: metrics.spend_minor,
    impressions: metrics.impressions,
    inline_link_clicks: metrics.inline_link_clicks,
    leads: metrics.leads,
    link_ctr: metrics.link_ctr,
    cpc_minor: metrics.cpc_minor,
    cpl_minor: metrics.cpl_minor,
  };
}

export function audienceTotals(rows: readonly AudienceSegment[]): {
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
} {
  return {
    spend_minor: sumNumbers(rows.map((row) => row.spend_minor), 'zero'),
    impressions: sumNumbers(rows.map((row) => row.impressions), 'zero'),
    inline_link_clicks: sumNumbers(rows.map((row) => row.inline_link_clicks), 'zero'),
    leads: sumNumbers(rows.map((row) => row.leads), 'null'),
  };
}
