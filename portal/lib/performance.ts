import { AsyncLocalStorage } from 'node:async_hooks';

export type Trace = {
  role: string; memo: Map<string, Promise<unknown>>;
  auth: number; live: number; db: number; calls: number; verifies: number; lookups: number;
  busy: number; since: number; waiting: number;
};
// Next bundles instrumentation, routes and RSC separately. Share the storage,
// never its contents. No memoization outside an actual incoming HTTP request.
const root = globalThis as typeof globalThis & { clubhouseTrace?: AsyncLocalStorage<Trace> };
export const traces = root.clubhouseTrace ??= new AsyncLocalStorage<Trace>();

type TimingSample = {
  at: number; route: string; role: string; status: number; finished: boolean;
  kind: string; serverTiming: string | null; headersMs: number | null;
  total: number; auth: number; live: number; db: number; queries: number;
};
// Bounded per-process fallback for ingress that drops Server-Timing. Never
// retain the request, Trace (which holds auth promises), or raw URLs here.
const store = globalThis as typeof globalThis & { portalSamples?: TimingSample[] };
const samples = store.portalSamples ??= [];
export function rememberTiming(sample: TimingSample) {
  if (samples.length >= 512) samples.shift();
  samples.push(sample);
}
export function recentTimings() {
  const since = Date.now() - 15 * 60_000;
  return samples.filter(s => s.at > since);
}
export function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const memo = traces.getStore()?.memo;
  if (!memo) return fn();
  if (!memo.has(key)) memo.set(key, fn());
  return memo.get(key) as Promise<T>;
}
export function recordRole(role: string) {
  const t = traces.getStore();
  if (t && ['parent','owner','super_admin','admin','coach','staff','instructor'].includes(role)) t.role = role;
}
