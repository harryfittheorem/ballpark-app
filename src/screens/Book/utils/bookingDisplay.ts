/**
 * Pure display & mapping helpers for the redesigned Booking tab.
 *
 * Kept React-free so they can be unit-tested directly with node:test.
 */

import type { SessionType } from '@/api/bookings';
import { MAX_WAITLIST_SPOTS, type SlotAvailability } from '@/api/waitlist';

export type BookingMode = 'lesson' | 'cage';

export type ResolvedBookingSessionTypes = {
  hittingLesson: SessionType | null;
  cageRental: SessionType | null;
};

/**
 * Map a location's active session_types catalog cleanly onto the two
 * member-facing Booking options: "Hitting Lesson" and "Cage Rental".
 */
export function resolveBookingSessionTypes(
  sessionTypes: SessionType[] | undefined | null,
): ResolvedBookingSessionTypes {
  const list = (sessionTypes ?? []).filter((s) => s.is_active !== false);

  const nonCage = list.filter((s) => s.type_category !== 'cage');
  const hittingLesson =
    nonCage.find((s) => /hitting\s*lesson/i.test(s.name)) ??
    nonCage.find((s) => /lesson/i.test(s.name) && s.type_category === 'private') ??
    nonCage.find((s) => s.type_category === 'private') ??
    nonCage.find((s) => /lesson/i.test(s.name)) ??
    nonCage[0] ??
    null;

  const cageTypes = list.filter((s) => s.type_category === 'cage');
  const cageRental =
    cageTypes.find((s) => /cage\s*rental/i.test(s.name)) ??
    cageTypes.find((s) => /cage/i.test(s.name)) ??
    cageTypes[0] ??
    list.find((s) => /cage\s*rental/i.test(s.name)) ??
    null;

  return { hittingLesson, cageRental };
}

export type SlotSpotStatus = {
  available: number;
  total: number;
  confirmed: number;
  isFull: boolean;
  waitlistCount: number;
  waitlistCapacity: number;
  waitlistIsFull: boolean;
  /** Always formatted as `available/total`, e.g. `4/4`, `2/4`, `0/4`. */
  spotLabel: string;
  /** Shown on full slots: `Waitlist 0/2`, `Waitlist 1/2`, or `Waitlist Full (2/2)`. */
  waitlistLabel: string | null;
};

/**
 * Compute the `available/total` spot count and 2-spot waitlist status for a
 * time slot chip.
 */
export function computeSlotSpotStatus(
  info: SlotAvailability | undefined | null,
  fallbackCapacity: number | null | undefined,
): SlotSpotStatus {
  const rawTotal = info?.capacity ?? fallbackCapacity ?? 1;
  const total = Math.max(1, Number.isFinite(rawTotal) ? rawTotal : 1);
  const confirmed = Math.max(0, Number(info?.confirmed_count ?? 0));
  const available = Math.max(0, total - confirmed);
  const isFull = available <= 0;

  const waitlistCapacity = Math.max(
    1,
    Number(info?.waitlist_capacity ?? MAX_WAITLIST_SPOTS),
  );
  const waitlistCount = Math.max(0, Number(info?.waitlist_count ?? 0));
  const waitlistIsFull = isFull && waitlistCount >= waitlistCapacity;

  const spotLabel = `${available}/${total}`;
  const waitlistLabel = !isFull
    ? null
    : waitlistIsFull
      ? `Waitlist Full (${waitlistCapacity}/${waitlistCapacity})`
      : `Waitlist ${waitlistCount}/${waitlistCapacity}`;

  return {
    available,
    total,
    confirmed,
    isFull,
    waitlistCount,
    waitlistCapacity,
    waitlistIsFull,
    spotLabel,
    waitlistLabel,
  };
}
