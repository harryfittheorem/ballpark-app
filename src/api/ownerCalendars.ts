/**
 * Mobile API helpers for loading Front Desk > Calendars configuration,
 * per-calendar live day slots, and live location contact search for the
 * GM Book Session flow.
 */

import { supabase } from '@/lib/supabase';
import { uuidv4 } from '@/utils/uuid';
import type {
  OwnerCalendarRecord,
  OwnerCalendarSnapshot,
} from '@/owner/bookingAvailability';
import { mapMembershipStatus } from '@/owner/live';
import { portalSend } from '@/owner/moneyLive';
import type { MemberProfile } from '@/owner/types';

function normalizeSnapshot(raw: unknown): OwnerCalendarSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  // The portal wraps the snapshot as { snapshot }; the database call does not.
  const outer = raw as Record<string, unknown>;
  const obj = (outer.snapshot && typeof outer.snapshot === 'object'
    ? outer.snapshot
    : outer) as Record<string, unknown>;
  if (!Array.isArray(obj.calendars)) return null;
  const calendars = obj.calendars as OwnerCalendarRecord[];
  const hosts = Array.isArray(obj.hosts)
    ? (obj.hosts as { id: string; name: string }[])
    : [];
  const services = Array.isArray(obj.services)
    ? (obj.services as { id: string; name: string; duration: number }[])
    : [];
  const resources = Array.isArray(obj.resources)
    ? (obj.resources as { cage: string }[])
    : [];
  const timezone = typeof obj.timezone === 'string' && obj.timezone
    ? obj.timezone
    : 'America/Chicago';
  return { timezone, calendars, hosts, services, resources };
}

/**
 * Load the location's Front Desk > Calendars snapshot.
 * Tries the portal endpoint first (supporting staff Bearer auth), then falls
 * back to the `crm_calendar_snapshot` Supabase RPC directly.
 */
export async function fetchOwnerCalendarSnapshot(
  locationId: string,
): Promise<OwnerCalendarSnapshot | null> {
  const portal = await portalSend(
    'GET',
    `/api/crm/calendars?location_id=${encodeURIComponent(locationId)}`,
  );
  const fromPortal = portal.ok ? normalizeSnapshot(portal.json) : null;
  if (fromPortal) return fromPortal;
  const { data, error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc('crm_calendar_snapshot', { p_location: locationId });
  // Null means "could not load"; the sheet says so instead of hiding it.
  if (error) return null;
  return normalizeSnapshot(data);
}

/**
 * Fetch live bookable slots for a Front Desk calendar on a specific date via
 * `GET /api/crm/calendars?location_id=...&slug=...&date=...` (which calls
 * `crm_calendar_public` server-side with full conflict/buffer/coach checks).
 */
export async function fetchOwnerCalendarDaySlots(
  locationId: string,
  slug: string,
  day: string,
): Promise<{ ok: true; slots: { starts_at: string; ends_at: string }[] } | { ok: false }> {
  const portal = await portalSend(
    'GET',
    `/api/crm/calendars?location_id=${encodeURIComponent(locationId)}&slug=${encodeURIComponent(slug)}&date=${encodeURIComponent(day)}`,
  );
  if (!portal.ok || !portal.json) return { ok: false };
  const calendar = portal.json.calendar as Record<string, unknown> | undefined;
  const slots = Array.isArray(calendar?.slots)
    ? (calendar.slots as { starts_at: string; ends_at: string }[])
    : [];
  return { ok: true, slots };
}

/**
 * The website's times for several days, a few requests at a time. A day that
 * could not be checked is left out and `complete` is false.
 */
export async function fetchOwnerCalendarOpenDays(
  locationId: string,
  slug: string,
  days: string[],
  isCancelled: () => boolean = () => false,
): Promise<{ slotsByDay: Map<string, { starts_at: string }[]>; complete: boolean }> {
  const slotsByDay = new Map<string, { starts_at: string }[]>();
  let next = 0;
  let failed = false;
  const worker = async () => {
    // After one failure the rest would only queue up more timeouts.
    while (next < days.length && !failed && !isCancelled()) {
      const day = days[next++];
      const result = await fetchOwnerCalendarDaySlots(locationId, slug, day);
      if (result.ok) slotsByDay.set(day, result.slots);
      else failed = true;
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { slotsByDay, complete: slotsByDay.size === days.length };
}

/** One key per person and time, so a retry can never book twice. */
const bookingKeys = new Map<string, string>();

/**
 * Book a web calendar through the same route the web uses. The appointment is
 * filed under that calendar, uses no session credit, and a new contact becomes
 * a lead. There is deliberately no fallback to a member session.
 */
export async function bookOwnerCalendarSlot(input: {
  locationId: string;
  slug: string;
  startIso: string;
  guest: { adultName: string; athleteName: string; age: number; phone: string; email: string };
}): Promise<{ appointmentId: string; host: string | null }> {
  const intent = JSON.stringify(input);
  const key = bookingKeys.get(intent) ?? uuidv4();
  bookingKeys.set(intent, key);
  const result = await portalSend(
    'POST',
    `/api/crm/calendars?location_id=${encodeURIComponent(input.locationId)}`,
    { command: {
      kind: 'book',
      slug: input.slug,
      key,
      starts_at: input.startIso,
      adult_name: input.guest.adultName,
      athlete_name: input.guest.athleteName,
      age: input.guest.age,
      phone: input.guest.phone,
      email: input.guest.email,
    } },
  );
  const appointment = result.json?.appointment as { id?: string; host?: string | null } | undefined;
  if (!result.ok || !appointment?.id) {
    if (/key reused/i.test(result.message)) {
      throw new Error('This booking looks already saved. Check the web calendar before trying again.');
    }
    throw new Error(result.message || 'The appointment was not saved.');
  }
  bookingKeys.delete(intent);
  return { appointmentId: appointment.id, host: appointment.host || null };
}

/** Athlete age from the saved birth date, or an empty string. */
export async function fetchAthleteAge(kidId: string): Promise<string> {
  const { data } = await supabase.from('kids').select('date_of_birth, birthday').eq('id', kidId).maybeSingle();
  const born = Date.parse(data?.date_of_birth || data?.birthday || '');
  const age = Math.floor((Date.now() - born) / (365.25 * 86_400_000));
  return Number.isFinite(age) && age > 0 ? String(age) : '';
}

/** Location settings the booking sheet needs: clock and whether cages are rented. */
export async function fetchOwnerBookingLocation(
  locationId: string,
): Promise<{ timezone: string | null; cageRentalEnabled: boolean }> {
  const { data, error } = await supabase
    .from('locations')
    .select('timezone, cage_rental_enabled')
    .eq('id', locationId)
    .single();
  if (error) throw error;
  return { timezone: data.timezone || null, cageRentalEnabled: data.cage_rental_enabled === true };
}

/**
 * Cages staff can assign for this time (bookings, camp holds and lead buffers).
 * Null when the database cannot answer, so the caller can work it out locally.
 */
export async function fetchStaffFreeCages(input: {
  locationId: string;
  sessionTypeId: string;
  startIso: string;
  endIso: string;
  excludeBookingId: string | null;
}): Promise<string[] | null> {
  const { data, error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc('staff_free_cages', {
    p_location_id: input.locationId,
    p_session_type_id: input.sessionTypeId,
    p_scheduled_start: input.startIso,
    p_scheduled_end: input.endIso,
    p_exclude_booking: input.excludeBookingId,
  });
  return error || !Array.isArray(data) ? null : data.map(String);
}

function emptyBookingMember(locationId: string): MemberProfile {
  return {
    id: '',
    kidId: '',
    name: '',
    initials: '•',
    status: 'active',
    waiverSigned: false,
    parentName: '',
    phone: null,
    email: null,
    points: 0,
    packName: 'Member',
    credits: null,
    autoRenews: false,
    membershipId: null,
    atRisk: false,
    cancelling: false,
    expiringPack: false,
    lowCredits: false,
    visits: [],
    purchases: [],
    lifetimeCents: 0,
    cardLabel: null,
    locationId,
    familyId: null,
    contactKind: 'member',
    threadId: null,
  };
}

/**
 * Search real contacts/members for the current location via `/api/owner/people`.
 * Merges with locally loaded member profiles so membership/past-due metadata is
 * always preserved even for gyms with thousands of contacts.
 */
export async function searchOwnerBookingMembers(
  locationId: string,
  query: string,
  localMembers: MemberProfile[],
): Promise<{ ok: true; members: MemberProfile[] } | { ok: false; message: string }> {
  const result = await portalSend(
    'GET',
    `/api/owner/people?location_id=${encodeURIComponent(locationId)}&q=${encodeURIComponent(query.trim())}`,
  );
  if (!result.ok) {
    return { ok: false, message: result.message || 'Could not search contacts right now.' };
  }
  const rows = Array.isArray(result.json?.members)
    ? (result.json.members as Record<string, unknown>[])
    : [];
  const members: MemberProfile[] = rows.map((row) => {
    const id = String(row.id ?? '');
    const kidId = String(row.kid_id ?? row.id ?? '');
    const existing = localMembers.find(
      (person) => person.kidId === kidId || person.id === id,
    );
    const name = String(row.name ?? existing?.name ?? '');
    const serverStatus =
      typeof row.membership_status === 'string'
        ? mapMembershipStatus(row.membership_status)
        : existing?.status ?? 'active';
    return {
      ...(existing ?? emptyBookingMember(locationId)),
      id: existing?.id || id,
      kidId,
      familyId: typeof row.family_id === 'string' ? row.family_id : (existing?.familyId ?? null),
      name,
      initials: name
        .split(' ')
        .map((part) => part[0] ?? '')
        .join('')
        .slice(0, 2)
        .toUpperCase() || '•',
      parentName: String(row.parent_name ?? existing?.parentName ?? ''),
      phone: typeof row.phone === 'string' ? row.phone : (existing?.phone ?? null),
      email: typeof row.email === 'string' ? row.email : (existing?.email ?? null),
      status: serverStatus,
      contactKind: 'member' as const,
      locationId,
    };
  });
  return { ok: true, members };
}
