/**
 * Mobile API helpers for loading Front Desk > Calendars configuration,
 * per-calendar live day slots, and live location contact search for the
 * GM Book Session flow.
 */

import { supabase } from '@/lib/supabase';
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
