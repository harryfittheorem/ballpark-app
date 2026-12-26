import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';

export type HQSuperAdminAuth = {
  userId: string;
  email: string;
};

/**
 * Verify the caller is an authenticated HQ super-admin using BOTH the cookie
 * session JWT claim AND a DB lookup in `public.super_admins`.
 */
export async function assertHQSuperAdmin(): Promise<HQSuperAdminAuth | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (readAppRole(session) !== 'super_admin') return null;

  const service = createServiceClient();
  const { data: saRow } = await service
    .from('super_admins')
    .select('id')
    .eq('user_id', user.id)
    .maybeSingle();

  if (!saRow) return null;

  return {
    userId: user.id,
    email: user.email ?? '',
  };
}

export type OwnerAuth = {
  userId: string;
  email: string;
  tenantId: string;
  role: 'owner' | 'admin';
};

/**
 * Verify the caller is an authenticated location owner (or admin when allowed)
 * with a verified tenant_id in their session JWT.
 */
export async function assertOwnerApiAuth(opts?: {
  allowAdmin?: boolean;
}): Promise<OwnerAuth | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const role = readAppRole(session);
  const allowed = opts?.allowAdmin ? role === 'owner' || role === 'admin' : role === 'owner';
  if (!allowed) return null;

  const tenantId = readTenantId(session);
  if (!tenantId) return null;

  return {
    userId: user.id,
    email: user.email ?? '',
    tenantId,
    role: role as 'owner' | 'admin',
  };
}
