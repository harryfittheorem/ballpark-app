import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { scopedTransport } from '@/lib/agent/scopedFetch';
import { authenticateStaffRequest } from '@/lib/mobileStaffAuth';

/**
 * The phone's equivalent of the cookie client: a Supabase client that runs as
 * the signed-in staff member, so RLS and auth.uid() behave as they do on web.
 * Routes call this only when an Authorization header is present.
 */
export async function phoneStaff(req: Request): Promise<{
  session: Awaited<ReturnType<typeof authenticateStaffRequest>>;
  client: SupabaseClient;
}> {
  const session = await authenticateStaffRequest(req);
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { ...scopedTransport().global, headers: session ? { Authorization: `Bearer ${session.access_token}` } : {} },
  });
  return { session, client };
}
