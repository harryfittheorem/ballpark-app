import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { teamScope } from '@/lib/agent/requestScope';
import { readAppRole, readTenantId } from '@/lib/auth';
import { marketingRole } from '@/lib/marketing/access';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { parseAdAccountMap, type AdAccountMap } from './accounts';
import {
  authorizeLocation,
  evaluateLinkWrite,
  isLocationId,
  isMissingAdAccountTable,
  scopeReportingMap,
  type AdAccountLinkView,
  type LinkActor,
  type QueryErrorLike,
  type StoredLink,
  type VisibleAdAccount,
} from './adAccountLinks';
import { listVisibleAdAccounts } from './meta/adAccounts';
import { MetaGraphError } from './meta/graphClient';

type Failure = { ok: false; status: number; error: string };
type DbError = { code?: string; message?: string } | null;

interface LocationRecord {
  id: string;
  name: string;
  tenantId: string;
  tenantName: string | null;
}

interface LinkRecord {
  locationId: string;
  adAccountId: string;
  adAccountName: string | null;
  allowShared: boolean;
}

function queryError(error: DbError): QueryErrorLike | null {
  if (!error) return null;
  return { code: error.code ?? null, message: error.message ?? null };
}

async function readStaffLocationIds(service: SupabaseClient, userId: string): Promise<string[] | null> {
  const { data, error } = await service.from('staff_locations').select('location_id').eq('user_id', userId);
  if (error) {
    console.error('[marketing] staff location grants', error.code);
    return null;
  }
  return (data ?? [])
    .map((row) => {
      const id = (row as { location_id?: unknown }).location_id;
      return typeof id === 'string' ? id : '';
    })
    .filter((id) => id.length > 0);
}

export async function requireMarketingActor(): Promise<
  { ok: true; service: SupabaseClient; actor: LinkActor } | Failure
> {
  const userClient = await createClient();
  const { data: { user } } = await userClient.auth.getUser();
  const { data: { session } } = await userClient.auth.getSession();
  if (!user || !session) return { ok: false, status: 401, error: 'Sign in required' };
  const role = marketingRole(readAppRole(session), user.app_metadata?.app_role);
  if (!role) return { ok: false, status: 403, error: 'Location access required' };
  let service: SupabaseClient;
  try {
    service = createServiceClient();
  } catch {
    return { ok: false, status: 500, error: 'Ad account links could not be loaded' };
  }
  const staffLocationIds = teamScope()?.effectiveLocationIds ?? (role === 'owner' ? await readStaffLocationIds(service, user.id) : []);
  if (staffLocationIds === null) return { ok: false, status: 500, error: 'Could not verify staff location grants' };
  return {
    ok: true,
    service,
    actor: { role, userId: user.id, tenantId: readTenantId(session), staffLocationIds },
  };
}

async function readLocations(service: SupabaseClient): Promise<{ rows: LocationRecord[] } | Failure> {
  const [locations, tenants] = await Promise.all([
    service.from('locations').select('id, name, tenant_id').order('name'),
    service.from('tenants').select('id, name'),
  ]);
  if (locations.error || tenants.error) {
    console.error('[marketing] locations', locations.error?.code ?? tenants.error?.code);
    return { ok: false, status: 500, error: 'Could not load locations' };
  }
  const names = new Map<string, string>();
  for (const tenant of tenants.data ?? []) {
    const row = tenant as { id?: unknown; name?: unknown };
    if (typeof row.id === 'string') {
      names.set(row.id, typeof row.name === 'string' && row.name.trim() ? row.name.trim() : 'Franchise');
    }
  }
  const rows = (locations.data ?? []).flatMap((row) => {
    const record = row as { id?: unknown; name?: unknown; tenant_id?: unknown };
    if (typeof record.id !== 'string' || !isLocationId(record.id)) return [];
    if (typeof record.tenant_id !== 'string' || !isLocationId(record.tenant_id)) return [];
    return [{
      id: record.id,
      name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : 'Location',
      tenantId: record.tenant_id,
      tenantName: names.get(record.tenant_id) ?? null,
    }];
  });
  return { rows };
}

async function readLinkRows(service: SupabaseClient): Promise<{ rows: LinkRecord[]; missing: boolean } | Failure> {
  const { data, error } = await service
    .from('marketing_ad_account_links')
    .select('location_id, ad_account_id, ad_account_name, allow_shared');
  if (error) {
    if (isMissingAdAccountTable(queryError(error))) return { rows: [], missing: true };
    console.error('[marketing] ad account links', error.code);
    return { ok: false, status: 500, error: 'Ad account links could not be loaded' };
  }
  const rows = (data ?? []).flatMap((row) => {
    const record = row as {
      location_id?: unknown;
      ad_account_id?: unknown;
      ad_account_name?: unknown;
      allow_shared?: unknown;
    };
    if (typeof record.location_id !== 'string' || typeof record.ad_account_id !== 'string') return [];
    const name = typeof record.ad_account_name === 'string' && record.ad_account_name.trim()
      ? record.ad_account_name.trim()
      : null;
    return [{
      locationId: record.location_id,
      adAccountId: record.ad_account_id,
      adAccountName: name,
      allowShared: record.allow_shared === true,
    }];
  });
  return { rows, missing: false };
}

function viewsFor(actor: LinkActor, locations: LocationRecord[], links: LinkRecord[]): AdAccountLinkView[] {
  const byLocation = new Map(links.map((link) => [link.locationId.toLowerCase(), link]));
  return locations
    .filter((location) => authorizeLocation(actor, location).ok)
    .sort((a, b) => (a.tenantName ?? '').localeCompare(b.tenantName ?? '') || a.name.localeCompare(b.name))
    .map((location) => {
      const link = byLocation.get(location.id.toLowerCase()) ?? null;
      return {
        location_id: location.id,
        location_name: location.name,
        tenant_name: location.tenantName,
        ad_account_id: link?.adAccountId ?? null,
        ad_account_name: link?.adAccountName ?? null,
        allow_shared: link?.allowShared ?? false,
      };
    });
}

export async function listAdAccountLinks(
  actor: LinkActor,
  service: SupabaseClient,
  locationId?: string | null,
): Promise<{ ok: true; locations: AdAccountLinkView[]; can_share: boolean; links_ready: boolean } | Failure> {
  if (locationId && !isLocationId(locationId)) {
    return { ok: false, status: 400, error: 'Location id is not valid' };
  }
  const locations = await readLocations(service);
  if (!('rows' in locations)) return locations;
  if (locationId && !locations.rows.some((location) => location.id.toLowerCase() === locationId.toLowerCase())) {
    return { ok: false, status: 404, error: 'Location not found' };
  }
  const scoped = locationId
    ? locations.rows.filter((location) => location.id.toLowerCase() === locationId.toLowerCase())
    : locations.rows;
  if (locationId) {
    const target = scoped[0];
    if (!target || !authorizeLocation(actor, target).ok) {
      return { ok: false, status: 403, error: 'Location not authorized' };
    }
  }
  const links = await readLinkRows(service);
  if (!('rows' in links)) return links;
  return {
    ok: true,
    locations: viewsFor(actor, scoped, links.rows),
    can_share: actor.role === 'admin' || actor.role === 'super_admin',
    links_ready: !links.missing,
  };
}

export async function loadVisibleAdAccounts(): Promise<{ ok: true; accounts: VisibleAdAccount[] } | Failure> {
  try {
    return { ok: true, accounts: await listVisibleAdAccounts() };
  } catch (error) {
    if (error instanceof MetaGraphError && /not configured/i.test(error.message)) {
      return { ok: false, status: 503, error: 'Meta ad accounts are not available right now' };
    }
    return { ok: false, status: 502, error: 'Meta ad accounts could not be loaded' };
  }
}

function storedLinks(rows: LinkRecord[]): StoredLink[] {
  return rows.map((row) => ({
    locationId: row.locationId,
    adAccountId: row.adAccountId,
    allowShared: row.allowShared,
  }));
}

export async function setAdAccountLink(input: {
  actor: LinkActor;
  service: SupabaseClient;
  locationId: string;
  adAccountId: string;
  allowShared: boolean;
  visibleAccounts: readonly VisibleAdAccount[];
}): Promise<{ ok: true; link: AdAccountLinkView } | Failure> {
  if (!isLocationId(input.locationId)) return { ok: false, status: 400, error: 'Location id is not valid' };
  const locations = await readLocations(input.service);
  if (!('rows' in locations)) return locations;
  const location = locations.rows.find((row) => row.id.toLowerCase() === input.locationId.toLowerCase()) ?? null;
  const links = await readLinkRows(input.service);
  if (!('rows' in links)) return links;
  if (links.missing) return { ok: false, status: 503, error: 'Ad account assignment is not available yet' };
  if (input.actor.role === 'owner' && input.allowShared) {
    return { ok: false, status: 403, error: 'Only an admin can share an ad account' };
  }
  const existing = location
    ? links.rows.find((row) => row.locationId.toLowerCase() === location.id.toLowerCase())
    : undefined;
  const allowShared = input.actor.role === 'owner' ? Boolean(existing?.allowShared) : input.allowShared;
  const decision = evaluateLinkWrite({
    actor: input.actor,
    location: location ? { id: location.id, tenantId: location.tenantId, name: location.name } : null,
    adAccountId: input.adAccountId,
    allowShared,
    visibleAccountIds: input.visibleAccounts.map((account) => account.id),
    existingLinks: storedLinks(links.rows),
  });
  if (!decision.ok) return decision;
  const catalog = input.visibleAccounts.find((account) => account.id === decision.adAccountId);
  const name = catalog?.name ? catalog.name.slice(0, 200) : null;
  const { error } = await input.service.from('marketing_ad_account_links').upsert({
    location_id: location?.id ?? input.locationId,
    ad_account_id: decision.adAccountId,
    ad_account_name: name,
    allow_shared: allowShared,
    linked_by: input.actor.userId,
  }, { onConflict: 'location_id' });
  if (error) {
    if (error.code === '23505') {
      return { ok: false, status: 409, error: 'This ad account is already linked to another location' };
    }
    if (error.code === '23514') return { ok: false, status: 400, error: 'Ad account id must look like act_123' };
    if (isMissingAdAccountTable(queryError(error))) {
      return { ok: false, status: 503, error: 'Ad account assignment is not available yet' };
    }
    console.error('[marketing] save ad account link', error.code);
    return { ok: false, status: 500, error: 'Ad account link could not be saved' };
  }
  return {
    ok: true,
    link: {
      location_id: location?.id ?? input.locationId,
      location_name: location?.name ?? 'Location',
      tenant_name: location?.tenantName ?? null,
      ad_account_id: decision.adAccountId,
      ad_account_name: name,
      allow_shared: allowShared,
    },
  };
}

export async function removeAdAccountLink(input: {
  actor: LinkActor;
  service: SupabaseClient;
  locationId: string;
}): Promise<{ ok: true } | Failure> {
  if (!isLocationId(input.locationId)) return { ok: false, status: 400, error: 'Location id is not valid' };
  const locations = await readLocations(input.service);
  if (!('rows' in locations)) return locations;
  const location = locations.rows.find((row) => row.id.toLowerCase() === input.locationId.toLowerCase()) ?? null;
  if (!location) return { ok: false, status: 404, error: 'Location not found' };
  const auth = authorizeLocation(input.actor, location);
  if (!auth.ok) return auth;
  const { error } = await input.service
    .from('marketing_ad_account_links')
    .delete()
    .eq('location_id', location.id);
  if (error) {
    if (isMissingAdAccountTable(queryError(error))) {
      return { ok: false, status: 503, error: 'Ad account assignment is not available yet' };
    }
    console.error('[marketing] remove ad account link', error.code);
    return { ok: false, status: 500, error: 'Ad account link could not be removed' };
  }
  return { ok: true };
}

/**
 * Table first, env only for authorized locations with no row.
 * Locations the caller cannot see are never queried and never returned.
 */
export async function loadScopedReportingMap(authorizedLocationIds: readonly string[]): Promise<AdAccountMap> {
  const env = parseAdAccountMap(process.env.META_AD_ACCOUNT_MAP);
  const allowed = [...new Set(authorizedLocationIds.map((id) => id.toLowerCase()))];
  try {
    const service = createServiceClient();
    if (allowed.length === 0) {
      return scopeReportingMap({
        tableRows: [],
        tableError: null,
        envMap: env.map,
        envError: env.error,
        authorizedLocationIds: allowed,
      });
    }
    const { data, error } = await service
      .from('marketing_ad_account_links')
      .select('location_id, ad_account_id')
      .in('location_id', allowed);
    const tableRows = error
      ? null
      : (data ?? []).flatMap((row) => {
        const record = row as { location_id?: unknown; ad_account_id?: unknown };
        if (typeof record.location_id !== 'string' || typeof record.ad_account_id !== 'string') return [];
        return [{ locationId: record.location_id, adAccountId: record.ad_account_id }];
      });
    return scopeReportingMap({
      tableRows,
      tableError: queryError(error),
      envMap: env.map,
      envError: env.error,
      authorizedLocationIds: allowed,
    });
  } catch {
    return scopeReportingMap({
      tableRows: null,
      tableError: { code: '42P01', message: 'relation marketing_ad_account_links does not exist' },
      envMap: env.map,
      envError: env.error,
      authorizedLocationIds: allowed,
    });
  }
}
