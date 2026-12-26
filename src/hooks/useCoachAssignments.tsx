/**
 * useCoachAssignments — assignments owned by the current coach
 * (filtered by coach_user_id = auth.uid()), used by the coach review queue.
 * Optional status filter narrows to e.g. 'submitted' for the Review tab.
 */

import { useQuery } from '@tanstack/react-query';

import {
  listAssignmentsForReview,
  type AssignmentStatus,
  type AssignmentWithRefs,
} from '@/api/assignments';

import { useAuth } from './useAuth';
import { useCoach } from './useCoach';

export function coachAssignmentsKey(tenantId: string, status?: AssignmentStatus) {
  return status
    ? (['coachAssignments', tenantId, status] as const)
    : (['coachAssignments', tenantId, 'all'] as const);
}

export function useCoachAssignments(status?: AssignmentStatus) {
  const { coach } = useCoach();
  const { tenantId: jwtTenantId, user } = useAuth();
  const tenantId = coach?.tenant_id ?? jwtTenantId ?? null;

  return useQuery<AssignmentWithRefs[]>({
    queryKey: tenantId
      ? coachAssignmentsKey(tenantId, status)
      : ['coachAssignments', 'anonymous'],
    queryFn: () => listAssignmentsForReview(status),
    enabled: !!tenantId && !!user,
  });
}
