/** Same rule as create_staff_booking's category guard. Group is not allowed until that function changes. */
export const GROUP_PROMOTE_MESSAGE =
  "This class can't be filled from the waitlist on the phone yet. The desk only books private lessons and cage rentals from here. Nobody was added.";

export function staffBookingCategoryAllowed(category: string | null | undefined): boolean {
  return category === 'private' || category === 'cage';
}
