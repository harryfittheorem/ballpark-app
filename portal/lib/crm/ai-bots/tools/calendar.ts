import { randomUUID } from 'node:crypto';
import { localParts, zonedTimeToUtc } from '../time';

/**
 * Calendar provider used by the bot's booking tools. Phase 2 ships a mock
 * (approved); Phase 5 adds an adapter over the native lead calendars.
 */

export interface Slot {
  id: string;
  start: Date;
  end: Date;
}

export interface Booking {
  id: string;
  requestKey: string;
  locationId: string;
  conversationId: string;
  slotId: string;
  sessionType: string;
  attendeeName: string;
  start: Date;
  status: 'confirmed' | 'cancelled';
}

export interface CreateBookingInput {
  requestKey: string;
  locationId: string;
  conversationId: string;
  slotId: string;
  sessionType: string;
  attendeeName: string;
  timezone: string;
}

export interface CalendarProvider {
  /** Open slots on a local date (YYYY-MM-DD). */
  listSlots(input: { locationId: string; date: string; timezone: string }): Promise<Slot[]>;
  findBooking(requestKey: string): Promise<Booking | null>;
  listBookingsForConversation(conversationId: string): Promise<Booking[]>;
  /** Idempotent on requestKey: the same key returns the same booking. */
  createBooking(input: CreateBookingInput): Promise<Booking>;
}

export class CalendarError extends Error {
  constructor(readonly code: 'slot_unavailable' | 'invalid_slot' | 'provider_error', message: string) {
    super(message);
    this.name = 'CalendarError';
  }
}

const SLOT_MINUTES = 60;
/** Weekday -> local start times in minutes. Sunday closed. */
const HOURS: Record<number, number[]> = {
  1: [900, 960, 1020, 1080], 2: [900, 960, 1020, 1080], 3: [900, 960, 1020, 1080],
  4: [900, 960, 1020, 1080], 5: [900, 960, 1020, 1080], 6: [540, 600, 660],
};

const SLOT_ID = /^slot_(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})$/;

export function mockSlotsFor(date: string, timezone: string): Slot[] {
  const noon = zonedTimeToUtc(date, 720, timezone);
  const weekday = localParts(noon, timezone).weekday;
  return (HOURS[weekday] ?? []).map((minutes) => {
    const start = zonedTimeToUtc(date, minutes, timezone);
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    return { id: `slot_${date}_${hh}${mm}`, start, end: new Date(start.getTime() + SLOT_MINUTES * 60_000) };
  });
}

/** The date a mock slot id refers to, or null if it is not a slot id. */
export function slotDate(slotId: string): string | null {
  return SLOT_ID.exec(slotId)?.[1] ?? null;
}

export interface MockCalendarFaults {
  /** createBooking stores the booking, then throws (a timeout after commit). */
  loseResponseOnce?: boolean;
  /** createBooking throws before storing anything. */
  failOnce?: boolean;
}

/** Deterministic mock: fixed weekly hours, one booking per slot. */
export class MockCalendarProvider implements CalendarProvider {
  readonly bookings = new Map<string, Booking>();
  createCalls = 0;

  constructor(private readonly faults: MockCalendarFaults = {}) {}

  async listSlots(input: { locationId: string; date: string; timezone: string }): Promise<Slot[]> {
    const taken = new Set([...this.bookings.values()].filter((b) => b.locationId === input.locationId && b.status === 'confirmed').map((b) => b.slotId));
    return mockSlotsFor(input.date, input.timezone).filter((slot) => !taken.has(slot.id));
  }

  async findBooking(requestKey: string): Promise<Booking | null> {
    const found = this.bookings.get(requestKey);
    return found ? { ...found } : null;
  }

  async listBookingsForConversation(conversationId: string): Promise<Booking[]> {
    return [...this.bookings.values()].filter((b) => b.conversationId === conversationId).map((b) => ({ ...b }));
  }

  async createBooking(input: CreateBookingInput): Promise<Booking> {
    this.createCalls += 1;
    if (this.faults.failOnce) {
      this.faults.failOnce = false;
      throw new CalendarError('provider_error', 'Calendar provider failed');
    }
    const existing = this.bookings.get(input.requestKey);
    if (existing) return { ...existing };
    const date = slotDate(input.slotId);
    const slot = date ? mockSlotsFor(date, input.timezone).find((s) => s.id === input.slotId) : undefined;
    if (!slot) throw new CalendarError('invalid_slot', 'That time is not a bookable slot');
    const clash = [...this.bookings.values()].some((b) => b.locationId === input.locationId && b.slotId === input.slotId && b.status === 'confirmed');
    if (clash) throw new CalendarError('slot_unavailable', 'That time was just taken');
    const booking: Booking = {
      id: randomUUID(), requestKey: input.requestKey, locationId: input.locationId, conversationId: input.conversationId,
      slotId: input.slotId, sessionType: input.sessionType, attendeeName: input.attendeeName, start: slot.start, status: 'confirmed',
    };
    this.bookings.set(input.requestKey, booking);
    if (this.faults.loseResponseOnce) {
      this.faults.loseResponseOnce = false;
      throw new CalendarError('provider_error', 'Calendar provider timed out');
    }
    return { ...booking };
  }
}
