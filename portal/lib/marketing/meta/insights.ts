import 'server-only';

/**
 * Account-daily and campaign / ad set / ad insights.
 * Leads come only from `lead` and `onsite_conversion.lead_grouped`.
 * When both are present, the larger value is kept and they are not added:
 * Meta often reports the same on-Facebook leads under both types.
 * `conversions` and every other action type are ignored.
 * Reach is taken from the single aggregate row for that grain. It is never
 * summed across days or entities. CTR, CPC, and CPL are recomputed from the
 * numerators and denominators. cost_per_action_type and frequency are requested
 * so the call matches the reporting contract, and are not displayed as-is.
 *
 * account_timezone is not an Insights field (asking for it fails the call).
 * Timezone is read from the ad account node as timezone_name.
 */
import { addIsoDays, inclusiveDayCount, sumNumbers, toMetricBlock, toMinorUnits, parseCount, parseRatio, unifyCurrency } from '../metrics';
import { audienceGroupTitle, toAudienceRow, type AudienceGroup } from '../audience';
import type { AudienceGroupId } from '../types';
export { toMetricBlock } from '../metrics';
import { ATTRIBUTION_WINDOWS, type EntityLevel, type MetricBlock } from '../types';
import { MetaGraphError, buildGraphUrl, graphGetAll, metaGraphFetch, type GraphClientOptions } from './graphClient';

const INSIGHT_FIELDS = [
  'spend',
  'impressions',
  'inline_link_clicks',
  'reach',
  'frequency',
  'actions',
  'cost_per_action_type',
  'account_currency',
  'date_start',
  'date_stop',
  'campaign_id',
  'campaign_name',
  'adset_id',
  'adset_name',
  'ad_id',
  'ad_name',
].join(',');

const LEAD_ACTION = 'lead';
const GROUPED_LEAD_ACTION = 'onsite_conversion.lead_grouped';

export interface RawAction {
  action_type?: string;
  value?: string;
}

export interface RawInsight {
  date_start?: string;
  date_stop?: string;
  spend?: string;
  impressions?: string;
  inline_link_clicks?: string;
  reach?: string;
  frequency?: string;
  actions?: RawAction[];
  /** Present on some payloads. Never counted as leads. */
  conversions?: string;
  ctr?: string;
  cpc?: string;
  cost_per_action_type?: RawAction[];
  account_currency?: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
}

export interface ParsedInsight {
  date: string | null;
  spend_minor: number | null;
  currency: string | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  reach: number | null;
  entity_id: string | null;
  entity_name: string | null;
  parent_id: string | null;
}

/**
 * Typed lead actions only. When both typed actions are present, keep the larger
 * value so the same leads are not added twice. A present but unreadable value
 * stays null.
 *
 * Meta omits the lead action when the count is 0. If the row has delivery
 * (`delivered`: spend or impressions was returned), that omission is 0 leads.
 * Null remains only when the row has no delivery fields, or the action value
 * could not be read.
 */
export function extractLeads(actions: RawAction[] | null | undefined, delivered = false): number | null {
  if (!Array.isArray(actions)) return delivered ? 0 : null;
  const values: number[] = [];
  for (const actionType of [GROUPED_LEAD_ACTION, LEAD_ACTION]) {
    const found = actions.find((action) => action?.action_type === actionType);
    if (!found || found.value === undefined || found.value === null || found.value === '') continue;
    const parsed = parseCount(found.value);
    if (parsed === null) return null;
    values.push(parsed);
  }
  if (values.length === 0) return delivered ? 0 : null;
  return Math.max(...values);
}

function fieldPresent(value: unknown): boolean {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

export function parseInsightRow(row: RawInsight, level: 'account' | EntityLevel): ParsedInsight {
  const currency = typeof row.account_currency === 'string' && row.account_currency.trim()
    ? row.account_currency.trim().toUpperCase()
    : null;
  const identity = level === 'ad'
    ? { id: row.ad_id ?? null, name: row.ad_name ?? null, parent: row.adset_id ?? null }
    : level === 'adset'
      ? { id: row.adset_id ?? null, name: row.adset_name ?? null, parent: row.campaign_id ?? null }
      : level === 'campaign'
        ? { id: row.campaign_id ?? null, name: row.campaign_name ?? null, parent: null }
        : { id: null, name: null, parent: null };
  return {
    date: row.date_start ?? null,
    spend_minor: toMinorUnits(row.spend, currency),
    currency,
    impressions: parseCount(row.impressions),
    inline_link_clicks: parseCount(row.inline_link_clicks),
    leads: extractLeads(row.actions, fieldPresent(row.spend) || fieldPresent(row.impressions)),
    reach: parseCount(row.reach),
    entity_id: identity.id,
    entity_name: identity.name,
    parent_id: identity.parent,
  };
}

export interface AccountReportParts {
  daily: ParsedInsight[];
  /** One row covering the whole window. Reach is read only from here. */
  aggregate: ParsedInsight[];
  campaigns: ParsedInsight[];
  dailyIncomplete: boolean;
  aggregateIncomplete: boolean;
  campaignsIncomplete: boolean;
}

export interface BuiltAccountReport {
  summary: MetricBlock;
  daily: Array<MetricBlock & { date: string }>;
  entities: Array<MetricBlock & { id: string; name: string; level: EntityLevel; parent_id: string | null }>;
  currency: string | null;
  incomplete: boolean;
}

function summedAdditive(rows: ParsedInsight[]): {
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  currency: string | null;
} {
  const currency = unifyCurrency(rows.map((row) => row.currency));
  const spend = currency === null && rows.some((row) => row.spend_minor !== null)
    ? null
    : sumNumbers(rows.map((row) => row.spend_minor), 'zero');
  // A delivered day with no lead action is 0. It must not blank the period total.
  const leads = rows.map((row) => {
    if (row.leads !== null) return row.leads;
    if (row.spend_minor !== null || row.impressions !== null) return 0;
    return null;
  });
  return {
    spend_minor: spend,
    impressions: sumNumbers(rows.map((row) => row.impressions), 'zero'),
    inline_link_clicks: sumNumbers(rows.map((row) => row.inline_link_clicks), 'zero'),
    leads: sumNumbers(leads, 'null'),
    currency,
  };
}

/**
 * Window totals prefer the single aggregate insights row (Meta's own sum for
 * that grain). Ratios are still recomputed here. If that row is missing,
 * additive metrics are the sums of the daily rows. Reach is never the sum
 * of daily reach or of campaign reach.
 */
export function buildAccountReport(parts: AccountReportParts): BuiltAccountReport {
  const currencies = [
    ...parts.aggregate.map((row) => row.currency),
    ...parts.daily.map((row) => row.currency),
    ...parts.campaigns.map((row) => row.currency),
  ];
  const currency = unifyCurrency(currencies);
  const currencyConflict = currencies.some(Boolean) && currency === null;
  const dailySums = summedAdditive(parts.daily);
  const aggregate = parts.aggregate.length === 1 ? parts.aggregate[0] : null;
  const extraAggregateRows = parts.aggregate.length > 1;
  const additives = aggregate
    ? {
        spend_minor: currencyConflict ? null : aggregate.spend_minor,
        impressions: aggregate.impressions,
        inline_link_clicks: aggregate.inline_link_clicks,
        leads: aggregate.leads,
      }
    : {
        spend_minor: currencyConflict ? null : dailySums.spend_minor,
        impressions: dailySums.impressions,
        inline_link_clicks: dailySums.inline_link_clicks,
        leads: dailySums.leads,
      };
  const reach = aggregate && !extraAggregateRows ? aggregate.reach : null;
  const summary = toMetricBlock({ ...additives, reach });
  const daily = parts.daily
    .filter((row) => row.date)
    .map((row) => ({
      date: row.date as string,
      ...toMetricBlock({
        spend_minor: row.spend_minor,
        impressions: row.impressions,
        inline_link_clicks: row.inline_link_clicks,
        leads: row.leads,
        reach: row.reach,
      }),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const entities = parts.campaigns
    .filter((row) => row.entity_id)
    .map((row) => ({
      id: row.entity_id as string,
      name: row.entity_name?.trim() || 'Untitled',
      level: 'campaign' as const,
      parent_id: row.parent_id,
      ...toMetricBlock({
        spend_minor: row.spend_minor,
        impressions: row.impressions,
        inline_link_clicks: row.inline_link_clicks,
        leads: row.leads,
        reach: row.reach,
      }),
    }))
    .sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1));

  return {
    summary,
    daily,
    entities,
    currency,
    incomplete: parts.dailyIncomplete || parts.aggregateIncomplete || parts.campaignsIncomplete || extraAggregateRows,
  };
}

export function entityRows(rows: ParsedInsight[], level: EntityLevel): BuiltAccountReport['entities'] {
  return rows
    .filter((row) => row.entity_id)
    .map((row) => ({
      id: row.entity_id as string,
      name: row.entity_name?.trim() || 'Untitled',
      level,
      parent_id: row.parent_id,
      ...toMetricBlock({
        spend_minor: row.spend_minor,
        impressions: row.impressions,
        inline_link_clicks: row.inline_link_clicks,
        leads: row.leads,
        reach: row.reach,
      }),
    }))
    .sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1));
}

export interface AccountProfile {
  timezone: string | null;
  currency: string | null;
  name: string | null;
}

function insightQuery(level: string, from: string, to: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    level,
    fields: INSIGHT_FIELDS,
    time_range: JSON.stringify({ since: from, until: to }),
    action_attribution_windows: JSON.stringify([...ATTRIBUTION_WINDOWS]),
    limit: '500',
    ...extra,
  };
}

async function readInsights(accountId: string, params: Record<string, string>, options?: GraphClientOptions) {
  const url = buildGraphUrl(`${accountId}/insights`, params);
  return graphGetAll<RawInsight>(url, options);
}

/**
 * Keep daily queries small enough for Meta's synchronous endpoint. Each level
 * reads one window at a time; account and campaign levels can run in parallel.
 * Never split unique reach totals: those still use one exact-range query.
 */
async function readDailyInsights(accountId: string, level: 'account' | 'campaign', from: string, to: string, options?: GraphClientOptions) {
  const days = inclusiveDayCount(from, to);
  if (!Number.isFinite(days) || days < 1 || days > 800) {
    throw new MetaGraphError('Meta reporting date range is invalid');
  }
  const rows: RawInsight[] = [];
  let incomplete = false;
  for (let since = from; since <= to;) {
    const windowEnd = addIsoDays(since, 30);
    const until = windowEnd < to ? windowEnd : to;
    const page = await readInsights(accountId, insightQuery(level, since, until, { time_increment: '1' }), options);
    rows.push(...page.rows);
    incomplete ||= page.incomplete;
    since = addIsoDays(until, 1);
  }
  return { rows, incomplete };
}

/** The ad account node is one object, not a paged insights `data` array. */
export async function fetchAccountNode(accountId: string, options?: GraphClientOptions): Promise<AccountProfile> {
  const url = buildGraphUrl(accountId, { fields: 'timezone_name,currency,name' });
  const response = await metaGraphFetch(url, { method: 'GET' }, { ...options, call: 'insights' });
  const body = await response.json() as { timezone_name?: string; currency?: string; name?: string; error?: { code?: number } };
  if (body.error) {
    throw new MetaGraphError('Meta ad account could not be read', {
      code: typeof body.error.code === 'number' ? body.error.code : null,
    });
  }
  return {
    timezone: typeof body.timezone_name === 'string' ? body.timezone_name : null,
    currency: typeof body.currency === 'string' ? body.currency.toUpperCase() : null,
    name: typeof body.name === 'string' ? body.name : null,
  };
}

export interface LiveAccountBundle {
  profile: AccountProfile;
  report: BuiltAccountReport;
}

export async function fetchAccountBundle(
  accountId: string,
  from: string,
  to: string,
  options?: GraphClientOptions,
  profile?: AccountProfile,
): Promise<LiveAccountBundle> {
  const [profileResult, dailyPage, aggregatePage, campaignPage] = await Promise.all([
    profile ? Promise.resolve(profile) : fetchAccountNode(accountId, options).catch(() => ({ timezone: null, currency: null, name: null })),
    readDailyInsights(accountId, 'account', from, to, options),
    readInsights(accountId, insightQuery('account', from, to), options),
    readInsights(accountId, insightQuery('campaign', from, to), options),
  ]);
  const daily = dailyPage.rows.map((row) => parseInsightRow(row, 'account'));
  const aggregate = aggregatePage.rows.map((row) => parseInsightRow(row, 'account'));
  const campaigns = campaignPage.rows.map((row) => parseInsightRow(row, 'campaign'));
  const report = buildAccountReport({
    daily,
    aggregate,
    campaigns,
    dailyIncomplete: dailyPage.incomplete,
    aggregateIncomplete: aggregatePage.incomplete,
    campaignsIncomplete: campaignPage.incomplete,
  });
  if (!report.currency && profileResult.currency) report.currency = profileResult.currency;
  return { profile: profileResult, report };
}

export interface AccountSeries {
  daily: BuiltAccountReport['daily'];
  campaignDaily: Array<{
    date: string;
    id: string;
    name: string;
    spend_minor: number | null;
    impressions: number | null;
    inline_link_clicks: number | null;
    leads: number | null;
  }>;
  reach: number | null;
  currency: string | null;
  incomplete: boolean;
}

/** Full history via bounded daily windows, plus one exact-range account reach total. */
export async function fetchAccountSeries(
  accountId: string,
  from: string,
  to: string,
  options?: GraphClientOptions,
): Promise<AccountSeries> {
  const [dailyPage, aggregatePage, campaignPage] = await Promise.all([
    readDailyInsights(accountId, 'account', from, to, options),
    readInsights(accountId, insightQuery('account', from, to), options),
    readDailyInsights(accountId, 'campaign', from, to, options),
  ]);
  const daily = dailyPage.rows.map((row) => parseInsightRow(row, 'account'));
  const aggregate = aggregatePage.rows.map((row) => parseInsightRow(row, 'account'));
  const report = buildAccountReport({
    daily,
    aggregate,
    campaigns: [],
    dailyIncomplete: dailyPage.incomplete,
    aggregateIncomplete: aggregatePage.incomplete,
    campaignsIncomplete: false,
  });
  const campaignDaily = campaignPage.rows.flatMap((row) => {
    const parsed = parseInsightRow(row, 'campaign');
    if (!parsed.date || !parsed.entity_id) return [];
    return [{
      date: parsed.date,
      id: parsed.entity_id,
      name: parsed.entity_name?.trim() || 'Untitled',
      spend_minor: parsed.spend_minor,
      impressions: parsed.impressions,
      inline_link_clicks: parsed.inline_link_clicks,
      leads: parsed.leads,
    }];
  });
  return {
    daily: report.daily,
    campaignDaily,
    reach: aggregate.length === 1 ? aggregate[0].reach : null,
    currency: report.currency,
    incomplete: report.incomplete || campaignPage.incomplete,
  };
}

export interface AdDailyRow {
  date: string;
  id: string;
  name: string;
  /** Optional only for snapshots saved before hierarchy enrichment. */
  campaign_id?: string | null;
  campaign_name?: string | null;
  adset_id?: string | null;
  adset_name?: string | null;
  spend_minor: number | null;
  impressions: number | null;
  inline_link_clicks: number | null;
  leads: number | null;
  /** Null on daily rows. Exact-range aggregate keeps Meta's frequency. */
  frequency: number | null;
}

/**
 * Ad insights stay small: no reach, and no frequency on daily rows.
 * An exact-range aggregate may include frequency. It is never summed across days.
 * Lead actions are selected in extractLeads. An action_type filter on the request
 * would drop ads that spent and recorded zero leads, so it is not sent.
 */
const AD_INSIGHT_FIELDS = [
  'ad_id',
  'ad_name',
  'campaign_id',
  'campaign_name',
  'adset_id',
  'adset_name',
  'spend',
  'impressions',
  'inline_link_clicks',
  'actions',
  'account_currency',
  'date_start',
  'date_stop',
].join(',');

function adInsightQuery(from: string, to: string, daily: boolean): Record<string, string> {
  const params: Record<string, string> = {
    level: 'ad',
    fields: daily ? AD_INSIGHT_FIELDS : `${AD_INSIGHT_FIELDS},frequency`,
    time_range: JSON.stringify({ since: from, until: to }),
    action_attribution_windows: JSON.stringify([...ATTRIBUTION_WINDOWS]),
    limit: '500',
  };
  if (daily) params.time_increment = '1';
  return params;
}

function toAdRows(rows: RawInsight[], requireDate: boolean): { rows: AdDailyRow[]; currency: string | null } {
  const parsed = rows.map((row) => ({ row, insight: parseInsightRow(row, 'ad') }));
  return {
    currency: unifyCurrency(parsed.map((item) => item.insight.currency)),
    rows: parsed.flatMap(({ row, insight }) => {
      if (!insight.entity_id) return [];
      if (requireDate && !insight.date) return [];
      return [{
        date: insight.date ?? '',
        id: insight.entity_id,
        name: insight.entity_name?.trim() || 'Untitled',
        campaign_id: row.campaign_id ?? null,
        campaign_name: row.campaign_name ?? null,
        adset_id: row.adset_id ?? null,
        adset_name: row.adset_name ?? null,
        spend_minor: insight.spend_minor,
        impressions: insight.impressions,
        inline_link_clicks: insight.inline_link_clicks,
        leads: insight.leads,
        frequency: requireDate ? null : parseRatio(row.frequency),
      }];
    }),
  };
}

/** Daily ad rows for the last 90 days. Pages of 500 until the cursor is gone. */
export async function fetchAdDaily(
  accountId: string,
  from: string,
  to: string,
  options?: GraphClientOptions,
): Promise<{ rows: AdDailyRow[]; incomplete: boolean; currency: string | null }> {
  const page = await readInsights(accountId, adInsightQuery(from, to, true), { call: 'insights', ...options });
  const shaped = toAdRows(page.rows, true);
  return { rows: shaped.rows, incomplete: page.incomplete, currency: shaped.currency };
}

/** One total per ad for an exact range. No time_increment, so the row count is the ad count. */
export async function fetchAdAggregate(
  accountId: string,
  from: string,
  to: string,
  options?: GraphClientOptions,
): Promise<{ rows: AdDailyRow[]; incomplete: boolean; currency: string | null }> {
  const page = await readInsights(accountId, adInsightQuery(from, to, false), { call: 'insights', ...options });
  const shaped = toAdRows(page.rows, false);
  return { rows: shaped.rows, incomplete: page.incomplete, currency: shaped.currency };
}

export async function fetchChildEntities(
  accountId: string,
  from: string,
  to: string,
  level: 'adset' | 'ad',
  parentId: string,
  options?: GraphClientOptions,
): Promise<{ entities: BuiltAccountReport['entities']; incomplete: boolean; currency: string | null }> {
  const field = level === 'adset' ? 'campaign.id' : 'adset.id';
  const page = await readInsights(accountId, insightQuery(level, from, to, {
    filtering: JSON.stringify([{ field, operator: 'EQUAL', value: parentId }]),
  }), options);
  const parsed = page.rows.map((row) => parseInsightRow(row, level));
  return {
    entities: entityRows(parsed, level),
    incomplete: page.incomplete,
    currency: unifyCurrency(parsed.map((row) => row.currency)),
  };
}

const AUDIENCE_FIELDS = [
  'spend',
  'impressions',
  'inline_link_clicks',
  'actions',
  'account_currency',
].join(',');

const AUDIENCE_BREAKDOWNS: Array<{ id: AudienceGroupId; breakdowns: string; label: (row: RawInsight) => string }> = [
  {
    id: 'age_gender',
    breakdowns: 'age,gender',
    label: (row) => [textBreakdown(row, 'age'), textBreakdown(row, 'gender')].filter(Boolean).join(' · '),
  },
  {
    id: 'region',
    breakdowns: 'region',
    label: (row) => textBreakdown(row, 'region'),
  },
  {
    id: 'placement',
    breakdowns: 'publisher_platform,platform_position',
    label: (row) => [textBreakdown(row, 'publisher_platform'), textBreakdown(row, 'platform_position')].filter(Boolean).join(' · '),
  },
  {
    id: 'device',
    breakdowns: 'impression_device',
    label: (row) => textBreakdown(row, 'impression_device'),
  },
];

function textBreakdown(row: RawInsight, key: string): string {
  const value = (row as RawInsight & Record<string, unknown>)[key];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Account insights split four ways. Reach is not requested, so it cannot be
 * summed across breakdown rows.
 */
export async function fetchAudienceBreakdowns(
  accountId: string,
  from: string,
  to: string,
  options?: GraphClientOptions,
): Promise<{ groups: AudienceGroup[]; incomplete: boolean; currency: string | null }> {
  const pages = await Promise.all(AUDIENCE_BREAKDOWNS.map(async (breakdown) => {
    const page = await readInsights(accountId, {
      level: 'account',
      fields: AUDIENCE_FIELDS,
      breakdowns: breakdown.breakdowns,
      time_range: JSON.stringify({ since: from, until: to }),
      action_attribution_windows: JSON.stringify([...ATTRIBUTION_WINDOWS]),
      limit: '500',
    }, options);
    return { breakdown, page };
  }));
  const currencies: Array<string | null> = [];
  const groups = pages.map(({ breakdown, page }) => {
    const rows = page.rows.flatMap((row) => {
      const parsed = parseInsightRow(row, 'account');
      currencies.push(parsed.currency);
      const label = breakdown.label(row);
      if (!label && parsed.spend_minor === null && parsed.impressions === null) return [];
      return [toAudienceRow({
        label: label || 'Unknown',
        spend_minor: parsed.spend_minor,
        impressions: parsed.impressions,
        inline_link_clicks: parsed.inline_link_clicks,
        leads: parsed.leads,
      })];
    });
    rows.sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1) || a.label.localeCompare(b.label));
    return { id: breakdown.id, title: audienceGroupTitle(breakdown.id), rows };
  });
  return {
    groups,
    incomplete: pages.some((item) => item.page.incomplete),
    currency: unifyCurrency(currencies),
  };
}
