/** App-level location. A display choice for this browser, not an authorization grant. */

export const PORTAL_LOCATION_COOKIE = 'portal-location';
export const PORTAL_LOCATION_MAX_AGE = 60 * 60 * 24 * 365;

export interface PortalLocation {
  id: string;
  name: string;
}

export function pickPortalLocation(locations: { id: string }[], cookieValue: string | null | undefined): string {
  if (cookieValue && locations.some(location => location.id === cookieValue)) return cookieValue;
  return locations[0]?.id ?? '';
}
