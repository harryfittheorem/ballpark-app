/**
 * Short-lived process cache for Graph responses. Keyed by ad account and
 * window, not by owner, so a second owner does not repeat the same read.
 * Refresh skips the read and replaces the entry. Nothing is written to the database.
 * Insights stay for 15 minutes. Ad preview iframes stay for 10.
 */
export const RESPONSE_CACHE_TTL_MS = 15 * 60 * 1000;
export const PREVIEW_CACHE_TTL_MS = 10 * 60 * 1000;

interface Entry<T> {
  at: number;
  ttl: number;
  value: T;
}

const store = new Map<string, Entry<unknown>>();

export function readResponseCache<T>(key: string, now = Date.now()): T | null {
  const hit = store.get(key);
  if (!hit) return null;
  const ttl = hit.ttl ?? RESPONSE_CACHE_TTL_MS;
  if (now - hit.at > ttl) {
    store.delete(key);
    return null;
  }
  return hit.value as T;
}

export function writeResponseCache<T>(key: string, value: T, now = Date.now(), ttl = RESPONSE_CACHE_TTL_MS): void {
  store.set(key, { at: now, ttl, value });
}

export function responseCacheKey(accountId: string, from: string, to: string, kind: string): string {
  return `${kind}|${accountId}|${from}|${to}`;
}
