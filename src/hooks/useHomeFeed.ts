import { useQuery } from '@tanstack/react-query';
import { fetchFamilyAnnouncements, fetchFamilyUpcomingCamps } from '@/api/homeFeed';

export const homeFeedKeys = {
  announcements: ['home-announcements'] as const,
  upcomingCamps: (kidId: string | null | undefined) =>
    ['home-upcoming-camps', kidId ?? 'none'] as const,
};

export function useFamilyAnnouncements(enabled: boolean) {
  return useQuery({
    queryKey: homeFeedKeys.announcements,
    queryFn: fetchFamilyAnnouncements,
    enabled,
    staleTime: 60_000,
  });
}

export function useFamilyUpcomingCamps(kidId: string | null | undefined) {
  return useQuery({
    queryKey: homeFeedKeys.upcomingCamps(kidId),
    queryFn: () => fetchFamilyUpcomingCamps(kidId),
    enabled: !!kidId,
    staleTime: 30_000,
  });
}
