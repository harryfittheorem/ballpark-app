import 'server-only';

/**
 * Ad preview iframes. The src is read from /{ad_id}/previews and kept in the
 * process cache only. Page video nodes and posts are not requested.
 */
import { normalizeAdAccountId } from '../accounts';
import { MetaGraphError, buildGraphUrl, metaGraphFetch, type GraphClientOptions } from './graphClient';
import { fixtureAdAllowed } from './fixtures';

export function previewAllowed(adAccountId: string | null | undefined, authorizedAccountIds: readonly string[]): boolean {
  if (!adAccountId) return false;
  const actual = normalizeAdAccountId(adAccountId);
  if (!actual) return false;
  return authorizedAccountIds.some((accountId) => normalizeAdAccountId(accountId) === actual);
}

export function resolvePreviewAccess(input: {
  mode: 'sample' | 'live';
  adId: string;
  adAccountId: string | null;
  authorizedAccountIds: readonly string[];
}): { ok: true } | { ok: false; status: 400 | 403; error: string } {
  if (!/^\d+$/.test(input.adId)) {
    return { ok: false, status: 400, error: 'Ad id is not a Meta object id' };
  }
  if (input.mode === 'sample') {
    return fixtureAdAllowed(input.adId)
      ? { ok: true }
      : { ok: false, status: 403, error: 'Ad is not in an authorized account' };
  }
  if (!previewAllowed(input.adAccountId, input.authorizedAccountIds)) {
    return { ok: false, status: 403, error: 'Ad is not in an authorized account' };
  }
  return { ok: true };
}

/** Pull the iframe src out of a previews `body`. Drops any access token. */
export function safePreviewSrc(html: string, secret?: string): string | null {
  const match = html.match(/\ssrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  const raw = (match?.[1] ?? match?.[2] ?? '').replace(/&amp;/g, '&').trim();
  if (!raw) return null;
  if (raw.startsWith('data:text/html,')) {
    if (/access_token/i.test(raw)) return null;
    if (secret && secret.length > 0 && raw.includes(secret)) return null;
    return raw;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  url.searchParams.delete('access_token');
  const src = url.toString();
  if (/access_token/i.test(src)) return null;
  if (secret && secret.length > 0 && src.includes(secret)) return null;
  return src;
}

export function samplePreviewSrc(): string {
  const html = '<!doctype html><title>Sample preview</title><body style="margin:0;background:#1C1B1A;color:#FAF6E8;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh">Sample data, not provider-verified</body>';
  return `data:text/html,${encodeURIComponent(html)}`;
}

export async function fetchAdAccountId(adId: string, options?: GraphClientOptions): Promise<string | null> {
  const url = buildGraphUrl(adId, { fields: 'account_id' });
  const response = await metaGraphFetch(url, { method: 'GET' }, { ...options, call: 'preview' });
  const body = await response.json() as { account_id?: string; error?: { code?: number } };
  if (body.error) {
    throw new MetaGraphError('Meta ad could not be read', {
      code: typeof body.error.code === 'number' ? body.error.code : null,
    });
  }
  return typeof body.account_id === 'string' ? body.account_id : null;
}

export const PREVIEW_PLACEMENTS = {
  feed: 'MOBILE_FEED_STANDARD',
  instagram_feed: 'INSTAGRAM_STANDARD',
  reels: 'INSTAGRAM_REELS',
  stories: 'INSTAGRAM_STORY',
} as const;

export type PreviewPlacement = keyof typeof PREVIEW_PLACEMENTS;

/** Null when the placement name is not one of the four supported previews. */
export function previewAdFormat(placement: string | null | undefined): string | null {
  if (!placement) return PREVIEW_PLACEMENTS.feed;
  if (Object.prototype.hasOwnProperty.call(PREVIEW_PLACEMENTS, placement)) {
    return PREVIEW_PLACEMENTS[placement as PreviewPlacement];
  }
  return null;
}

/**
 * Iframe preview from /{ad_id}/previews. Video files are not requested:
 * this never calls /{video_id}.
 */
export async function fetchAdPreview(
  adId: string,
  options?: GraphClientOptions & { adFormat?: string },
): Promise<string | null> {
  if (!/^\d+$/.test(adId)) throw new MetaGraphError('Ad id is not a Meta object id');
  const adFormat = options?.adFormat && options.adFormat.trim() ? options.adFormat : PREVIEW_PLACEMENTS.feed;
  const url = buildGraphUrl(`${adId}/previews`, { ad_format: adFormat });
  const response = await metaGraphFetch(url, { method: 'GET' }, { ...options, call: 'preview' });
  const body = await response.json() as { data?: Array<{ body?: string }>; error?: { code?: number } };
  if (body.error) {
    throw new MetaGraphError('Meta ad preview could not be read', {
      code: typeof body.error.code === 'number' ? body.error.code : null,
    });
  }
  const html = body.data?.[0]?.body ?? '';
  return safePreviewSrc(html, process.env.META_SYSTEM_USER_TOKEN?.trim());
}
