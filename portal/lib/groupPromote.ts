/** Group inserts are still rejected by guard_camp_booking for an owner token. */
export const GROUP_PROMOTE_MESSAGE =
  "This class can't be filled from the waitlist on the phone yet. Group classes still go through the camp booking workflow. Nobody was added.";

export function staffBookingCategoryAllowed(category: string | null | undefined): boolean {
  return category === 'private' || category === 'cage';
}
