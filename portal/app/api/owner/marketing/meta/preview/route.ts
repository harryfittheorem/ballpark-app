import { NextResponse } from 'next/server';
import { accountForLocation, normalizeAdAccountId, parseAdAccountMap, reportingMode } from '@/lib/marketing/accounts';
import { MarketingAuthError, requireMarketingOwner, selectAuthorizedLocation } from '@/lib/marketing/meta/access';
import { MetaGraphError } from '@/lib/marketing/meta/graphClient';
import {
  fetchAdAccountId,
  fetchAdPreview,
  resolvePreviewAccess,
  samplePreviewSrc,
} from '@/lib/marketing/meta/preview';
import { PREVIEW_CACHE_TTL_MS, readResponseCache, responseCacheKey, writeResponseCache } from '@/lib/marketing/meta/responseCache';
import { SAMPLE_LABEL } from '@/lib/marketing/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  try {
    const { locations } = await requireMarketingOwner();
    const url = new URL(request.url);
    const selected = selectAuthorizedLocation(locations, url.searchParams.get('location'));
    if ('error' in selected) return json({ error: selected.error }, 403);
    const adId = (url.searchParams.get('ad') ?? '').trim();
    const mode = reportingMode(url.searchParams.get('preview') === '1');

    if (mode === 'sample') {
      const access = resolvePreviewAccess({
        mode,
        adId,
        adAccountId: null,
        authorizedAccountIds: [],
      });
      if (!access.ok) return json({ error: access.error }, access.status);
      return json({ src: samplePreviewSrc(), note: SAMPLE_LABEL });
    }

    const parsedMap = parseAdAccountMap(process.env.META_AD_ACCOUNT_MAP);
    if (parsedMap.error) return json({ error: 'Ad account mapping is not configured correctly.' }, 500);
    const scope = selected.location ? [selected.location] : locations;
    const authorized = scope
      .map((location) => accountForLocation(location.id, parsedMap.map))
      .filter((accountId): accountId is string => Boolean(accountId));

    if (!/^\d+$/.test(adId)) return json({ error: 'Ad id is not a Meta object id' }, 400);

    let adAccountId: string | null = null;
    try {
      adAccountId = await fetchAdAccountId(adId);
    } catch (error) {
      if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
      return json({ error: 'Meta ad could not be read' }, 502);
    }

    const access = resolvePreviewAccess({
      mode: 'live',
      adId,
      adAccountId,
      authorizedAccountIds: authorized,
    });
    if (!access.ok) return json({ error: access.error }, access.status);

    const accountKey = normalizeAdAccountId(adAccountId ?? '') ?? 'account';
    const key = responseCacheKey(accountKey, adId, '', 'preview');
    const cached = readResponseCache<{ src: string }>(key);
    if (cached) return json(cached);

    const src = await fetchAdPreview(adId);
    if (!src) return json({ src: null });
    const payload = { src };
    writeResponseCache(key, payload, Date.now(), PREVIEW_CACHE_TTL_MS);
    return json(payload);
  } catch (error) {
    if (error instanceof MarketingAuthError) return json({ error: error.message }, error.status);
    if (error instanceof MetaGraphError) return json({ error: error.message }, 502);
    return json({ error: 'Meta ad preview could not be loaded' }, 502);
  }
}
