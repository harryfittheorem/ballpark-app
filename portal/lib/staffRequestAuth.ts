import { scopedTransport } from '@/lib/agent/scopedFetch';
import { createClient as createSupabaseClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';

import { readAppRole, readTenantId } from '@/lib/auth';
import { authenticateStaffRequest } from '@/lib/mobileStaffAuth';
import { getRequestAuth } from '@/lib/supabase/requestAuth';

export interface StaffRequestAuth {
  client: SupabaseClient;
  user: User;
  session: Session;
}

/** Cookie session for the portal, or a verified Bearer token from the phone. */
export async function getStaffRequestAuth(request?: Request): Promise<StaffRequestAuth | null> {
  const authorization = request?.headers.get('authorization') ?? null;
  if (authorization) {
    const session = await authenticateStaffRequest(request!);
    if (!session?.access_token || !session.user) return null;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anon) return null;
    const client = createSupabaseClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { ...scopedTransport().global, headers: { Authorization: `Bearer ${session.access_token}` } },
    });
    return { client, user: session.user, session };
  }
  const cookie = await getRequestAuth();
  if (!cookie.user || !cookie.session) return null;
  return { client: cookie.client as unknown as SupabaseClient, user: cookie.user, session: cookie.session };
}

export function staffRoleAndTenant(session: Session): { role: ReturnType<typeof readAppRole>; tenantId: string | null } {
  return { role: readAppRole(session), tenantId: readTenantId(session) };
}
