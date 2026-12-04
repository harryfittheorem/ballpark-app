import { notFound } from 'next/navigation';
import { adDailyCoverage, resolveReportRange } from '@/lib/marketing/metrics';
import { FIXTURE_TIMEZONE, fixtureAdsResponse, fixtureAudienceResponse, fixtureResponse } from '@/lib/marketing/meta/fixtures';
import { samplePreviewSrc } from '@/lib/marketing/meta/preview';
import type { MarketingLocation, MarketingMetaResponse } from '@/lib/marketing/types';
import { AdsViewsGallery } from './AdsViewsGallery';

export const dynamic = 'force-dynamic';

const LOCATIONS: MarketingLocation[] = [{
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Frisco Academy',
  ad_account_id: null,
  connection: 'sample',
}];

const ADSET_PARENTS = ['23851000000000001', '23851000000000002'];
const AD_PARENTS = ['23852000000000001', '23852000000000002', '23852000000000003'];

/** Sample-only gallery for the ads views. Production never renders it. */
export default function AdsViewsPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  const now = new Date();
  const coverage = adDailyCoverage(FIXTURE_TIMEZONE, now);
  const range = resolveReportRange('last_7', FIXTURE_TIMEZONE, now);
  if ('error' in coverage || 'error' in range) notFound();
  const report = fixtureResponse({
    locations: LOCATIONS,
    locationId: LOCATIONS[0].id,
    from: coverage.from,
    to: coverage.to,
    level: 'campaign',
    parent: null,
    now,
  });
  const children: Record<string, MarketingMetaResponse> = {};
  for (const parent of ADSET_PARENTS) {
    children[`adset:${parent}`] = fixtureResponse({
      locations: LOCATIONS,
      locationId: LOCATIONS[0].id,
      from: range.from,
      to: range.to,
      level: 'adset',
      parent,
      now,
    });
  }
  for (const parent of AD_PARENTS) {
    children[`ad:${parent}`] = fixtureResponse({
      locations: LOCATIONS,
      locationId: LOCATIONS[0].id,
      from: range.from,
      to: range.to,
      level: 'ad',
      parent,
      now,
    });
  }
  return (
    <AdsViewsGallery
      pack={{
        report,
        ads: fixtureAdsResponse({
          locations: LOCATIONS,
          locationId: LOCATIONS[0].id,
          from: coverage.from,
          to: coverage.to,
          now,
        }),
        aggregate: fixtureAdsResponse({
          locations: LOCATIONS,
          locationId: LOCATIONS[0].id,
          from: range.from,
          to: range.to,
          aggregate: true,
          now,
        }),
        audience: fixtureAudienceResponse({
          locationId: LOCATIONS[0].id,
          from: range.from,
          to: range.to,
          now,
        }),
        children,
        previewSrc: samplePreviewSrc(),
      }}
    />
  );
}
