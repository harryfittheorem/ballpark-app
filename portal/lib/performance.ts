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
