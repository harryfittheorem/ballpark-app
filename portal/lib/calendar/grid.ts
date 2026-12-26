import { leadContact } from './contact';

export const MEMBER_CALENDAR_ID = 'members';
export const GRID_START_HOUR = 7;
export const GRID_END_HOUR = 20;
export const CALENDAR_HUES = [24, 199, 152, 262, 330, 46, 174, 12];

export type CalendarSpan = 'day' | 'week' | 'month';
export type UpcomingList = 'today' | 'next7' | 'needs-outcome' | 'cancelled';

export interface GridEvent {
  locationId?: string;
  locationName?: string;
  id: string;
  title: string;
  calendarId: string;
  calendarName: string;
  staff: string;
  /** Gym wall-clock time, for drawing: local date getters read the gym's clock. */
  start: string;
  end: string;
  /** The real instants, for saving and for comparing with now. */
  startsAt: string;
  endsAt: string;
  status: string;
  phone: string | null;
  email: string | null;
  attending: string | null;
  conversationHref: string | null;
  contactHref: string | null;
  leadAppointmentId: string | null;
  /** True for any lead booking, including ones with no appointment record. */
  isLead?: boolean;
  bookingId: string | null;
  coachId?: string | null;
  actualCoachId?: string | null;
  actualCoachName?: string | null;
  attendedAt?: string | null;
  sessionTypeCategory?: string | null;
}

export interface StaffChoice {
  id: string;
  name: string;
}

interface BookingSource {
  locationId?: string;
  locationName?: string;
  timeZone?: string;
  id: string;
  kidName: string;
  attending?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  conversationHref?: string | null;
  contactHref?: string | null;
  isLead?: boolean;
  calendarId?: string | null;
  calendarName?: string | null;
  leadAppointmentId?: string | null;
  coachId?: string | null;
  coachName: string;
  actualCoachId?: string | null;
  actualCoachName?: string | null;
  attendedAt?: string | null;
  sessionTypeCategory?: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  status: string;
}

interface AppointmentSource {
  id: string;
  calendar_id: string;
  calendar_name: string;
  thread_id: string;
  parent: string;
  athlete: string;
  starts_at: string;
  ends_at: string;
  host: string;
  status: string;
}

/**
 * The same clock reading as at the gym, expressed in this device's zone, so
 * ordinary local date code shows gym time. Never save the result.
 */
export function wallDate(value: string | number | Date, timeZone?: string): Date {
  const instant = new Date(value);
  if (!timeZone || Number.isNaN(instant.getTime())) return instant;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(instant).map(part => [part.type, part.value]));
    return new Date(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  } catch {
    return instant;
  }
}

function wallIso(value: string, timeZone?: string): string {
  const date = wallDate(value, timeZone);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

export function calendarHue(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return CALENDAR_HUES[(hash >>> 0) % CALENDAR_HUES.length];
}

/** A completed lead appointment is a sales outcome (“Showed”); a member booking was checked in. */
export function statusLabel(status: string, lead: boolean): string {
  switch (status.toLowerCase()) {
    case 'no_show': return 'No-show';
    case 'confirmed': return 'Confirmed';
    case 'pending': return 'Pending';
    case 'cancelled': return 'Cancelled';
    case 'completed': return lead ? 'Showed' : 'Checked in';
    default: return status.replaceAll('_', ' ');
  }
}

/** A member’s no-show can be undone until the session’s day ends at the gym. The database decides. */
export function canUndoNoShow(event: Pick<GridEvent, 'status' | 'startsAt' | 'bookingId' | 'leadAppointmentId' | 'isLead'>, nowMs: number, timeZone?: string): boolean {
  if (event.status !== 'no_show' || !event.bookingId || event.leadAppointmentId || event.isLead) return false;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return day.format(nowMs) <= day.format(new Date(event.startsAt));
}

export function isCancelled(status: string): boolean {
  return status.toLowerCase() === 'cancelled';
}

export function displayStaff(name: string): string {
  return name.trim() || '—';
}

export function startOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Monday-start week, matching the existing schedule week. */
export function weekStart(date: Date): Date {
  const next = startOfDay(date);
  const day = next.getDay();
  next.setDate(next.getDate() + (day === 0 ? -6 : 1 - day));
  return next;
}

export function formatDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseDay(value: string | null): Date {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return startOfDay(new Date());
}

export function isSameDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

export function visibleRange(span: CalendarSpan, cursor: Date): { start: Date; end: Date } {
  if (span === 'day') {
    const start = startOfDay(cursor);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }
  if (span === 'week') {
    const start = weekStart(cursor);
    const end = addDays(start, 6);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }
  const start = weekStart(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
  const end = addDays(weekStart(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0)), 6);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

export function daysInView(span: CalendarSpan, cursor: Date): Date[] {
  if (span === 'day') return [startOfDay(cursor)];
  const { start, end } = visibleRange(span === 'month' ? 'month' : 'week', cursor);
  const days: Date[] = [];
  for (let day = startOfDay(start); day.getTime() <= end.getTime(); day = addDays(day, 1)) days.push(day);
  return days;
}

export function shiftCursor(span: CalendarSpan, cursor: Date, direction: number): Date {
  const next = new Date(cursor);
  if (span === 'month') next.setMonth(next.getMonth() + direction);
  else next.setDate(next.getDate() + direction * (span === 'week' ? 7 : 1));
  return next;
}

export function gridHours(events: { start: string; end: string }[]): { start: number; end: number } {
  let start = GRID_START_HOUR;
  let end = GRID_END_HOUR;
  for (const event of events) {
    const startDate = new Date(event.start);
    const endDate = new Date(event.end);
    if (Number.isNaN(startDate.getTime())) continue;
    const startHour = startDate.getHours();
    const endHour = Number.isNaN(endDate.getTime())
      ? startHour + 1
      : endDate.getMinutes() > 0 ? endDate.getHours() + 1 : Math.max(endDate.getHours(), startHour + 1);
    start = Math.min(start, startHour);
    end = Math.max(end, Math.min(24, endHour));
  }
  if (end <= start) end = start + 1;
  return { start, end };
}

export function positionOverlaps<T extends { start: string; end: string }>(events: T[]): { event: T; column: number; columnCount: number }[] {
  const items = events.map(event => {
    const start = Date.parse(event.start);
    const end = Date.parse(event.end);
    return { event, start, end: Number.isFinite(end) && end > start ? end : start + 30 * 60 * 1000 };
  }).filter(item => Number.isFinite(item.start)).sort((a, b) => a.start - b.start || a.end - b.end);

  const groups: typeof items[] = [];
  let group: typeof items = [];
  let groupEnd = -Infinity;
  for (const item of items) {
    if (group.length && item.start >= groupEnd) {
      groups.push(group);
      group = [];
      groupEnd = -Infinity;
    }
    group.push(item);
    groupEnd = Math.max(groupEnd, item.end);
  }
  if (group.length) groups.push(group);

  const placed: { event: T; column: number; columnCount: number }[] = [];
  for (const cluster of groups) {
    const columnEnds: number[] = [];
    const assigned: { event: T; column: number }[] = [];
    for (const item of cluster) {
      let column = columnEnds.findIndex(end => end <= item.start);
      if (column < 0) {
        column = columnEnds.length;
        columnEnds.push(item.end);
      } else columnEnds[column] = item.end;
      assigned.push({ event: item.event, column });
    }
    for (const item of assigned) placed.push({ ...item, columnCount: columnEnds.length });
  }
  return placed;
}

export function bookingToEvent(booking: BookingSource): GridEvent {
  const lead = !!(booking.isLead || booking.leadAppointmentId);
  const staff = booking.coachName && booking.coachName !== '—' ? booking.coachName : '';
  return {
    locationId: booking.locationId,
    locationName: booking.locationName,
    id: booking.leadAppointmentId || booking.id,
    title: booking.kidName || 'Contact',
    calendarId: booking.calendarId || (lead ? 'leads' : MEMBER_CALENDAR_ID),
    calendarName: booking.calendarName || (lead ? 'Lead calendar' : 'Member sessions'),
    staff,
    start: wallIso(booking.scheduledStart, booking.timeZone),
    end: wallIso(booking.scheduledEnd || booking.scheduledStart, booking.timeZone),
    startsAt: booking.scheduledStart,
    endsAt: booking.scheduledEnd || booking.scheduledStart,
    status: booking.status,
    phone: booking.contactPhone ?? null,
    email: booking.contactEmail ?? null,
    attending: booking.attending ?? null,
    conversationHref: booking.conversationHref ?? null,
    contactHref: booking.contactHref ?? null,
    leadAppointmentId: booking.leadAppointmentId ?? null,
    isLead: lead,
    bookingId: booking.id,
    coachId: booking.coachId ?? null,
    actualCoachId: booking.actualCoachId ?? null,
    actualCoachName: booking.actualCoachName ?? null,
    attendedAt: booking.attendedAt ?? null,
    sessionTypeCategory: booking.sessionTypeCategory ?? null,
  };
}

export function appointmentToEvent(appointment: AppointmentSource, roleBase: string, timeZone?: string): GridEvent {
  const contact = leadContact({
    parent: appointment.parent,
    athlete: appointment.athlete,
    threadId: appointment.thread_id,
    roleBase,
  });
  return {
    id: appointment.id,
    title: contact.title,
    calendarId: appointment.calendar_id || 'leads',
    calendarName: appointment.calendar_name || 'Lead calendar',
    staff: appointment.host || '',
    start: wallIso(appointment.starts_at, timeZone),
    end: wallIso(appointment.ends_at || appointment.starts_at, timeZone),
    startsAt: appointment.starts_at,
    endsAt: appointment.ends_at || appointment.starts_at,
    status: appointment.status,
    phone: contact.phone,
    email: contact.email,
    attending: contact.attending,
    conversationHref: contact.conversationHref,
    contactHref: contact.contactHref,
    leadAppointmentId: appointment.id,
    isLead: true,
    bookingId: null,
  };
}

export function mergeStaff(hosts: StaffChoice[], locationStaff: StaffChoice[]): StaffChoice[] {
  const byName = new Map<string, StaffChoice>();
  for (const person of hosts) {
    const key = person.name.trim().toLowerCase();
    if (person.id && key) byName.set(key, person);
  }
  for (const person of locationStaff) {
    const key = person.name.trim().toLowerCase();
    if (person.id && key) byName.set(key, person);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function eventMatches(event: GridEvent, calendarIds: string[], staffName: string): boolean {
  if (calendarIds.length > 0 && !calendarIds.includes(event.calendarId)) return false;
  if (staffName && staffName !== 'all' && event.staff !== staffName) return false;
  return true;
}

export function statusMatches(status: string, filter: string): boolean {
  if (!filter || filter === 'all') return true;
  if (filter === 'showed') return status === 'completed';
  return status === filter;
}

export function isWithinCheckInUndoWindow(
  attendedAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!attendedAt) return false;
  const ts = Date.parse(attendedAt);
  return Number.isFinite(ts) && nowMs - ts < 5 * 60 * 1000;
}

export function inUpcomingList(list: UpcomingList, status: string, when: string, now = new Date()): boolean {
  const time = new Date(when).getTime();
  if (list === 'cancelled') return status === 'cancelled' || status === 'no_show';
  if (status === 'cancelled' || status === 'no_show') return false;
  if (list === 'needs-outcome') return time < now.getTime() && (status === 'confirmed' || status === 'pending');
  return Number.isFinite(time);
}
