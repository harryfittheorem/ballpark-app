import { recordRole } from '@/lib/performance';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { cookies } from 'next/headers';
import { PORTAL_LOCATION_COOKIE } from '@/lib/portalLocation';

import { readAppRole, readTenantId, type AppRole } from '@/lib/auth';

export type AssistantRole = 'owner' | 'admin' | 'coach' | 'hq';

/**
 * Who is asking. Every assistant tool receives this and re-checks it; the
 * model never chooses a tenant, role or user.
 */
import { AssistantAccessError, liveAccess, resolveAccessContext } from '@/lib/agent/accessContext';
import type { ActiveGrant } from '@/lib/agent/grants';
import { AgentUnavailableError, authUnreachable } from '@/lib/agent/unavailable';
export { AssistantAccessError };
export type AssistantContext = ReturnType<typeof resolveAccessContext> & { bearer?: boolean; batch?: boolean };
async function finish(
  userClient: SupabaseClient,
  user: { id: string },
  role: AppRole,
  tenantId: string | null,
  grant?: ActiveGrant,
  selection?: string,
) {
  const result = resolveAccessContext(
    user.id,
    userClient,
    role,
    tenantId,
    await liveAccess(user.id),
    grant,
    selection,
  );
  recordRole(result.effectiveRole);
  return result;
}
export async function requestContext(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  const selection = new URL(request.url).searchParams.get('location_id') || undefined;
  if (request.headers.has('authorization') && !token)
    throw new AssistantAccessError(401, 'Invalid bearer token.');
  if (token) return { ...(await assistantContextFromBearer(token, undefined, selection)), bearer: true };
  const ctx = await assistantContextFromCookies(selection);
  const picked = selection || (!ctx.network && (await cookies()).get(PORTAL_LOCATION_COOKIE)?.value);
  if (!picked || selection || !ctx.effectiveLocationIds.includes(picked)) return ctx;
  return {
    ...ctx,
    allowedLocations: ctx.allowedLocations.filter((l) => l.id === picked),
    effectiveLocationIds: [picked],
    tenantWide: ctx.tenantWide && ctx.allowedLocations.length === 1,
  };
}

/** Portal requests: the verified cookie session. */
export async function assistantContextFromCookies(selection?: string): Promise<AssistantContext> {
  const { client, user, session, unavailable } = await getRequestAuth();
  if (unavailable) throw new AgentUnavailableError('auth_verify');
  if (!user || user.id !== session?.user.id) throw new AssistantAccessError(401, 'Please sign in again.');

  return finish(client, user, readAppRole(session), readTenantId(session), undefined, selection);
}

/** External MCP clients: a Supabase access token, verified by the auth server. */
export async function assistantContextFromBearer(
  token: string,
  grant?: ActiveGrant,
  selection?: string,
  delegatedClient?: SupabaseClient,
): Promise<AssistantContext> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const client = delegatedClient ?? createSupabaseClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const {
    data: { user },
    error,
  } = await client.auth.getUser(token);
  if (authUnreachable(error)) throw new AgentUnavailableError('auth_verify', error?.code);
  if (error || !user) throw new AssistantAccessError(401, 'The access token is invalid or expired.');
  // Same claim readers as the portal; the token itself was just verified above.
  const session = { access_token: token } as Parameters<typeof readAppRole>[0];
  return finish(client, user, readAppRole(session), readTenantId(session), grant, selection);
}

/** Location owners and managers (admin) may edit that location's checklist rules. */
export function canEditLocationChecklist(ctx: AssistantContext): boolean {
  return ctx.role === 'owner' || ctx.role === 'hq' || ctx.role === 'admin';
}

/** Front desk (owner, admin, or a coach with the staff preset) may check items off. */
export function canCheckChecklistItem(ctx: AssistantContext): boolean {
  return (
    ctx.role === 'owner' || ctx.role === 'hq' || ctx.role === 'admin' || (ctx.role === 'coach' && ctx.isStaff)
  );
}

/** HQ manages network default rules, including the locked flag. */
export function canManageHqChecklist(ctx: AssistantContext): boolean {
  return ctx.role === 'hq' && ctx.network && !ctx.tenantId;
}
