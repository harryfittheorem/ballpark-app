/**
 * Mobile multi-location API helpers for staff switching and location management.
 *
 * Authorization boundaries (enforced by Supabase RLS + RPC):
 *   • coach       — reads locations assigned in `coach_locations` (fallback: primary_location_id)
 *   • admin       — reads locations assigned in `staff_locations`; manages `coach_locations`
 *   • owner       — reads all tenant locations; manages `coach_locations`, `staff_locations`,
 *                   and `tenant_config.allow_cross_location_booking`
 *   • super_admin — reads/creates/edits locations across tenants; manages `coach_locations`,
 *                   `staff_locations`, and `tenant_config.allow_cross_location_booking`
 */

import type { RawAppRole } from '@/hooks/useAuth';
import { supabase } from '@/lib/supabase';
import type { Tables, TablesInsert, TablesUpdate } from '@/types/database';

export type LocationRow = Tables<'locations'>;
export type CoachLocationRow = Tables<'coach_locations'>;
export type StaffLocationRow = Tables<'staff_locations'>;
export type CoachRow = Tables<'coaches'>;
export type TenantSummary = Pick<Tables<'tenants'>, 'id' | 'name' | 'slug'>;

export type ManagementCoach = {
  id: string;
  tenant_id: string;
  first_name: string;
  last_name: string;
  specialty: string | null;
};

export type TenantConfigSummary = Pick<
  Tables<'tenant_config'>,
  'id' | 'tenant_id' | 'allow_cross_location_booking'
>;

export type TenantAdminUser = {
  user_id: string;
  email: string;
  full_name: string | null;
  tenant_id: string;
};

export type CreateLocationInput = {
  tenant_id: string;
  name: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  phone?: string | null;
  email?: string | null;
  timezone?: string;
  is_active?: boolean;
};

export type UpdateLocationInput = {
  name?: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  phone?: string | null;
  email?: string | null;
  timezone?: string;
  is_active?: boolean;
};

/**
 * Fetch the locations a staff member is authorized to access:
 * - `super_admin` & `owner`: all locations visible under RLS (tenant-scoped for owner, HQ for super_admin).
 * - `admin`: locations granted in `staff_locations` for `userId` (RLS also enforces this).
 * - `coach`: locations assigned in `coach_locations` for `coachId`, falling back to
 *   `primaryLocationId` if no junction rows exist yet.
 */
export async function listAuthorizedStaffLocations(params: {
  rawAppRole: RawAppRole | null;
  userId: string;
  coachId?: string | null;
  primaryLocationId?: string | null;
  includeInactive?: boolean;
}): Promise<LocationRow[]> {
  const { rawAppRole, userId, coachId, primaryLocationId, includeInactive = false } = params;

  if (!rawAppRole || rawAppRole === 'parent') return [];

  if (rawAppRole === 'super_admin' || rawAppRole === 'owner') {
    let query = supabase
      .from('locations')
      .select('*')
      .order('name', { ascending: true });
    if (!includeInactive) {
      query = query.eq('is_active', true);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data ?? [];
  }

  if (rawAppRole === 'admin') {
    const { data: grants, error: grantError } = await supabase
      .from('staff_locations')
      .select('location_id')
      .eq('user_id', userId);
    if (grantError) throw grantError;

    const locationIds = Array.from(
      new Set((grants ?? []).map((g) => g.location_id).filter(Boolean)),
    );
    if (locationIds.length === 0) return [];

    let query = supabase
      .from('locations')
      .select('*')
      .in('id', locationIds)
      .order('name', { ascending: true });
    if (!includeInactive) {
      query = query.eq('is_active', true);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data ?? [];
  }

  // rawAppRole === 'coach'
  const locationIds = new Set<string>();
  if (coachId) {
    const { data: assignments, error: clError } = await supabase
      .from('coach_locations')
      .select('location_id')
      .eq('coach_id', coachId);
    if (clError) throw clError;
    for (const row of assignments ?? []) {
      if (row.location_id) locationIds.add(row.location_id);
    }
  }
  if (locationIds.size === 0 && primaryLocationId) {
    locationIds.add(primaryLocationId);
  }
  if (locationIds.size === 0) return [];

  let query = supabase
    .from('locations')
    .select('*')
    .in('id', Array.from(locationIds))
    .order('name', { ascending: true });
  if (!includeInactive) {
    query = query.eq('is_active', true);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

/**
 * Read `tenant_config` for a given tenant.
 */
export async function getTenantConfig(
  tenantId: string,
): Promise<TenantConfigSummary | null> {
  const { data, error } = await supabase
    .from('tenant_config')
    .select('id, tenant_id, allow_cross_location_booking')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/**
 * Update `tenant_config.allow_cross_location_booking` for a tenant.
 * RLS restricts this to `owner` (own tenant) and `super_admin`.
 */
export async function updateCrossLocationBooking(
  tenantId: string,
  allowCrossLocationBooking: boolean,
): Promise<TenantConfigSummary> {
  const { data, error } = await supabase
    .from('tenant_config')
    .update({ allow_cross_location_booking: allowCrossLocationBooking })
    .eq('tenant_id', tenantId)
    .select('id, tenant_id, allow_cross_location_booking')
    .single();
  if (error) throw error;
  return data;
}

/**
 * List all `coach_locations` rows for the given location IDs.
 */
export async function listCoachLocationAssignments(
  locationIds: string[],
): Promise<CoachLocationRow[]> {
  if (locationIds.length === 0) return [];
  const { data, error } = await supabase
    .from('coach_locations')
    .select('*')
    .in('location_id', locationIds);
  if (error) throw error;
  return data ?? [];
}

/**
 * List active coaches eligible for `coach_locations` assignment via the
 * `list_tenant_coaches_for_assignment` SECURITY DEFINER RPC.
 * Using the RPC ensures Location Admins can see and assign any active coach in
 * their tenant without relaxing `coaches_admin_select_staff_locations` globally.
 */
export async function listCoachesForManagement(
  tenantId?: string | null,
): Promise<ManagementCoach[]> {
  const { data, error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc('list_tenant_coaches_for_assignment', {
    p_tenant_id: tenantId ?? null,
  });
  if (error) throw error;
  return (data ?? []) as ManagementCoach[];
}

/**
 * Assign a coach to a location via `coach_locations`.
 */
export async function assignCoachToLocation(
  coachId: string,
  locationId: string,
): Promise<void> {
  const { error } = await supabase.from('coach_locations').upsert(
    { coach_id: coachId, location_id: locationId, is_primary: false },
    { onConflict: 'coach_id,location_id', ignoreDuplicates: true },
  );
  if (error) throw error;
}

/**
 * Remove a coach from a location in `coach_locations`.
 */
export async function removeCoachFromLocation(
  coachId: string,
  locationId: string,
): Promise<void> {
  const { error } = await supabase
    .from('coach_locations')
    .delete()
    .eq('coach_id', coachId)
    .eq('location_id', locationId);
  if (error) throw error;
}

/**
 * List `staff_locations` rows for the given location IDs.
 */
export async function listStaffLocationAssignments(
  locationIds: string[],
): Promise<StaffLocationRow[]> {
  if (locationIds.length === 0) return [];
  const { data, error } = await supabase
    .from('staff_locations')
    .select('*')
    .in('location_id', locationIds);
  if (error) throw error;
  return data ?? [];
}

/**
 * List admin users eligible for `staff_locations` assignment via the
 * `list_tenant_admin_users` SECURITY DEFINER RPC.
 */
export async function listTenantAdminUsers(
  tenantId?: string | null,
): Promise<TenantAdminUser[]> {
  const { data, error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc('list_tenant_admin_users', {
    p_tenant_id: tenantId ?? null,
  });
  if (error) throw error;
  return (data ?? []) as TenantAdminUser[];
}

/**
 * Assign an admin user to a location in `staff_locations`.
 * RLS restricts this to `owner` (own tenant) and `super_admin`.
 */
export async function assignAdminToLocation(
  userId: string,
  tenantId: string,
  locationId: string,
): Promise<void> {
  const { error } = await supabase.from('staff_locations').upsert(
    { user_id: userId, tenant_id: tenantId, location_id: locationId },
    { onConflict: 'user_id,location_id', ignoreDuplicates: true },
  );
  if (error) throw error;
}

/**
 * Remove an admin user from a location in `staff_locations`.
 */
export async function removeAdminFromLocation(
  userId: string,
  locationId: string,
): Promise<void> {
  const { error } = await supabase
    .from('staff_locations')
    .delete()
    .eq('user_id', userId)
    .eq('location_id', locationId);
  if (error) throw error;
}

/**
 * List tenants visible to a `super_admin` (for picking which tenant a new
 * location belongs to).
 */
export async function listTenantsForSuperAdmin(): Promise<TenantSummary[]> {
  const { data, error } = await supabase
    .from('tenants')
    .select('id, name, slug')
    .order('name', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

/**
 * Create a new location. RLS restricts INSERT strictly to `super_admin`.
 */
export async function createLocation(
  input: CreateLocationInput,
): Promise<LocationRow> {
  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new Error('Location name is required.');
  }
  const payload: TablesInsert<'locations'> = {
    tenant_id: input.tenant_id,
    name: trimmedName,
    address: input.address?.trim() || null,
    city: input.city?.trim() || null,
    state: input.state?.trim() || null,
    zip: input.zip?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    timezone: input.timezone?.trim() || 'America/New_York',
    is_active: input.is_active ?? true,
  };
  const { data, error } = await supabase
    .from('locations')
    .insert(payload)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

/**
 * Update an existing location. RLS restricts UPDATE strictly to `super_admin`.
 */
export async function updateLocation(
  id: string,
  input: UpdateLocationInput,
): Promise<LocationRow> {
  const updates: TablesUpdate<'locations'> = {};
  if (input.name !== undefined) {
    const trimmedName = input.name.trim();
    if (!trimmedName) throw new Error('Location name is required.');
    updates.name = trimmedName;
  }
  if (input.address !== undefined) updates.address = input.address?.trim() || null;
  if (input.city !== undefined) updates.city = input.city?.trim() || null;
  if (input.state !== undefined) updates.state = input.state?.trim() || null;
  if (input.zip !== undefined) updates.zip = input.zip?.trim() || null;
  if (input.phone !== undefined) updates.phone = input.phone?.trim() || null;
  if (input.email !== undefined) updates.email = input.email?.trim() || null;
  if (input.timezone !== undefined) {
    updates.timezone = input.timezone.trim() || 'America/New_York';
  }
  if (input.is_active !== undefined) updates.is_active = input.is_active;

  const { data, error } = await supabase
    .from('locations')
    .update(updates)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}
