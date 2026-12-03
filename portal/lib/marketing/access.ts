/**
 * Who may open Marketing, and how the location list is labeled.
 * Owners keep their existing location grants. Admins see every location
 * in their tenant. Super admins see every tenant, grouped by name.
 */

export type MarketingRole = 'owner' | 'admin' | 'super_admin';

export function marketingRole(jwtRole: string | null | undefined, metadataRole: unknown): MarketingRole | null {
  const claimed = jwtRole === 'parent' && typeof metadataRole === 'string' ? metadataRole : jwtRole;
  if (claimed === 'owner' || claimed === 'admin' || claimed === 'super_admin') return claimed;
  return null;
}

export interface LocationChoice {
  id: string;
  name: string;
  tenant_name?: string | null;
}

export function locationGroups<T extends LocationChoice>(locations: T[]): Array<{ tenant: string; locations: T[] }> | null {
  const named = locations.filter((location) => location.tenant_name);
  const names = new Set(named.map((location) => location.tenant_name));
  if (names.size < 2) return null;
  const groups = new Map<string, T[]>();
  for (const location of locations) {
    const tenant = location.tenant_name?.trim() || 'Unknown tenant';
    const rows = groups.get(tenant) ?? [];
    rows.push(location);
    groups.set(tenant, rows);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tenant, rows]) => ({ tenant, locations: rows }));
}
