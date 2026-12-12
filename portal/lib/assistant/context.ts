import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getCoachCapabilities, readAppRole, readTenantId, type AppRole } from '@/lib/auth';

export type AssistantRole = 'owner' | 'admin' | 'coach' | 'hq';

/**
 * Who is asking. Every assistant tool receives this and re-checks it; the
 * model never chooses a tenant, role or user.
 */
export interface AssistantContext {
  userId: string;
  email: string | null;
  role: AssistantRole;
  /** Location (tenant) scope. Null only for HQ, which is network-wide. */
  tenantId: string | null;
  /** The signed-in person's own RLS-bound client. */
  userClient: SupabaseClient;
  /** Coach row id, for coach-scoped reads. */
  coachId: string | null;
  /** Coach "staff" preset (front-desk access to schedule/check-in/families). */
  isStaff: boolean;
}

export class AssistantAccessError extends Error {
  constructor(public status: 401 | 403, message: string) { super(message); }
}

async function finish(userClient: SupabaseClient, user: { id: string; email?: string | null; app_metadata?: Record<string, unknown> }, rawRole: AppRole, tenantId: string | null): Promise<AssistantContext> {
  // Older tokens may predate the claims hook; fall back to verified app_metadata (same as the admin layout).
  let role = rawRole;
  const meta = user.app_metadata?.app_role;
  if (role === 'parent' && typeof meta === 'string' && ['owner', 'admin', 'coach', 'super_admin'].includes(meta)) role = meta as AppRole;

  if (role === 'super_admin') {
    // Same authoritative check as the HQ layout: a super_admins row must exist.
    const { data } = await createServiceClient().from('super_admins').select('id').eq('user_id', user.id).maybeSingle();
    if (!data) throw new AssistantAccessError(403, 'HQ access could not be verified.');
    return { userId: user.id, email: user.email ?? null, role: 'hq', tenantId: null, userClient, coachId: null, isStaff: false };
  }
  if (role !== 'owner' && role !== 'admin' && role !== 'coach') throw new AssistantAccessError(403, 'The assistant is available to staff accounts only.');
  if (!tenantId) throw new AssistantAccessError(403, 'Your account is not linked to a location.');

  let coachId: string | null = null;
  let isStaff = false;
  if (role === 'coach') {
    const { data } = await userClient.from('coaches').select('id').eq('user_id', user.id).eq('tenant_id', tenantId).maybeSingle();
    coachId = data?.id ?? null;
    isStaff = (await getCoachCapabilities(userClient, user.id)).preset === 'staff';
  }
  return { userId: user.id, email: user.email ?? null, role, tenantId, userClient, coachId, isStaff };
}

/** Portal requests: the verified cookie session. */
export async function assistantContextFromCookies(): Promise<AssistantContext> {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new AssistantAccessError(401, 'Please sign in again.');
  const { data: { session } } = await client.auth.getSession();
  return finish(client, user, readAppRole(session), readTenantId(session));
}

/** External MCP clients: a Supabase access token, verified by the auth server. */
export async function assistantContextFromBearer(token: string): Promise<AssistantContext> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const client = createSupabaseClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user) throw new AssistantAccessError(401, 'The access token is invalid or expired.');
  // Same claim readers as the portal; the token itself was just verified above.
  const session = { access_token: token } as Parameters<typeof readAppRole>[0];
  return finish(client, user, readAppRole(session), readTenantId(session));
}

/** Location owners and managers (admin) may edit that location's checklist rules. */
export function canEditLocationChecklist(ctx: AssistantContext): boolean {
  return ctx.role === 'owner' || ctx.role === 'admin';
}

/** Front desk (owner, admin, or a coach with the staff preset) may check items off. */
export function canCheckChecklistItem(ctx: AssistantContext): boolean {
  return ctx.role === 'owner' || ctx.role === 'admin' || (ctx.role === 'coach' && ctx.isStaff);
}

/** HQ manages network default rules, including the locked flag. */
export function canManageHqChecklist(ctx: AssistantContext): boolean {
  return ctx.role === 'hq';
}
