/**
 * Session-scoped active location context shared across staff screens.
 *
 * Fetches the signed-in staff member's authorized active locations (respecting
 * coach_locations, staff_locations, and owner/super_admin scope) and stores the
 * currently selected location filter (`null` = "All Locations").
 *
 * Mount <StaffLocationProvider> around the CoachTabNavigator so the selection
 * persists across staff screens during the session and resets cleanly on sign-out.
 */

import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import {
  listAuthorizedStaffLocations,
  type LocationRow,
} from '@/api/locations';
import { useAuth } from '@/hooks/useAuth';
import { useCoach } from '@/hooks/useCoach';

export function staffLocationsKey(
  userId: string | undefined,
  rawAppRole: string | null,
  coachId: string | null | undefined,
) {
  return ['staff-locations', userId ?? 'anon', rawAppRole ?? 'none', coachId ?? 'none'] as const;
}

type StaffLocationContextValue = {
  /** Authorized active locations for the signed-in staff member. */
  locations: LocationRow[];
  /** True while the initial location list is loading. */
  loading: boolean;
  error: Error | null;
  /** Currently selected location ID, or `null` for "All Locations". */
  selectedLocationId: string | null;
  /** Resolved LocationRow when a specific location is selected; `null` for All Locations. */
  selectedLocation: LocationRow | null;
  setSelectedLocationId: (locationId: string | null) => void;
  /** True when the user has access to more than one active location. */
  hasMultipleLocations: boolean;
  /** Quick lookup from location_id -> location name (useful for badges). */
  locationNameById: Record<string, string>;
  refetch: () => Promise<unknown>;
};

const StaffLocationContext = createContext<StaffLocationContextValue | undefined>(undefined);

export function StaffLocationProvider({ children }: { children: ReactNode }) {
  const { user, rawAppRole } = useAuth();
  const { coach, loading: coachLoading } = useCoach();

  const [selectedLocationId, setSelectedLocationIdState] = useState<string | null>(null);

  const isCoach = rawAppRole === 'coach';
  const enabled =
    !!user &&
    !!rawAppRole &&
    rawAppRole !== 'parent' &&
    (!isCoach || !coachLoading);

  const query = useQuery({
    queryKey: staffLocationsKey(user?.id, rawAppRole, coach?.id),
    queryFn: () =>
      listAuthorizedStaffLocations({
        rawAppRole,
        userId: user!.id,
        coachId: coach?.id ?? null,
        primaryLocationId: coach?.primary_location_id ?? null,
        includeInactive: false,
      }),
    enabled,
    staleTime: 60_000,
  });

  const locations = query.data ?? [];

  // Reset active selection when signing out, switching users, or if the
  // previously selected location is no longer in the authorized list.
  useEffect(() => {
    setSelectedLocationIdState(null);
  }, [user?.id]);

  useEffect(() => {
    if (
      !query.isPending &&
      selectedLocationId &&
      !locations.some((loc) => loc.id === selectedLocationId)
    ) {
      setSelectedLocationIdState(null);
    }
  }, [query.isPending, locations, selectedLocationId]);

  const setSelectedLocationId = useCallback((id: string | null) => {
    setSelectedLocationIdState(id);
  }, []);

  const locationNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const loc of locations) {
      map[loc.id] = loc.name;
    }
    return map;
  }, [locations]);

  const selectedLocation = useMemo(
    () => (selectedLocationId ? locations.find((l) => l.id === selectedLocationId) ?? null : null),
    [locations, selectedLocationId],
  );

  const value = useMemo<StaffLocationContextValue>(
    () => ({
      locations,
      loading: enabled && query.isPending,
      error: (query.error as Error | null) ?? null,
      selectedLocationId,
      selectedLocation,
      setSelectedLocationId,
      hasMultipleLocations: locations.length > 1,
      locationNameById,
      refetch: query.refetch,
    }),
    [
      locations,
      enabled,
      query.isPending,
      query.error,
      query.refetch,
      selectedLocationId,
      selectedLocation,
      setSelectedLocationId,
      locationNameById,
    ],
  );

  return (
    <StaffLocationContext.Provider value={value}>
      {children}
    </StaffLocationContext.Provider>
  );
}

/**
 * Access the active staff location context.
 * Returns a safe no-op fallback if called outside <StaffLocationProvider>
 * (e.g. from a shared component rendered in the parent flow).
 */
export function useStaffLocation(): StaffLocationContextValue {
  const ctx = useContext(StaffLocationContext);
  if (!ctx) {
    return {
      locations: [],
      loading: false,
      error: null,
      selectedLocationId: null,
      selectedLocation: null,
      setSelectedLocationId: () => {},
      hasMultipleLocations: false,
      locationNameById: {},
      refetch: async () => undefined,
    };
  }
  return ctx;
}
