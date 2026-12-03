import 'server-only';

/** Owner session and location scope shared by the marketing Meta routes. Reads only. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { listAuthorizedLocations, type AuthorizedLocation } from '../accounts';

export class MarketingAuthError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'MarketingAuthError';
    this.status = status;
  }
}

export async function requireMarketingOwner(): Promise<{
  client: SupabaseClient;
  userId: string;
  locations: AuthorizedLocation[];
}> {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  const { data: { session } } = await client.auth.getSession();
  if (!user || !session) throw new MarketingAuthError('Sign in required', 401);
  if (readAppRole(session) !== 'owner') throw new MarketingAuthError('Owner access required', 403);
  const tenantId = readTenantId(session);
  if (!tenantId) throw new MarketingAuthError('Owner access required', 403);
  try {
    const locations = await listAuthorizedLocations(client, user.id, tenantId);
    return { client, userId: user.id, locations };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Could not verify staff location grants' || message === 'Could not load authorized locations') {
      throw new MarketingAuthError(message, 500);
    }
    throw new MarketingAuthError('Could not load authorized locations', 500);
  }
}

export function selectAuthorizedLocation(
  locations: AuthorizedLocation[],
  requested: string | null,
): { location: AuthorizedLocation | null } | { error: string } {
  if (requested && !locations.some((location) => location.id === requested)) {
    return { error: 'Location not authorized' };
  }
  return { location: locations.find((item) => item.id === requested) ?? locations[0] ?? null };
}
