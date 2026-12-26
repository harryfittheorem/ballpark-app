import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import type { Session } from '@supabase/supabase-js';
import { execution } from '@/lib/agent/requestScope';
import { liveResult, type Live } from '@/lib/agent/accessContext';
import { readAppRole, readTenantId } from '@/lib/auth';
import { defaultBearerLookup, type UserLookup } from '@/lib/mobileStaffAuth';
import { getRequestAuth, getSessionHint } from '@/lib/supabase/requestAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { runInOwnerScope, setRenderScope, activeOwnerScope, type OwnerScope } from './scopeStore';
import { OwnerScopeError, SCOPE_DENIED, assertInOwnerScope, collectRefs, type IdMap, type Ref } from './scopeGuard';

/**
 * Location limits for the owner portal. Every owner page, route handler and
 * server action goes through one of the three wrappers below, which verify the
 * owner's live access (the same source Agent Connectors use), refuse records
 * outside it before any side effect, and filter every read made while the
 * handler runs. Other roles pass through unchanged.
 */

export type OwnerAccess =
  | { state: 'not_owner' }
  | { state: 'scoped'; scope: OwnerScope }
  | { state: 'unassigned' }
  | { state: 'unverified' };
/** `rejected`: an owner token the auth server did not confirm. */
type RequestAccess = OwnerAccess | { state: 'rejected' };

export const NO_LOCATION = 'No location is assigned to your account. Ask your administrator to assign one.';
export const UNVERIFIED = 'Your location access could not be verified. Nothing was loaded or changed. Please try again.';
export const TENANT_WIDE_ONLY = 'This setting applies to every location, so only an owner with access to all locations can change it.';

/** Live access for one owner. Never answers "all locations" when it is unsure. */
async function readOwnerAccess(userId: string, tenantId: string | null): Promise<OwnerAccess> {
  try {
    const db = createServiceClient();
    const { data, error } = await liveResult(userId);
    if (error) return { state: 'unverified' };
    if (data === null || data === undefined) return { state: 'unassigned' };
    const live = data as Live;
    if (live.effectiveRole !== 'owner' || !live.tenantId || live.tenantId !== tenantId || !Array.isArray(live.locations)) return { state: 'unverified' };
    const ids = live.locations.filter((site) => site.tenantId === tenantId).map((site) => site.id).sort();
    let tenantWide = live.tenantWide === true;
    if (tenantWide) {
      const active = await db.from('locations').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('is_active', true);
      if (active.error || active.count === null) return { state: 'unverified' };
      tenantWide = active.count === ids.length;
    }
    if (!tenantWide && !ids.length) return { state: 'unassigned' };
    return { state: 'scoped', scope: { userId, tenantId, tenantWide, ids } };
  } catch {
    return { state: 'unverified' };
  }
}
export const ownerLiveAccess = cache(readOwnerAccess);

function claimsOwner(session: Session | null): boolean {
  if (!session) return false;
  const role = readAppRole(session);
  return role === 'owner' || (role === 'parent' && session.user?.app_metadata?.app_role === 'owner');
}

async function accessFor(session: Session | null, verify: () => Promise<string | null>): Promise<OwnerAccess> {
  if (!session || !claimsOwner(session)) return { state: 'not_owner' };
  const userId = await verify().catch(() => null);
  // A cookie names its own user. Trust only the one the auth server returned.
  if (!userId || userId !== session.user.id) return { state: 'unverified' };
  return ownerLiveAccess(userId, readTenantId(session));
}

/** Access for the signed-in portal session. */
export const cookieOwnerAccess = cache(async (): Promise<OwnerAccess> => {
  const verifying = getRequestAuth();
  const hint = await getSessionHint().catch(() => null);
  // Speculative read only. The same verified id must consume it below, and
  // readOwnerAccess independently checks role and tenant before using sites.
  if (hint?.userId && hint.tenantId && hint.role === 'owner')
    void liveResult(hint.userId).catch(() => undefined);
  const auth = await verifying;
  if (claimsOwner(auth.session)) {
    return accessFor(auth.session, async () => auth.user?.id ?? null);
  }
  return { state: 'not_owner' };
});

function bearerToken(req?: Request): string | null | undefined {
  const header = req?.headers?.get?.('authorization');
  if (header === null || header === undefined) return undefined;
  return header.match(/^Bearer ([^\s]+)$/i)?.[1] ?? null;
}

/**
 * Some handlers read the phone's bearer token and some read the cookie, so an
 * owner on either one is limited. Two different owners at once is refused.
 */
async function requestOwnerAccess(req: Request | undefined, lookup: UserLookup): Promise<RequestAccess> {
  const token = bearerToken(req);
  let bearer: OwnerAccess = { state: 'not_owner' };
  if (token) {
    // Decide from the token's own claim first, so other roles cost no lookup.
    const claimed = { access_token: token, user: {} } as Session;
    if (['owner', 'parent'].includes(readAppRole(claimed))) {
      const session = await lookup(token).catch(() => null);
      if (session) bearer = await accessFor(session, async () => session.user.id);
      // The handler may verify the token again and succeed where this failed,
      // so an owner token that could not be verified never reaches it.
      else if (readAppRole(claimed) === 'owner') return { state: 'rejected' };
    }
  }
  const hint = await getSessionHint().catch(() => ({ userId: null }));
  // A missing speculative hint is not proof that a cookie handler will see
  // no session (e.g. a transient refresh failure). Check on cookie routes.
  const cookie = hint.userId || !token ? await cookieOwnerAccess() : ({ state: 'not_owner' } as const);
  if (bearer.state === 'not_owner') return cookie;
  if (cookie.state === 'not_owner') return bearer;
  if (bearer.state !== 'scoped') return bearer;
  if (cookie.state !== 'scoped') return cookie;
  return bearer.scope.userId === cookie.scope.userId ? bearer : { state: 'unverified' };
}

const refusal = (status: number, error: string, code: string) =>
  Response.json({ error, code, notPerformed: true }, { status, headers: { 'Cache-Control': 'no-store' } });
export const scopeDenied = () => refusal(403, SCOPE_DENIED, 'location_scope_denied');

/** Every value of every key. Handlers read the first of a repeated key, so checking only one would miss the other. */
function everyValue(entries: Iterable<[string, unknown]>): Record<string, unknown[]> {
  const all: Record<string, unknown[]> = Object.create(null);
  for (const [key, value] of entries) (all[key] ??= []).push(value);
  return all;
}

/**
 * Everything the handler could read from the body. A handler picks its own
 * parser whatever the content type says, so the header is not trusted here.
 */
async function bodiesOf(req: Request): Promise<unknown[]> {
  if (['GET', 'HEAD'].includes(req.method) || typeof req.clone !== 'function') return [];
  // The handler reports a malformed body itself.
  const [json, form] = await Promise.all([
    req.clone().text().then(JSON.parse).catch(() => null),
    /form/i.test(req.headers.get('content-type') ?? '') ? req.clone().formData().then((data) => everyValue(data.entries())).catch(() => null) : null,
  ]);
  return [json, form].filter((body) => body !== null);
}

export interface RouteScope {
  /** Meaning of `id` or other loosely named keys on this route. `null` marks a key that is not a customer record. */
  ids?: IdMap;
  /** Changes something every location shares. `write` still lets owners read it. */
  tenantWide?: true | 'write';
  /** CRM routes: some keys mean something else there, and an isolated rehearsal (`preview=1`) has its own records. */
  crm?: true;
  /** Extra records this route names in its own way. */
  refs?: (input: { query: URLSearchParams; bodies: unknown[] }) => Ref[];
}

// The CRM handlers check these against the location they were given.
const CRM_IDS: IdMap = Object.fromEntries(
  ['event_id', 'item_id', 'resource_id', 'override_id', 'invite_id', 'assignment_id', 'order_id', 'charge_id', 'payment_id', 'video_id', 'camp_id'].map((key) => [key, null]),
);
/** Email routes name a parent only by address, once or in a list of recipients. */
export function parentEmailRefs({ bodies }: { bodies: unknown[] }): Ref[] {
  const rows = bodies.flatMap((body) => {
    const input = (body ?? {}) as { recipients?: unknown };
    return Array.isArray(input.recipients) ? [input, ...input.recipients] : [input];
  });
  return rows.flatMap((row) => {
    const email = (row as { parentEmail?: unknown } | null)?.parentEmail;
    return typeof email === 'string' && email.trim() ? [{ kind: 'family_email' as const, id: email.trim() }] : [];
  });
}

// Each handler keeps its own request type; the wrapper only forwards arguments.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (...args: any[]) => Promise<Response | undefined>;
export function ownerRoute<H extends Handler>(handler: H, options: RouteScope = {}): H {
  return (async (...args: unknown[]) => {
    // Agent calls arrive already checked against their grant and location.
    if (execution.getStore()) return handler(...args);
    const req = args[0] as Request | undefined;
    const lookup = typeof args[2] === 'function' ? (args[2] as UserLookup) : defaultBearerLookup;
    const access = await requestOwnerAccess(req, lookup);
    if (access.state === 'not_owner') return handler(...args);
    if (access.state === 'rejected') return refusal(401, 'Unauthorized', 'unauthorized');
    if (access.state === 'unassigned') return refusal(403, NO_LOCATION, 'no_location_assigned');
    if (access.state === 'unverified') return refusal(503, UNVERIFIED, 'location_access_unverified');
    const { scope } = access;
    if (!scope.tenantWide) {
      const write = !!req && !['GET', 'HEAD'].includes(req.method);
      if (options.tenantWide && (options.tenantWide === true || write)) return refusal(403, TENANT_WIDE_ONLY, 'location_scope_denied');
      try {
        const context = args[1] as { params?: unknown } | undefined;
        const params = ((await context?.params) ?? {}) as Record<string, unknown>;
        const ids = options.crm ? { ...CRM_IDS, ...options.ids } : options.ids;
        const query = req ? new URL(req.url).searchParams : new URLSearchParams();
        const bodies = req ? await bodiesOf(req) : [];
        const previews = query.getAll('preview');
        const rehearsal = options.crm && previews.length > 0 && previews.every((value) => value === '1');
        await assertInOwnerScope(scope, rehearsal ? [] : [
          ...collectRefs(params, ids),
          ...collectRefs(everyValue(query), ids),
          ...bodies.flatMap((body) => collectRefs(body, ids)),
          ...(options.refs?.({ query, bodies }) ?? []),
        ]);
      } catch (error) {
        if (error instanceof OwnerScopeError) return scopeDenied();
        return refusal(503, UNVERIFIED, 'location_access_unverified');
      }
    }
    return runInOwnerScope(scope, () => handler(...args));
  }) as H;
}

/** Sends an owner without usable access to the explanation page; otherwise limits this render. */
export async function requireOwnerPageScope(): Promise<OwnerScope | null> {
  const access = await cookieOwnerAccess();
  if (access.state === 'not_owner') return null;
  if (access.state === 'unassigned') redirect('/no-location');
  if (access.state === 'unverified') redirect('/no-location?reason=unverified');
  setRenderScope(access.scope);
  return access.scope;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = (props: any) => unknown;
export function ownerPage<P extends Page>(page: P, options: { ids?: IdMap; tenantWide?: true } = {}): P {
  return (async (props: { params?: Promise<Record<string, unknown>>; searchParams?: Promise<Record<string, unknown>> }) => {
    const scope = await requireOwnerPageScope();
    if (!scope) return page(props);
    if (!scope.tenantWide) {
      if (options.tenantWide) notFound();
      try {
        await assertInOwnerScope(scope, [
          ...collectRefs(await props?.params, options.ids),
          ...collectRefs(await props?.searchParams, options.ids),
        ]);
      } catch (error) {
        if (error instanceof OwnerScopeError) notFound();
        redirect('/no-location?reason=unverified');
      }
    }
    return runInOwnerScope(scope, () => page(props));
  }) as unknown as P;
}

export interface ActionScope {
  /** Names for positional arguments, in order. Objects and forms are read by their own keys. */
  args?: (string | null)[];
  ids?: IdMap;
  tenantWide?: true;
  /** Return the refusal in the action's own `{ ok: false, error }` shape instead of throwing. */
  soft?: true;
  /** Form actions report problems by redirecting to their page with `?error=`. */
  redirectTo?: string;
}
export function ownerAction<A extends unknown[], R>(options: ActionScope, action: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A): Promise<R> => {
    if (execution.getStore()) return action(...args);
    const refuse = (message: string): R => {
      if (options.redirectTo) redirect(`${options.redirectTo}?error=${encodeURIComponent(message)}`);
      if (options.soft) return { ok: false, error: message, message, notPerformed: true } as R;
      throw new OwnerScopeError(message);
    };
    const access = await cookieOwnerAccess();
    if (access.state === 'not_owner') return action(...args);
    if (access.state === 'unassigned') return refuse(NO_LOCATION);
    if (access.state === 'unverified') return refuse(UNVERIFIED);
    const { scope } = access;
    if (!scope.tenantWide) {
      if (options.tenantWide) return refuse(TENANT_WIDE_ONLY);
      const refs = args.flatMap((arg, i) => {
        const name = options.args?.[i];
        if (arg instanceof FormData) return collectRefs(everyValue(arg.entries()), options.ids);
        return arg && typeof arg === 'object' ? collectRefs(arg, options.ids) : name ? collectRefs({ [name]: arg }, options.ids) : [];
      });
      try {
        await assertInOwnerScope(scope, refs);
      } catch (error) {
        return refuse(error instanceof OwnerScopeError ? SCOPE_DENIED : UNVERIFIED);
      }
    }
    return runInOwnerScope(scope, () => action(...args));
  };
}

/** Checks a record a handler discovered itself. Does nothing unless the caller is limited. */
export async function requireInOwnerScope(refs: Ref[]): Promise<boolean> {
  const scope = activeOwnerScope();
  if (!scope) return true;
  try {
    await assertInOwnerScope(scope, refs);
    return true;
  } catch {
    return false;
  }
}
