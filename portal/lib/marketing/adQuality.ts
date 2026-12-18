/**
 * Creative quality labels for the range already on screen.
 * CPL is compared with the location average. Frequency is never summed.
 */
import { isNoDelivery } from './metrics';

export const CPL_STRONG_RATIO = 0.8;
export const CPL_WEAK_RATIO = 1.2;
export const FATIGUE_FREQUENCY = 3;
export const SPARSE_SPEND_MINOR = 5_000;
export const SPARSE_IMPRESSIONS = 1_000;

export const UTM_TEMPLATE =
  'utm_source=meta&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}&fb_campaign_id={{campaign.id}}&fb_adset_id={{adset.id}}&fb_ad_id={{ad.id}}';

export type CplStanding = 'strong' | 'average' | 'weak' | 'no_leads';

export function cplStanding(
  cplMinor: number | null,
  leads: number | null,
  averageCplMinor: number | null,
): CplStanding {
  if (leads === null || leads <= 0 || cplMinor === null) return 'no_leads';
  if (averageCplMinor === null || averageCplMinor <= 0) return 'average';
  if (cplMinor <= averageCplMinor * CPL_STRONG_RATIO) return 'strong';
  if (cplMinor >= averageCplMinor * CPL_WEAK_RATIO) return 'weak';
  return 'average';
}

export function cplStandingLabel(standing: CplStanding): string {
  if (standing === 'strong') return 'Strong';
  if (standing === 'weak') return 'Weak';
  if (standing === 'average') return 'Average';
  return 'No leads yet';
}

export function isCreativeFatigue(frequency: number | null | undefined): boolean {
  return typeof frequency === 'number' && Number.isFinite(frequency) && frequency > FATIGUE_FREQUENCY;
}

/** Low but non-zero delivery. A completely dark range is "no ads", not sparse. */
export function isSparseDelivery(summary: { spend_minor: number | null; impressions: number | null } | null): boolean {
  if (!summary || isNoDelivery(summary)) return false;
  const spend = summary.spend_minor ?? 0;
  const impressions = summary.impressions ?? 0;
  return spend < SPARSE_SPEND_MINOR || impressions < SPARSE_IMPRESSIONS;
}

export type AdsManagerView = 'overview' | 'returns' | 'creatives' | 'campaigns' | 'audience';

export function parseAdsManagerView(value: string | null | undefined): AdsManagerView {
  if (value === 'returns' || value === 'creatives' || value === 'campaigns' || value === 'audience') return value;
  return 'overview';
}

/**
 * The empty-grid sentence is only for a successful, connected response with no rows.
 * An API error must not be described as "No ads in this range."
 */
export function topAdsEmptyMessage(input: {
  error: string | null;
  connected: boolean;
  configError: string | null;
  count: number;
  cplSort: boolean;
}): string | null {
  if (input.error || !input.connected || input.configError || input.count > 0) return null;
  return input.cplSort ? 'No ads with leads in this range.' : 'No ads in this range.';
}
