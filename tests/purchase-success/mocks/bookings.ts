/** One private lesson calendar with a coach who works every day. */
export async function listSessionTypes() {
  return [{ id: '11111111-1111-4111-8111-111111111111', name: 'Private lesson', category: 'lesson', duration_minutes: 60, is_active: true }];
}
export async function listCoaches() {
  return [{ id: 'coach-1', first_name: 'Elena', last_name: 'Soto' }];
}
export async function listCoachAvailability() {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({ coach_id: 'coach-1', day_of_week: day, start_time: '08:00', end_time: '20:00', location_id: '22222222-2222-4222-8222-222222222222', is_active: true }));
}
export async function listDayBookings() { return []; }
export async function listLocationCages() { return []; }
export async function fetchOwnerCalendarSnapshot() { return null; }
export async function fetchOwnerCalendarDaySlots() { return { ok: false }; }
export async function fetchStaffFreeCages() { return []; }
export async function bookOwnerCalendarSlot() { return { ok: false }; }
export async function fetchAthleteAge() { return null; }
export async function fetchOwnerBookingLocation() { return { timezone: 'America/Chicago', cageRentalEnabled: false }; }
export async function fetchOwnerCalendarOpenDays() { return { slotsByDay: new Map(), complete: true }; }
