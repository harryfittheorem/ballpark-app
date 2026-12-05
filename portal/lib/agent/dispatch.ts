import { NextRequest } from 'next/server';
import type { CapabilityGroup } from './scopes';
import { AGENT_CEILING_HEADER } from './ceiling';

export { AGENT_CEILING_HEADER, ceilingDenial } from './ceiling';

/**
 * In-process dispatch to the portal's EXISTING route handlers. The agent
 * never chooses an endpoint: only the fixed routes below can be reached, and
 * each handler runs its own sign-in, role, tenant, location, consent and
 * business checks against the delegating person's session.
 */

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Module = Record<string, unknown>;

export interface RouteSpec {
  method: 'GET' | 'POST' | 'PATCH';
  pattern: RegExp;
  /** Capability group for optional owner-chosen narrowing. */
  group: CapabilityGroup;
  /** Repeating the same request cannot double its effect (set-style write or server dedupe). */
  replaySafe: boolean;
  load: () => Promise<Module>;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export const ROUTES: RouteSpec[] = [
  // Scheduling
  { method: 'POST', pattern: /^\/api\/bookings\/cancel$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/bookings/cancel/route') },
  { method: 'POST', pattern: /^\/api\/bookings\/attendance$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/bookings/attendance/route') },
  // request_id = operation id, so the booking RPC itself deduplicates retries.
  { method: 'POST', pattern: /^\/api\/owner\/bookings\/create$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/owner/bookings/create/route') },
  { method: 'POST', pattern: /^\/api\/owner\/bookings\/series$/, group: 'scheduling', replaySafe: true, load: () => import('@/app/api/owner/bookings/series/route') },
  { method: 'POST', pattern: /^\/api\/owner\/scheduling$/, group: 'scheduling', replaySafe: false, load: () => import('@/app/api/owner/scheduling/route') },
  // Memberships and member records
  { method: 'POST', pattern: /^\/api\/owner\/memberships\/pause$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/owner/memberships/pause/route') },
  { method: 'POST', pattern: /^\/api\/memberships\/resume$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/memberships/resume/route') },
  { method: 'PATCH', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/update$`), group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/memberships/[id]/update/route') },
  { method: 'POST', pattern: /^\/api\/owner\/members\/competition-level$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/members/competition-level/route') },
  { method: 'POST', pattern: /^\/api\/owner\/members\/exit-interview$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/members/exit-interview/route') },
  { method: 'POST', pattern: /^\/api\/owner\/cancellation-reason$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/cancellation-reason/route') },
  { method: 'POST', pattern: /^\/api\/owner\/engagement-tracking$/, group: 'memberships', replaySafe: true, load: () => import('@/app/api/owner/engagement-tracking/route') },
  { method: 'POST', pattern: /^\/api\/owner\/packs\/assign$/, group: 'memberships', replaySafe: false, load: () => import('@/app/api/owner/packs/assign/route') },
  // Payments
  { method: 'POST', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/retry-payment$`), group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/memberships/[id]/retry-payment/route') },
  { method: 'POST', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/billing-date$`), group: 'payments', replaySafe: false, load: () => import('@/app/api/owner/memberships/[id]/billing-date/route') },
  { method: 'POST', pattern: new RegExp(`^/api/owner/memberships/(?<id>${UUID})/reset-failure-count$`), group: 'payments', replaySafe: true, load: () => import('@/app/api/owner/memberships/[id]/reset-failure-count/route') },
  { method: 'POST', pattern: /^\/api\/memberships\/activate$/, group: 'payments', replaySafe: false, load: () => import('@/app/api/memberships/activate/route') },
  { method: 'POST', pattern: /^\/api\/owner\/payments\/waive$/, group: 'payments', replaySafe: true, load: () => import('@/app/api/owner/payments/waive/route') },
  // Messaging
  { method: 'POST', pattern: /^\/api\/owner\/members\/message$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/members/message/route') },
  { method: 'POST', pattern: /^\/api\/owner\/send-reengagement$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/send-reengagement/route') },
  { method: 'POST', pattern: /^\/api\/owner\/send-renewal-reminder$/, group: 'messaging', replaySafe: false, load: () => import('@/app/api/owner/send-renewal-reminder/route') },
  // Administration
  { method: 'POST', pattern: /^\/api\/owner\/settings\/invite-staff$/, group: 'admin', replaySafe: false, load: () => import('@/app/api/owner/settings/invite-staff/route') },
  { method: 'POST', pattern: /^\/api\/owner\/settings\/staff-access$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/settings/staff-access/route') },
  { method: 'POST', pattern: /^\/api\/owner\/settings\/notifications$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/settings/notifications/route') },
  { method: 'POST', pattern: /^\/api\/owner\/settings\/location$/, group: 'admin', replaySafe: true, load: () => import('@/app/api/owner/settings/location/route') },
  // CRM (command keys = operation id, so the CRM RPCs deduplicate retries)
  { method: 'POST', pattern: /^\/api\/crm$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/route') },
  { method: 'GET', pattern: /^\/api\/crm$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/route') },
  { method: 'POST', pattern: /^\/api\/crm\/suite$/, group: 'crm', replaySafe: true, load: () => import('@/app/api/crm/suite/route') },
  { method: 'GET', pattern: /^\/api\/crm\/suite$/, group: 'read', replaySafe: true, load: () => import('@/app/api/crm/suite/route') },
  // Reporting
  { method: 'GET', pattern: /^\/api\/owner\/marketing\/meta$/, group: 'read', replaySafe: true, load: () => import('@/app/api/owner/marketing/meta/route') },
];

export function routeFor(method: string, path: string): { spec: RouteSpec; params: Record<string, string> } | null {
  for (const spec of ROUTES) {
    if (spec.method !== method) continue;
    const match = spec.pattern.exec(path);
    if (match) return { spec, params: { ...(match.groups ?? {}) } };
  }
  return null;
}

export interface DispatchResult { status: number; body: unknown }

function isRedirect(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
}

/** Call an allow-listed route handler. Must run inside runDelegated(). */
export async function dispatch(origin: string, method: 'GET' | 'POST' | 'PATCH', pathWithQuery: string, body: unknown, operationId: string, maxAmountCents?: number | null): Promise<DispatchResult> {
  const path = pathWithQuery.split('?')[0];
  const found = routeFor(method, path);
  if (!found) return { status: 403, body: { error: 'That operation is not available to agents.' } };
  const mod = await found.spec.load();
  const handler = mod[method] as Handler | undefined;
  if (typeof handler !== 'function') return { status: 405, body: { error: 'Method not supported' } };
  const request = new NextRequest(`${origin}${pathWithQuery}`, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': operationId, 'x-clubhouse-agent-operation': operationId, ...(typeof maxAmountCents === 'number' ? { [AGENT_CEILING_HEADER]: String(maxAmountCents) } : {}) },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  try {
    const response = await handler(request, { params: Promise.resolve(found.params) });
    const text = await response.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { text: text.slice(0, 500) }; }
    return { status: response.status, body: parsed };
  } catch (error) {
    // Owner-only pages redirect non-owners; for an agent that is a permission refusal.
    if (isRedirect(error)) return { status: 403, body: { error: 'Your account’s current role does not allow this operation.' } };
    throw error;
  }
}
