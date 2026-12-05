import { sumNumbers, toMetricBlock } from '../metrics';
import type { EntityRow, MarketingAdsResponse, MarketingMetaResponse } from '../types';
import type { AdDailyRow } from './insights';

export const AD_HIERARCHY_VERSION = 1;

export interface SavedAdHierarchy {
  rows: AdDailyRow[];
  currency: string | null;
  incomplete: boolean;
  hierarchy_version?: number;
}

/** A legacy or partially imported dataset must not look like an empty campaign. */
export function hasAdHierarchy(value: unknown): value is SavedAdHierarchy {
  if (!value || typeof value !== 'object') return false;
  const report = value as SavedAdHierarchy;
  return report.hierarchy_version === AD_HIERARCHY_VERSION
    && report.incomplete === false && Array.isArray(report.rows)
    && report.rows.every(row => Boolean(row.campaign_id && row.adset_id));
}

/** The browser can drill immediately into already-loaded rows. Never reuse a
 * previous location/account response while the user is changing locations. */
export function loadedAdHierarchy(
  ads: MarketingAdsResponse | null, report: MarketingMetaResponse | null, from: string, to: string,
): SavedAdHierarchy | null {
  if (!ads || !report || ads.mode !== 'live' || report.mode !== 'live'
    || ads.connection !== 'connected' || report.connection !== 'connected'
    || ads.location_id !== report.location_id || ads.ad_account_id !== report.ad_account_id
    || !ads.ad_account_id || from < ads.coverage.from || to > ads.coverage.to) return null;
  const value = {
    rows: ads.daily.map(row => ({ ...row, frequency: row.frequency ?? null })),
    currency: ads.currency, incomplete: ads.incomplete, hierarchy_version: ads.hierarchy_version,
  };
  return hasAdHierarchy(value) ? value : null;
}

/** Slice one account's saved daily rows; no per-parent provider requests.
 * Daily reach/frequency cannot be added, so both remain unavailable here. */
export function savedHierarchyEntities(
  report: SavedAdHierarchy, level: 'adset' | 'ad', parent: string, from: string, to: string,
): EntityRow[] {
  const groups = new Map<string, { name: string; nameDate: string; rows: AdDailyRow[] }>();
  for (const row of report.rows) {
    if (row.date < from || row.date > to) continue;
    if ((level === 'adset' ? row.campaign_id : row.adset_id) !== parent) continue;
    const id = level === 'adset' ? row.adset_id : row.id;
    if (!id) continue;
    let group = groups.get(id);
    if (!group) {
      group = { name: 'Untitled', nameDate: '', rows: [] };
      groups.set(id, group);
    }
    // Prefer the latest saved name even if provider pages arrive out of order.
    const name = level === 'adset' ? row.adset_name : row.name;
    if (name?.trim() && row.date >= group.nameDate) {
      group.name = name.trim();
      group.nameDate = row.date;
    }
    group.rows.push(row);
  }
  return [...groups].map(([id, group]) => ({
    id, name: group.name, level, parent_id: parent,
    ...toMetricBlock({
      spend_minor: sumNumbers(group.rows.map(row => row.spend_minor), 'zero'),
      impressions: sumNumbers(group.rows.map(row => row.impressions), 'zero'),
      inline_link_clicks: sumNumbers(group.rows.map(row => row.inline_link_clicks), 'zero'),
      leads: sumNumbers(group.rows.map(row => row.leads), 'null'),
      reach: null,
    }),
  })).sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1));
}
