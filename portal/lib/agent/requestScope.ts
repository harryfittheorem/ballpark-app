import { AsyncLocalStorage } from 'node:async_hooks';
import type { AssistantContext } from '@/lib/assistant/context';
import type { ActiveGrant } from './grants';

export type Execution = {
  ctx: AssistantContext;
  name: string;
  source: 'ask_or_jump' | 'mcp';
  grant?: ActiveGrant;
};
export const execution = new AsyncLocalStorage<Execution>();
export function auditFields(scope = execution.getStore()) {
  if (!scope) return {};
  const { ctx, source, grant } = scope;
  return {
    location_id: ctx.effectiveLocationIds.length === 1 ? ctx.effectiveLocationIds[0] : null,
    covered_location_ids: ctx.effectiveLocationIds,
    effective_role: ctx.effectiveRole,
    source,
    token_prefix: grant?.tokenPrefix ?? null,
  };
}
export function visible(
  row: { grant_id?: string; covered_location_ids?: string[]; effective_role?: string },
  scope = execution.getStore(),
) {
  if (!scope) return false;
  return (
    row.grant_id === scope.grant?.id &&
    row.effective_role === scope.ctx.effectiveRole &&
    !!row.covered_location_ids?.length &&
    row.covered_location_ids.every((id) => scope.ctx.effectiveLocationIds.includes(id))
  );
}

// Used by existing handlers after authenticating the original session. Never
// replace its JWT, RLS identity or role. The selected tenant is server-derived.
export function agentTarget(userId: string | undefined) {
  const scope = execution.getStore();
  if (!scope?.grant || !scope.ctx.tenantId || scope.ctx.effectiveLocationIds.length !== 1) return null;
  if (userId !== scope.ctx.userId) throw new Error('Sign-in changed.');
  return scope.ctx;
}
