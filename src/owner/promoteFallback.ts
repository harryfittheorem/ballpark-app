/**
 * When the portal cannot be reached, a group class uses promote_group_waitlist.
 * create_staff_booking is only for private lessons and cage rentals. A group
 * promotion is shown as done only after that call returns the new booking id.
 */
export async function finishPhonePromote(input: {
  category: string | undefined;
  portalStatus: number;
  portalBooked: boolean;
  bookPrivate: () => Promise<void>;
  promoteGroup: () => Promise<string | null>;
}): Promise<'booked' | 'not-booked'> {
  if (input.portalStatus === 0) {
    if (input.category === 'group') {
      const id = await input.promoteGroup();
      return id ? 'booked' : 'not-booked';
    }
    await input.bookPrivate();
    return 'booked';
  }
  return input.portalBooked ? 'booked' : 'not-booked';
}
