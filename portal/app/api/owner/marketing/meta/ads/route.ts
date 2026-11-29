import { NextResponse } from 'next/server';
import { accountForLocation, parseAdAccountMap, reportingMode } from '@/lib/marketing/accounts';
import { coverageWindow, parseIsoDate } from '@/lib/marketing/metrics';
import { MarketingAuthError, requireMarketingOwner, selectAuthorizedLocation } from '@/lib/marketing/meta/access';
import { fetchAdCreatives, fetchAdImages, hashesForAds, presentCreative } from '@/lib/marketing/meta/creatives';
import { FIXTURE_TIMEZONE, fixtureAdsResponse } from '@/lib/marketing/meta/fixtures';
import { MetaGraphError } from '@/lib/marketing/meta/graphClient';
import { fetchAccountNode, fetchAdDaily, type AdDailyRow } from '@/lib/marketing/meta/insights';
import { readResponseCache, responseCacheKey, writeResponseCache } from '@/lib/marketing/meta/responseCache';
import type { AdCreativeSummary, MarketingAdsResponse } from '@/lib/marketing/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

interface CachedAds {
  daily: AdDailyRow[];
  creatives: AdCreativeSummary[];
  currency: string | null;
  incomplete: boolean;
  fetched_at: string;
}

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

function withPlaceholders(daily: AdDailyRow[], creatives: AdCreativeSummary[]): AdCreativeSummary[] {
  const byId = new Map(creatives.map((creative) => [creative.id, creative]));
  const ids: string[] = [];
  for (const row of daily) {
    if (!ids.includes(row.id)) ids.push(row.id);
  }
  return ids.map((id) => byId.get(id) ?? {
    id,
    name: daily.find((row) => row.id === id)?.name ?? 'Untitled',
    status: null,
    format: null,
    copy: null,
    image_url: null,
    instagram_url: null,
  });
}

async function loadAds(accountId: string, from: string, to: string, refresh: boolean): Promise<CachedAds> {
  const key = responseCacheKey(accountId, from, to, 'ads');
  if (!refresh) {
    const cached = readResponseCache<CachedAds>(key);
    if (cached) return cached;
  }
  const daily = await fetchAdDaily(accountId, from, to);
  const ids = [...new Set(daily.rows.map((row) => row.id))];
  const creatives = ids.length > 0
    ? await fetchAdCreatives(accountId, ids)
    : { ads: [], incomplete: false };
  const images = creatives.ads.length > 0
    ? await fetchAdImages(accountId, hashesForAds(creatives.ads))
    : {};
  const presented = creatives.ads
    .map((node) => presentCreative(node, images))
    .filter((item): item is AdCreativeSummary => item !== null);
  const stored: CachedAds = {
    daily: daily.rows,
    creatives: withPlaceholders(daily.rows, presented),
    currency: daily.currency,
    incomplete: daily.incomplete || creatives.incomplete,
    fetched_at: new Date().toISOString(),
  };
  writeResponseCache(key, stored);
  return stored;
}

function scrub(body: MarketingAdsResponse): MarketingAdsResponse {
  const secret = process.env.META_SYSTEM_USER_TOKEN?.trim() ?? '';
  const serialized = JSON.stringify(body);
  if (!serialized.includes('access_token') && !(secret && serialized.includes(secret))) return body;
  return {
    ...body,
    creatives: body.creatives.map((creative) => ({
      ...creative,
      copy: creative.copy && secret && creative.copy.includes(secret) ? null : creative.copy,
      image_url: null,
      instagram_url: null,
    })),
  };
}

export async function GET(request: Request) {
  try {
    const { locations } = await requireMarketingOwner();
    const url = new URL(request.url);
    const selected = selectAuthorizedLocation(locations, url.searchParams.get('location'));
    if ('error' in selected) return json({ error: selected.error }, 403);
    const location = selected.location;
    const preview = url.searchParams.get('preview') === '1';
    const mode = reportingMode(preview);
    const now = new Date();
    const refresh = url.searchParams.get('refresh') === '1';
    const customFrom = parseIsoDate(url.searchParams.get('from'));
    const customTo = parseIsoDate(url.searchParams.get('to'));
    const custom = customFrom && customTo && customFrom <= customTo ? { from: customFrom, to: customTo } : null;

    if (mode === 'sample') {
      const windowResult = coverageWindow(FIXTURE_TIMEZONE, now, custom ?? undefined);
      if ('error' in windowResult) return json({ error: windowResult.error }, 400);
      return json(fixtureAdsResponse({
        locations: locations.map((item) => ({
          id: item.id,
          name: item.name,
          ad_account_id: null,
          connection: 'sample',
        })),
        locationId: location?.id ?? null,
        from: windowResult.from,
        to: windowResult.to,
        now,
      }));
    }

    const parsedMap = parseAdAccountMap(process.env.META_AD_ACCOUNT_MAP);
    const accountId = location ? accountForLocation(location.id, parsedMap.map) : null;
    if (parsedMap.error || !location || !accountId) {
      const zone = location?.timezone ?? 'UTC';
      const windowResult = coverageWindow(zone, now, custom ?? undefined);
      if ('error' in windowResult) return json({ error: windowResult.error }, 400);
      return json({
        mode: 'live',
        location_id: location?.id ?? null,
        connection: 'not_connected',
        ad_account_id: null,
        currency: null,
        timezone: location?.timezone ?? null,
        coverage: windowResult,
        fetched_at: now.toISOString(),
        incomplete: false,
        creatives: [],
        daily: [],
        config_error: parsedMap.error,
        note: null,
      } satisfies MarketingAdsResponse);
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
    const loaded = await loadAds(accountId, windowResult.from, windowResult.to, refresh);
    return json(scrub({
      mode: 'live',
      location_id: location.id,
      connection: 'connected',
      ad_account_id: accountId,
      currency: loaded.currency ?? profile.currency,
      timezone: profile.timezone,
      coverage: { from: windowResult.from, to: windowResult.to },
      fetched_at: loaded.fetched_at,
      incomplete: loaded.incomplete,
      creatives: loaded.creatives,
      daily: loaded.daily,
      config_error: null,
      note: null,
    }));
  } catch (error) {
    if (error instanceof MarketingAuthError) return json({ error: error.message }, error.status);
    if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    return json({ error: 'Meta ads could not be loaded' }, 502);
  }
}
