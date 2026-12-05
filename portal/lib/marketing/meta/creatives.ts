import 'server-only';

/**
 * Read-only ad creative lookup. ads_read can read creative fields, adimages,
 * and previews. It cannot read page-owned video nodes or posts, so this file
 * never calls /{video_id} or /{post_id}.
 * Credential-free creative metadata and CDN URLs are saved by the reporting
 * worker. CDN URLs can expire; no video files or page-owned posts are imported.
 */
import type { AdCreativeSummary, AdFormat } from '../types';
import { normalizeAdAccountId } from '../accounts';
import {
  buildGraphUrl,
  graphGetAll,
  metaGraphFetch,
  type GraphClientOptions,
} from './graphClient';

export const CREATIVE_BATCH_SIZE = 50;
export const CREATIVE_FALLBACK_CONCURRENCY = 5;

/** The ads edge hides ARCHIVED and DELETED unless they are requested. Insights still return their spend. */
export const AD_EFFECTIVE_STATUSES = [
  'ACTIVE',
  'PAUSED',
  'ARCHIVED',
  'DELETED',
  'CAMPAIGN_PAUSED',
  'ADSET_PAUSED',
  'IN_PROCESS',
  'WITH_ISSUES',
] as const;

const AD_FIELDS = [
  'id',
  'name',
  'effective_status',
  'creative{title,body,link_url,call_to_action_type,thumbnail_url,image_url,image_hash,video_id,object_story_spec,asset_feed_spec,effective_instagram_media_id,instagram_permalink_url}',
].join(',');

export interface StoryAttachment {
  description?: string;
  call_to_action?: { type?: string; value?: { link?: string } };
  video_id?: string;
  picture?: string;
  image_hash?: string;
  name?: string;
  link?: string;
}

export interface LinkData {
  name?: string;
  description?: string;
  call_to_action?: { type?: string; value?: { link?: string } };
  message?: string;
  picture?: string;
  image_hash?: string;
  link?: string;
  child_attachments?: StoryAttachment[];
}

export interface VideoData {
  title?: string;
  link_description?: string;
  call_to_action?: { type?: string; value?: { link?: string } };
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
  link_urls?: Array<{ website_url?: string }>;
  call_to_action_types?: string[];
  images?: AssetImage[];
  videos?: AssetVideo[];
  bodies?: Array<{ text?: string }>;
  titles?: Array<{ text?: string }>;
  descriptions?: Array<{ text?: string }>;
  ad_formats?: string[];
}

export interface ObjectStorySpec {
  link_data?: LinkData;
  video_data?: VideoData;
}

/** Fields ads_read can return on the creative. */
export interface AdCreativeFields {
  title?: string;
  body?: string;
  link_url?: string;
  call_to_action_type?: string;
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
    for (const key of url.searchParams.keys()) {
      if (/access_token|appsecret_proof|client_secret/i.test(key)) return null;
    }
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
    ...(link?.child_attachments ?? []).map(child => child.image_hash),
    ...(feed(creative)?.images ?? []).map(image => image.hash),
    ...(feed(creative)?.videos ?? []).map(video => video.thumbnail_hash),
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

/** True when the creative has an asset feed. Shown as a second badge, not the format. */
export function isFlexible(creative: AdCreativeFields | null | undefined): boolean {
  return feed(creative) !== null;
}

/** How many asset-feed variations the first asset stands in for. Zero when there is no feed. */
export function variationCount(creative: AdCreativeFields | null | undefined): number {
  const spec = feed(creative);
  if (!spec) return 0;
  const counts = [
    spec.images?.length ?? 0,
    spec.videos?.length ?? 0,
    spec.bodies?.length ?? 0,
    spec.titles?.length ?? 0,
    spec.descriptions?.length ?? 0,
  ];
  return Math.max(...counts, 1);
}

/**
 * Primary asset: a video id or any asset-feed video, then a carousel story, otherwise an image.
 */
export function classifyFormat(creative: AdCreativeFields | null | undefined): AdFormat {
  const spec = story(creative);
  const videos = feed(creative)?.videos;
  if (text(creative?.video_id) || text(spec?.video_data?.video_id) || (Array.isArray(videos) && videos.length > 0)) {
    return 'video';
  }
  const children = spec?.link_data?.child_attachments;
  if (Array.isArray(children) && children.length > 1) return 'carousel';
  return 'image';
}

/** Primary text. Link message, then video message, then the first asset-feed body. */
export function adCopy(creative: AdCreativeFields | null | undefined): string | null {
  const spec = story(creative);
  return text(spec?.link_data?.message)
    ?? text(spec?.video_data?.message)
    ?? text(feed(creative)?.bodies?.[0]?.text)
    ?? text(creative?.body);
}

/** Landing links are data, never executable URLs or bearer credentials. */
export function safeAdDestination(value: unknown): string | null {
  const raw = text(value);
  if (!raw || /access_token|appsecret_proof|client_secret/i.test(raw)) return null;
  const secret = process.env.META_SYSTEM_USER_TOKEN?.trim();
  if (secret && raw.includes(secret)) return null;
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    for (const key of url.searchParams.keys()) {
      if (/access_token|appsecret_proof|client_secret/i.test(key)) return null;
    }
    return url.toString();
  } catch { return null; }
}

function uniqueText(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter((value): value is string => Boolean(value)))];
}

function savedCreativeDetails(creative: AdCreativeFields | null, adImages: Record<string, string>) {
  const spec = story(creative), assets = feed(creative);
  const link = spec?.link_data, video = spec?.video_data;
  const imageFor = (hash?: string, url?: string) =>
    (hash ? safeMediaUrl(adImages[hash]) : null) ?? safeMediaUrl(url);
  const carousel = (link?.child_attachments ?? []).map(child => ({
    image_url: imageFor(child.image_hash, child.picture),
    headline: text(child.name), description: text(child.description),
    destination_url: safeAdDestination(child.link ?? child.call_to_action?.value?.link),
    call_to_action: text(child.call_to_action?.type), video_id: text(child.video_id),
  }));
  const videos = new Map<string, { id: string; thumbnail_url: string | null }>();
  for (const item of [
    { video_id: creative?.video_id, thumbnail_url: pickDisplayImage(creative, adImages) },
    { video_id: video?.video_id, thumbnail_url: imageFor(video?.image_hash, video?.image_url) },
    ...(assets?.videos ?? []).map(item => ({
      video_id: item.video_id, thumbnail_url: imageFor(item.thumbnail_hash, item.thumbnail_url),
    })),
    ...carousel.map(item => ({ video_id: item.video_id, thumbnail_url: item.image_url })),
  ]) {
    const id = text(item.video_id);
    if (id) videos.set(id, { id, thumbnail_url: item.thumbnail_url ?? videos.get(id)?.thumbnail_url ?? null });
  }
  return {
    version: 1 as const,
    primary_texts: uniqueText([adCopy(creative), ...(assets?.bodies ?? []).map(item => item.text), creative?.body]),
    headlines: uniqueText([link?.name, video?.title, creative?.title, ...(assets?.titles ?? []).map(item => item.text)]),
    descriptions: uniqueText([link?.description, video?.link_description, ...(assets?.descriptions ?? []).map(item => item.text)]),
    destination_urls: uniqueText([
      link?.link, link?.call_to_action?.value?.link, video?.call_to_action?.value?.link, creative?.link_url,
      ...(assets?.link_urls ?? []).map(item => item.website_url),
    ].map(safeAdDestination)),
    call_to_actions: uniqueText([
      link?.call_to_action?.type, video?.call_to_action?.type, creative?.call_to_action_type,
      ...(assets?.call_to_action_types ?? []),
    ]),
    images: uniqueText([
      pickDisplayImage(creative, adImages),
      ...(assets?.images ?? []).map(item => imageFor(item.hash, item.url ?? item.image_url)),
    ]),
    carousel, videos: [...videos.values()],
  };
}

export function presentCreative(node: RawAdNode, adImages: Record<string, string> = {}): AdCreativeSummary | null {
  const id = text(node.id);
  if (!id) return null;
  const creative = node.creative ?? null;
  return {
    details: savedCreativeDetails(creative, adImages),
    id,
    name: text(node.name) ?? 'Untitled',
    status: text(node.effective_status),
    format: creative ? classifyFormat(creative) : null,
    flexible: creative ? isFlexible(creative) : false,
    variations: creative && isFlexible(creative) ? variationCount(creative) : 0,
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

async function readOneAd(adId: string, options: GraphClientOptions): Promise<RawAdNode | null> {
  try {
    const url = buildGraphUrl(adId, { fields: AD_FIELDS });
    const response = await metaGraphFetch(url, { method: 'GET' }, options);
    const body = await response.json() as RawAdNode;
    if (!body || body.error || !text(body.id)) return null;
    return body;
  } catch {
    return null;
  }
}

async function readMissingAds(ids: string[], options: GraphClientOptions): Promise<RawAdNode[]> {
  const found: RawAdNode[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < ids.length) {
      const index = cursor;
      cursor += 1;
      const node = await readOneAd(ids[index], options);
      if (node) found.push(node);
    }
  }
  const workers = Math.min(CREATIVE_FALLBACK_CONCURRENCY, ids.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return found;
}

/**
 * Ads in this account, filtered by id and effective status so archived ads are included.
 * Graph v26+ rejects a root ids query parameter. Ids the edge still omits are read one at a time.
 * A missing creative is omitted. It does not mean the insight numbers are incomplete.
 */
export async function fetchAdCreatives(
  accountId: string,
  adIds: string[],
  options?: GraphClientOptions,
): Promise<{ ads: RawAdNode[] }> {
  const ids = [...new Set(adIds.map((id) => id.trim()).filter((id) => /^\d+$/.test(id)))];
  const ads: RawAdNode[] = [];
  const callOptions: GraphClientOptions = { ...options, call: 'creatives' };
  for (let offset = 0; offset < ids.length; offset += CREATIVE_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + CREATIVE_BATCH_SIZE);
    const seen = new Set<string>();
    try {
      const url = buildGraphUrl(`${accountId}/ads`, {
        fields: AD_FIELDS,
        filtering: JSON.stringify([
          { field: 'ad.id', operator: 'IN', value: batch },
          { field: 'effective_status', operator: 'IN', value: [...AD_EFFECTIVE_STATUSES] },
        ]),
        limit: String(Math.max(batch.length, 1)),
      });
      const page = await graphGetAll<RawAdNode>(url, callOptions);
      for (const node of page.rows) {
        const id = text(node?.id);
        if (!id) continue;
        seen.add(id);
        if (node.error || !sameAccount(accountId, node.account_id)) continue;
        ads.push(node);
      }
    } catch {
      // The edge failed. The per-ad reads below still try the batch.
    }
    const missing = batch.filter((id) => !seen.has(id));
    if (missing.length === 0) continue;
    for (const node of await readMissingAds(missing, callOptions)) {
      if (!sameAccount(accountId, node.account_id)) continue;
      ads.push(node);
    }
  }
  return { ads };
}

/** Full-size images for hashes. `url` is preferred over `permalink_url`. A failed batch leaves those hashes empty. */
export async function fetchAdImages(
  accountId: string,
  hashes: string[],
  options?: GraphClientOptions,
): Promise<{ images: Record<string, string>; incomplete: boolean }> {
  const unique = [...new Set(hashes.map((hash) => hash.trim()).filter((hash) => hash.length > 0))];
  const images: Record<string, string> = {};
  let incomplete = false;
  const callOptions: GraphClientOptions = { ...options, call: 'images' };
  for (let offset = 0; offset < unique.length; offset += CREATIVE_BATCH_SIZE) {
    const batch = unique.slice(offset, offset + CREATIVE_BATCH_SIZE);
    try {
      const url = buildGraphUrl(`${accountId}/adimages`, {
        hashes: JSON.stringify(batch),
        fields: 'hash,url,permalink_url',
        limit: '100',
      });
      const page = await graphGetAll<{ hash?: string; url?: string; permalink_url?: string }>(url, callOptions);
      if (page.incomplete) incomplete = true;
      for (const row of page.rows) {
        const hash = text(row.hash);
        const full = safeMediaUrl(row.url) ?? safeMediaUrl(row.permalink_url);
        if (hash && full) images[hash] = full;
      }
    } catch {
      incomplete = true;
    }
  }
  return { images, incomplete };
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
