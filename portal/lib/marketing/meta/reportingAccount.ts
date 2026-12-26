import 'server-only';

/**
 * One account lookup for the marketing Meta routes.
 * Auth and location scope match the account insights route: owner, admin,
 * and super admin. The map is table first, then env, and only for locations
 * this caller may see. Another tenant's ad account is never included.
 */
import { adAccountSharedOutsideScope } from '@/lib/owner/sharedAccounts';
import { teamScope } from '@/lib/agent/requestScope';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { marketingRole } from '@/lib/marketing/access';
import {
  accountForLocation,
  listAuthorizedLocations,
  parseAdAccountMap,
  listNetworkLocations,
  listTenantLocations,
  type AuthorizedLocation,
} from '@/lib/marketing/accounts';
import { loadScopedReportingMap } from '@/lib/marketing/adAccountLinkStore';
import { MarketingAuthError, selectAuthorizedLocation } from './access';

export interface ReportingScope {
  locations: AuthorizedLocation[];
  location: AuthorizedLocation | null;
  map: Record<string, string>;
  accountId: string | null;
  configError: string | null;
}

export async function requireMarketingReporting(requestedLocation: string | null): Promise<ReportingScope> {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  const { data: { session } } = await client.auth.getSession();
  if (!user || !session) throw new MarketingAuthError('Sign in required', 401);
  const role = marketingRole(readAppRole(session), user.app_metadata?.app_role);
  if (!role) throw new MarketingAuthError('Marketing access required', 403);
  const tenantId = readTenantId(session);
  if (role !== 'super_admin' && !tenantId) throw new MarketingAuthError('Marketing access required', 403);

  let locations: AuthorizedLocation[];
  try {
    const team = teamScope();
    if (team) {
      // The issuer's own staff grants say nothing about a team token's locations.
      locations = (await listTenantLocations(createServiceClient(), tenantId as string)).filter((l) => team.effectiveLocationIds.includes(l.id));
    } else if (role === 'owner') {
      locations = await listAuthorizedLocations(client, user.id, tenantId as string);
    } else if (role === 'admin') {
      locations = await listTenantLocations(createServiceClient(), tenantId as string);
    } else {
      locations = await listNetworkLocations(createServiceClient());
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Could not verify staff location grants' || message === 'Could not load authorized locations') {
      throw new MarketingAuthError(message, 500);
    }
    throw new MarketingAuthError('Could not load authorized locations', 500);
  }

  const selected = selectAuthorizedLocation(locations, requestedLocation);
  if ('error' in selected) throw new MarketingAuthError(selected.error, 403);

  const parsedMap = await loadScopedReportingMap(locations.map((location) => location.id));
  const accountId = selected.location ? accountForLocation(selected.location.id, parsedMap.map) : null;
  if (await adAccountSharedOutsideScope(accountId, parseAdAccountMap(process.env.META_AD_ACCOUNT_MAP).map)) {
    return {
      locations, location: selected.location, map: parsedMap.map, accountId: null,
      configError: 'This ad account is shared with a location outside your access, so its figures are not available for your location alone.',
    };
  }
  return {
    locations,
    location: selected.location,
    map: parsedMap.map,
    accountId,
    configError: parsedMap.error,
  };
}
