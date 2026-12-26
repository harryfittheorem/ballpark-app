import { cache } from 'react';
import { cookies } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { pickPortalLocation, PORTAL_LOCATION_COOKIE, type PortalLocation } from '@/lib/portalLocation';

/** Active locations for a tenant. Used by layouts that verify owner access separately. */
export async function fetchActiveTenantLocations(
  client: SupabaseClient,
  tenantId: string,
): Promise<PortalLocation[]> {
  const { data, error } = await client
    .from('locations')
    .select('id, name')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .order('name');
  if (error || !data) return [];
  return data.filter(
    (location): location is PortalLocation =>
      typeof location.id === 'string' && typeof location.name === 'string',
  );
}

/** Locations this signed-in staff member may use. Read only, cached per request. */
export const listPortalLocations = cache(async (): Promise<PortalLocation[]> => {
  try { return (await assistantContextFromCookies()).allowedLocations.map(({id,name})=>({id,name})); }
  catch { return []; }
});

export async function readPortalLocation(): Promise<string> {
  const locations = await listPortalLocations();
  return pickPortalLocation(locations, (await cookies()).get(PORTAL_LOCATION_COOKIE)?.value);
}
