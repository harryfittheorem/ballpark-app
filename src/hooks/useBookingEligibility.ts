/**
 * useBookingEligibility — fetches read-only booking eligibility from the
 * `check_booking_eligibility` RPC for a given athlete and optional target time.
 */

import { useQuery } from '@tanstack/react-query';

import { checkBookingEligibility } from '@/api/memberships';
import type { BookingEligibility } from '@/utils/bookingEntitlement';

export const bookingEligibilityKey = (
  kidId: string,
  scheduledStart?: string | null,
) => ['booking_eligibility', kidId, scheduledStart ?? 'now'] as const;

export function useBookingEligibility(
  kidId: string | null | undefined,
  scheduledStart?: string | null,
) {
  return useQuery<BookingEligibility, Error>({
    queryKey: bookingEligibilityKey(kidId ?? '', scheduledStart),
    queryFn: () => checkBookingEligibility(kidId!, scheduledStart ?? null),
    enabled: !!kidId,
    staleTime: 15_000,
  });
}
