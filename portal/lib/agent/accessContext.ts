import { cache } from 'react';
import { once } from '@/lib/performance';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AppRole } from '@/lib/auth';
import { assertReachable } from './unavailable';
import type { ActiveGrant } from './grants';
import { isTeamRole, type TeamRole } from './scopes';

export type EffectiveRole = 'super_admin' | 'owner' | 'admin' | 'staff' | 'instructor';
export type Site = { id: string; name: string; tenantId: string; tenantName: string };
export type Live = {
  effectiveRole: EffectiveRole;
  locations: Site[];
  tenantId: string | null;
  coachId: string | null;
  email: string | null;
  tenantWide: boolean;
};
export class AssistantAccessError extends Error {
  constructor(
    public status: 401 | 403,
    message: string,
    public code = 'forbidden',
    /** Why a connection, not a role, refused. */
    public connection?: 'stopped' | 'revoked' | 'limited',
  ) {
    super(message);
  }
}
export function outside(): never {
  throw new AssistantAccessError(403, 'That is outside your assigned location(s).', 'location_scope_denied');
}
export const liveResult = cache((userId: string) => once('live:'+userId, async () =>
  await createServiceClient().rpc('agent_live_access', { p_user: userId })));
export async function liveAccess(userId: string, fresh=false): Promise<Live> {
  const { data, error } = fresh ? await createServiceClient().rpc('agent_live_access',{p_user:userId}) : await liveResult(userId);
  assertReachable('live_access', error);
  if (
    error ||
    !data ||
    !['super_admin', 'owner', 'admin', 'staff', 'instructor'].includes(data.effectiveRole) ||
    !Array.isArray(data.locations)
  )
    throw new AssistantAccessError(403, 'Current staff access could not be verified.');
  return data;
}
type Acting = {
  userId: string;
  userClient: SupabaseClient;
  email: string | null;
  coachId: string | null;
  tenantId: string | null;
  role: 'hq' | 'owner' | 'admin' | 'coach';
  isStaff: boolean;
  effectiveRole: EffectiveRole;
  allowedLocations: Site[];
  effectiveLocationIds: string[];
  network: boolean;
  tenantWide: boolean;
  grant?: ActiveGrant;
};
/**
 * A shared team token acts as its own role at its own locations. The issuer is
 * already verified as an active superadmin. It is never network-wide or
 * business-wide, carries no coach identity and never exposes the issuer's email.
 */
export function teamContext(
  userId: string,
  userClient: SupabaseClient,
  teamRole: TeamRole,
  locations: Site[],
  grant: ActiveGrant,
): Acting {
  if (!locations.length)
    throw new AssistantAccessError(403, 'This token has no active authorized locations.', 'location_scope_denied');
  const tenants = new Set(locations.map((l) => l.tenantId));
  return {
    userId,
    userClient,
    email: null,
    coachId: null,
    // Across businesses each call is still run one location, so one business, at a time.
    tenantId: teamRole !== 'super_admin' && tenants.size === 1 ? locations[0].tenantId : null,
    role: teamRole === 'super_admin' ? 'hq' : teamRole === 'staff' ? 'coach' : teamRole,
    isStaff: teamRole === 'staff',
    effectiveRole: teamRole,
    allowedLocations: locations,
    effectiveLocationIds: locations.map((l) => l.id).sort(),
    network: false,
    tenantWide: false,
    grant,
  };
}
export function resolveAccessContext(
  userId: string,
  userClient: SupabaseClient,
  role: AppRole,
  tenant: string | null,
  live: Live,
  grant?: ActiveGrant,
  selection?: string,
): Acting {
  if (grant && grant.teamRole != null) {
    const { teamRole } = grant;
    if (
      !isTeamRole(teamRole) ||
      role !== 'super_admin' ||
      live.effectiveRole !== 'super_admin' ||
      grant.userId !== userId ||
      !grant.locationIds?.length
    )
      throw new AssistantAccessError(403, 'This team token is no longer valid. Ask HQ for a new one.');
    return teamContext(
      userId,
      userClient,
      teamRole,
      live.locations.filter((s) => grant.locationIds!.includes(s.id) && (!selection || selection === s.id)),
      grant,
    );
  }
  const { effectiveRole, tenantId, coachId, email } = live;
  const expected = effectiveRole === 'instructor' || effectiveRole === 'staff' ? 'coach' : effectiveRole;
  if (
    role === 'parent' ||
    role !== expected ||
    (role !== 'super_admin' && (!tenantId || tenantId !== tenant)) ||
    (grant && (grant.userId !== userId || (grant.tenantId !== tenantId && role !== 'super_admin')))
  )
    throw new AssistantAccessError(403, 'Account permissions changed. Sign in again.');
  const locations = live.locations.filter(
    (s) =>
      (!tenantId || s.tenantId === tenantId) &&
      (!grant?.tenantId || s.tenantId === grant.tenantId) &&
      (!grant || grant.locationIds === null || grant.locationIds?.includes(s.id)) &&
      (!selection || selection === s.id),
  );
  if (!locations.length)
    throw new AssistantAccessError(
      403,
      'This token has no active authorized locations.',
      'location_scope_denied',
    );
  const network =
    role === 'super_admin' && !grant?.tenantId && !selection && (!grant || grant.locationIds === null);
  return {
    userId,
    userClient,
    email,
    coachId,
    tenantId,
    role: role === 'super_admin' ? ('hq' as const) : role,
    isStaff: effectiveRole === 'staff',
    effectiveRole,
    allowedLocations: locations,
    effectiveLocationIds: locations.map((l) => l.id).sort(),
    network,
    tenantWide: !!live.tenantWide && locations.length === live.locations.length,
    grant,
  };
}
