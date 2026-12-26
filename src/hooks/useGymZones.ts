import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';

import { supabase } from '@/lib/supabase';
import { DEFAULT_GYM_ZONE } from '@/utils/gymTime';

/** The time zone of any location the signed-in family can see. */
export function useGymZones(): (locationId: string | null | undefined) => string {
  const { data } = useQuery({
    queryKey: ['location-zones'],
    queryFn: async () => {
      const { data: rows, error } = await supabase.from('locations').select('id, timezone');
      if (error) throw error;
      return Object.fromEntries((rows ?? []).map((row) => [row.id, row.timezone]));
    },
  });
  return useCallback(
    (locationId: string | null | undefined) => (locationId && data?.[locationId]) || DEFAULT_GYM_ZONE,
    [data],
  );
}
