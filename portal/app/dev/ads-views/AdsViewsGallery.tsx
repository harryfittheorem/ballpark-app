'use client';

import { Suspense, useRef } from 'react';
import { MarketingContent } from '@/app/owner/marketing/MarketingContent';
import type { MarketingAdsResponse, MarketingAudienceResponse, MarketingMetaResponse } from '@/lib/marketing/types';

export interface AdsViewPack {
  report: MarketingMetaResponse;
  ads: MarketingAdsResponse;
  aggregate: MarketingAdsResponse;
  audience: MarketingAudienceResponse;
  children: Record<string, MarketingMetaResponse>;
  previewSrc: string;
}

function installMock(pack: AdsViewPack) {
  const win = window as Window & { __adsViewMock?: boolean };
  if (win.__adsViewMock) return;
  win.__adsViewMock = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes('/api/owner/marketing/meta')) return original(input, init);
    const parsed = new URL(url, window.location.origin);
    let body: unknown = pack.report;
    if (parsed.pathname.endsWith('/audience')) body = pack.audience;
    else if (parsed.pathname.endsWith('/preview')) body = { src: pack.previewSrc, note: 'Sample data, not provider-verified' };
    else if (parsed.pathname.endsWith('/ads')) body = parsed.searchParams.get('aggregate') === '1' ? pack.aggregate : pack.ads;
    else {
      const level = parsed.searchParams.get('level');
      const parent = parsed.searchParams.get('parent');
      if (level && parent && pack.children[`${level}:${parent}`]) body = pack.children[`${level}:${parent}`];
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

export function AdsViewsGallery({ pack }: { pack: AdsViewPack }) {
  const installed = useRef(false);
  if (typeof window !== 'undefined' && !installed.current) {
    installMock(pack);
    installed.current = true;
  }
  return (
    <Suspense fallback={null}>
      <MarketingContent preview />
    </Suspense>
  );
}
