import { cookies } from 'next/headers';
import { schedulingActor } from '@/lib/scheduling';
import { pickPortalLocation, PORTAL_LOCATION_COOKIE, type PortalLocation } from '@/lib/portalLocation';

/** Locations this signed-in staff member may use. Read only. */
export async function listPortalLocations(): Promise<PortalLocation[]> {
  const { client, tenantId, role, userId } = await schedulingActor();
  const { data, error } = await client.from('locations').select('id, name').eq('tenant_id', tenantId).eq('is_active', true).order('name');
  if (error || !data) return [];
  const locations = data.filter((location): location is PortalLocation => typeof location.id === 'string' && typeof location.name === 'string');
  if (role === 'owner' || role === 'super_admin') return locations;
  const grants = await client.from('staff_locations').select('location_id').eq('user_id', userId);
  if (grants.error) return [];
  const allowed = new Set((grants.data ?? []).map(row => row.location_id));
  return locations.filter(location => allowed.has(location.id));
}

export async function readPortalLocation(): Promise<string> {
  const locations = await listPortalLocations();
  return pickPortalLocation(locations, (await cookies()).get(PORTAL_LOCATION_COOKIE)?.value);
}
