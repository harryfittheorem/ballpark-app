/**
 * Pure rules for location → Meta ad account links.
 * Safe to import from client components. No tokens and no database calls.
 */
import { normalizeAdAccountId } from './accounts';

export const AD_ACCOUNT_HELP =
  "Don't see your account? Share your ad account with FITT Coaching as a partner (View performance access), then ask HQ to assign it to Clubhouse reporting. It will appear here once assigned.";

const LOCATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINKS_TABLE = 'marketing_ad_account_links';

export interface LinkActor {
  role: 'owner' | 'admin' | 'super_admin';
  userId: string;
  tenantId: string | null;
  /** Empty for an owner means tenant-wide, matching locations_owner_select. */
  staffLocationIds: string[];
}

export interface ManagedLocation {
  id: string;
  tenantId: string;
  name: string;
}

export interface StoredLink {
  locationId: string;
  adAccountId: string;
  allowShared: boolean;
}

export interface VisibleAdAccount {
  id: string;
  name: string;
  account_status: number | null;
}

export interface AdAccountLinkView {
  location_id: string;
  location_name: string;
  tenant_name: string | null;
  ad_account_id: string | null;
  ad_account_name: string | null;
  allow_shared: boolean;
}

export type LinkFailure = { ok: false; status: 400 | 403 | 404 | 409; error: string };
export type LinkDecision = { ok: true; adAccountId: string } | LinkFailure;

export interface QueryErrorLike {
  code?: string | null;
  message?: string | null;
}

export function isLocationId(value: string): boolean {
  return LOCATION_ID.test(value);
}

export function sameId(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function authorizeLocation(actor: LinkActor, location: ManagedLocation): { ok: true } | LinkFailure {
  if (actor.role === 'super_admin') return { ok: true };
  if (!actor.tenantId || !sameId(location.tenantId, actor.tenantId)) {
    return { ok: false, status: 403, error: 'Location not authorized' };
  }
  if (actor.role === 'admin') return { ok: true };
  if (actor.role !== 'owner') return { ok: false, status: 403, error: 'Location not authorized' };
  if (actor.staffLocationIds.length === 0) return { ok: true };
  const allowed = actor.staffLocationIds.some((id) => sameId(id, location.id));
  if (!allowed) return { ok: false, status: 403, error: 'Location not authorized' };
  return { ok: true };
}

export function authorizeAllowShared(actor: LinkActor, allowShared: boolean): { ok: true } | LinkFailure {
  if (!allowShared) return { ok: true };
  if (actor.role === 'admin' || actor.role === 'super_admin') return { ok: true };
  return { ok: false, status: 403, error: 'Only an admin can share an ad account' };
}

export function assertAccountVisible(
  adAccountId: string,
  visibleAccountIds: readonly string[],
): { ok: true } | LinkFailure {
  const visible = new Set(
    visibleAccountIds
      .map((id) => normalizeAdAccountId(id))
      .filter((id): id is string => id !== null),
  );
  if (!visible.has(adAccountId)) {
    return { ok: false, status: 400, error: 'That ad account is not available to Clubhouse' };
  }
  return { ok: true };
}

export function assertAccountAvailable(
  links: readonly StoredLink[],
  locationId: string,
  adAccountId: string,
  allowShared: boolean,
): { ok: true } | LinkFailure {
  const others = links.filter((link) =>
    link.adAccountId === adAccountId && !sameId(link.locationId, locationId),
  );
  if (others.length === 0) return { ok: true };
  if (!allowShared || others.some((link) => !link.allowShared)) {
    return { ok: false, status: 409, error: 'This ad account is already linked to another location' };
  }
  return { ok: true };
}

export function evaluateLinkWrite(input: {
  actor: LinkActor;
  location: ManagedLocation | null;
  adAccountId: string;
  allowShared: boolean;
  visibleAccountIds: readonly string[];
  existingLinks: readonly StoredLink[];
}): LinkDecision {
  const adAccountId = normalizeAdAccountId(input.adAccountId);
  if (!adAccountId) return { ok: false, status: 400, error: 'Ad account id must look like act_123' };
  if (!input.location) return { ok: false, status: 404, error: 'Location not found' };
  const locationAuth = authorizeLocation(input.actor, input.location);
  if (!locationAuth.ok) return locationAuth;
  const shareAuth = authorizeAllowShared(input.actor, input.allowShared);
  if (!shareAuth.ok) return shareAuth;
  const visible = assertAccountVisible(adAccountId, input.visibleAccountIds);
  if (!visible.ok) return visible;
  const duplicate = assertAccountAvailable(input.existingLinks, input.location.id, adAccountId, input.allowShared);
  if (!duplicate.ok) return duplicate;
  return { ok: true, adAccountId };
}

export function isMissingAdAccountTable(error: QueryErrorLike | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  if (code === '42P01' || code === 'PGRST205') return true;
  const message = (error.message ?? '').toLowerCase();
  if (!message.includes(LINKS_TABLE)) return false;
  return message.includes('does not exist')
    || message.includes('schema cache')
    || message.includes('could not find the table');
}

export interface TableLinkRow {
  locationId: string;
  adAccountId: string;
}

/**
 * Table rows replace the env map for those locations. Env is used only when
 * that location has no table row, or when the table is not installed yet.
 * Any other read error does not fall through to env.
 */
export function resolveAdAccountMap(input: {
  tableRows: readonly TableLinkRow[] | null;
  tableError: QueryErrorLike | null;
  envMap: Record<string, string>;
  envError?: string | null;
}): { map: Record<string, string>; error: string | null } {
  if (input.tableError) {
    if (isMissingAdAccountTable(input.tableError)) {
      return { map: { ...input.envMap }, error: input.envError ?? null };
    }
    return { map: {}, error: 'Could not read ad account links' };
  }
  const tableByLocation = new Map<string, string | null>();
  for (const row of input.tableRows ?? []) {
    if (!isLocationId(row.locationId)) continue;
    tableByLocation.set(row.locationId.toLowerCase(), normalizeAdAccountId(row.adAccountId));
  }
  const map: Record<string, string> = {};
  for (const [locationId, accountId] of Object.entries(input.envMap)) {
    if (!tableByLocation.has(locationId.toLowerCase())) map[locationId.toLowerCase()] = accountId;
  }
  for (const [locationId, accountId] of tableByLocation) {
    if (accountId) map[locationId] = accountId;
  }
  return { map, error: null };
}

/**
 * Reporting map for one caller. Table rows win, then env, then the result is
 * cut down to locations this caller may see. A location outside that set never
 * contributes an ad account, including another tenant's rows that share the table.
 */
export function scopeReportingMap(input: {
  tableRows: readonly TableLinkRow[] | null;
  tableError: QueryErrorLike | null;
  envMap: Record<string, string>;
  envError?: string | null;
  authorizedLocationIds: readonly string[];
}): { map: Record<string, string>; error: string | null } {
  const resolved = resolveAdAccountMap(input);
  if (resolved.error) return { map: {}, error: resolved.error };
  const allowed = new Set(input.authorizedLocationIds.map((id) => id.toLowerCase()));
  const map: Record<string, string> = {};
  for (const [locationId, accountId] of Object.entries(resolved.map)) {
    if (!allowed.has(locationId.toLowerCase())) continue;
    map[locationId.toLowerCase()] = accountId;
  }
  return { map, error: null };
}
