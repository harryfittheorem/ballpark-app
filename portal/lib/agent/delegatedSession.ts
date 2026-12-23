import { AsyncLocalStorage } from 'node:async_hooks';
import { createServerClient } from '@supabase/ssr';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { authUnreachable } from './unavailable';

/**
 * Delegated sessions let an authorized agent run the SAME server code the
 * portal runs, as the person who delegated to it.
 *
 * For each grant the portal server mints a short-lived Supabase session for
 * the delegating person (admin magic-link, verified server-side; no email is
 * sent). The session is held only in server memory and is never returned to
 * the agent. While an agent operation runs, `createClient()` reads this
 * session instead of browser cookies, so every existing route handler, RLS
 * policy and RPC applies the person's CURRENT role, tenant and location
 * grants. Nothing here adds permissions.
 */

type Cookie = { name: string; value: string };
export interface DelegatedCookieStore {
  getAll(): Cookie[];
  set(name: string, value: string, options?: unknown): void;
}

const storage = new AsyncLocalStorage<DelegatedCookieStore>();

/** The delegated cookie store for the current async scope, if any. */
export function delegatedCookieStore(): DelegatedCookieStore | null {
  return storage.getStore() ?? null;
}

export function runDelegated<T>(store: DelegatedCookieStore, fn: () => Promise<T>): Promise<T> {
  return storage.run(store, fn);
}

function memoryStore(): DelegatedCookieStore {
  const jar = new Map<string, string>();
  return {
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
    set: (name, value) => { if (value) jar.set(name, value); else jar.delete(name); },
  };
}

interface Minted { client?: ReturnType<typeof createSupabaseClient>; accessToken: string; refreshToken: string; mintedAt: number; expiresAt: number; userId: string }

/**
 * Minted sessions are reused for at most 30 seconds. A role, tenant or
 * location change (or account removal) therefore takes effect for agents
 * within 30 seconds even without revocation; revocation and emergency stop
 * take effect immediately because they are checked on every request.
 */
export const DELEGATED_SESSION_REUSE_MS = 30_000;
const minted = new Map<string, Minted>();

function anonClient() {
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function mint(userId: string): Promise<Minted> {
  const admin = createServiceClient();
  const { data: found, error: userError } = await admin.auth.admin.getUserById(userId);
  if (authUnreachable(userError)) throw new DelegationError(503, 'Could not start a delegated session right now.');
  const user = found?.user;
  if (userError || !user?.email) throw new DelegationError(401, 'The person who connected this agent no longer has an active account.');
  const banned = (user as { banned_until?: string | null }).banned_until;
  if (banned && new Date(banned).getTime() > Date.now()) throw new DelegationError(401, 'The person who connected this agent is suspended.');
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: user.email });
  const hashed = link?.properties?.hashed_token;
  if (linkError || !hashed) throw new DelegationError(503, 'Could not start a delegated session right now.');
  const { data: verified, error: verifyError } = await anonClient().auth.verifyOtp({ token_hash: hashed, type: 'magiclink' });
  const session = verified?.session;
  if (verifyError || !session || session.user.id !== userId) throw new DelegationError(503, 'Could not start a delegated session right now.');
  return {
    accessToken: session.access_token, refreshToken: session.refresh_token, userId,
    mintedAt: Date.now(), expiresAt: (session.expires_at ?? Math.floor(Date.now() / 1000) + 3600) * 1000,
  };
}

async function endSession(entry: Minted | undefined) {
  if (!entry) return;
  try { await createServiceClient().auth.admin.signOut(entry.accessToken, 'local'); } catch { /* Expires within the hour regardless. */ }
}

/** Drop and sign out the cached server session for a grant (revocation, stop, rotation). */
export async function forgetDelegatedSession(grantId: string) {
  const entry = minted.get(grantId);
  minted.delete(grantId);
  await endSession(entry);
}

// Local cache eviction complements live database authorization on every instance.
export async function forgetActorSessions(userId:string) {
  await Promise.all([...minted].filter(([,session])=>session.userId===userId).map(([id])=>forgetDelegatedSession(id)));
}
export async function forgetCoachSessions(coachId:string){
  const {data}=await createServiceClient().from('coaches').select('user_id').eq('id',coachId).maybeSingle();
  if(data?.user_id)await forgetActorSessions(data.user_id);
}

export class DelegationError extends Error {
  constructor(public status: 401 | 403 | 503, message: string) { super(message); }
}

/**
 * Sessions being minted right now, per grant. Concurrent first requests (an
 * MCP client opening with connection_info, get_today and get_schedule in
 * parallel) share ONE mint. Without this each request minted its own session
 * and signed out the one the others had just stored, so their setSession
 * failed with "Could not start a delegated session right now."
 */
const minting = new Map<string, Promise<Minted>>();
/** A replaced session may still be in use by an in-flight request; end it only after that request can finish. */
const RETIRE_AFTER_MS = 2 * 60_000;

function retire(entry: Minted | undefined) {
  if (!entry) return;
  const timer = setTimeout(() => { void endSession(entry); }, RETIRE_AFTER_MS);
  (timer as { unref?: () => void }).unref?.();
}

function fresh(entry: Minted | undefined, userId: string, now: number): entry is Minted {
  return !!entry && entry.userId === userId && now - entry.mintedAt <= DELEGATED_SESSION_REUSE_MS && entry.expiresAt - now >= 10 * 60_000;
}

/** Unexpected auth-client exceptions become a 503, never an unhandled HTTP 500. */
async function mintOrUnavailable(userId: string): Promise<Minted> {
  try {
    return await mint(userId);
  } catch (error) {
    if (error instanceof DelegationError) throw error;
    throw new DelegationError(503, 'Could not start a delegated session right now.');
  }
}

async function currentSession(grantId: string, userId: string, force = false): Promise<Minted> {
  const cached = minted.get(grantId);
  if (!force && fresh(cached, userId, Date.now())) return cached;
  const pending = minting.get(grantId);
  if (pending) {
    const shared = await pending;
    if (shared.userId !== userId) throw new DelegationError(401,'Connection identity changed.');
    return shared;
  }
  const job = (async () => {
    let entry: Minted;
    try {
      entry = await mintOrUnavailable(userId);
    } catch (error) {
      // One retry for transient auth-server hiccups; account problems (401) are final.
      if (error instanceof DelegationError && error.status === 503) entry = await mintOrUnavailable(userId);
      else throw error;
    }
    const previous = minted.get(grantId);
    minted.set(grantId, entry);
    if (previous && previous.accessToken !== entry.accessToken) retire(previous);
    return entry;
  })();
  minting.set(grantId, job);
  try { return await job; } finally { minting.delete(grantId); }
}

// One initialization per minted session, never share mutable cookies between calls.
const initialized = new WeakMap<Minted, Promise<DelegatedCookieStore | null>>();
async function storeFor(entry: Minted) {
  let job = initialized.get(entry);
  if (!job) { job = initialize(entry); initialized.set(entry,job); }
  const original = await job;
  if (!original) return null;
  const copy = memoryStore();
  for (const {name,value} of original.getAll()) copy.set(name,value);
  return copy;
}
async function initialize(entry: Minted): Promise<DelegatedCookieStore | null> {
  const store = memoryStore();
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (cookies: { name: string; value: string }[]) => cookies.forEach(({ name, value }) => store.set(name, value)),
    },
  });
  const { error } = await client.auth.setSession({ access_token: entry.accessToken, refresh_token: entry.refreshToken })
    .catch((cause: unknown) => ({ error: cause }));
  return error ? null : store;
}

/** A cookie store holding a fresh delegated session for this grant. */
export async function delegatedStoreFor(grantId: string, userId: string): Promise<{ store: DelegatedCookieStore; accessToken: string; client: ReturnType<typeof createSupabaseClient> }> {
  let entry = await currentSession(grantId, userId);
  let store = await storeFor(entry);
  if (!store) {
    // The cached session was ended elsewhere (sign-out, rotation): mint once more before giving up.
    if (minted.get(grantId)?.accessToken === entry.accessToken) minted.delete(grantId);
    entry = await currentSession(grantId, userId, true);
    store = await storeFor(entry);
  }
  if (!store) {
    if (minted.get(grantId)?.accessToken === entry.accessToken) minted.delete(grantId);
    throw new DelegationError(503, 'Could not start a delegated session right now.');
  }
  // Only the immutable bearer transport is shared. Scope, verified user,
  // grant, cookies and every live access check remain per invocation.
  const client = entry.client ??= createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${entry.accessToken}` } },
  });
  return { store, accessToken: entry.accessToken, client };
}
