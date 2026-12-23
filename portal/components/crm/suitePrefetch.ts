/**
 * Shared in-memory stale-while-revalidate cache for Front Desk / CRM data.
 *
 * Keeps the most recent successful response per URL (and deduplicates in-flight
 * fetches) so switching between Front Desk tabs (Today, Conversations, Contacts,
 * Pipeline, Workflows) or returning from Calendar paints immediately from cache
 * and refreshes quietly in the background without blanking the screen.
 */
export type SuiteResult = { ok: boolean; status: number; payload: unknown };

const FRESH_MS = 15_000;
const STALE_MS = 5 * 60_000;

type CacheEntry<T> = {
  at: number;
  data?: T;
  inflight?: Promise<T>;
};

const suiteEntries = new Map<string, { at: number; result: Promise<SuiteResult>; resolved?: SuiteResult }>();
const jsonCache = new Map<string, CacheEntry<unknown>>();

function requestSuite(url: string): Promise<SuiteResult> {
  return fetch(url, { signal: AbortSignal.timeout(8000), credentials: "include", headers: { Accept: "application/json" } })
    .then(async (response) => ({ ok: response.ok, status: response.status, payload: await response.json().catch(() => null) }));
}

/** Read the last cached SuiteResult synchronously if still within the stale window. */
export function peekCachedSuite(url: string): SuiteResult | null {
  const hit = suiteEntries.get(url);
  if (hit?.resolved?.ok && Date.now() - hit.at < STALE_MS) return hit.resolved;
  return null;
}

/** Update the cached SuiteResult after a fresh load or mutation. */
export function setCachedSuite(url: string, result: SuiteResult) {
  if (!result.ok) return;
  suiteEntries.set(url, { at: Date.now(), result: Promise.resolve(result), resolved: result });
}

/** Start (or join) the suite request for this URL. */
export function shareSuite(url: string): Promise<SuiteResult> {
  const hit = suiteEntries.get(url);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.result;
  const result = requestSuite(url).then((res) => {
    const cur = suiteEntries.get(url);
    if (cur && cur.result === result) cur.resolved = res;
    if (!res.ok) suiteEntries.delete(url);
    return res;
  });
  suiteEntries.set(url, { at: Date.now(), result, resolved: hit?.resolved });
  result.catch(() => suiteEntries.delete(url));
  return result;
}

/** Use a fresh shared response if one exists (without wiping the stale cache); otherwise null. */
export function takeSharedSuite(url: string): Promise<SuiteResult> | null {
  const hit = suiteEntries.get(url);
  return hit && Date.now() - hit.at < FRESH_MS ? hit.result : null;
}

/** Synchronously read cached JSON data for a Front Desk endpoint (e.g. /api/crm, /api/crm/messages). */
export function peekCrmCache<T>(key: string): T | null {
  const entry = jsonCache.get(key);
  if (!entry || entry.data === undefined) return null;
  if (Date.now() - entry.at > STALE_MS) {
    jsonCache.delete(key);
    return null;
  }
  return entry.data as T;
}

/** Store fresh JSON data in the Front Desk in-memory cache. */
export function writeCrmCache<T>(key: string, data: T) {
  jsonCache.set(key, { at: Date.now(), data });
}

/** Clear cached Front Desk entries (e.g. when switching facilities or after mutations). */
export function invalidateCrmCache(prefix?: string) {
  if (!prefix) {
    jsonCache.clear();
    suiteEntries.clear();
    return;
  }
  for (const key of jsonCache.keys()) {
    if (key.includes(prefix)) jsonCache.delete(key);
  }
  for (const key of suiteEntries.keys()) {
    if (key.includes(prefix)) suiteEntries.delete(key);
  }
}
