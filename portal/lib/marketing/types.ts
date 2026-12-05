/** Shared marketing report contract. Safe to import from client components. */

export const ATTRIBUTION_WINDOWS = ['7d_click', '1d_view'] as const;
export const ATTRIBUTION_LABEL = '7-day click, 1-day view';
export const SAMPLE_LABEL = 'Sample data, not provider-verified';

/** Current Marketing API version as of the Nov 4, 2026 release. Override with META_GRAPH_API_VERSION. */
export const DEFAULT_GRAPH_API_VERSION = 'v27.0';

export type ReportingMode = 'sample' | 'live';
export interface ReportSync {
  state: 'importing' | 'refreshing' | 'ready' | 'error';
  last_success_at: string | null;
  next_refresh_at: string | null;
  retry_at: string | null;
  stale: boolean;
  message: string | null;
}
export type LocationConnection = 'connected' | 'not_connected' | 'sample';
export type EntityLevel = 'campaign' | 'adset' | 'ad';
export type AdFormat = 'video' | 'image' | 'carousel';

/** CRM outcomes are not on this tab. Never render them as zero. */
export const CRM_TRACKING_LABEL = 'Needs CRM tracking';

export interface MetricBlock {
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  reach: number | null;
  frequency: number | null;
  /** inline_link_clicks / impressions. Null when either input is null or impressions are 0. */
  link_ctr: number | null;
  /** spend_minor / inline_link_clicks. Null when either input is null or clicks are 0. */
  cpc_minor: number | null;
  /** spend_minor / leads. Null when either input is null or leads are 0. */
  cpl_minor: number | null;
}

export interface DailyPoint extends MetricBlock {
  date: string;
}

/** Account-day rows used to slice presets. Reach on a day is that day only. */
export interface CampaignDailyPoint {
  date: string;
  id: string;
  name: string;
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
}

/** Reach for one fetched account window. It is not a sum of daily reach. */
export interface ReachWindow {
  from: string;
  to: string;
  reach: number | null;
}

export interface EntityRow extends MetricBlock {
  id: string;
  name: string;
  level: EntityLevel;
  parent_id: string | null;
}

export interface MarketingLocation {
  id: string;
  name: string;
  /** Set for super admins so the picker can group locations by tenant. */
  tenant_name?: string | null;
  /** Null in sample mode so a fixture is never paired with a real ad account id. */
  ad_account_id: string | null;
  connection: LocationConnection;
}

export interface MarketingMetaResponse {
  sync?: ReportSync;
  mode: ReportingMode;
  location_id: string | null;
  locations: MarketingLocation[];
  connection: LocationConnection;
  ad_account_id: string | null;
  ad_account_label: string;
  window: { from: string; to: string };
  /** Yesterday in the ad account timezone. Null when the timezone is unknown. */
  last_complete_date: string | null;
  /** True when the requested `to` date is after the last complete account day. */
  window_includes_open_day: boolean;
  fetched_at: string;
  /** True when a Graph cursor remained after the page cap. Totals may be short. */
  incomplete: boolean;
  currency: string | null;
  timezone: string | null;
  /** Null when the timezone was missing and a preset fell back to UTC. */
  timezone_note: string | null;
  attribution: string[];
  attribution_label: string;
  /** Null in sample mode. Live responses name the version that was called. */
  graph_version: string | null;
  /** Wide window the daily rows cover. Presets are sliced from this on the client. */
  coverage: { from: string; to: string };
  campaign_daily: CampaignDailyPoint[];
  /** Present only for `coverage`. Other ranges show reach as n/a. */
  reach_window: ReachWindow | null;
  summary: MetricBlock | null;
  daily: DailyPoint[];
  entities: EntityRow[];
  entity_level: EntityLevel;
  config_error: string | null;
  shared_account: boolean;
  note: string | null;
}

/** One ad-day. Reach is not included; it cannot be summed across days. */
export interface AdDailyPoint {
  date: string;
  id: string;
  name: string;
  campaign_id?: string | null;
  campaign_name?: string | null;
  adset_id?: string | null;
  adset_name?: string | null;
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  /** Exact-range frequency only. Omitted on daily rows so it cannot be summed. */
  frequency?: number | null;
}

export interface SavedAdCreativeDetails {
  version: 1;
  primary_texts: string[];
  headlines: string[];
  descriptions: string[];
  destination_urls: string[];
  call_to_actions: string[];
  images: string[];
  carousel: Array<{
    image_url: string | null;
    headline: string | null;
    description: string | null;
    destination_url: string | null;
    call_to_action: string | null;
    video_id: string | null;
  }>;
  videos: Array<{ id: string; thumbnail_url: string | null }>;
}

/** Saved creative metadata. CDN image URLs can expire; media files are not mirrored. */
export interface AdCreativeSummary {
  details?: SavedAdCreativeDetails;
  id: string;
  name: string;
  status: string | null;
  /** Primary asset. Flexible is a separate badge, not a format. */
  format: AdFormat | null;
  /** True when the creative carries an asset_feed_spec. */
  flexible: boolean;
  /** Asset-feed variations. Zero when the creative is not flexible. */
  variations: number;
  copy: string | null;
  image_url: string | null;
  instagram_url: string | null;
}

export interface MarketingAdsResponse {
  creative_sync?: ReportSync;
  /** Parent relationships are complete for every saved daily row. */
  hierarchy_version?: number;
  sync?: ReportSync;
  mode: ReportingMode;
  location_id: string | null;
  connection: LocationConnection;
  /** Null in sample mode so a fixture is never paired with a real ad account id. */
  ad_account_id: string | null;
  currency: string | null;
  timezone: string | null;
  coverage: { from: string; to: string };
  fetched_at: string;
  incomplete: boolean;
  creatives: AdCreativeSummary[];
  /** Daily rows inside the 90-day window. Empty when `aggregate` is the payload. */
  daily: AdDailyPoint[];
  /** One total per ad for a range outside the daily window. Null on the daily payload. */
  aggregate: AdDailyPoint[] | null;
  /** Set on an exact-range aggregate. The daily payload leaves this null. */
  range_note: string | null;
  /**
   * One frequency per ad for an exact-range aggregate.
   * Null on the daily payload. Never a sum of daily frequency.
   */
  frequencies: Record<string, number | null> | null;
  config_error: string | null;
  note: string | null;
}

export type AudienceGroupId = 'age_gender' | 'region' | 'placement' | 'device';

/** One breakdown row. Reach is not part of this contract. */
export interface AudienceSegment {
  label: string;
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  link_ctr: number | null;
  cpc_minor: number | null;
  cpl_minor: number | null;
}

export interface AudienceSegmentGroup {
  id: AudienceGroupId;
  title: string;
  rows: AudienceSegment[];
}

export interface MarketingAudienceResponse {
  sync?: ReportSync;
  mode: ReportingMode;
  location_id: string | null;
  connection: LocationConnection;
  currency: string | null;
  timezone: string | null;
  coverage: { from: string; to: string };
  fetched_at: string;
  incomplete: boolean;
  groups: AudienceSegmentGroup[];
  config_error: string | null;
  note: string | null;
}
