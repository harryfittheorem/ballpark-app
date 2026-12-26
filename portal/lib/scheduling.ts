import { agentTarget } from '@/lib/agent/requestScope';
import { getStaffRequestAuth } from '@/lib/staffRequestAuth';
import { readAppRole, readTenantId } from '@/lib/auth';

/** Never use a service client or editable user_metadata for scheduling authority. */
export async function schedulingActor(request?: Request) {
  const auth = await getStaffRequestAuth(request);
  const client = auth?.client;
  const user = auth?.user ?? null;
  const session = auth?.session ?? null;
  const role = readAppRole(session);
  const tenantId = agentTarget(user?.id)?.tenantId ?? readTenantId(session);
  if (!client || !user || !tenantId || !['owner', 'admin', 'coach', 'super_admin'].includes(role)) {
    throw new Error('Not authorized. Sign in with a tenant-scoped staff account.');
  }
  return { client, tenantId, role, userId: user.id };
}

export async function requireSchedulingLocation(locationId: string, allowCoach = false, request?: Request) {
  const actor = await schedulingActor(request);
  if (!allowCoach && actor.role === 'coach') throw new Error('Not authorized to schedule.');
  const { data, error } = await actor.client.rpc('can_manage_booking_location', {
    p_tenant_id: actor.tenantId, p_location_id: locationId,
  });
  if (error || data !== true) throw new Error('Location not authorized.');
  return actor;
}
