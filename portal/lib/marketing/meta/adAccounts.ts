import 'server-only';

/**
 * Ad accounts the FITT Coaching system user can read.
 * GET /me/adaccounts, plus owned and client accounts of businesses that
 * token can see. Cached for 15 minutes. The token never leaves the server.
 */
import { normalizeAdAccountId } from '../accounts';
import type { VisibleAdAccount } from '../adAccountLinks';
import { readResponseCache, responseCacheKey, writeResponseCache } from './responseCache';
import {
  MetaGraphError,
  buildGraphUrl,
  graphGetAll,
  metaTokenConfigured,
  redactSecrets,
  type GraphClientOptions,
} from './graphClient';

const CACHE_KEY = responseCacheKey('visible-ad-accounts', '', '', 'catalog');
const FIELDS = 'id,name,account_status';

interface RawAccount {
  id?: string;
  name?: string;
  account_status?: number | string;
}

interface RawBusiness {
  id?: string;
}

export function toVisibleAdAccount(row: RawAccount): VisibleAdAccount | null {
  if (typeof row.id !== 'string') return null;
  const id = normalizeAdAccountId(row.id);
  if (!id) return null;
  const status = typeof row.account_status === 'number'
    ? row.account_status
    : typeof row.account_status === 'string' && /^-?\d+$/.test(row.account_status)
      ? Number(row.account_status)
      : null;
  const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : id;
  return { id, name, account_status: status };
}

function remember(merged: Map<string, VisibleAdAccount>, rows: RawAccount[]): void {
  for (const row of rows) {
    const account = toVisibleAdAccount(row);
    if (account && !merged.has(account.id)) merged.set(account.id, account);
  }
}

export async function listVisibleAdAccounts(
  options: GraphClientOptions & { refresh?: boolean } = {},
): Promise<VisibleAdAccount[]> {
  if (!options.refresh) {
    const cached = readResponseCache<VisibleAdAccount[]>(CACHE_KEY);
    if (cached) return cached;
  }
  if (!metaTokenConfigured()) {
    throw new MetaGraphError('Meta system user token is not configured');
  }
  const direct = await graphGetAll<RawAccount>(
    buildGraphUrl('me/adaccounts', { fields: FIELDS, limit: '200' }),
    options,
  );
  const merged = new Map<string, VisibleAdAccount>();
  remember(merged, direct.rows);

  try {
    const businesses = await graphGetAll<RawBusiness>(
      buildGraphUrl('me/businesses', { fields: 'id', limit: '50' }),
      { ...options, call: 'catalog', quietCode100: true },
    );
    for (const business of businesses.rows) {
      if (typeof business.id !== 'string' || !/^\d+$/.test(business.id)) continue;
      for (const edge of ['owned_ad_accounts', 'client_ad_accounts'] as const) {
        const page = await graphGetAll<RawAccount>(
          buildGraphUrl(`${business.id}/${edge}`, { fields: FIELDS, limit: '200' }),
          options,
        );
        remember(merged, page.rows);
      }
    }
  } catch (error) {
    const skipped = error instanceof MetaGraphError && error.code === 100;
    if (!skipped && merged.size === 0) {
      if (error instanceof MetaGraphError) throw error;
      throw new MetaGraphError(redactSecrets(error instanceof Error ? error.message : 'Meta ad accounts could not be loaded'));
    }
  }

  const accounts = [...merged.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  writeResponseCache(CACHE_KEY, accounts);
  return accounts;
}
