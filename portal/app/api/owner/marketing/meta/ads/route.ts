import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { reportingMode } from '@/lib/marketing/accounts';
import { AD_RANGE_NOTE, adDailyCoverage, parseIsoDate } from '@/lib/marketing/metrics';
import { MarketingAuthError } from '@/lib/marketing/meta/access';
import { requireMarketingReporting } from '@/lib/marketing/meta/reportingAccount';
import { FIXTURE_TIMEZONE, fixtureAdsResponse } from '@/lib/marketing/meta/fixtures';
import { MetaGraphError } from '@/lib/marketing/meta/graphClient';
import type { AdDailyRow } from '@/lib/marketing/meta/insights';
import { loadSavedAdHierarchy, loadSavedCreatives, loadSavedReport } from '@/lib/marketing/meta/savedReports';
import { hasAdHierarchy } from '@/lib/marketing/meta/hierarchy';
import type { AdCreativeSummary, MarketingAdsResponse } from '@/lib/marketing/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

interface CachedAds {
  hierarchy_version?: number;
  rows: AdDailyRow[];
  currency: string | null;
  incomplete: boolean;
}

function scrub(body: MarketingAdsResponse): MarketingAdsResponse {
  const secret = process.env.META_SYSTEM_USER_TOKEN?.trim() ?? '';
  function clean(value: unknown): unknown {
    if (typeof value === 'string') return /access_token|appsecret_proof|client_secret/i.test(value)
      || secret && value.includes(secret) ? null : value;
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/access_token|appsecret_proof|client_secret/i.test(key))
      .map(([key, entry]) => [key, clean(entry)]));
    return value;
  }
  return clean(body) as MarketingAdsResponse;
}

async function onGET(request: Request) {
  try {
    const url = new URL(request.url);
    const scope = await requireMarketingReporting(url.searchParams.get('location'));
    const { locations, location } = scope;
    const preview = url.searchParams.get('preview') === '1';
    const mode = reportingMode(preview);
    const now = new Date();
    const refresh = url.searchParams.get('refresh') === '1';
    const customFrom = parseIsoDate(url.searchParams.get('from'));
    const customTo = parseIsoDate(url.searchParams.get('to'));
    const custom = customFrom && customTo && customFrom <= customTo ? { from: customFrom, to: customTo } : null;

    const sampleLocations = locations.map((item) => ({
      id: item.id,
      name: item.name,
      ad_account_id: null,
      connection: 'sample' as const,
    }));
    if (mode === 'sample') {
      const aggregate = url.searchParams.get('aggregate') === '1';
      const windowResult = aggregate && custom
        ? custom
        : adDailyCoverage(FIXTURE_TIMEZONE, now);
      if ('error' in windowResult) return json({ error: windowResult.error }, 400);
      if (aggregate && !custom) return json({ error: 'A date range is required' }, 400);
      return json(fixtureAdsResponse({
        locations: sampleLocations,
        locationId: location?.id ?? null,
        from: windowResult.from,
        to: windowResult.to,
        now,
        aggregate,
      }));
    }

    const accountId = scope.accountId;
    if (scope.configError || !location || !accountId) {
      const zone = location?.timezone ?? 'UTC';
      const windowResult = adDailyCoverage(zone, now);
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
        aggregate: null,
        range_note: null,
        frequencies: null,
        config_error: scope.configError,
        note: null,
      } satisfies MarketingAdsResponse);
    }

    let profile: { timezone: string | null; currency: string | null; name: string | null };
    try {
      const saved = await loadSavedReport<typeof profile>(accountId, 'profile');
      profile = saved.value ?? { timezone: null, currency: null, name: null };
      if (!saved.value) return json({
        mode: 'live', location_id: location.id, connection: 'connected', ad_account_id: accountId,
        currency: null, timezone: location.timezone, coverage: custom ?? { from: '', to: '' }, fetched_at: '', incomplete: true,
        creatives: [], daily: [], aggregate: null, range_note: null, frequencies: null,
        config_error: null, note: null, sync: saved.sync,
      } satisfies MarketingAdsResponse);
    } catch (error) {
      if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
      throw error;
    }

    const aggregate = url.searchParams.get('aggregate') === '1';
    if (aggregate && !custom) return json({ error: 'A date range is required' }, 400);
    const windowResult = aggregate && custom
      ? custom
      : adDailyCoverage(profile.timezone ?? 'UTC', now);
    if ('error' in windowResult) return json({ error: windowResult.error }, 400);
    // Warm the hierarchy as the report loads, before a campaign is clicked.
    // Older filters expand this same account-wide daily snapshot once.
    const hierarchyWindow = adDailyCoverage(profile.timezone ?? 'UTC', now);
    if ('error' in hierarchyWindow) return json({ error: hierarchyWindow.error }, 400);
    const savedPromise = loadSavedReport<CachedAds>(accountId, aggregate ? 'ads-range' : 'ads-daily', { ...windowResult, refresh });
    const hierarchyInput = {
      from: windowResult.from < hierarchyWindow.from ? windowResult.from : hierarchyWindow.from,
      to: windowResult.to > hierarchyWindow.to ? windowResult.to : hierarchyWindow.to,
      refresh,
    };
    const [saved, hierarchy] = await Promise.all([
      savedPromise,
      aggregate ? loadSavedAdHierarchy(accountId, hierarchyInput)
        : savedPromise.then((initial) => loadSavedAdHierarchy(accountId, hierarchyInput, initial)),
    ]);
    const loaded = saved.value ?? { rows: [], creatives: [], currency: null, incomplete: true };
    const dataSync = !aggregate && !hasAdHierarchy(saved.value) ? hierarchy.sync : saved.sync;
    const creativeSnapshot = saved.value
      ? await loadSavedCreatives(accountId)
      : null;
    return json(scrub({
      creative_sync: creativeSnapshot?.sync,
      hierarchy_version: !aggregate && hasAdHierarchy(saved.value) ? saved.value.hierarchy_version : undefined,
      mode: 'live',
      location_id: location.id,
      connection: 'connected',
      ad_account_id: accountId,
      currency: loaded.currency ?? profile.currency,
      timezone: profile.timezone,
      coverage: saved.coverage ?? windowResult,
      fetched_at: saved.sync.last_success_at ?? '',
      incomplete: loaded.incomplete,
      creatives: creativeSnapshot?.value ?? [],
      daily: aggregate ? [] : loaded.rows,
      aggregate: aggregate ? loaded.rows : null,
      range_note: aggregate ? AD_RANGE_NOTE : null,
      frequencies: aggregate
        ? Object.fromEntries(loaded.rows.map((row) => [row.id, row.frequency ?? null]))
        : null,
      config_error: null,
      note: null,
      sync: creativeSnapshot && dataSync.state === 'ready' && creativeSnapshot.sync.state !== 'ready'
        ? { ...dataSync, state: creativeSnapshot.sync.state === 'error' ? 'error' : 'refreshing',
          message: creativeSnapshot.sync.state === 'error' ? 'Saved ad details could not be refreshed. Performance results are still available.' : 'Ad creative details are importing separately.' }
        : dataSync,
    }));
  } catch (error) {
    if (error instanceof MarketingAuthError) return json({ error: error.message }, error.status);
    if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    return json({ error: 'Meta ads could not be loaded' }, 502);
  }
}

export const GET = ownerRoute(onGET);
