import { fixtureAdsResponse, fixtureResponse } from './lib/meta/fixtures';
import { addIsoDays, yesterdayInTimeZone } from './lib/metrics';
import type { EntityLevel, MarketingLocation } from './lib/types';

// Only the extracted components import this adapter. No global fetch interception,
// portal API requests, account identifiers, credentials or provider calls.
const locations: MarketingLocation[] = [{
  id: 'canvas-frisco', name: 'Infinite Hitting · Frisco',
  connection: 'sample', ad_account_id: null,
}];
export async function previewFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (init?.method && init.method !== 'GET') throw new Error('This canvas preview is read-only.');
  const url = new URL(String(input), 'https://canvas.example.test');
  if (url.pathname === '/api/owner/marketing/meta/preview') {
    return Response.json({ src: `data:text/html,${encodeURIComponent('<html><body style="background:#1c1b1a;color:#faf6e8;font:16px sans-serif;padding:24px">Sample creative preview — no Meta account connected.</body></html>')}` });
  }
  if (!['/api/owner/marketing/meta', '/api/owner/marketing/meta/ads'].includes(url.pathname)) {
    throw new Error('No live requests are allowed from this navigation preview.');
  }
  const now = new Date();
  const to = url.searchParams.get('to') ?? yesterdayInTimeZone('America/Chicago', now);
  if (!to) throw new Error('The sample reporting date could not be determined.');
  const from = url.searchParams.get('from') ?? addIsoDays(to, -89);
  const requestedLevel = url.searchParams.get('level');
  const level: EntityLevel = requestedLevel === 'ad' || requestedLevel === 'adset' ? requestedLevel : 'campaign';
  const inputData = { locations, locationId: 'canvas-frisco', from, to, now };
  return Response.json(url.pathname.endsWith('/ads')
    ? fixtureAdsResponse({ ...inputData, aggregate: url.searchParams.get('aggregate') === '1' })
    : fixtureResponse({ ...inputData, level, parent: url.searchParams.get('parent') }));
}
