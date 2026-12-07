'use client';

import { checkInBookingAction, markNoShowAction } from '@/app/admin/check-in/actions';
import { bookingOutcomeRoute } from '@/lib/calendar/contact';

export async function applyAppointmentOutcome(input: {
  locationId: string;
  leadAppointmentId: string | null;
  bookingId: string | null;
  status: 'completed' | 'no_show' | 'cancelled';
}): Promise<void> {
  if (bookingOutcomeRoute({ leadAppointmentId: input.leadAppointmentId }) === 'crm_calendar_outcome') {
    if (!input.leadAppointmentId) throw new Error('This appointment has no record to update.');
    const response = await fetch(`/api/crm/calendars?${new URLSearchParams({ location_id: input.locationId })}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command: {
          kind: input.status === 'cancelled' ? 'cancel' : 'outcome',
          id: input.leadAppointmentId,
          status: input.status,
        },
      }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || 'The appointment was not updated.');
    return;
  }
  if (!input.bookingId) throw new Error('This appointment has no record to update.');
  if (input.status === 'cancelled') {
    const response = await fetch('/api/bookings/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ booking_id: input.bookingId, reason: 'Staff override' }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw new Error(body?.error || 'Cancel failed.');
    return;
  }
  const result = input.status === 'completed'
    ? await checkInBookingAction(input.bookingId)
    : await markNoShowAction(input.bookingId);
  if (!result.ok) throw new Error(result.message);
}
