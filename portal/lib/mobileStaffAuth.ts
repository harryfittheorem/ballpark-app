import type { Session } from '@supabase/supabase-js';

import { readAppRole, readTenantId } from '@/lib/auth';

export type StaffAuth =
  | { ok: true; session: Session; role: 'owner' | 'admin'; tenantId: string; userId: string }
  | { ok: false; status: 401 | 403; error: string };

/** Verifies the bearer token with Supabase Auth. A bad token never falls through to cookies. */
export type UserLookup = (token: string) => Promise<Session | null>;

export async function defaultBearerLookup(token: string): Promise<Session | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return null;
  return { access_token: token, user: data.user } as Session;
}

/**
 * Owner and admin routes used by the phone. An Authorization header is the
 * mobile access token. No header means the portal cookie session.
 */
export async function authenticateStaffRequest(req: Request, lookup: UserLookup = defaultBearerLookup): Promise<Session | null> {
  const authorization = req.headers.get('authorization');
  if (authorization !== null) {
    const token = authorization.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) return null;
    return lookup(token);
  }
  const { createClient } = await import('@/lib/supabase/server');
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const { data, error } = await supabase.auth.getUser(session.access_token);
  return error || !data.user ? null : session;
}

/**
 * True only for requests that carry an Authorization header (the phone). Web
 * and delegated-agent requests keep each route's own session handling.
 */
export function hasAuthorizationHeader(req: Request): boolean {
  return req.headers?.get('authorization') != null;
}

export async function requireOwnerAdmin(req: Request, lookup?: UserLookup): Promise<StaffAuth> {
  const session = await authenticateStaffRequest(req, lookup);
  if (!session) return { ok: false, status: 401, error: 'Unauthorized' };
  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return { ok: false, status: 403, error: 'Forbidden' };
  const tenantId = readTenantId(session);
  if (!tenantId) return { ok: false, status: 401, error: 'No tenant in session' };
  return { ok: true, session, role, tenantId, userId: session.user.id };
}
