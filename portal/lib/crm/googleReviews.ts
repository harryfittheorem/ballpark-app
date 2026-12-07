import { createHash, randomBytes } from 'node:crypto';
import type { GoogleReview, ReviewsPage } from './reviews-types';

export const businessScope = 'https://www.googleapis.com/auth/business.manage';
export type ReviewConfig = { client_id: string; client_secret: string; redirect_uri: string };
export type ReviewGrant = { access_token: string; refresh_token: string; expires_at: number };
export type ReviewTransport = typeof fetch;
export class ReviewError extends Error {
  constructor(public code: string, public retryAfter = 60) {
    super(({
      configuration: 'Business Profile platform setup requires a separately reviewed Google client, project approval/quota and registered callback.',
      authorization: 'Google authorization expired, was revoked, or lacks business.manage. Reconnect this facility.',
      access: 'Google denied access. Check project API approval/quota, scope and current owner/manager rights; reconnecting alone may not fix this.',
      verification: 'Google has not confirmed this business location is verified and in good standing. Complete verification in Google.',
      quota: 'Google quota is temporarily exhausted. Wait before refreshing.',
      unavailable: 'Google did not confirm the request. Check status before trying again.',
      invalid: 'The requested Google resource or reply is invalid.',
      conflict: 'The Google reply changed. Preview the current response again before posting.',
    } as Record<string, string>)[code] || 'Google reviews could not be confirmed.');
  }
}
export const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const replyHash = (review: GoogleReview) => hash(review.reviewReply || null);
export const contentHash = (review: GoogleReview) => hash(review.reviewReply?.comment ?? null);
export function accountName(value: string) {
  if (!/^accounts\/[0-9]{1,40}$/.test(value)) throw new ReviewError('invalid');
  return value;
}
export function locationName(value: string) {
  if (!/^locations\/[0-9]{1,40}$/.test(value)) throw new ReviewError('invalid');
  return value;
}
export function reviewId(value: string) {
  if (!/^[A-Za-z0-9_-]{1,250}$/.test(value)) throw new ReviewError('invalid');
  return value;
}
export function pageToken(value: string) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f]/.test(value)) throw new ReviewError('invalid');
  return value;
}
export function validateReviewConfig(config: ReviewConfig) {
  let url: URL;
  try { url = new URL(config.redirect_uri); } catch { throw new ReviewError('configuration'); }
  if (!/^\d+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(config.client_id) ||
    config.client_secret.length < 10 || url.protocol !== 'https:' || url.username || url.password || url.hash) throw new ReviewError('configuration');
}
export function reviewAuthorization(config: ReviewConfig) {
  validateReviewConfig(config);
  const state = randomBytes(32).toString('hex'), verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({ client_id: config.client_id, redirect_uri: config.redirect_uri,
    scope: businessScope, response_type: 'code', access_type: 'offline', prompt: 'consent select_account',
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  return { state, verifier, url: `https://accounts.google.com/o/oauth2/v2/auth?${query}` };
}
async function json(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new ReviewError('unavailable');
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1000000) { await reader.cancel(); throw new ReviewError('unavailable'); }
    chunks.push(value);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch { throw new ReviewError('unavailable'); }
}
export class GoogleReviews {
  constructor(private request: ReviewTransport = fetch) {}
  private async call(url: string, access: string, method = 'GET', body?: unknown): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.request(url, { method, redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Authorization: `Bearer ${access}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new ReviewError('unavailable'); }
    if (!response.ok) {
      const retry = response.headers.get('retry-after') || '';
      const seconds = /^\d+$/.test(retry) ? Number(retry) : Math.ceil((Date.parse(retry) - Date.now()) / 1000);
      throw new ReviewError(response.status === 401 ? 'authorization' : response.status === 403 ? 'access' :
        response.status === 429 ? 'quota' : response.status === 404 ? 'invalid' : 'unavailable',
      Math.max(60, Math.min(86400, Number.isFinite(seconds) ? seconds : 60)));
    }
    if (method === 'DELETE') return {};
    return json(response);
  }
  async token(config: ReviewConfig, fields: Record<string, string>, previous?: ReviewGrant): Promise<ReviewGrant> {
    validateReviewConfig(config);
    let response: Response;
    try { response = await this.request('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(12000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.client_id, client_secret: config.client_secret, ...fields }) }); }
    catch { throw new ReviewError('unavailable'); }
    if (!response.ok) throw new ReviewError(response.status < 500 ? 'authorization' : 'unavailable');
    const data = await json(response);
    if ((typeof data.scope === 'string' && !data.scope.split(' ').includes(businessScope)) ||
      (!previous && typeof data.scope !== 'string') || data.token_type !== 'Bearer' ||
      typeof data.access_token !== 'string' || !data.access_token ||
      !(typeof data.refresh_token === 'string' && data.refresh_token || previous?.refresh_token) ||
      !Number.isInteger(data.expires_in) || data.expires_in < 30 || data.expires_in > 86400) throw new ReviewError('authorization');
    return { access_token: data.access_token, refresh_token: data.refresh_token || previous!.refresh_token, expires_at: Date.now() + data.expires_in * 1000 };
  }
  exchange(config: ReviewConfig, code: string, verifier: string) {
    if (!code || code.length > 4000) throw new ReviewError('authorization');
    return this.token(config, { code, code_verifier: verifier, redirect_uri: config.redirect_uri, grant_type: 'authorization_code' });
  }
  refresh(config: ReviewConfig, grant: ReviewGrant) {
    return this.token(config, { refresh_token: grant.refresh_token, grant_type: 'refresh_token' }, grant);
  }
  async revoke(grant: ReviewGrant) {
    try {
      const response = await this.request('https://oauth2.googleapis.com/revoke', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: grant.refresh_token }) });
      return response.ok;
    } catch { return false; }
  }
  async accounts(access: string, token = '') {
    const result = await this.call('https://mybusinessaccountmanagement.googleapis.com/v1/accounts?' +
      new URLSearchParams({ pageSize: '20', pageToken: pageToken(token) }), access);
    const accounts = result.accounts || [];
    if (!Array.isArray(accounts) || accounts.length > 20) throw new ReviewError('unavailable');
    for (const account of accounts) {
      if (!account || typeof account.name !== 'string' || account.accountName !== undefined && typeof account.accountName !== 'string') throw new ReviewError('unavailable');
      accountName(account.name);
    }
    return { accounts, next: pageToken(String(result.nextPageToken || '')) };
  }
  async locations(access: string, account: string, token = '') {
    const result = await this.call(`https://mybusinessbusinessinformation.googleapis.com/v1/${accountName(account)}/locations?` +
      new URLSearchParams({ pageSize: '50', pageToken: pageToken(token), readMask: 'name,title,storefrontAddress' }), access);
    const locations = result.locations || [];
    if (!Array.isArray(locations) || locations.length > 50) throw new ReviewError('unavailable');
    for (const location of locations) {
      if (!location || typeof location.name !== 'string' || location.title !== undefined && typeof location.title !== 'string') throw new ReviewError('unavailable');
      locationName(location.name);
    }
    return { locations, next: pageToken(String(result.nextPageToken || '')) };
  }
  async verified(access: string, location: string) {
    const result = await this.call(`https://mybusinessverifications.googleapis.com/v1/${locationName(location)}/VoiceOfMerchantState`, access);
    if (result.hasVoiceOfMerchant !== true || result.hasBusinessAuthority !== true) throw new ReviewError('verification');
  }
  private parent(account: string, location: string) { return `${accountName(account)}/${locationName(location)}`; }
  async reviews(access: string, account: string, location: string, token = ''): Promise<ReviewsPage> {
    const data = await this.call(`https://mybusiness.googleapis.com/v4/${this.parent(account, location)}/reviews?` +
      new URLSearchParams({ pageSize: '50', orderBy: 'updateTime desc', pageToken: pageToken(token) }), access);
    if (data.reviews !== undefined && (!Array.isArray(data.reviews) || data.reviews.length > 50)) throw new ReviewError('unavailable');
    for (const review of (data.reviews || []) as GoogleReview[]) this.validateReview(review);
    if (data.nextPageToken !== undefined) {
      if (typeof data.nextPageToken !== 'string') throw new ReviewError('unavailable');
      pageToken(data.nextPageToken);
    }
    if (data.averageRating !== undefined && (typeof data.averageRating !== 'number' || data.averageRating < 0 || data.averageRating > 5)) throw new ReviewError('unavailable');
    if (data.totalReviewCount !== undefined && (!Number.isInteger(data.totalReviewCount) || Number(data.totalReviewCount) < 0)) throw new ReviewError('unavailable');
    return data as ReviewsPage;
  }
  private validateReview(review: GoogleReview) {
    if (!review || typeof review !== 'object' || !['ONE','TWO','THREE','FOUR','FIVE','STAR_RATING_UNSPECIFIED'].includes(review.starRating) ||
      !Number.isFinite(Date.parse(review.createTime)) || !Number.isFinite(Date.parse(review.updateTime)) ||
      (review.comment !== undefined && typeof review.comment !== 'string') ||
      (review.reviewer !== undefined && (!review.reviewer || typeof review.reviewer !== 'object' ||
        review.reviewer.displayName !== undefined && typeof review.reviewer.displayName !== 'string' ||
        review.reviewer.profilePhotoUrl !== undefined && typeof review.reviewer.profilePhotoUrl !== 'string' ||
        review.reviewer.isAnonymous !== undefined && typeof review.reviewer.isAnonymous !== 'boolean')) ||
      (review.reviewReply !== undefined && (typeof review.reviewReply.comment !== 'string' || !Number.isFinite(Date.parse(review.reviewReply.updateTime))))) throw new ReviewError('unavailable');
    reviewId(review.reviewId);
  }
  async review(access: string, account: string, location: string, id: string): Promise<GoogleReview> {
    const data = await this.call(`https://mybusiness.googleapis.com/v4/${this.parent(account, location)}/reviews/${reviewId(id)}`, access) as GoogleReview;
    this.validateReview(data);
    if (data.reviewId !== id) throw new ReviewError('unavailable');
    return data;
  }
  async reply(access: string, account: string, location: string, id: string, kind: 'put' | 'delete', comment: string) {
    if (kind !== 'put' && kind !== 'delete' || kind === 'put' && (!comment.trim() || comment.length > 4096)) throw new ReviewError('invalid');
    await this.call(`https://mybusiness.googleapis.com/v4/${this.parent(account, location)}/reviews/${reviewId(id)}/reply`,
      access, kind === 'put' ? 'PUT' : 'DELETE', kind === 'put' ? { comment } : undefined);
  }
}
