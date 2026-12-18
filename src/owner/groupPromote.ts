/**
 * create_staff_booking and create_customer_booking only accept private and
 * cage. Group classes raise event_or_appointment_workflow_required. There is
 * no other staff booking path. The phone must not pretend the spot was filled.
 */
export const GROUP_PROMOTE_MESSAGE =
  "This class can't be filled from the waitlist on the phone yet. The desk only books private lessons and cage rentals from here. Nobody was added.";

export function phoneCanBookCategory(category: string | undefined, kind: 'group' | 'private'): boolean {
  if (category === 'private' || category === 'cage') return true;
  if (category === 'group') return false;
  return kind === 'private';
}
