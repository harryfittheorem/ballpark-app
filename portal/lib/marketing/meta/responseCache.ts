/**
 * Short-lived process cache for Graph responses. Keyed by ad account and
 * window, not by owner, so a second owner does not repeat the same read.
 * Refresh skips the read and replaces the entry. Nothing is written to the database.
 */
const TTL_MS = 15 * 60 * 1000;

interface Entry<T> {
  at: number;
  value: T;
}

const store = new Map<string, Entry<unknown>>();

export function readResponseCache<T>(key: string, now = Date.now()): T | null {
  const hit = store.get(key);
  if (!hit) return null;
  if (now - hit.at > TTL_MS) {
    store.delete(key);
    return null;
  }
  return hit.value as T;
}

export function writeResponseCache<T>(key: string, value: T, now = Date.now()): void {
  store.set(key, { at: now, value });
}

export function responseCacheKey(accountId: string, from: string, to: string, kind: string): string {
  return `${kind}|${accountId}|${from}|${to}`;
}
