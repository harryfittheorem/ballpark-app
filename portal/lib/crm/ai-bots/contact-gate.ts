/**
 * Who the bot may talk to (Phase 5). Pure and browser-safe: the pipeline, the
 * inbox control and the tests all use the same rules.
 *
 * The bot never sends first: it only ever answers an inbound message. On top
 * of that, for each contact (one CRM thread):
 *   1. DND (the contact replied STOP, or staff set Do Not Disturb) always wins.
 *      Bot opt-outs (crm_ai_suppressions) are checked before this, in preCheck.
 *   2. The contact must be Enabled by a team member. New contacts are not.
 *   3. A team member texting or emailing the contact after the last Enable
 *      pauses it (Phase 6): staff have taken over. Workflow and bulk sends do
 *      not count. Pressing Enable again hands the contact back to the bot.
 *   4. A booking on a watched calendar made after the last Enable stops it.
 *      Its status does not matter: a cancelled or no-show booking does not
 *      restart the bot. Pressing Enable again overrides an earlier booking.
 */

export interface WatchedBooking {
  appointmentId: string;
  calendarId: string;
  calendarName?: string | null;
  createdAt: Date;
  status?: string | null;
}

export interface ContactFacts {
  /** Latest button state; false when no one ever pressed Enable. */
  enabled: boolean;
  enabledAt: Date | null;
  enabledBy?: string | null;
  disabledAt?: Date | null;
  disabledBy?: string | null;
  dnd: boolean;
  /** Latest message a team member sent this contact (not workflows or bulk sends). */
  staffRepliedAt?: Date | null;
  /** Bookings on the watched calendars (any status), newest first or in any order. */
  bookings: readonly WatchedBooking[];
}

export type GateReason = 'dnd' | 'not_enabled' | 'staff_replied' | 'booked';

export type GateResult =
  | { allowed: true }
  | { allowed: false; reason: GateReason; booking?: WatchedBooking };

export const NEW_CONTACT: Readonly<ContactFacts> = Object.freeze({ enabled: false, enabledAt: null, dnd: false, bookings: [] });

export function contactGate(facts: ContactFacts, watchedCalendarIds: readonly string[]): GateResult {
  if (facts.dnd) return { allowed: false, reason: 'dnd' };
  if (!facts.enabled || !facts.enabledAt) return { allowed: false, reason: 'not_enabled' };
  const watched = new Set(watchedCalendarIds);
  const enabledAt = facts.enabledAt.getTime();
  if (facts.staffRepliedAt && facts.staffRepliedAt.getTime() > enabledAt) return { allowed: false, reason: 'staff_replied' };
  const stop = facts.bookings
    .filter((b) => watched.has(b.calendarId) && b.createdAt.getTime() > enabledAt)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
  if (stop) return { allowed: false, reason: 'booked', booking: stop };
  return { allowed: true };
}

/** Short state and reason for staff (inbox control and Test tab). */
export function gateLabel(result: GateResult, timezone?: string): { on: boolean; label: string; reason: string } {
  if (result.allowed) return { on: true, label: 'AI bot on', reason: 'The bot answers this contact when they text.' };
  if (result.reason === 'dnd') return { on: false, label: 'AI bot off', reason: 'Contact is on DND (replied STOP or set by staff). DND always wins.' };
  if (result.reason === 'not_enabled') return { on: false, label: 'AI bot off', reason: 'Not enabled for this contact. New contacts start off.' };
  if (result.reason === 'staff_replied') {
    return { on: false, label: 'AI bot paused', reason: 'A team member replied, so the bot stepped back. Press Enable to hand this contact back to the bot.' };
  }
  const booking = result.booking;
  const when = booking
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(timezone ? { timeZone: timezone } : {}) }).format(booking.createdAt)
    : '';
  const calendar = booking?.calendarName ? ` on ${booking.calendarName}` : '';
  return { on: false, label: 'AI bot off', reason: `Stopped by a booking${calendar}${when ? ` (${when})` : ''}. Press Enable to turn it back on.` };
}

/** Pretend facts for a test chat (Test tab switches). */
export function testContactFacts(contact: { enabled: boolean; booked: boolean; dnd: boolean }, watchedCalendarIds: readonly string[], now: Date): ContactFacts {
  const enabledAt = new Date(0);
  return {
    enabled: contact.enabled,
    enabledAt: contact.enabled ? enabledAt : null,
    dnd: contact.dnd,
    bookings: contact.booked
      ? [{ appointmentId: 'test-booking', calendarId: watchedCalendarIds[0] ?? 'no-watched-calendar', calendarName: 'the watched calendar', createdAt: now, status: 'confirmed' }]
      : [],
  };
}

const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string' || !value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};
const toText = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Facts from crm_ai_contact_gate (jsonb). Anything unreadable counts as "off". */
export function parseContactFacts(raw: unknown): ContactFacts {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NEW_CONTACT;
  const r = raw as Record<string, unknown>;
  const bookings = Array.isArray(r.bookings) ? r.bookings : [];
  return {
    enabled: r.enabled === true,
    enabledAt: toDate(r.enabled_at),
    enabledBy: toText(r.enabled_by),
    disabledAt: toDate(r.disabled_at),
    disabledBy: toText(r.disabled_by),
    // Unknown DND state is treated as DND: never text someone who may have opted out.
    dnd: r.dnd !== false,
    staffRepliedAt: toDate(r.staff_replied_at),
    bookings: bookings.flatMap((b): WatchedBooking[] => {
      if (!b || typeof b !== 'object') return [];
      const row = b as Record<string, unknown>;
      const createdAt = toDate(row.created_at);
      const appointmentId = toText(row.appointment_id);
      const calendarId = toText(row.calendar_id);
      if (!createdAt || !appointmentId || !calendarId) return [];
      return [{ appointmentId, calendarId, calendarName: toText(row.calendar_name), createdAt, status: toText(row.status) }];
    }),
  };
}
