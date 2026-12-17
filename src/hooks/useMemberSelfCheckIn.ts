import { useMutation, useQueryClient } from '@tanstack/react-query';

import { memberSelfCheckInRpc, type Booking } from '@/api/bookings';

export function useMemberSelfCheckIn() {
  const qc = useQueryClient();

  return useMutation<Booking, Error, string>({
    mutationFn: (bookingId) => memberSelfCheckInRpc(bookingId),
    onSuccess: (_data, bookingId) => {
      void qc.invalidateQueries({ queryKey: ['family_bookings'] });
      void qc.invalidateQueries({ queryKey: ['booking', bookingId] });
      void qc.invalidateQueries({ queryKey: ['upcoming-session'] });
    },
  });
}
