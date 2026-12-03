import { NextResponse } from 'next/server';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  accountForLocation,
  accountIsShared,
  listAuthorizedLocations,
  listNetworkLocations,
  listTenantLocations,
  reportingMode,
  type AuthorizedLocation,
} from '@/lib/marketing/accounts';
import { marketingRole } from '@/lib/marketing/access';
import { coverageWindow, parseIsoDate, windowIncludesOpenDay, yesterdayInTimeZone } from '@/lib/marketing/metrics';
import { FIXTURE_TIMEZONE, fixtureResponse } from '@/lib/marketing/meta/fixtures';
import { MetaGraphError, graphApiVersion } from '@/lib/marketing/meta/graphClient';
import { fetchAccountNode, fetchAccountSeries, fetchChildEntities } from '@/lib/marketing/meta/insights';
import { loadReportingAdAccountMap } from '@/lib/marketing/adAccountLinkStore';
import { readResponseCache, responseCacheKey, writeResponseCache } from '@/lib/marketing/meta/responseCache';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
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

async function loadProfile(accountId: string, refresh: boolean) {
  const key = responseCacheKey(accountId, '', '', 'profile');
  if (!refresh) {
    const cached = readResponseCache<Awaited<ReturnType<typeof fetchAccountNode>>>(key);
    if (cached) return cached;
  }
  const profile = await fetchAccountNode(accountId);
  writeResponseCache(key, profile);
  return profile;
}

async function loadSeries(accountId: string, from: string, to: string, refresh: boolean) {
  const key = responseCacheKey(accountId, from, to, 'series');
  if (!refresh) {
    const cached = readResponseCache<Awaited<ReturnType<typeof fetchAccountSeries>> & { fetched_at: string }>(key);
    if (cached) return cached;
  }
  const series = await fetchAccountSeries(accountId, from, to);
  const stored = { ...series, fetched_at: new Date().toISOString() };
  writeResponseCache(key, stored);
  return stored;
}

async function loadChildren(accountId: string, from: string, to: string, level: string, parent: string, refresh: boolean) {
  const key = responseCacheKey(accountId, from, to, `${level}|${parent}`);
  if (!refresh) {
    const cached = readResponseCache<Awaited<ReturnType<typeof fetchChildEntities>> & { fetched_at: string }>(key);
    if (cached) return cached;
  }
  const entities = await fetchChildEntities(accountId, from, to, level === 'ad' ? 'ad' : 'adset', parent);
  const stored = { ...entities, fetched_at: new Date().toISOString() };
  writeResponseCache(key, stored);
  return stored;
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  const { data: { session } } = await client.auth.getSession();
  if (!user || !session) return json({ error: 'Sign in required' }, 401);
  const role = marketingRole(readAppRole(session), user.app_metadata?.app_role);
  if (!role) return json({ error: 'Marketing access required' }, 403);
  const tenantId = readTenantId(session);
  if (role !== 'super_admin' && !tenantId) return json({ error: 'Marketing access required' }, 403);

  let locations: AuthorizedLocation[];
  try {
    if (role === 'owner') {
      locations = await listAuthorizedLocations(client, user.id, tenantId as string);
    } else if (role === 'admin') {
      locations = await listTenantLocations(createServiceClient(), tenantId as string);
    } else {
      locations = await listNetworkLocations(createServiceClient());
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Could not verify staff location grants' || message === 'Could not load authorized locations') {
      return json({ error: message }, 500);
    }
    return json({ error: 'Could not load authorized locations' }, 500);
  }

  const url = new URL(request.url);
  const requestedLocation = url.searchParams.get('location');
  if (requestedLocation && !locations.some((location) => location.id === requestedLocation)) {
    return json({ error: 'Location not authorized' }, 403);
  }
  const location = locations.find((item) => item.id === requestedLocation) ?? locations[0] ?? null;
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

  const parsedMap = await loadReportingAdAccountMap();
  const accountId = location ? accountForLocation(location.id, parsedMap.map) : null;
  if (parsedMap.error || !location || !accountId) {
    const zone = location?.timezone ?? 'UTC';
    const windowResult = coverageWindow(zone, now, custom ?? undefined);
    if ('error' in windowResult) return json({ error: windowResult.error }, 400);
    return json(disconnectedResponse({
      locations,
      location,
      map: parsedMap.map,
      from: windowResult.from,
      to: windowResult.to,
      level,
      configError: parsedMap.error,
      usedUtcFallback: !location?.timezone,
      now,
    }));
  }

  if (level !== 'campaign' && !/^\d+$/.test(parent ?? '')) {
    return json({ error: 'Parent id is not a Meta object id' }, 400);
  }

  let profile: { timezone: string | null; currency: string | null; name: string | null };
  try {
    profile = await loadProfile(accountId, refresh);
  } catch (error) {
    if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    profile = { timezone: null, currency: null, name: null };
  }

  const windowResult = coverageWindow(profile.timezone ?? 'UTC', now, custom ?? undefined);
  if ('error' in windowResult) return json({ error: windowResult.error }, 400);
  const childFrom = custom?.from ?? windowResult.from;
  const childTo = custom?.to ?? windowResult.to;

  try {
    if (level === 'campaign') {
      const loaded = await loadSeries(accountId, windowResult.from, windowResult.to, refresh);
      return json(connectedResponse({
        locations,
        location,
        accountId,
        map: parsedMap.map,
        from: windowResult.from,
        to: windowResult.to,
        level,
        profile,
        summary: null,
        daily: loaded.daily,
        campaignDaily: loaded.campaignDaily,
        reach: loaded.reach,
        entities: [],
        currency: loaded.currency ?? profile.currency,
        incomplete: loaded.incomplete,
        fetchedAt: loaded.fetched_at,
        usedUtcFallback: !profile.timezone,
        now,
      }));
    }
    const loaded = await loadChildren(accountId, childFrom, childTo, level, parent ?? '', refresh);
    return json(connectedResponse({
      locations,
      location,
      accountId,
      map: parsedMap.map,
      from: childFrom,
      to: childTo,
      level,
      profile,
      summary: null,
      daily: [],
      campaignDaily: [],
      reach: null,
      entities: loaded.entities,
      currency: loaded.currency ?? profile.currency,
      incomplete: loaded.incomplete,
      fetchedAt: loaded.fetched_at,
      usedUtcFallback: !profile.timezone,
      now,
    }));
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
  level: EntityLevel;
  configError: string | null;
  usedUtcFallback: boolean;
  now: Date;
}): MarketingMetaResponse {
  const zone = input.location?.timezone ?? null;
  const lastComplete = zone ? yesterdayInTimeZone(zone, input.now) : null;
  return {
    mode: 'live',
    location_id: input.location?.id ?? null,
    locations: locationRows(input.locations, input.map),
    connection: 'not_connected',
    ad_account_id: null,
    ad_account_label: 'Not connected',
    window: { from: input.from, to: input.to },
    last_complete_date: lastComplete,
    window_includes_open_day: windowIncludesOpenDay(input.to, lastComplete),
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
  from: string;
  to: string;
  level: EntityLevel;
  profile: { timezone: string | null; currency: string | null; name: string | null };
  summary: MarketingMetaResponse['summary'];
  daily: MarketingMetaResponse['daily'];
  campaignDaily: MarketingMetaResponse['campaign_daily'];
  reach: number | null;
  entities: MarketingMetaResponse['entities'];
  currency: string | null;
  incomplete: boolean;
  fetchedAt: string;
  usedUtcFallback: boolean;
  now: Date;
}): MarketingMetaResponse {
  const shared = accountIsShared(input.accountId, input.map);
  const lastComplete = input.profile.timezone ? yesterdayInTimeZone(input.profile.timezone, input.now) : null;
  return {
    mode: 'live',
    location_id: input.location.id,
    locations: locationRows(input.locations, input.map),
    connection: 'connected',
    ad_account_id: input.accountId,
    ad_account_label: input.accountId,
    window: { from: input.from, to: input.to },
    last_complete_date: lastComplete,
    window_includes_open_day: windowIncludesOpenDay(input.to, lastComplete),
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
    reach_window: input.level === 'campaign' ? { from: input.from, to: input.to, reach: input.reach } : null,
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
