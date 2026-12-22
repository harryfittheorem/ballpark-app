import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { accountForLocation, normalizeAdAccountId, reportingMode } from '@/lib/marketing/accounts';
import { MarketingAuthError } from '@/lib/marketing/meta/access';
import { requireMarketingReporting } from '@/lib/marketing/meta/reportingAccount';
import { MetaGraphError } from '@/lib/marketing/meta/graphClient';
import {
  fetchAdAccountId,
  fetchAdPreview,
  previewAdFormat,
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

async function onGET(request: Request) {
  try {
    const url = new URL(request.url);
    const scope = await requireMarketingReporting(url.searchParams.get('location'));
    const adFormat = previewAdFormat(url.searchParams.get('placement'));
    if (!adFormat) return json({ error: 'Preview placement is not supported' }, 400);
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

    if (scope.configError) return json({ error: 'Ad account mapping is not configured correctly.' }, 500);
    const visible = scope.location ? [scope.location] : scope.locations;
    const authorized = visible
      .map((location) => accountForLocation(location.id, scope.map))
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
    const key = responseCacheKey(accountKey, adId, adFormat, 'preview');
    const cached = readResponseCache<{ src: string }>(key);
    if (cached) return json(cached);

    const src = await fetchAdPreview(adId, { adFormat });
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

export const GET = ownerRoute(onGET);
