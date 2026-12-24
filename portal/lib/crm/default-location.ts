import { PORTAL_LOCATION_COOKIE, pickPortalLocation } from '../portalLocation';

/**
 * Location to use when a CRM request names none. Prefers the location chosen in the
 * portal header (cookie), as long as the user is granted it, otherwise the first granted one.
 * Authorization is still checked by the caller against the granted list.
 */
export function defaultCRMLocation(request: Request, locations: { id: string }[]): string {
  const cookie = request.headers.get('cookie') || '';
  const match = new RegExp(`(?:^|;\\s*)${PORTAL_LOCATION_COOKIE}=([^;]+)`).exec(cookie);
  let value: string | undefined;
  if (match) {
    try { value = decodeURIComponent(match[1]); } catch { value = undefined; }
  }
  return pickPortalLocation(locations, value);
}
