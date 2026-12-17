/**
 * TanStack Query hooks & mutations for the mobile Locations Management screen.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  assignAdminToLocation,
  assignCoachToLocation,
  createLocation,
  getTenantConfig,
  listAuthorizedStaffLocations,
  listCoachesForManagement,
  listCoachLocationAssignments,
  listStaffLocationAssignments,
  listTenantAdminUsers,
  listTenantsForSuperAdmin,
  removeAdminFromLocation,
  removeCoachFromLocation,
  updateCrossLocationBooking,
  updateLocation,
  type CreateLocationInput,
  type UpdateLocationInput,
} from '@/api/locations';
import { useAuth } from '@/hooks/useAuth';
import { useCoach } from '@/hooks/useCoach';

export const locationManagementKeys = {
  managedLocations: (userId?: string, rawAppRole?: string | null) =>
    ['managed-locations', userId ?? 'anon', rawAppRole ?? 'none'] as const,
  tenantConfig: (tenantId: string) => ['tenant-config', tenantId] as const,
  coaches: (userId?: string, rawAppRole?: string | null) =>
    ['location-mgmt-coaches', userId ?? 'anon', rawAppRole ?? 'none'] as const,
  coachAssignments: (locationIdsKey: string) =>
    ['location-mgmt-coach-assignments', locationIdsKey] as const,
  adminUsers: (tenantId?: string | null) =>
    ['location-mgmt-admin-users', tenantId ?? 'all'] as const,
  staffAssignments: (locationIdsKey: string) =>
    ['location-mgmt-staff-assignments', locationIdsKey] as const,
  tenants: (userId?: string) =>
    ['location-mgmt-tenants', userId ?? 'anon'] as const,
};

/**
 * Fetches locations for the management screen.
 * Super admins see both active and inactive locations so they can reactivate
 * deactivated facilities; owners and admins see their authorized locations.
 */
export function useManagedLocations() {
  const { user, rawAppRole } = useAuth();
  const { coach } = useCoach();

  const canManage =
    rawAppRole === 'admin' ||
    rawAppRole === 'owner' ||
    rawAppRole === 'super_admin';

  return useQuery({
    queryKey: locationManagementKeys.managedLocations(user?.id, rawAppRole),
    queryFn: () =>
      listAuthorizedStaffLocations({
        rawAppRole,
        userId: user!.id,
        coachId: coach?.id ?? null,
        primaryLocationId: coach?.primary_location_id ?? null,
        includeInactive: rawAppRole === 'super_admin',
      }),
    enabled: !!user && canManage,
  });
}

export function useTenantConfig(tenantId: string | null) {
  return useQuery({
    queryKey: tenantId
      ? locationManagementKeys.tenantConfig(tenantId)
      : ['tenant-config', 'none'],
    queryFn: () => getTenantConfig(tenantId!),
    enabled: !!tenantId,
  });
}

export function useToggleCrossLocationBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      tenantId,
      allow,
    }: {
      tenantId: string;
      allow: boolean;
    }) => updateCrossLocationBooking(tenantId, allow),
    onSuccess: (updated) => {
      qc.setQueryData(
        locationManagementKeys.tenantConfig(updated.tenant_id),
        updated,
      );
    },
  });
}

export function useManagementCoaches(enabled: boolean) {
  const { user, rawAppRole } = useAuth();
  return useQuery({
    queryKey: locationManagementKeys.coaches(user?.id, rawAppRole),
    queryFn: () => listCoachesForManagement(),
    enabled: !!user && enabled,
  });
}

export function useCoachLocationAssignments(locationIds: string[]) {
  const sortedKey = [...locationIds].sort().join(',');
  return useQuery({
    queryKey: locationManagementKeys.coachAssignments(sortedKey),
    queryFn: () => listCoachLocationAssignments(locationIds),
    enabled: locationIds.length > 0,
  });
}

export function useTenantAdminUsers(tenantId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: locationManagementKeys.adminUsers(tenantId),
    queryFn: () => listTenantAdminUsers(tenantId),
    enabled,
  });
}

export function useStaffLocationAssignments(
  locationIds: string[],
  enabled: boolean,
) {
  const sortedKey = [...locationIds].sort().join(',');
  return useQuery({
    queryKey: locationManagementKeys.staffAssignments(sortedKey),
    queryFn: () => listStaffLocationAssignments(locationIds),
    enabled: enabled && locationIds.length > 0,
  });
}

export function useSuperAdminTenants(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: locationManagementKeys.tenants(user?.id),
    queryFn: listTenantsForSuperAdmin,
    enabled: !!user && enabled,
  });
}

export function useAssignCoachLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      coachId,
      locationId,
    }: {
      coachId: string;
      locationId: string;
    }) => assignCoachToLocation(coachId, locationId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['location-mgmt-coach-assignments'] });
      void qc.invalidateQueries({ queryKey: ['staff-locations'] });
    },
  });
}

export function useRemoveCoachLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      coachId,
      locationId,
    }: {
      coachId: string;
      locationId: string;
    }) => removeCoachFromLocation(coachId, locationId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['location-mgmt-coach-assignments'] });
      void qc.invalidateQueries({ queryKey: ['staff-locations'] });
    },
  });
}

export function useAssignAdminLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      userId,
      tenantId,
      locationId,
    }: {
      userId: string;
      tenantId: string;
      locationId: string;
    }) => assignAdminToLocation(userId, tenantId, locationId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['location-mgmt-staff-assignments'] });
      void qc.invalidateQueries({ queryKey: ['staff-locations'] });
    },
  });
}

export function useRemoveAdminLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      userId,
      locationId,
    }: {
      userId: string;
      locationId: string;
    }) => removeAdminFromLocation(userId, locationId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['location-mgmt-staff-assignments'] });
      void qc.invalidateQueries({ queryKey: ['staff-locations'] });
    },
  });
}

export function useCreateLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateLocationInput) => createLocation(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['managed-locations'] });
      void qc.invalidateQueries({ queryKey: ['staff-locations'] });
    },
  });
}

export function useUpdateLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateLocationInput }) =>
      updateLocation(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['managed-locations'] });
      void qc.invalidateQueries({ queryKey: ['staff-locations'] });
    },
  });
}
