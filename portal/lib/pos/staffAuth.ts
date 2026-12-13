import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole, readTenantId } from '@/lib/auth';

export type StaffPosAuthResult =
  | { ok: true; userId: string; role: 'owner' | 'admin' | 'super_admin'; tenantId: string }
  | { ok: false; response: NextResponse };

/**
 * Verifies the caller is an authenticated owner, admin, or super_admin with a valid tenantId.
 * Uses cookie-based getRequestAuth() (single verified getUser() call).
 */
export async function requireStaffPosAuth(): Promise<StaffPosAuthResult> {
  const { user, session } = await getRequestAuth();
  if (!user || !session) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  let role = readAppRole(session);
  if (role === 'parent' && user.app_metadata?.app_role) {
    const meta = String(user.app_metadata.app_role);
    if (meta === 'owner' || meta === 'admin' || meta === 'super_admin' || meta === 'coach') {
      role = meta;
    }
  }

  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return { ok: false, response: NextResponse.json({ error: 'Forbidden — staff access required' }, { status: 403 }) };
  }

  const tenantId = readTenantId(session);
  if (!tenantId) {
    return { ok: false, response: NextResponse.json({ error: 'Missing tenant context' }, { status: 401 }) };
  }

  return { ok: true, userId: user.id, role, tenantId };
}
