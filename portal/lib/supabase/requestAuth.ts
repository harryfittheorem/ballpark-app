import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { getCoachCapabilities, readTenantId } from '@/lib/auth';
import { authUnreachable } from '@/lib/agent/unavailable';

/**
 * Request-scoped auth. Layouts and pages render in parallel, so without this
 * each of them verified the same user with its own auth-server round trip.
 * React `cache` shares one verification per server request; it never crosses
 * requests or users.
 *
 * `user` comes from getUser() (verified by the auth server, exactly as
 * before). `session` is read afterwards, as every caller already did.
 */
export const getRequestAuth = cache(async () => {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  const verifiedUser = error ? null : user;
  const { data: { session } } = await client.auth.getSession();
  // `unavailable`: the auth server gave no answer, so `user` is null without being rejected.
  return { client, user: verifiedUser, session, unavailable: authUnreachable(error) };
});

/**
 * Unverified hint read from the session cookie, with no network call. Only
 * use it to start reads early; never return or render their result unless
 * the verified context resolves to the same value.
 */
export const getSessionHint = cache(async () => {
  const client = await createClient();
  const { data: { session } } = await client.auth.getSession();
  return { userId: session?.user?.id ?? null, tenantId: readTenantId(session) };
});

/** One coach-capabilities lookup per request (layout and page share it). */
export const getRequestCoachCapabilities = cache(async (userId: string) => {
  const { client } = await getRequestAuth();
  return getCoachCapabilities(client, userId);
});
