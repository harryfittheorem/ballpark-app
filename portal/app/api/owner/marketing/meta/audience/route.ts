import { NextResponse } from 'next/server';
import { reportingMode } from '@/lib/marketing/accounts';
import { coverageWindow, parseIsoDate } from '@/lib/marketing/metrics';
import { MarketingAuthError } from '@/lib/marketing/meta/access';
import { FIXTURE_TIMEZONE, fixtureAudienceResponse } from '@/lib/marketing/meta/fixtures';
import { MetaGraphError } from '@/lib/marketing/meta/graphClient';
import { fetchAccountNode, fetchAudienceBreakdowns } from '@/lib/marketing/meta/insights';
import { requireMarketingReporting } from '@/lib/marketing/meta/reportingAccount';
import { readResponseCache, responseCacheKey, writeResponseCache } from '@/lib/marketing/meta/responseCache';
import type { MarketingAudienceResponse } from '@/lib/marketing/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const scope = await requireMarketingReporting(url.searchParams.get('location'));
    const preview = url.searchParams.get('preview') === '1';
    const mode = reportingMode(preview);
    const now = new Date();
    const refresh = url.searchParams.get('refresh') === '1';
    const customFrom = parseIsoDate(url.searchParams.get('from'));
    const customTo = parseIsoDate(url.searchParams.get('to'));
    const custom = customFrom && customTo && customFrom <= customTo ? { from: customFrom, to: customTo } : null;

    if (mode === 'sample') {
      const windowResult = custom ?? coverageWindow(FIXTURE_TIMEZONE, now);
      if ('error' in windowResult) return json({ error: windowResult.error }, 400);
      return json(fixtureAudienceResponse({
        locationId: scope.location?.id ?? null,
        from: windowResult.from,
        to: windowResult.to,
        now,
      }));
    }

    const { location, accountId } = scope;
    if (scope.configError || !location || !accountId) {
      const zone = location?.timezone ?? 'UTC';
      const windowResult = coverageWindow(zone, now, custom ?? undefined);
      if ('error' in windowResult) return json({ error: windowResult.error }, 400);
      return json({
        mode: 'live',
        location_id: location?.id ?? null,
        connection: 'not_connected',
        currency: null,
        timezone: location?.timezone ?? null,
        coverage: windowResult,
        fetched_at: now.toISOString(),
        incomplete: false,
        groups: [],
        config_error: scope.configError,
        note: null,
      } satisfies MarketingAudienceResponse);
    }

    let timezone = location.timezone;
    let currency: string | null = null;
    try {
      const profile = await fetchAccountNode(accountId);
      timezone = profile.timezone ?? timezone;
      currency = profile.currency;
    } catch (error) {
      if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    }

    const windowResult = coverageWindow(timezone ?? 'UTC', now, custom ?? undefined);
    if ('error' in windowResult) return json({ error: windowResult.error }, 400);
    const from = custom?.from ?? windowResult.from;
    const to = custom?.to ?? windowResult.to;
    const key = responseCacheKey(accountId, from, to, 'audience');
    if (!refresh) {
      const cached = readResponseCache<MarketingAudienceResponse>(key);
      if (cached) return json(cached);
    }
    const loaded = await fetchAudienceBreakdowns(accountId, from, to);
    const body: MarketingAudienceResponse = {
      mode: 'live',
      location_id: location.id,
      connection: 'connected',
      currency: loaded.currency ?? currency,
      timezone,
      coverage: { from, to },
      fetched_at: now.toISOString(),
      incomplete: loaded.incomplete,
      groups: loaded.groups,
      config_error: null,
      note: null,
    };
    writeResponseCache(key, body);
    return json(body);
  } catch (error) {
    if (error instanceof MarketingAuthError) return json({ error: error.message }, error.status);
    if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    return json({ error: 'Meta audience could not be loaded' }, 502);
  }
}
