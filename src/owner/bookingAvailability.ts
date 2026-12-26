/**
 * Pure calendar-first availability, ordinal date formatting, and slot calculation
 * for the GM mobile Book Session flow.
 *
 * No React, no Supabase. Strictly obeys Front Desk > Calendars availability
 * (weekly windows, dated exceptions, duration, notice, horizon, buffers, and
 * coach/resource constraints) with zero fabricated fallback windows on closed days.
 */

import { locationDayKey, zonedWallTimeToUtc } from './dayBounds';
import { formatClock } from './format';

export interface CalendarWindow {
  start: string; // HH:MM
  end: string;   // HH:MM
}

export interface CalendarWeeklyDay {
  day: number; // 0 = Sunday .. 6 = Saturday
  windows: CalendarWindow[];
}

export interface CalendarException {
  date: string; // YYYY-MM-DD
  host_id?: string | null;
  windows: CalendarWindow[];
}

export interface OwnerCalendarRecord {
  id: string;
  slug: string;
  name: string;
  kind?: string | null;
  mode?: 'Personal' | 'Shared pool' | 'Calendar only' | string | null;
  active?: boolean;
  description?: string | null;
  timezone?: string | null;
  duration?: number | null;
  before?: number | null;
  after?: number | null;
  notice?: number | null;
  horizon?: number | null;
  hosts?: string[] | null;
  service_id?: string | null;
  cage?: string | null;
  weekly?: CalendarWeeklyDay[] | null;
  exceptions?: CalendarException[] | null;
}

export interface OwnerCalendarSnapshot {
  timezone: string;
  calendars: OwnerCalendarRecord[];
  hosts: { id: string; name: string }[];
  services: { id: string; name: string; duration: number }[];
  resources: { cage: string }[];
}

export interface SessionTypeInput {
  id: string;
  name: string;
  duration_minutes: number | null;
  type_category: string;
  capacity?: number | null;
}

export interface CoachAvailabilityRow {
  coach_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  effective_from?: string | null;
  effective_until?: string | null;
}

export interface DayBookingRow {
  coach_id?: string | null;
  cage_number?: string | null;
  location_id?: string | null;
  session_type_id?: string | null;
  scheduled_start: string;
  scheduled_end: string;
  status?: string | null;
}

export interface BookingCalendarOption {
  id: string;
  source: 'calendar' | 'session_type';
  name: string;
  slug: string | null;
  kind: string | null;
  mode: 'Personal' | 'Shared pool' | 'Calendar only' | null;
  sessionTypeId: string;
  typeCategory: string;
  durationMinutes: number;
  beforeMinutes: number;
  afterMinutes: number;
  noticeHours: number;
  horizonDays: number;
  timezone: string;
  hosts: string[];
  cage: string | null;
  weekly: CalendarWeeklyDay[];
  exceptions: CalendarException[];
  /** Athletes one coach may take in the same session (group classes). */
  capacity: number;
  /** Set when the database would refuse every booking on this calendar. */
  unbookableReason: string | null;
}

export interface BookableDayOption {
  day: string;      // YYYY-MM-DD
  label: string;    // e.g. "Monday, December 21st, 2026"
  slotCount: number;
}

export interface BookableSlotOption {
  startIso: string;
  endIso: string;
  label: string;
  coachId: string | null;
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function isCampOnlySessionType(type: Pick<SessionTypeInput, 'type_category' | 'name'>): boolean {
  return type.type_category === 'group' && /\b(camp|clinic)\b/i.test(type.name);
}

export function needsCageForCalendar(calendar: BookingCalendarOption | null): boolean {
  if (!calendar) return false;
  if (calendar.source === 'calendar' && calendar.cage) return false;
  return calendar.typeCategory === 'cage' || /\bcage\b/i.test(calendar.name);
}

export function ordinalSuffix(dayOfMonth: number): string {
  const mod100 = Math.abs(dayOfMonth) % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (Math.abs(dayOfMonth) % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

/**
 * Format a `YYYY-MM-DD` date string as a full ordinal date, e.g.
 * `"Monday, December 21st, 2026"`. Uses a UTC-noon anchor so device
 * timezone never shifts the weekday or calendar day.
 */
export function formatFullOrdinalDate(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const [year, month, day] = parts;
  if (month < 1 || month > 12 || day < 1 || day > 31) return ymd;
  const anchor = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const weekday = WEEKDAY_NAMES[anchor.getUTCDay()];
  const monthName = MONTH_NAMES[month - 1];
  return `${weekday}, ${monthName} ${day}${ordinalSuffix(day)}, ${year}`;
}

export function addCalendarDays(ymd: string, count: number): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + count, 12, 0, 0));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dayOfWeekForYmd(ymd: string): number {
  const [year, month, day] = ymd.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
}

export function parseTimeToMinutes(value: string): number {
  const [hh, mm] = value.split(':').map((part) => Number(part));
  return (hh || 0) * 60 + (mm || 0);
}

function formatMinutesAsHHMM(totalMinutes: number): string {
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function isWithinEffectiveRange(
  day: string,
  effectiveFrom?: string | null,
  effectiveUntil?: string | null,
): boolean {
  if (effectiveFrom && day < effectiveFrom) return false;
  if (effectiveUntil && day > effectiveUntil) return false;
  return true;
}

function uniqueBy<T>(rows: T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  const next: T[] = [];
  for (const row of rows) {
    const id = key(row);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    next.push(row);
  }
  return next;
}

/**
 * Resolve the effective availability windows for a calendar on a given day.
 * Host-specific dated exceptions override calendar-wide dated exceptions, which
 * override weekly schedule windows. Returns `[]` on closed days — never falls
 * back to synthetic `09:00–17:00` hours.
 */
export function windowsForCalendarDay(
  calendar: Pick<BookingCalendarOption, 'weekly' | 'exceptions'>,
  day: string,
  hostId?: string | null,
): CalendarWindow[] {
  if (hostId) {
    const hostException = calendar.exceptions.find(
      (ex) => ex.date === day && ex.host_id === hostId,
    );
    if (hostException) return hostException.windows ?? [];
  }
  const calendarException = calendar.exceptions.find(
    (ex) => ex.date === day && (!ex.host_id || ex.host_id === ''),
  );
  if (calendarException) return calendarException.windows ?? [];

  const dow = dayOfWeekForYmd(day);
  const weeklyEntry = calendar.weekly.find((entry) => entry.day === dow);
  return weeklyEntry?.windows ?? [];
}

/** Whether one saved coach window covers the whole time, on the location's clock. */
function coachHoursCover(
  rows: CoachAvailabilityRow[],
  coachId: string,
  startMs: number,
  durationMinutes: number,
  timeZone: string,
): boolean {
  const day = locationDayKey(new Date(startMs), timeZone);
  const [hh, mm] = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(startMs)).split(':').map(Number);
  const startMin = hh * 60 + mm;
  return coachWindowsForDay(rows, day, coachId).some(
    (window) => window.startMin <= startMin && window.endMin >= startMin + durationMinutes,
  );
}

function coachWindowsForDay(
  rows: CoachAvailabilityRow[],
  day: string,
  coachId: string,
): { startMin: number; endMin: number }[] {
  const dow = dayOfWeekForYmd(day);
  return rows
    .filter(
      (row) =>
        row.coach_id === coachId &&
        row.day_of_week === dow &&
        isWithinEffectiveRange(day, row.effective_from, row.effective_until),
    )
    .map((row) => ({
      startMin: parseTimeToMinutes(String(row.start_time).slice(0, 5)),
      endMin: parseTimeToMinutes(String(row.end_time).slice(0, 5)),
    }))
    .filter((w) => w.endMin > w.startMin);
}

/** Mirrors the database booking guards so refused times are not offered. */
function hasBookingConflict(
  bookings: DayBookingRow[],
  startMs: number,
  endMs: number,
  calendar: BookingCalendarOption,
  coachId: string | null,
  locationId: string | null,
): boolean {
  const paddedStart = startMs - calendar.beforeMinutes * 60_000;
  const paddedEnd = endMs + calendar.afterMinutes * 60_000;
  let sharing = 0;
  for (const booking of bookings) {
    if (booking.status === 'cancelled' || booking.status === 'no_show') continue;
    const bStart = Date.parse(booking.scheduled_start);
    const bEnd = Date.parse(booking.scheduled_end);
    if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) continue;
    const overlaps = bStart < paddedEnd && bEnd > paddedStart;
    // Cage numbers repeat between locations.
    const sameCage =
      calendar.cage != null &&
      booking.cage_number === calendar.cage &&
      (!locationId || !booking.location_id || booking.location_id === locationId);
    if (sameCage && overlaps) return true;
    if (coachId == null || booking.coach_id !== coachId) continue;
    // A coach can take several athletes in the very same session.
    if (booking.session_type_id === calendar.sessionTypeId && bStart === startMs && bEnd === endMs) {
      sharing += 1;
    } else if (overlaps) {
      return true;
    }
  }
  return sharing >= calendar.capacity;
}

/** True when at least one of the cages has no booking across the whole time. */
function hasFreeCage(
  cages: string[],
  bookings: DayBookingRow[],
  startMs: number,
  endMs: number,
  locationId: string | null,
): boolean {
  return cages.some(
    (cage) =>
      !bookings.some(
        (booking) =>
          booking.cage_number === cage &&
          booking.status !== 'cancelled' &&
          booking.status !== 'no_show' &&
          (!locationId || !booking.location_id || booking.location_id === locationId) &&
          Date.parse(booking.scheduled_start) < endMs &&
          Date.parse(booking.scheduled_end) > startMs,
      ),
  );
}

/**
 * Compute bookable slots for a single calendar on a single day.
 * Never invents fallback hours on closed days.
 */
export function computeCalendarSlotsForDay(opts: {
  calendar: BookingCalendarOption;
  day: string;
  /** Coach hours saved for this location. Leave out to skip the coach check. */
  coachAvailability?: CoachAvailabilityRow[];
  /** Clock the coach hours were saved in; the calendar's when left out. */
  coachTimezone?: string | null;
  dayBookings?: DayBookingRow[];
  selectedCoachId?: string | null;
  now?: Date;
  locationId?: string | null;
  /** Cages the athlete could be put in; times with all of them busy are dropped. */
  cageChoices?: string[];
}): BookableSlotOption[] {
  const {
    calendar,
    day,
    coachAvailability,
    coachTimezone = null,
    dayBookings = [],
    selectedCoachId = null,
    now = new Date(),
    locationId = null,
    cageChoices = [],
  } = opts;
  const noCageLeft = (startMs: number, endMs: number) =>
    needsCageForCalendar(calendar) &&
    cageChoices.length > 0 &&
    !hasFreeCage(cageChoices, dayBookings, startMs, endMs, locationId);

  const duration = Math.max(15, calendar.durationMinutes || 60);
  const tz = calendar.timezone || 'America/Chicago';
  const todayYmd = locationDayKey(now, tz);
  if (day < todayYmd) return [];

  const maxDayYmd = addCalendarDays(todayYmd, Math.max(1, calendar.horizonDays || 30));
  if (day > maxDayYmd) return [];

  const minStartMs = Math.max(
    now.getTime() + 1,
    now.getTime() + Math.max(0, calendar.noticeHours || 0) * 3_600_000,
  );

  // Session-type fallback (for active session types without a Front Desk calendar)
  if (calendar.source === 'session_type') {
    const dow = dayOfWeekForYmd(day);
    const relevantRows = (coachAvailability ?? []).filter(
      (row) =>
        row.day_of_week === dow &&
        isWithinEffectiveRange(day, row.effective_from, row.effective_until) &&
        (!selectedCoachId || row.coach_id === selectedCoachId),
    );
    if (relevantRows.length === 0) return [];

    const out: BookableSlotOption[] = [];
    for (const row of relevantRows) {
      const startMin = parseTimeToMinutes(String(row.start_time).slice(0, 5));
      const endMin = parseTimeToMinutes(String(row.end_time).slice(0, 5));
      if (endMin - startMin < duration) continue;
      for (let m = startMin; m + duration <= endMin; m += duration) {
        const start = zonedWallTimeToUtc(day, formatMinutesAsHHMM(m), tz);
        const startMs = start.getTime();
        if (startMs < minStartMs) continue;
        const end = new Date(startMs + duration * 60_000);
        if (
          hasBookingConflict(dayBookings, startMs, end.getTime(), calendar, row.coach_id, locationId) ||
          noCageLeft(startMs, end.getTime())
        ) {
          continue;
        }
        out.push({
          startIso: start.toISOString(),
          endIso: end.toISOString(),
          label: formatClock(start.toISOString(), tz),
          coachId: row.coach_id,
        });
      }
    }
    return uniqueBy(
      out.sort((a, b) => a.startIso.localeCompare(b.startIso)),
      (slot) => slot.startIso,
    );
  }

  // Front Desk > Calendars source
  const candidateHosts: (string | null)[] =
    calendar.mode === 'Calendar only' || calendar.hosts.length === 0
      ? [selectedCoachId ?? null]
      : selectedCoachId && calendar.hosts.includes(selectedCoachId)
        ? [selectedCoachId]
        : calendar.hosts;

  const out: BookableSlotOption[] = [];

  for (const hostId of candidateHosts) {
    const calWindows = windowsForCalendarDay(calendar, day, hostId);
    if (calWindows.length === 0) continue;

    // Same rule as the website (crm_calendar_hosts): a coach with saved hours at
    // this location must be working; one with none follows the calendar's hours.
    const hasOwnHours = !!hostId && !!coachAvailability?.some((row) => row.coach_id === hostId);

    for (const win of calWindows) {
      const winStart = parseTimeToMinutes(win.start);
      const winEnd = parseTimeToMinutes(win.end);
      if (winEnd - winStart < duration) continue;

      for (let m = winStart; m + duration <= winEnd; m += duration) {
        const start = zonedWallTimeToUtc(day, formatMinutesAsHHMM(m), tz);
        const startMs = start.getTime();
        if (startMs < minStartMs) continue;
        if (hasOwnHours && !coachHoursCover(coachAvailability!, hostId!, startMs, duration, coachTimezone || tz)) {
          continue;
        }
        const end = new Date(startMs + duration * 60_000);
        if (
          hasBookingConflict(dayBookings, startMs, end.getTime(), calendar, hostId, locationId) ||
          noCageLeft(startMs, end.getTime())
        ) {
          continue;
        }
        out.push({
          startIso: start.toISOString(),
          endIso: end.toISOString(),
          label: formatClock(start.toISOString(), tz),
          coachId: hostId,
        });
      }
    }
  }

  return uniqueBy(
    out.sort((a, b) => a.startIso.localeCompare(b.startIso)),
    (slot) => slot.startIso,
  );
}

/**
 * Compute the ordered list of bookable days for a calendar within its horizon.
 * Closed days (no weekly windows, closed date exception, or no remaining future
 * slots) are excluded completely.
 */
export function computeBookableDays(opts: {
  calendar: BookingCalendarOption;
  coachAvailability?: CoachAvailabilityRow[];
  coachTimezone?: string | null;
  dayBookings?: DayBookingRow[];
  locationId?: string | null;
  cageChoices?: string[];
  /** Website times by day. A day missing from the map was not checked. */
  serverSlots?: Map<string, { starts_at: string }[]>;
  selectedCoachId?: string | null;
  now?: Date;
  maxDays?: number;
}): BookableDayOption[] {
  const { calendar, serverSlots, now = new Date(), maxDays = 365, ...rules } = opts;

  const tz = calendar.timezone || 'America/Chicago';
  const todayYmd = locationDayKey(now, tz);
  const horizon = Math.min(Math.max(1, calendar.horizonDays || 30), maxDays);
  const days: BookableDayOption[] = [];

  for (let offset = 0; offset <= horizon; offset += 1) {
    const day = addCalendarDays(todayYmd, offset);
    // Exactly the rules of the time list, so an offered day always has a time.
    let slots = computeCalendarSlotsForDay({ ...rules, calendar, day, now });
    const confirmed = serverSlots?.get(day);
    if (confirmed) slots = filterSlotsByServer(slots, confirmed);
    if (slots.length === 0) continue;
    days.push({
      day,
      label: formatFullOrdinalDate(day),
      slotCount: slots.length,
    });
  }

  return days;
}

/**
 * Keep only the times `crm_calendar_public` also offers. The local list is the
 * base because it knows which coach is free; the server list does not say.
 */
export function filterSlotsByServer(
  slots: BookableSlotOption[],
  serverSlots: { starts_at: string }[],
): BookableSlotOption[] {
  const offered = new Set(serverSlots.map((row) => Date.parse(row.starts_at)));
  return slots.filter((slot) => offered.has(Date.parse(slot.startIso)));
}

/**
 * Merge Front Desk > Calendars snapshot with active location session types into
 * a unified calendar list. Front Desk calendars appear first; active non-camp
 * session types not already represented by a calendar follow.
 */
export function buildCalendarOptionsFromSnapshot(opts: {
  snapshot: OwnerCalendarSnapshot | null;
  sessionTypes: SessionTypeInput[];
  fallbackTimezone: string;
  /** The location's own clock; built-in services run on it. */
  locationTimezone?: string | null;
  /** Rental setup at the location. Cage services are refused without it. */
  cageRental?: { enabled: boolean; cageCount: number };
}): BookingCalendarOption[] {
  const { snapshot, sessionTypes, fallbackTimezone, locationTimezone, cageRental } = opts;
  const rentalReason = !cageRental
    ? null
    : !cageRental.enabled && !cageRental.cageCount
      ? 'Cage rentals are turned off and no rental cages are set up at this location.'
      : !cageRental.enabled
        ? 'Cage rentals are turned off at this location.'
        : !cageRental.cageCount
          ? 'No rental cages are set up at this location.'
          : null;
  const sessionTypeById = new Map(sessionTypes.map((st) => [st.id, st]));
  const options: BookingCalendarOption[] = [];

  for (const cal of snapshot?.calendars ?? []) {
    if (cal.active === false) continue;
    if (!cal.id || !cal.name) continue;
    const linkedService = cal.service_id ? sessionTypeById.get(cal.service_id) : undefined;
    const sessionTypeId = linkedService?.id ?? cal.service_id ?? cal.id;
    const durationMinutes =
      Number(cal.duration) > 0 ? Number(cal.duration) : (linkedService?.duration_minutes || 60);
    const mode =
      cal.mode === 'Personal' || cal.mode === 'Shared pool' || cal.mode === 'Calendar only'
        ? cal.mode
        : null;
    const savedHosts = Array.isArray(cal.hosts) ? cal.hosts.filter(Boolean) : [];
    // The snapshot lists only active coaches assigned to this location.
    const hosts = Array.isArray(snapshot?.hosts)
      ? savedHosts.filter((id) => snapshot.hosts.some((host) => host.id === id))
      : savedHosts;
    const cage = cal.cage ? String(cal.cage) : null;
    // A booking must use an active service of exactly the same length.
    const unbookableReason =
      !linkedService || isCampOnlySessionType(linkedService)
        ? 'No bookable service. Save this calendar again in Front Desk > Calendars.'
        : linkedService.duration_minutes !== durationMinutes
          ? 'Length differs from its service. Save it again in Front Desk > Calendars.'
          : linkedService.type_category === 'cage' && rentalReason
            ? rentalReason
            : mode !== 'Calendar only' && savedHosts.length > 0 && hosts.length === 0
              ? 'None of its coaches are active at this location.'
              : cage && Array.isArray(snapshot?.resources) && !snapshot.resources.some((row) => row.cage === cage)
                ? 'Its cage or room is no longer active at this location.'
                : null;
    options.push({
      id: cal.id,
      source: 'calendar',
      name: cal.name,
      slug: cal.slug || null,
      kind: cal.kind || null,
      mode,
      sessionTypeId,
      typeCategory: linkedService?.type_category ?? 'private',
      durationMinutes,
      capacity: Math.max(1, linkedService?.capacity || 1),
      unbookableReason,
      beforeMinutes: Math.max(0, Number(cal.before) || 0),
      afterMinutes: Math.max(0, Number(cal.after) || 0),
      noticeHours: Math.max(0, Number(cal.notice) || 0),
      horizonDays: Math.max(1, Number(cal.horizon) || 30),
      timezone: cal.timezone || snapshot?.timezone || fallbackTimezone || 'America/Chicago',
      hosts,
      cage,
      weekly: Array.isArray(cal.weekly) ? cal.weekly : [],
      exceptions: Array.isArray(cal.exceptions) ? cal.exceptions : [],
    });
  }

  for (const st of sessionTypes) {
    if (isCampOnlySessionType(st)) continue;
    if (options.some((opt) => opt.id === st.id)) continue;
    // Created automatically behind a Front Desk calendar; not a separate choice.
    if (/^Appointment · \d+ min$/.test(st.name)) continue;
    options.push({
      id: st.id,
      source: 'session_type',
      name: st.name,
      slug: null,
      kind: st.type_category,
      mode: null,
      sessionTypeId: st.id,
      typeCategory: st.type_category,
      durationMinutes: st.duration_minutes || 60,
      capacity: Math.max(1, st.capacity || 1),
      unbookableReason: st.type_category === 'cage' ? rentalReason : null,
      beforeMinutes: 0,
      afterMinutes: 0,
      noticeHours: 0,
      horizonDays: 30,
      timezone: locationTimezone || snapshot?.timezone || fallbackTimezone || 'America/Chicago',
      hosts: [],
      cage: null,
      weekly: [],
      exceptions: [],
    });
  }

  return uniqueBy(options, (opt) => opt.id);
}

/** Contact details the web asks for when it books a calendar. */
export interface CalendarGuest {
  adultName: string;
  athleteName: string;
  age: string;
  phone: string;
  email: string;
}

export const EMPTY_GUEST: CalendarGuest = { adultName: '', athleteName: '', age: '', phone: '', email: '' };

/** `+15125550100` form; a 10-digit number is read as US. Null when unusable. */
export function toE164(phone: string): string | null {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  const full = trimmed.startsWith('+') ? digits
    : digits.length === 10 ? `1${digits}`
      : digits.length === 11 && digits.startsWith('1') ? digits : '';
  return /^[1-9]\d{7,14}$/.test(full) ? `+${full}` : null;
}

/** The first thing still wrong with the details, or null when they can be sent. */
export function guestProblem(guest: CalendarGuest): string | null {
  if (!guest.adultName.trim()) return 'Enter the parent or adult name.';
  if (!guest.athleteName.trim()) return 'Enter the athlete name.';
  const age = Number(guest.age);
  if (!Number.isInteger(age) || age < 1 || age > 120) return 'Enter the athlete age.';
  if (!toE164(guest.phone)) return 'Enter a 10-digit phone number.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guest.email.trim())) return 'Enter a valid email.';
  return null;
}

/**
 * Preview-only calendars used exclusively in `?qa=owner` preview mode so QA and
 * Playwright can verify multi-calendar availability switching, closed-day
 * exclusion, and cage selection. Never used in live mode.
 */
export function createPreviewBookingCalendars(timezone = 'America/Chicago'): BookingCalendarOption[] {
  return [
    {
      id: 'cal-youth-strength',
      source: 'calendar',
      name: 'Youth Strength & Speed',
      slug: 'youth-strength-speed',
      kind: 'Custom',
      mode: 'Shared pool',
      sessionTypeId: 'type-youth',
      typeCategory: 'group',
      durationMinutes: 60,
      beforeMinutes: 0,
      afterMinutes: 0,
      noticeHours: 0,
      horizonDays: 14,
      timezone,
      hosts: ['marcus'],
      cage: 'Turf A',
      // Open Monday–Friday 4:00 PM–7:00 PM; closed Saturday (6) & Sunday (0)
      weekly: [
        { day: 0, windows: [] },
        { day: 1, windows: [{ start: '16:00', end: '19:00' }] },
        { day: 2, windows: [{ start: '16:00', end: '19:00' }] },
        { day: 3, windows: [{ start: '16:00', end: '19:00' }] },
        { day: 4, windows: [{ start: '16:00', end: '19:00' }] },
        { day: 5, windows: [{ start: '16:00', end: '19:00' }] },
        { day: 6, windows: [] },
      ],
      exceptions: [],
      capacity: 1,
      unbookableReason: null,
    },
    {
      id: 'cal-hitting-eval',
      source: 'calendar',
      name: 'Private Hitting Assessment',
      slug: 'private-hitting-assessment',
      kind: 'Assessment',
      mode: 'Personal',
      sessionTypeId: 'type-private',
      typeCategory: 'private',
      durationMinutes: 30,
      beforeMinutes: 0,
      afterMinutes: 0,
      noticeHours: 0,
      horizonDays: 14,
      timezone,
      hosts: ['elena'],
      cage: 'Bay 2',
      // Open Tuesday (2), Thursday (4), Saturday (6) 9:00 AM–12:00 PM; closed Sun/Mon/Wed/Fri
      weekly: [
        { day: 0, windows: [] },
        { day: 1, windows: [] },
        { day: 2, windows: [{ start: '09:00', end: '12:00' }] },
        { day: 3, windows: [] },
        { day: 4, windows: [{ start: '09:00', end: '12:00' }] },
        { day: 5, windows: [] },
        { day: 6, windows: [{ start: '09:00', end: '12:00' }] },
      ],
      exceptions: [],
      capacity: 1,
      unbookableReason: null,
    },
    {
      id: 'cal-cage-rental',
      source: 'calendar',
      name: 'Cage Rental',
      slug: 'cage-rental',
      kind: 'Custom',
      mode: 'Calendar only',
      sessionTypeId: 'type-cage',
      typeCategory: 'cage',
      durationMinutes: 60,
      beforeMinutes: 0,
      afterMinutes: 0,
      noticeHours: 0,
      horizonDays: 14,
      timezone,
      hosts: [],
      cage: null,
      // Open Mon–Sat 10:00 AM–4:00 PM; closed Sunday (0)
      weekly: [
        { day: 0, windows: [] },
        { day: 1, windows: [{ start: '10:00', end: '16:00' }] },
        { day: 2, windows: [{ start: '10:00', end: '16:00' }] },
        { day: 3, windows: [{ start: '10:00', end: '16:00' }] },
        { day: 4, windows: [{ start: '10:00', end: '16:00' }] },
        { day: 5, windows: [{ start: '10:00', end: '16:00' }] },
        { day: 6, windows: [{ start: '10:00', end: '16:00' }] },
      ],
      exceptions: [],
      capacity: 1,
      unbookableReason: null,
    },
  ];
}
