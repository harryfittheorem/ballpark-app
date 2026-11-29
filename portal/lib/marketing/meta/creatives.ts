import 'server-only';

/**
 * Read-only ad creative lookup. ads_read can read creative fields, adimages,
 * and previews. It cannot read page-owned video nodes or posts, so this file
 * never calls /{video_id} or /{post_id}.
 * Image CDN URLs are returned to the owner for the current response only.
 * They are not logged and not written to the database.
 */
import type { AdCreativeSummary, AdFormat } from '../types';
import { normalizeAdAccountId } from '../accounts';
import {
  MetaGraphError,
  buildGraphUrl,
  graphGetAll,
  metaGraphFetch,
  type GraphClientOptions,
} from './graphClient';

export const CREATIVE_BATCH_SIZE = 50;

const AD_FIELDS = [
  'id',
  'name',
  'effective_status',
  'account_id',
  'creative{thumbnail_url,image_url,image_hash,video_id,object_story_spec,asset_feed_spec,effective_instagram_media_id,instagram_permalink_url}',
].join(',');

export interface StoryAttachment {
  picture?: string;
  image_hash?: string;
  name?: string;
  link?: string;
}

export interface LinkData {
  message?: string;
  picture?: string;
  image_hash?: string;
  link?: string;
  child_attachments?: StoryAttachment[];
}

export interface VideoData {
  message?: string;
  image_url?: string;
  image_hash?: string;
  video_id?: string;
}

export interface AssetImage {
  hash?: string;
  url?: string;
  image_url?: string;
}

export interface AssetVideo {
  video_id?: string;
  thumbnail_url?: string;
  thumbnail_hash?: string;
}

export interface AssetFeedSpec {
  images?: AssetImage[];
  videos?: AssetVideo[];
  bodies?: Array<{ text?: string }>;
  ad_formats?: string[];
}

export interface ObjectStorySpec {
  link_data?: LinkData;
  video_data?: VideoData;
}

/** Fields ads_read can return on the creative. */
export interface AdCreativeFields {
  id?: string;
  thumbnail_url?: string;
  image_url?: string;
  image_hash?: string;
  video_id?: string;
  object_story_spec?: ObjectStorySpec | string;
  asset_feed_spec?: AssetFeedSpec | string;
  effective_instagram_media_id?: string;
  instagram_permalink_url?: string;
}

export interface RawAdNode {
  id?: string;
  name?: string;
  effective_status?: string;
  account_id?: string;
  creative?: AdCreativeFields;
  error?: { message?: string; code?: number };
}

interface IdsBody {
  error?: { message?: string; code?: number };
  [id: string]: RawAdNode | IdsBody['error'] | undefined;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asRecord<T>(value: T | string | null | undefined): T | null {
  if (!value) return null;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as T;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return value;
}

/** https image URLs, or a fixture data-image. Drops anything carrying a token. */
export function safeMediaUrl(value: string | null | undefined): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (/access_token/i.test(raw)) return null;
  const secret = process.env.META_SYSTEM_USER_TOKEN?.trim();
  if (secret && raw.includes(secret)) return null;
  if (raw.startsWith('data:image/')) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    url.searchParams.delete('access_token');
    return url.toString();
  } catch {
    return null;
  }
}

export function safeInstagramUrl(value: string | null | undefined): string | null {
  const raw = text(value);
  if (!raw || /access_token/i.test(raw)) return null;
  const secret = process.env.META_SYSTEM_USER_TOKEN?.trim();
  if (secret && raw.includes(secret)) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') return null;
    if (host !== 'instagram.com' && host !== 'www.instagram.com') return null;
    url.searchParams.delete('access_token');
    return url.toString();
  } catch {
    return null;
  }
}

function story(creative: AdCreativeFields | null | undefined): ObjectStorySpec | null {
  return asRecord<ObjectStorySpec>(creative?.object_story_spec);
}

function feed(creative: AdCreativeFields | null | undefined): AssetFeedSpec | null {
  return asRecord<AssetFeedSpec>(creative?.asset_feed_spec);
}

/** Hashes worth a full-size adimages lookup, in display priority. */
export function collectImageHashes(creative: AdCreativeFields | null | undefined): string[] {
  if (!creative) return [];
  const link = story(creative)?.link_data;
  const video = story(creative)?.video_data;
  const candidates = [
    creative.image_hash,
    link?.image_hash,
    video?.image_hash,
    link?.child_attachments?.[0]?.image_hash,
    feed(creative)?.images?.[0]?.hash,
  ];
  const hashes: string[] = [];
  for (const candidate of candidates) {
    const hash = text(candidate);
    if (hash && !hashes.includes(hash)) hashes.push(hash);
  }
  return hashes;
}

function assetImageUrl(image: AssetImage | undefined): string | null {
  if (!image) return null;
  return safeMediaUrl(image.url) ?? safeMediaUrl(image.image_url);
}

/**
 * First usable picture.
 * adimages full-size by hash, then image_url, thumbnail_url,
 * carousel child picture, link or video poster, asset-feed image, then video thumbnail.
 */
export function pickDisplayImage(
  creative: AdCreativeFields | null | undefined,
  adImages: Record<string, string> = {},
): string | null {
  if (!creative) return null;
  for (const hash of collectImageHashes(creative)) {
    const full = safeMediaUrl(adImages[hash]);
    if (full) return full;
  }
  const direct = safeMediaUrl(creative.image_url);
  if (direct) return direct;
  const thumb = safeMediaUrl(creative.thumbnail_url);
  if (thumb) return thumb;
  const spec = story(creative);
  const child = safeMediaUrl(spec?.link_data?.child_attachments?.[0]?.picture);
  if (child) return child;
  const linkPicture = safeMediaUrl(spec?.link_data?.picture);
  if (linkPicture) return linkPicture;
  const videoPoster = safeMediaUrl(spec?.video_data?.image_url);
  if (videoPoster) return videoPoster;
  const feedImage = assetImageUrl(feed(creative)?.images?.[0]);
  if (feedImage) return feedImage;
  return safeMediaUrl(feed(creative)?.videos?.[0]?.thumbnail_url);
}

function feedHasContent(spec: AssetFeedSpec | null): boolean {
  if (!spec) return false;
  return Boolean(
    (spec.images && spec.images.length > 0)
    || (spec.videos && spec.videos.length > 0)
    || (spec.bodies && spec.bodies.length > 0)
    || (spec.ad_formats && spec.ad_formats.length > 0),
  );
}

/** Carousel story, then flexible asset feed, then a single video, otherwise an image. */
export function classifyFormat(creative: AdCreativeFields | null | undefined): AdFormat {
  const spec = story(creative);
  const children = spec?.link_data?.child_attachments;
  if (Array.isArray(children) && children.length > 1) return 'carousel';
  if (feedHasContent(feed(creative))) return 'flexible';
  if (text(creative?.video_id) || text(spec?.video_data?.video_id)) return 'video';
  return 'image';
}

/** Primary text. Link message, then video message, then the first asset-feed body. */
export function adCopy(creative: AdCreativeFields | null | undefined): string | null {
  const spec = story(creative);
  return text(spec?.link_data?.message)
    ?? text(spec?.video_data?.message)
    ?? text(feed(creative)?.bodies?.[0]?.text);
}

export function presentCreative(node: RawAdNode, adImages: Record<string, string> = {}): AdCreativeSummary | null {
  const id = text(node.id);
  if (!id) return null;
  const creative = node.creative ?? null;
  return {
    id,
    name: text(node.name) ?? 'Untitled',
    status: text(node.effective_status),
    format: creative ? classifyFormat(creative) : null,
    copy: adCopy(creative),
    image_url: pickDisplayImage(creative, adImages),
    instagram_url: safeInstagramUrl(creative?.instagram_permalink_url),
  };
}

function sameAccount(accountId: string, nodeAccount: string | undefined): boolean {
  const expected = normalizeAdAccountId(accountId);
  const actual = text(nodeAccount) ? normalizeAdAccountId(nodeAccount as string) : null;
  if (!expected || !actual) return true;
  return expected === actual;
}

/**
 * Batched ad read via `/?ids=` (50 ids per call). Ads from another account are dropped.
 * Failures are thrown by the Graph client; individual id errors are skipped.
 */
export async function fetchAdCreatives(
  accountId: string,
  adIds: string[],
  options?: GraphClientOptions,
): Promise<{ ads: RawAdNode[]; incomplete: boolean }> {
  const ids = [...new Set(adIds.map((id) => id.trim()).filter((id) => /^\d+$/.test(id)))];
  const ads: RawAdNode[] = [];
  let incomplete = false;
  for (let offset = 0; offset < ids.length; offset += CREATIVE_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + CREATIVE_BATCH_SIZE);
    const url = buildGraphUrl('/', { ids: batch.join(','), fields: AD_FIELDS });
    const response = await metaGraphFetch(url, { method: 'GET' }, options);
    let body: IdsBody;
    try {
      body = await response.json() as IdsBody;
    } catch {
      throw new MetaGraphError('Meta ad creatives returned a response that was not JSON');
    }
    const error = body.error;
    if (error && !batch.some((id) => body[id])) {
      throw new MetaGraphError('Meta ad creatives could not be read', {
        code: typeof error.code === 'number' ? error.code : null,
      });
    }
    for (const id of batch) {
      const node = body[id];
      if (!node || typeof node !== 'object' || !('id' in node)) {
        incomplete = true;
        continue;
      }
      const ad = node as RawAdNode;
      if (ad.error || !sameAccount(accountId, ad.account_id)) {
        incomplete = true;
        continue;
      }
      ads.push(ad);
    }
  }
  return { ads, incomplete };
}

/** Full-size images for hashes. `url` is preferred over `permalink_url`. */
export async function fetchAdImages(
  accountId: string,
  hashes: string[],
  options?: GraphClientOptions,
): Promise<Record<string, string>> {
  const unique = [...new Set(hashes.map((hash) => hash.trim()).filter((hash) => hash.length > 0))];
  const images: Record<string, string> = {};
  for (let offset = 0; offset < unique.length; offset += CREATIVE_BATCH_SIZE) {
    const batch = unique.slice(offset, offset + CREATIVE_BATCH_SIZE);
    const url = buildGraphUrl(`${accountId}/adimages`, {
      hashes: JSON.stringify(batch),
      fields: 'hash,url,permalink_url',
      limit: '100',
    });
    const page = await graphGetAll<{ hash?: string; url?: string; permalink_url?: string }>(url, options);
    for (const row of page.rows) {
      const hash = text(row.hash);
      const full = safeMediaUrl(row.url) ?? safeMediaUrl(row.permalink_url);
      if (hash && full) images[hash] = full;
    }
  }
  return images;
}

export function hashesForAds(nodes: RawAdNode[]): string[] {
  const hashes: string[] = [];
  for (const node of nodes) {
    for (const hash of collectImageHashes(node.creative)) {
      if (!hashes.includes(hash)) hashes.push(hash);
    }
  }
  return hashes;
}
