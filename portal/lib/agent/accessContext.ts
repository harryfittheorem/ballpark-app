import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AppRole } from '@/lib/auth';
import { assertReachable } from './unavailable';
import type { ActiveGrant } from './grants';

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
export async function liveAccess(userId: string): Promise<Live> {
  const { data, error } = await createServiceClient().rpc('agent_live_access', { p_user: userId });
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
export function resolveAccessContext(
  userId: string,
  userClient: SupabaseClient,
  role: AppRole,
  tenant: string | null,
  live: Live,
  grant?: ActiveGrant,
  selection?: string,
) {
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
