import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import {
  accountForLocation,
  accountIsShared,
  reportingMode,
  type AuthorizedLocation,
} from '@/lib/marketing/accounts';
import { coverageWindow, parseIsoDate, windowIncludesOpenDay, yesterdayInTimeZone } from '@/lib/marketing/metrics';
import { FIXTURE_TIMEZONE, fixtureResponse } from '@/lib/marketing/meta/fixtures';
import { MetaGraphError, graphApiVersion } from '@/lib/marketing/meta/graphClient';
import type { AccountSeries } from '@/lib/marketing/meta/insights';
import { seriesForRequest } from '@/lib/marketing/series';
import { MarketingAuthError } from '@/lib/marketing/meta/access';
import { requireMarketingReporting } from '@/lib/marketing/meta/reportingAccount';
import { loadSavedAdHierarchy, loadSavedReport } from '@/lib/marketing/meta/savedReports';
import { savedHierarchyEntities } from '@/lib/marketing/meta/hierarchy';
import {
  ATTRIBUTION_LABEL,
  ATTRIBUTION_WINDOWS,
  type EntityLevel,
  type MarketingLocation,
  type MarketingMetaResponse,
} from '@/lib/marketing/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

async function loadProfile(accountId: string) {
  return loadSavedReport<{ timezone: string | null; currency: string | null; name: string | null }>(accountId, 'profile');
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

async function onGET(request: Request) {
  const url = new URL(request.url);
  let locations: AuthorizedLocation[];
  let location: AuthorizedLocation | null;
  let accountMap: Record<string, string>;
  let resolvedAccountId: string | null;
  let configError: string | null;
  try {
    const scope = await requireMarketingReporting(url.searchParams.get('location'));
    locations = scope.locations;
    location = scope.location;
    accountMap = scope.map;
    resolvedAccountId = scope.accountId;
    configError = scope.configError;
  } catch (error) {
    if (error instanceof MarketingAuthError) return json({ error: error.message }, error.status);
    return json({ error: 'Could not load authorized locations' }, 500);
  }
  const levelParam = url.searchParams.get('level');
  const level: EntityLevel = levelParam === 'ad' || levelParam === 'adset' ? levelParam : 'campaign';
  const parent = url.searchParams.get('parent');
  if (level !== 'campaign' && !parent) return json({ error: 'A parent id is required for this drill' }, 400);
  const preview = url.searchParams.get('preview') === '1';
  const mode = reportingMode(preview);
  const now = new Date();
  const refresh = url.searchParams.get('refresh') === '1';
  const customFrom = parseIsoDate(url.searchParams.get('from'));
  const customTo = parseIsoDate(url.searchParams.get('to'));
  const custom = customFrom && customTo && customFrom <= customTo ? { from: customFrom, to: customTo } : null;
  // The Marketing page keeps the full stored history so it can switch presets
  // and compare periods locally. Every other caller gets only the requested days.
  const keepCoverage = url.searchParams.get('coverage') === 'full';

  if (mode === 'sample') {
    const windowResult = coverageWindow(FIXTURE_TIMEZONE, now, level === 'campaign' ? custom : (custom ?? undefined));
    if ('error' in windowResult) return json({ error: windowResult.error }, 400);
    const sampleFrom = level === 'campaign' ? windowResult.from : (custom?.from ?? windowResult.from);
    const sampleTo = level === 'campaign' ? windowResult.to : (custom?.to ?? windowResult.to);
    const sampleLocations: MarketingLocation[] = locations.map((item) => ({
      id: item.id,
      name: item.name,
      ad_account_id: null,
      connection: 'sample',
    }));
    return json(fixtureResponse({
      locations: sampleLocations,
      locationId: location?.id ?? null,
      from: sampleFrom,
      to: sampleTo,
      level,
      parent,
      now,
    }));
  }

  const accountId = resolvedAccountId;
  if (configError || !location || !accountId) {
    const zone = location?.timezone ?? 'UTC';
    const windowResult = coverageWindow(zone, now, custom ?? undefined);
    if ('error' in windowResult) return json({ error: windowResult.error }, 400);
    return json(disconnectedResponse({
      locations,
      location,
      map: accountMap,
      from: windowResult.from,
      to: windowResult.to,
      window: custom,
      level,
      configError,
      usedUtcFallback: !location?.timezone,
      now,
    }));
  }

  if (level !== 'campaign' && !/^\d+$/.test(parent ?? '')) {
    return json({ error: 'Parent id is not a Meta object id' }, 400);
  }

  let profile: { timezone: string | null; currency: string | null; name: string | null };
  try {
    const saved = await loadProfile(accountId);
    profile = saved.value ?? { timezone: null, currency: null, name: null };
    if (!saved.value) {
      const window = coverageWindow(location.timezone ?? 'UTC', now, custom);
      if ('error' in window) return json({ error: window.error }, 400);
      return json({
        ...connectedResponse({ locations, location, accountId, map: accountMap,
          from: custom && !keepCoverage ? custom.from : window.from, to: custom && !keepCoverage ? custom.to : window.to,
          window: custom, reachWindow: null, level, profile, summary: null, daily: [],
          campaignDaily: [], entities: [], currency: null, incomplete: true,
          fetchedAt: '', usedUtcFallback: true, now }),
        sync: saved.sync,
      });
    }
  } catch (error) {
    if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    return json({ error: error instanceof Error ? error.message : 'Stored reporting could not be loaded' }, 503);
  }

  const windowResult = coverageWindow(profile.timezone ?? 'UTC', now, custom ?? undefined);
  if ('error' in windowResult) return json({ error: windowResult.error }, 400);
  const childFrom = custom?.from ?? windowResult.from;
  const childTo = custom?.to ?? windowResult.to;

  try {
    if (level === 'campaign') {
      const saved = await loadSavedReport<AccountSeries>(accountId, 'series', { ...windowResult, refresh });
      const loaded = saved.value ?? { daily: [], campaignDaily: [], reach: null, currency: null, incomplete: true };
      const coverage = saved.coverage ?? windowResult;
      const reachWindow = { from: coverage.from, to: coverage.to, reach: loaded.reach };
      const view = seriesForRequest(
        { daily: loaded.daily, campaign_daily: loaded.campaignDaily, reach_window: reachWindow },
        coverage,
        custom,
        keepCoverage,
      );
      return json({ ...connectedResponse({
        locations,
        location,
        accountId,
        map: accountMap,
        from: view.coverage.from,
        to: view.coverage.to,
        window: view.window,
        reachWindow,
        level,
        profile,
        summary: view.summary,
        daily: view.daily,
        campaignDaily: view.campaign_daily,
        entities: [],
        currency: loaded.currency ?? profile.currency,
        incomplete: loaded.incomplete || view.partial,
        fetchedAt: saved.sync.last_success_at ?? '',
        usedUtcFallback: !profile.timezone,
        now,
      }), sync: saved.sync });
    }
    const saved = await loadSavedAdHierarchy(accountId, { from: childFrom, to: childTo, refresh });
    const entities = saved.value
      ? savedHierarchyEntities(saved.value, level, parent!, childFrom, childTo) : [];
    return json({ ...connectedResponse({
      locations,
      location,
      accountId,
      map: accountMap,
      from: childFrom,
      to: childTo,
      reachWindow: null,
      level,
      profile,
      summary: null,
      daily: [],
      campaignDaily: [],
      entities,
      currency: saved.value?.currency ?? profile.currency,
      incomplete: saved.value?.incomplete ?? true,
      fetchedAt: saved.sync.last_success_at ?? '',
      usedUtcFallback: !profile.timezone,
      now,
    }), sync: saved.sync });
  } catch (error) {
    if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    return json({ error: 'Meta Insights could not be loaded' }, 502);
  }
}

function locationRows(locations: AuthorizedLocation[], map: Record<string, string>): MarketingLocation[] {
  return locations.map((location) => {
    const adAccountId = accountForLocation(location.id, map);
    return {
      id: location.id,
      name: location.name,
      tenant_name: location.tenant_name ?? null,
      ad_account_id: adAccountId,
      connection: adAccountId ? 'connected' : 'not_connected',
    };
  });
}

function disconnectedResponse(input: {
  locations: AuthorizedLocation[];
  location: AuthorizedLocation | null;
  map: Record<string, string>;
  from: string;
  to: string;
  /** Requested dates; defaults to the coverage window. */
  window?: { from: string; to: string } | null;
  level: EntityLevel;
  configError: string | null;
  usedUtcFallback: boolean;
  now: Date;
}): MarketingMetaResponse {
  const zone = input.location?.timezone ?? null;
  const lastComplete = zone ? yesterdayInTimeZone(zone, input.now) : null;
  const window = input.window ?? { from: input.from, to: input.to };
  return {
    mode: 'live',
    location_id: input.location?.id ?? null,
    locations: locationRows(input.locations, input.map),
    connection: 'not_connected',
    ad_account_id: null,
    ad_account_label: 'Not connected',
    window: { from: window.from, to: window.to },
    last_complete_date: lastComplete,
    window_includes_open_day: windowIncludesOpenDay(window.to, lastComplete),
    fetched_at: input.now.toISOString(),
    incomplete: false,
    currency: null,
    timezone: zone,
    timezone_note: input.configError
      ? 'Ad account mapping is not configured correctly.'
      : zone
        ? 'Location timezone. This location is not connected to an ad account.'
        : input.usedUtcFallback
          ? 'Date presets used UTC because no account timezone is available.'
          : null,
    attribution: [...ATTRIBUTION_WINDOWS],
    attribution_label: ATTRIBUTION_LABEL,
    graph_version: graphApiVersion(),
    coverage: { from: input.from, to: input.to },
    campaign_daily: [],
    reach_window: null,
    summary: null,
    daily: [],
    entities: [],
    entity_level: input.level,
    config_error: input.configError,
    shared_account: false,
    note: null,
  };
}

function connectedResponse(input: {
  locations: AuthorizedLocation[];
  location: AuthorizedLocation;
  accountId: string;
  map: Record<string, string>;
  /** Dates the returned daily rows cover. */
  from: string;
  to: string;
  /** Requested dates that `summary` describes; defaults to the coverage. */
  window?: { from: string; to: string } | null;
  /** Account reach for the stored history it was fetched for (campaign level only). */
  reachWindow: MarketingMetaResponse['reach_window'];
  level: EntityLevel;
  profile: { timezone: string | null; currency: string | null; name: string | null };
  summary: MarketingMetaResponse['summary'];
  daily: MarketingMetaResponse['daily'];
  campaignDaily: MarketingMetaResponse['campaign_daily'];
  entities: MarketingMetaResponse['entities'];
  currency: string | null;
  incomplete: boolean;
  fetchedAt: string;
  usedUtcFallback: boolean;
  now: Date;
}): MarketingMetaResponse {
  const shared = accountIsShared(input.accountId, input.map);
  const lastComplete = input.profile.timezone ? yesterdayInTimeZone(input.profile.timezone, input.now) : null;
  const window = input.window ?? { from: input.from, to: input.to };
  return {
    mode: 'live',
    location_id: input.location.id,
    locations: locationRows(input.locations, input.map),
    connection: 'connected',
    ad_account_id: input.accountId,
    ad_account_label: input.accountId,
    window: { from: window.from, to: window.to },
    last_complete_date: lastComplete,
    window_includes_open_day: windowIncludesOpenDay(window.to, lastComplete),
    fetched_at: input.fetchedAt,
    incomplete: input.incomplete,
    currency: input.currency,
    timezone: input.profile.timezone,
    timezone_note: input.profile.timezone
      ? null
      : input.usedUtcFallback
        ? 'Date presets used UTC because the ad account timezone was unavailable.'
        : 'Ad account timezone was unavailable. Daily totals were not rebucketed.',
    attribution: [...ATTRIBUTION_WINDOWS],
    attribution_label: ATTRIBUTION_LABEL,
    graph_version: graphApiVersion(),
    coverage: { from: input.from, to: input.to },
    campaign_daily: input.campaignDaily,
    reach_window: input.level === 'campaign' ? input.reachWindow : null,
    summary: input.summary,
    daily: input.daily,
    entities: input.entities,
    entity_level: input.level,
    config_error: null,
    shared_account: shared,
    note: shared
      ? 'This ad account is mapped to more than one location. Figures are the full account and are not split.'
      : null,
  };
}

export const GET = ownerRoute(onGET);
