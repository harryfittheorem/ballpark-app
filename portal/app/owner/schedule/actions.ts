'use server';

import { referenceRows,invalidateScheduleReferences } from '@/lib/scheduleReferences';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { execution } from '@/lib/agent/requestScope';
import { ownerAction } from '@/lib/owner/scope';
import { bookingDayRange } from '@/lib/calendar/bookingDay';
import { schedulingActor, requireSchedulingLocation } from '@/lib/scheduling';
import type { ScheduleBooking } from '@/lib/supabase/ownerQueries';
import { ageFromDateOfBirth, leadContact, memberContact } from '@/lib/calendar/contact';
import {
  summarizeAthleteMembership,
  type AthleteMembershipSummary,
  type RawMembershipRow,
  type SchedulingAthlete,
} from '@/lib/bookingEntitlement';

export type FetchScheduleResult = {
  bookings: ScheduleBooking[];
  waitlistByHour: Record<string, number>;
};

function localHourLabel(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  return h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`;
}

const BOOKING_SELECT = `
  id, location_id, coach_id, actual_coach_id, scheduled_start, scheduled_end, cage_number, status, attended_at,
  session_types(name, type_category),
  kids(id, first_name, last_name, date_of_birth, families(id, parent_first_name, parent_last_name, parent_phone, parent_email)),
  coaches!bookings_coach_id_fkey(first_name, last_name),
  booking_series_occurrences(series_id, occurrence_number),
  camp_roster_entries(enrollment_id, camp_event_days(cage_number, camp_events(name)))
`;

export const fetchScheduleRange = ownerAction({ args: [null, null, 'location_id'] }, async function fetchScheduleRange(
  rangeStart: string,
  rangeEnd: string,
  locationId?: string,
): Promise<FetchScheduleResult> {
  const { client: supabase, tenantId, role } = await schedulingActor();
  const start = Date.parse(rangeStart), end = Date.parse(rangeEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 45 * 86400000) {
    throw new Error('Invalid schedule date range.');
  }
  // The grid does not need session types, resource settings or capacities.
  const locations = await schedulingLocations(supabase,tenantId,role);
  let locationIds = locations.map(location => location.id);
  if (locationId) {
    if (!locationIds.includes(locationId)) throw new Error('Location not authorized.');
    locationIds = [locationId];
  }
  if (locationIds.length === 0) return { bookings: [], waitlistByHour: {} };
  const roleBase = role === 'admin' ? '/admin' : role === 'coach' ? null : '/owner';

  const leadSelect = `crm_prospect_id, lead_appointment_id, ${BOOKING_SELECT}`;
  const readBookings = async () => {
    let bookingQuery = await supabase
      .from('bookings')
      .select(leadSelect)
      .eq('tenant_id', tenantId)
      .in('location_id', locationIds)
      .gte('scheduled_start', rangeStart)
      .lte('scheduled_start', rangeEnd)
      .order('scheduled_start');
    if (bookingQuery.error) {
      bookingQuery = await supabase
        .from('bookings')
        .select(BOOKING_SELECT)
        .eq('tenant_id', tenantId)
        .in('location_id', locationIds)
        .gte('scheduled_start', rangeStart)
        .lte('scheduled_start', rangeEnd)
        .order('scheduled_start') as typeof bookingQuery;
    }

    return bookingQuery;
  };
  const [bookingRes, waitlistRes] = await Promise.all([
    readBookings(),
    supabase
      .from('booking_waitlist')
      .select('scheduled_start')
      .eq('tenant_id', tenantId)
      .in('location_id', locationIds)
      .in('status', ['waiting', 'notified'])
      .gte('scheduled_start', rangeStart)
      .lte('scheduled_start', rangeEnd),
  ]);

  if (bookingRes.error) {
    throw new Error(bookingRes.error.message);
  }
  if (waitlistRes.error) throw new Error(waitlistRes.error.message);

  type RawBooking = {
    id: string;
    location_id: string;
    coach_id: string | null;
    actual_coach_id: string | null;
    scheduled_start: string;
    scheduled_end: string | null;
    cage_number: string | null;
    status: string;
    attended_at: string | null;
    crm_prospect_id?: string | null;
    lead_appointment_id?: string | null;
    session_types: { name: string; type_category?: string | null } | { name: string; type_category?: string | null }[] | null;
    kids: {
      id: string; first_name: string; last_name: string | null; date_of_birth: string | null;
      families: { id: string; parent_first_name: string; parent_last_name: string; parent_phone: string | null; parent_email: string | null } | { id: string; parent_first_name: string; parent_last_name: string; parent_phone: string | null; parent_email: string | null }[] | null;
    } | null;
    coaches: { first_name: string; last_name: string | null } | { first_name: string; last_name: string | null }[] | null;
    booking_series_occurrences: { series_id: string; occurrence_number: number } | { series_id: string; occurrence_number: number }[] | null;
    camp_roster_entries: {
      enrollment_id: string;
      camp_event_days: { cage_number: string | null; camp_events: { name: string } | { name: string }[] } | { cage_number: string | null; camp_events: { name: string } | { name: string }[] }[] | null;
    } | null;
  };
  const one = <T,>(value: T | T[] | null | undefined): T | null => Array.isArray(value) ? value[0] ?? null : value ?? null;
  const rows = (bookingRes.data ?? []) as unknown as RawBooking[];
  // actual_coach_id is not a foreign key on every installation. An embedded
  // join would reject the entire schedule, even for bookings without a coach.
  const actualIds = [...new Set(rows.flatMap(row => row.actual_coach_id ? [row.actual_coach_id] : []))];
  const actualNames = new Map<string, string>();
  if (actualIds.length) {
    const coaches = await supabase.from('coaches').select('id, first_name, last_name')
      .eq('tenant_id', tenantId).in('id', actualIds);
    if (coaches.error) console.warn('Schedule coach names unavailable', coaches.error.code);
    for (const coach of coaches.data ?? []) {
      actualNames.set(coach.id, [coach.first_name, coach.last_name].filter(Boolean).join(' '));
    }
  }
  const locationNames = new Map(locations.map(location => [location.id, location.name]));
  const locationZones = new Map(locations.map(location => [location.id, location.timezone ?? undefined]));
  const threadIds = [...new Set(rows.map(row => row.crm_prospect_id).filter((id): id is string => !!id))];
  const threads = new Map<string, { phone: string | null; data: Record<string, unknown> | null }>();
  if (threadIds.length) {
    const threadRes = await supabase.from('crm_threads').select('id, phone, data').in('id', threadIds);
    if (!threadRes.error) {
      for (const thread of threadRes.data ?? []) {
        threads.set(thread.id, { phone: thread.phone, data: thread.data as Record<string, unknown> | null });
      }
    }
  }
  // crm_lead_appointments is service-only. Use only the staff-visible booking link.
  const bookings: ScheduleBooking[] = rows.map(b => {
    const kid = one(b.kids);
    const family = one(kid?.families);
    const coach = one(b.coaches);
    const st = one(b.session_types);
    const occurrence = one(b.booking_series_occurrences);
    const camp = one(b.camp_roster_entries);
    const campDay = one(camp?.camp_event_days ?? null);
    const campEvent = one(campDay?.camp_events ?? null);
    const cage = campDay?.cage_number ?? b.cage_number;
    const threadId = b.crm_prospect_id || null;
    const thread = threadId ? threads.get(threadId) : undefined;
    const isLead = !!(b.lead_appointment_id || b.crm_prospect_id);
    const contact = isLead
      ? leadContact({
          parent: typeof thread?.data?.parent === 'string' ? thread.data.parent : null,
          athlete: typeof thread?.data?.athlete === 'string' ? thread.data.athlete : null,
          age: typeof thread?.data?.age === 'number' || typeof thread?.data?.age === 'string' ? thread.data.age : null,
          phone: thread?.phone,
          email: typeof thread?.data?.email === 'string' ? thread.data.email : null,
          threadId,
          roleBase,
        })
      : memberContact({
          parentFirst: family?.parent_first_name,
          parentLast: family?.parent_last_name,
          parentPhone: family?.parent_phone,
          parentEmail: family?.parent_email,
          kidFirst: kid?.first_name,
          kidLast: kid?.last_name,
          kidId: kid?.id,
          age: ageFromDateOfBirth(kid?.date_of_birth),
          roleBase,
        });
    return {
      id:             b.id,
      seriesId:       occurrence?.series_id,
      occurrenceNumber: occurrence?.occurrence_number,
      isCampBooking: !!camp?.enrollment_id,
      locationId:     b.location_id,
      locationName:   locationNames.get(b.location_id),
      timeZone:       locationZones.get(b.location_id),
      kidName:        contact.title,
      attending:      contact.attending,
      contactPhone:   contact.phone,
      contactEmail:   contact.email,
      conversationHref: contact.conversationHref,
      contactHref:    contact.contactHref,
      isLead,
      calendarId:     null,
      calendarName:   null,
      leadAppointmentId: b.lead_appointment_id ?? null,
      coachId:        b.coach_id ?? null,
      coachName:      coach ? [coach.first_name, coach.last_name].filter(Boolean).join(' ') : '—',
      actualCoachId:  b.actual_coach_id ?? null,
      actualCoachName: b.actual_coach_id ? actualNames.get(b.actual_coach_id) ?? null : null,
      attendedAt:     b.attended_at ?? null,
      sessionTypeCategory: st?.type_category ?? null,
      scheduledStart: b.scheduled_start,
      scheduledEnd:   b.scheduled_end ?? b.scheduled_start,
      cage:           cage ? `Cage ${cage}` : null,
      sessionType:    campEvent?.name ?? st?.name ?? (isLead ? 'Appointment' : 'Private'),
      status:         b.status,
    };
  });

  const waitlistByHour: Record<string, number> = {};
  for (const row of waitlistRes.data ?? []) {
    const lbl = localHourLabel(row.scheduled_start);
    waitlistByHour[lbl] = (waitlistByHour[lbl] ?? 0) + 1;
  }

  return { bookings, waitlistByHour };
});

export const assignCageAction = ownerAction({ args: ['booking_id'], soft: true }, async function assignCageAction(
  bookingId: string,
  cageNumber: string | null,
): Promise<{ error?: string }> {
  try {
    const { client, role } = await schedulingActor();
    // Same rule and answer as the database function, which would see a team token's issuer instead.
    if (role === 'coach') return { error: 'PERMISSION_DENIED' };
    const { error } = await client.rpc('assign_booking_cage', {
      p_booking_id: bookingId, p_cage_number: cageNumber == null ? null : String(cageNumber),
    });
    if (error) throw error;
    return {};
  } catch (error) {
    // Supabase RPC errors are plain objects, not Error instances; keep their reason.
    const code = (error as { message?: unknown } | null)?.message;
    if (error instanceof Error) return { error: error.message };
    if (code === 'resource_policy_required') return { error: 'That cage is not an active cage for this kind of session at this location. Use the exact cage name from the location\'s cage list.' };
    return { error: typeof code === 'string' ? code : 'Cage assignment failed.' };
  }
});

async function loadAthleteMembershipMap(
  client: Awaited<ReturnType<typeof schedulingActor>>['client'],
  tenantId: string,
  kidIds: string[],
): Promise<Map<string, AthleteMembershipSummary>> {
  const map = new Map<string, AthleteMembershipSummary>();
  if (kidIds.length === 0) return map;

  let res = await client
    .from('memberships')
    .select(
      'id, kid_id, plan_name, plan_type, status, sessions_total, sessions_remaining, sessions_per_week, weekly_sessions_used, weekly_period_start, expires_at, pause_start, pause_end, cancel_effective_at, started_at',
    )
    .eq('tenant_id', tenantId)
    .in('kid_id', kidIds)
    .order('started_at', { ascending: false });

  if (res.error) {
    res = await client
      .from('memberships')
      .select(
        'id, kid_id, plan_name, plan_type, status, sessions_total, sessions_remaining, sessions_per_week, weekly_sessions_used, weekly_period_start, expires_at, pause_start, pause_end',
      )
      .eq('tenant_id', tenantId)
      .in('kid_id', kidIds) as typeof res;
  }

  const grouped = new Map<string, RawMembershipRow[]>();
  for (const row of (res.data ?? []) as unknown as RawMembershipRow[]) {
    if (!row.kid_id) continue;
    const list = grouped.get(row.kid_id) ?? [];
    list.push({ ...row, cancel_effective_at: row.cancel_effective_at ?? null, started_at: row.started_at ?? null });
    grouped.set(row.kid_id, list);
  }

  for (const kidId of kidIds) {
    map.set(kidId, summarizeAthleteMembership(grouped.get(kidId) ?? []));
  }
  return map;
}

async function permittedLocations(client: Awaited<ReturnType<typeof schedulingActor>>['client'], tenantId: string, rows: {id:string; name:string; timezone?:string|null}[]) {
  // The RPC applies the same location permission check as creation.
  const permitted = await Promise.all(rows.map(async location => {
    const { data, error } = await client.rpc('can_manage_booking_location', { p_tenant_id: tenantId, p_location_id: location.id });
    if (error) throw error;
    return data === true ? location : null;
  }));
  return permitted.filter((l): l is NonNullable<typeof l> => l !== null);
}

async function schedulingLocations(client:Awaited<ReturnType<typeof schedulingActor>>['client'],tenantId:string,role:string){
  const load=()=>client.from('locations').select('id, name, timezone').eq('tenant_id',tenantId).order('name');
  // Staff RLS, restricted owners and delegated transports may filter the list.
  if(role==='owner' && !activeOwnerScope() && !execution.getStore()) {
    const rows=await referenceRows(tenantId,'locations:name:timezone','*',load);
    return permittedLocations(client,tenantId,rows);
  }
  const {data,error}=await load();
  if(error) throw error;
  return permittedLocations(client,tenantId,data ?? []);
}

export const getSchedulingOptions = ownerAction({ args: ['kid_id'] }, async function getSchedulingOptions(initialAthleteId?: string) {
  const { client, tenantId, role } = await schedulingActor();
  const loadTypes=()=>client.from('session_types').select('id, name, type_category, duration_minutes').eq('tenant_id', tenantId).eq('is_active', true).order('name');
  const loadRules=()=>client.from('scheduling_location_rules').select('location_id, lesson_capacity, rental_capacity, capacity_source, approved_at').eq('tenant_id', tenantId);
  const allowed=schedulingLocations(client,tenantId,role);
  const [allowedLocations, types, resources, capacities] = await Promise.all([
    allowed,
    execution.getStore() ? loadTypes().then(({data,error})=>{if(error)throw error;return data??[];}) : referenceRows(tenantId,'types:active:name','*',loadTypes),
    client.from('scheduling_resources').select('location_id, cage_number, purpose').eq('tenant_id', tenantId).eq('is_active', true),
    allowed.then(async sites=>{
      if(!sites.length) return [];
      const ids=sites.map(s=>s.id).sort();
      const read=()=>loadRules().in('location_id',ids);
      if(execution.getStore()) {const {data,error}=await read();if(error)throw error;return data??[];}
      return referenceRows(tenantId,'capacity',ids.join(','),read);
    }),
  ]);
  if (resources.error) throw new Error(resources.error.message);
  let initialAthlete: (SchedulingAthlete & { locationId: string }) | null = null;
  if (initialAthleteId) {
    const { data, error } = await client.from('kids')
      .select('id, first_name, last_name, families!inner(tenant_id, primary_location_id)')
      .eq('id', initialAthleteId).eq('families.tenant_id', tenantId).maybeSingle();
    const family = Array.isArray(data?.families) ? data.families[0] : data?.families;
    if (error || !data || !family?.primary_location_id
      || !allowedLocations.some(location => location.id === family.primary_location_id)) {
      throw new Error('This athlete needs a family assignment to an authorized location before booking.');
    }
    const memberships = await loadAthleteMembershipMap(client, tenantId, [data.id]);
    initialAthlete = {
      id: data.id,
      name: [data.first_name, data.last_name].filter(Boolean).join(' '),
      locationId: family.primary_location_id,
      membership: memberships.get(data.id),
    };
  }
  return {
    locations: allowedLocations, initialAthlete,
    types, resources: resources.data ?? [], capacities,
    canConfigureCapacity: role === 'owner' || role === 'super_admin',
    canConfigureOverrides: ['owner', 'admin', 'super_admin'].includes(role),
  };
});

export const saveManualLocationCapacity = ownerAction({ args: ['location_id'] }, async function saveManualLocationCapacity(locationId: string, lessonCapacity: number, rentalCapacity: number) {
  const { client, role } = await requireSchedulingLocation(locationId);
  if (!['owner', 'super_admin'].includes(role)) throw new Error('Only a tenant owner can configure capacity.');
  if (![lessonCapacity, rentalCapacity].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647)) {
    throw new Error('Enter a positive whole-number limit for lessons and rentals.');
  }
  const { error } = await client.rpc('set_manual_location_capacity', {
    p_location_id: locationId, p_lesson_capacity: lessonCapacity, p_rental_capacity: rentalCapacity,
  });
  if (error?.message.includes('capacity_below_existing_reservations')) {
    throw new Error('These limits are below existing reservations. No bookings were changed. Review the schedule before reducing capacity.');
  }
  if (error) throw new Error(error.message);
  invalidateScheduleReferences();
});

export const searchSchedulingAthletes = ownerAction({ args: ['location_id'] }, async function searchSchedulingAthletes(
  locationId: string,
  search: string,
): Promise<SchedulingAthlete[]> {
  const { client, tenantId } = await requireSchedulingLocation(locationId);
  const term = search.trim().replace(/[^a-zA-Z0-9 '\u00C0-\u024F-]/g, '').slice(0, 80);
  if (term.length < 2) return [];
  const { data, error } = await client.from('kids')
    .select('id, first_name, last_name, families!inner(tenant_id, primary_location_id)')
    .eq('families.tenant_id', tenantId)
    .eq('families.primary_location_id', locationId)
    .or(`first_name.ilike.%${term}%,last_name.ilike.%${term}%`)
    .order('first_name').limit(30);
  if (error) throw new Error('Athlete search could not be loaded. Please try again.');
  const rows = data ?? [];
  const memberships = await loadAthleteMembershipMap(
    client,
    tenantId,
    rows.map(k => k.id),
  );
  return rows.map(k => ({
    id: k.id,
    name: [k.first_name, k.last_name].filter(Boolean).join(' '),
    membership: memberships.get(k.id),
  }));
});

/** The URL identifies a destination, not a grant. Never switch locations on a GET. */
export const fetchBookedDay = ownerAction({ args: ['location_id', null, 'booking_id'] }, async function fetchBookedDay(locationId: string, day: string, bookingId: string) {
  const { client, tenantId } = await requireSchedulingLocation(locationId);
  const { listPortalLocations, readPortalLocation } = await import('@/lib/portalLocations');
  const location = (await listPortalLocations()).find(item => item.id === locationId);
  if (!location) throw new Error('Location not authorized.');
  if (await readPortalLocation() !== locationId) return { kind: 'switch', location } as const;
  const { data, error } = await client.from('locations').select('timezone').eq('tenant_id', tenantId).eq('id', locationId).maybeSingle();
  if (error || !data) throw new Error('Location not available.');
  const zone = data.timezone || 'America/Chicago';
  const range = bookingDayRange(day, zone);
  const { bookings } = await fetchScheduleRange(range.start, range.end, locationId);
  const target = bookings.find(row => row.id === bookingId && row.locationId === locationId && !row.isLead);
  if (!target) return { kind: 'missing' } as const;
  return { kind: 'ready', location, zone, bookings, target } as const;
});
