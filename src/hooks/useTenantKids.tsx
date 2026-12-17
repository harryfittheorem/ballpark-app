/**
 * useTenantKids — TanStack Query wrapper around `listTenantKids`.
 *
 * Cache key is `['tenantKids', tenantId]` so the list survives between
 * coach uploads. We derive `tenantId` from the coach's row when available,
 * and fall back to the JWT `tenant_id` claim for admin/owner users who do
 * not have a row in `public.coaches`. The query stays disabled until at
 * least one source resolves a non-null tenant id.
 */

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { listTenantKids, type TenantKid } from '@/api/coachMessages';

import { useAuth } from './useAuth';
import { useCoach } from './useCoach';

export function tenantKidsKey(tenantId: string) {
  return ['tenantKids', tenantId] as const;
}

export function useTenantKids(locationId?: string | null) {
  const { coach } = useCoach();
  const { tenantId: jwtTenantId } = useAuth();

  // Admin/owner users may not have a row in public.coaches; fall back to the
  // tenant_id claim from the JWT so the query is still enabled for them.
  const tenantId = coach?.tenant_id ?? jwtTenantId ?? null;

  const query = useQuery({
    queryKey: tenantId ? tenantKidsKey(tenantId) : ['tenantKids', 'anonymous'],
    queryFn: () => listTenantKids(),
    enabled: !!tenantId,
  });

  const kids = useMemo(() => {
    const all = (query.data ?? []) as TenantKid[];
    if (!locationId) return all;
    return all.filter((k) => k.primaryLocationId === locationId);
  }, [query.data, locationId]);

  return {
    kids,
    loading: !!tenantId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch: query.refetch,
    isFetching: query.isFetching,
  };
}
