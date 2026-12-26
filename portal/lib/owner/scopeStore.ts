import { AsyncLocalStorage } from 'node:async_hooks';
import { cache } from 'react';

/** Where a signed-in owner may work. `ids` are the live, active locations. */
export type OwnerScope = {
  userId: string;
  tenantId: string;
  /** Verified access to every location, including records with no location. */
  tenantWide: boolean;
  ids: string[];
};

const store = new AsyncLocalStorage<OwnerScope | 'unrestricted'>();
// Child server components can render after their page function has returned,
// outside the AsyncLocalStorage context. React's per-request cache reaches them.
const rendered = cache((): { scope?: OwnerScope } => ({}));

/** The location limit for this request, or null when nothing needs filtering. */
export function activeOwnerScope(): OwnerScope | null {
  const scope = store.getStore() ?? rendered().scope;
  return !scope || scope === 'unrestricted' || scope.tenantWide ? null : scope;
}
export function runInOwnerScope<T>(scope: OwnerScope, fn: () => T): T {
  return store.run(scope, fn);
}
export function setRenderScope(scope: OwnerScope) {
  rendered().scope = scope;
}
/**
 * Reads across every location. Only for checks that must see the whole tenant,
 * such as "is this email already used". Never return the row to the caller.
 */
export function outsideOwnerScope<T>(fn: () => Promise<T>): Promise<T> {
  return store.run('unrestricted', async () => await fn());
}
