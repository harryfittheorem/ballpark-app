'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { PORTAL_LOCATION_COOKIE, PORTAL_LOCATION_MAX_AGE } from '@/lib/portalLocation';
import { listPortalLocations } from '@/lib/portalLocations';

export async function setPortalLocation(locationId: string) {
  const locations = await listPortalLocations();
  if (!locations.some(location => location.id === locationId)) {
    throw new Error('Location not authorized.');
  }
  const store = await cookies();
  store.set(PORTAL_LOCATION_COOKIE, locationId, {
    path: '/',
    maxAge: PORTAL_LOCATION_MAX_AGE,
    sameSite: 'lax',
    httpOnly: true,
  });
  revalidatePath('/', 'layout');
}
