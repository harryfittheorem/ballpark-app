import type { SupabaseClient } from '@supabase/supabase-js';

import {
  cancelBookingByGymRpc,
  cancelBookingRpc,
  checkInBookingRpc,
  getTodayStaffBookings,
  listCoachAvailability,
  listCoaches,
  markNoShowRpc,
  undoCheckInRpc,
  undoNoShowRpc,
} from '@/api/bookings';
import { listAuthorizedStaffLocations } from '@/api/locations';
import { pauseMembership } from '@/api/membership';
import type { RawAppRole } from '@/hooks/useAuth';
import { supabase } from '@/lib/supabase';
import { uuidv4 } from '@/utils/uuid';
import { errorMessage } from '@/utils/error';

import { locationDayBounds } from './dayBounds';
import { paymentReference } from './enrollReceipt';
import { countLabel, greetingForHour, hourInZone, initials, money } from './format';
import { isUuid, uuidList } from './ids';
import { moneyExact } from './money';
import { activeRoster, groupRoster, readAgentChecklist, sessionCoaches, type RosterSourceRow } from './logic';
import { applyLiveAttendance, buildLiveMoney, portalSend } from './moneyLive';
import { leadFromThread, threadIsLead } from './people';
import {
  buildAppMessageThreads,
  extractThreadFromSnapshot,
  isRevisionConflictError,
  mergeLocationThreads,
  readSnapshotThreads,
  type AppMessageRow,
} from './snapshot';
import { waitlistLoadError } from './waitlistCopy';
import type {
  AnnouncementDraft,
  AttentionItem,
  ChecklistItem,
  MemberDetailData,
  MemberMeasurement,
  MemberProfile,
  MembershipPlanOption,
  MessageThread,
  OwnerState,
  TimelineEvent,
  TodaySnapshot,
  MemberRecord,
} from './types';

const db = supabase as unknown as SupabaseClient;

export interface LiveLoadInput {
  rawAppRole: RawAppRole | null;
  userId: string;
  locationId: string | null;
}

function dayBounds(timezone: string, now = new Date()): { start: Date; end: Date; label: string } {
  return locationDayBounds(timezone, now);
}

function emptyToday(locationId: string, locationName: string, timezone: string): TodaySnapshot {
  const now = new Date();
  return {
    locationId,
    locationName,
    timezone,
    greeting: greetingForHour(hourInZone(now.toISOString(), timezone)),
    summary: `${new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: timezone }).format(now)} · ${countLabel(0, 'session', 'sessions')} · 0 of 0 checked in`,
    attention: [],
    checklist: [],
    checklistShared: false,
    sessions: [],
    savedAt: now.toISOString(),
  };
}

async function safe<T>(label: string, notices: string[], run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    notices.push(`${label}: ${errorMessage(error)}`);
    return fallback;
  }
}

export async function loadLiveOwner(input: LiveLoadInput): Promise<{ state: OwnerState; notices: string[] }> {
  const notices: string[] = [];
  const locations = await safe('Locations', notices, () => listAuthorizedStaffLocations({
    rawAppRole: input.rawAppRole,
    userId: input.userId,
    coachId: null,
    includeInactive: false,
  }), []);
  const requestedLocation = isUuid(input.locationId) ? input.locationId : null;
  const locationId = requestedLocation && locations.some((location) => location.id === requestedLocation)
    ? requestedLocation
    : (locations.find((location) => isUuid(location.id))?.id ?? '');
  const active = locations.find((location) => location.id === locationId);
  const timezone = active?.timezone || 'America/Chicago';
  const now = new Date();

  const { today: day, here, booked, threads } = await loadLiveDay({
    locationId,
    locationName: active?.name ?? 'Location',
    timezone,
    notices,
    threads: () => (locationId ? loadThreads(locationId, active?.name ?? 'Location', notices) : Promise.resolve([])),
  });
  const today = locationId ? day : emptyToday('none', 'No location', timezone);

  const members = await loadMembers(locationId, notices);
  const leads = threads
    .filter((thread) => threadIsLead(thread, members))
    .map((thread) => leadFromThread(thread, locationId));
  const people = [...members, ...leads];
  const announcements = await loadAnnouncements(locationId, notices);
  const moneyDesk = applyLiveAttendance(await buildLiveMoney({
    locations: locations.map((location) => ({
      id: location.id,
      name: location.name,
      timezone: location.timezone || timezone,
    })),
    activeLocationId: locationId,
    members,
    threads,
    notices,
    now,
  }), here, booked, locationId);

  const todayByLocation: Record<string, TodaySnapshot> = {};
  for (const location of locations) {
    todayByLocation[location.id] = location.id === locationId ? today : emptyToday(location.id, location.name, location.timezone || timezone);
  }
  if (!locations.length) todayByLocation.none = today;

  return {
    notices,
    state: {
      locations: locations.map((location) => ({
        id: location.id,
        name: location.name,
        timezone: location.timezone || timezone,
      })),
      locationId: locationId || 'none',
      coachFilterId: null,
      todayByLocation,
      members: people,
      threads,
      announcements,
      money: moneyDesk,
      callRecaps: [],
      nowIso: null,
    },
  };
}

/** Today’s board for one location. Also used to reload it without touching anything else on the desk. */
export async function loadLiveDay(input: {
  locationId: string;
  locationName: string;
  timezone: string;
  notices: string[];
  threads: () => Promise<MessageThread[]>;
}): Promise<{ today: TodaySnapshot; here: number; booked: number; threads: MessageThread[] }> {
  const { locationId, timezone, notices } = input;
  const now = new Date();
  const bounds = dayBounds(timezone, now);

  const roster = locationId
    ? await safe('Today’s schedule', notices, () => loadTodayRoster(locationId, timezone, bounds), [])
    : [];
  const scoped = roster.filter((row) => !locationId || row.location_id === locationId);

  const bookingIds = uuidList(scoped.map((row) => row.id));
  const extra = bookingIds.length
    ? await safe('Session details', notices, async () => {
      const { data, error } = await supabase
        .from('bookings')
        .select('id, session_type_id, kid_id, lead_appointment_id, crm_prospect_id')
        .in('id', bookingIds);
      if (error) throw error;
      return data ?? [];
    }, [])
    : [];
  const extraById = new Map(extra.map((row) => [row.id, row]));

  const typeIds = uuidList(extra.map((row) => row.session_type_id));
  const types = typeIds.length
    ? await safe('Session types', notices, async () => {
      const { data, error } = await supabase.from('session_types').select('id, capacity, type_category, name').in('id', typeIds);
      if (error) throw error;
      return data ?? [];
    }, [])
    : [];
  const typeById = new Map(types.map((row) => [row.id, row]));

  const kidIds = uuidList(scoped.map((row) => row.kid_id));
  const kids = kidIds.length
    ? await safe('Athletes', notices, async () => {
      const { data, error } = await supabase.from('kids').select('id, family_id, first_name, last_name, points_balance').in('id', kidIds);
      if (error) throw error;
      return data ?? [];
    }, [])
    : [];
  const kidById = new Map(kids.map((kid) => [kid.id, kid]));
  const familyIds = Array.from(new Set(kids.map((kid) => kid.family_id)));

  const memberships = familyIds.length
    ? await safe('Memberships', notices, async () => {
      const { data, error } = await supabase
        .from('memberships')
        .select('id, family_id, kid_id, plan_name, status, sessions_remaining, expires_at, cancel_requested_at, payment_failed_at, payment_failure_count')
        .in('family_id', familyIds)
        .order('started_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    }, [])
    : [];

  const membershipForKid = (kidId: string | null) =>
    memberships.find((row) => row.kid_id === kidId && row.status !== 'cancelled')
    ?? memberships.find((row) => row.kid_id === kidId)
    ?? null;

  // Web calendar bookings have no athlete record; their names come from the calendar.
  const leadNames = extra.some((row) => row.lead_appointment_id)
    ? await safe('Lead names', notices, async () => {
      const { data, error } = await (
        supabase as unknown as import('@supabase/supabase-js').SupabaseClient
      ).rpc('crm_calendar_snapshot', { p_location: locationId });
      if (error) throw error;
      const appointments = (data as { appointments?: { id: string; parent?: string; athlete?: string }[] } | null)?.appointments;
      return appointments ?? [];
    }, [])
    : [];
  const leadNameById = new Map(leadNames.map((row) => [row.id, row]));

  const rows: RosterSourceRow[] = scoped.map((row) => {
    const detail = extraById.get(row.id);
    const type = detail ? typeById.get(detail.session_type_id) : undefined;
    const kid = row.kid_id ? kidById.get(row.kid_id) : undefined;
    const membership = membershipForKid(row.kid_id);
    const coachName = [row.coach_first_name, row.coach_last_name].filter(Boolean).join(' ') || 'Unassigned';
    const isLead = row.is_lead === true || !!row.lead_appointment_id || !!row.crm_prospect_id
      || !!detail?.lead_appointment_id || !!detail?.crm_prospect_id;
    const named = leadNameById.get(detail?.lead_appointment_id ?? '');
    const leadParent = row.lead_parent_name?.trim() || named?.parent?.trim() || '';
    const leadAthlete = row.lead_athlete_name?.trim() || named?.athlete?.trim() || '';
    const kidName = isLead
      ? leadAthlete || leadParent || 'Lead'
      : [row.kid_first_name, row.kid_last_name].filter(Boolean).join(' ') || 'Member';
    return {
      id: row.id,
      locationId: row.location_id,
      start: row.scheduled_start,
      end: row.scheduled_end,
      coachId: row.coach_id,
      coachName,
      sessionName: row.session_type_name || type?.name || 'Session',
      place: row.cage_number ? `Cage ${row.cage_number}` : 'Floor',
      kidId: row.kid_id ?? '',
      kidName,
      personKind: isLead ? 'lead' : 'member',
      leadAppointmentId: detail?.lead_appointment_id ?? null,
      parentName: isLead && leadParent && leadAthlete ? leadParent : undefined,
      memberId: kid?.family_id ?? row.kid_id ?? row.id,
      status: row.status,
      attendedAt: row.attended_at,
      sessionTypeId: detail?.session_type_id ?? '',
      capacity: type?.capacity ?? 0,
      kind: type?.type_category === 'private' ? 'private' : 'group',
      bookingCategory: type?.type_category,
      packName: membership?.plan_name ?? (row.membership_status === 'active' ? 'Membership' : 'Session'),
      credits: membership?.sessions_remaining ?? null,
      membershipId: membership?.id ?? null,
      nowMs: now.getTime(),
    };
  });

  let sessions = groupRoster(rows);
  if (sessions.length) {
    const [coaches, availability] = await safe('Coaches', notices, () => Promise.all([
      listCoaches(locationId),
      listCoachAvailability(locationId),
    ]), [[], []]);
    for (const session of sessions) {
      session.coaches = sessionCoaches({ session, sessions, coaches, availability, timezone });
    }
  }
  const here = sessions.reduce((sum, session) => sum + session.roster.filter((person) => person.status === 'here').length, 0);
  const booked = sessions.reduce((sum, session) => sum + session.roster.filter((person) => person.status !== 'cancelled').length, 0);

  const failed = await safe('Failed charges', notices, async () => {
    const { data, error } = await supabase
      .from('payment_events')
      .select('id, amount_cents, error_code, family_id, membership_id, created_at')
      .eq('status', 'failed')
      .is('waived_at', null)
      .order('created_at', { ascending: false })
      .limit(8);
    if (error) throw error;
    return data ?? [];
  }, []);

  const families = familyIds.length || failed.length
    ? await safe('Families', notices, async () => {
      const ids = Array.from(new Set([...familyIds, ...failed.map((row) => row.family_id)]));
      if (!ids.length) return [];
      const { data, error } = await supabase
        .from('families')
        .select('id, parent_first_name, parent_last_name, parent_phone, parent_email, card_brand, card_last4, last_active_at, primary_location_id')
        .in('id', ids);
      if (error) throw error;
      return data ?? [];
    }, [])
    : [];
  const familyById = new Map(families.map((family) => [family.id, family]));

  const attention: AttentionItem[] = [];
  for (const event of failed.slice(0, 3)) {
    const family = familyById.get(event.family_id);
    const parent = family ? [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ') : 'Member';
    attention.push({
      id: `pay-${event.id}`,
      tone: 'danger',
      title: `${parent} card failed (${money(event.amount_cents)})`,
      subtitle: event.error_code || 'Card declined',
      action: 'retry',
      actionLabel: 'Retry',
      membershipId: event.membership_id ?? undefined,
    });
  }
  const outcome = sessions.filter((session) => session.phase === 'needs-outcome');
  if (outcome.length) {
    attention.push({
      id: 'needs-outcome',
      tone: 'neutral',
      title: `${outcome.length} session${outcome.length === 1 ? '' : 's'} need outcome`,
      subtitle: 'Ended · attendance not closed',
      action: 'mark-noshows',
      actionLabel: 'Mark no-shows',
    });
  }
  const openWait = sessions.find((session) => session.phase !== 'done' && session.waitlist.length > 0 && session.roster.filter((person) => person.status !== 'cancelled').length < (session.capacity || Number.POSITIVE_INFINITY));
  if (openWait) {
    attention.push({
      id: `wait-${openWait.id}`,
      tone: 'gold',
      title: `1 open spot · ${openWait.waitlist.length} on waitlist`,
      subtitle: `${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(openWait.startIso))} ${openWait.title}`,
      action: 'promote',
      actionLabel: 'Promote',
      sessionId: openWait.id,
    });
  }

  const waitlist = locationId
    ? await safe('Waitlist', notices, async () => {
      const portalUrl = process.env.EXPO_PUBLIC_PORTAL_URL?.replace(/\/$/, '') ?? '';
      if (!portalUrl) {
        throw new Error(waitlistLoadError({ portalUrl }));
      }
      let result: Awaited<ReturnType<typeof portalSend>>;
      try {
        result = await portalSend(
          'GET',
          `/api/owner/waitlist?locationId=${encodeURIComponent(locationId)}&start=${encodeURIComponent(bounds.start.toISOString())}&end=${encodeURIComponent(bounds.end.toISOString())}`,
        );
      } catch {
        throw new Error(waitlistLoadError({ portalUrl, threw: true }));
      }
      if (!result.ok) {
        throw new Error(waitlistLoadError({
          portalUrl,
          status: result.status,
          message: result.message,
        }));
      }
      const rows = result.json?.waitlist;
      return Array.isArray(rows) ? rows as {
        id: string;
        kid_id: string;
        family_id: string;
        position: number;
        scheduled_start: string;
        scheduled_end: string;
        session_type_id: string;
        coach_id: string | null;
        location_id: string;
        status: string;
        created_at: string;
      }[] : [];
    }, [])
    : [];

  for (const entry of waitlist) {
    const session = sessions.find((item) => item.startIso === entry.scheduled_start && item.locationId === entry.location_id);
    if (!session) continue;
    const kid = kidById.get(entry.kid_id);
    const name = kid ? [kid.first_name, kid.last_name].filter(Boolean).join(' ') : 'Waitlist';
    session.waitlist.push({
      id: entry.id,
      memberId: entry.family_id,
      kidId: entry.kid_id,
      name,
      position: entry.position,
      credits: membershipForKid(entry.kid_id)?.sessions_remaining ?? null,
      joinedLabel: `joined ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(entry.created_at))}`,
      sessionTypeId: entry.session_type_id,
      coachId: entry.coach_id,
    });
  }
  // Cancelled bookings leave nothing to manage. A waitlist keeps its session so someone can be promoted.
  sessions = sessions.filter((session) => activeRoster(session.roster).length > 0 || session.waitlist.length > 0);
  sessions.forEach((session) => {
    session.waitlist.sort((a, b) => a.position - b.position);
  });

  const threads = await input.threads();
  const lead = threads.find((thread) => thread.isNewLead && thread.unreplied);
  if (lead) {
    attention.unshift({
      id: `lead-${lead.id}`,
      tone: 'gold',
      title: `${lead.name} asked about a visit`,
      subtitle: `${lead.stage} · ${lead.atLabel}`,
      action: 'reply',
      actionLabel: 'Reply',
      threadId: lead.id,
    });
  }

  const checklist = await loadChecklist(locationId, notices, attention);

  const today: TodaySnapshot = {
    locationId,
    locationName: input.locationName,
    timezone,
    greeting: greetingForHour(hourInZone(now.toISOString(), timezone)),
    summary: `${bounds.label} · ${countLabel(sessions.length, 'session', 'sessions')} · ${here} of ${booked} checked in`,
    attention,
    checklist: checklist.items,
    checklistShared: checklist.shared,
    sessions,
    savedAt: now.toISOString(),
  };

  return { today, here, booked, threads };
}

async function loadChecklist(
  locationId: string,
  notices: string[],
  attention: AttentionItem[],
): Promise<{ items: ChecklistItem[]; shared: boolean }> {
  if (!isUuid(locationId)) return { items: [], shared: false };
  const shared = await safe('GM checklist', notices, async () => {
    const result = await portalSend('GET', `/api/owner/checklist?locationId=${encodeURIComponent(locationId)}`);
    if (!result.ok) {
      throw new Error(result.status === 0
        ? 'The shared GM checklist is not granted to this phone. It is read through the front desk, and the portal link is not set.'
        : result.message);
    }
    return readAgentChecklist(result.json?.sections) as ChecklistItem[];
  }, [] as ChecklistItem[]);
  if (shared.length) return { items: shared, shared: true };
  // The GM checklist is whatever the agent saved. Failed payments are not a substitute list.
  void attention;
  return { items: [], shared: false };
}

async function loadTodayRoster(
  locationId: string,
  timezone: string,
  bounds: { start: Date; end: Date },
): Promise<Awaited<ReturnType<typeof getTodayStaffBookings>>> {
  try {
    const rows = await getTodayStaffBookings(undefined, timezone);
    if (rows.length) return rows;
  } catch {
    // Fall through to the same bookings query the portal calendar uses.
  }
  const { data, error } = await db
    .from('bookings')
    .select('id, location_id, kid_id, coach_id, actual_coach_id, scheduled_start, scheduled_end, cage_number, status, attended_at, session_type_id, kids(first_name, last_name), coaches!bookings_coach_id_fkey(first_name, last_name), session_types(name, type_category)')
    .eq('location_id', locationId)
    .gte('scheduled_start', bounds.start.toISOString())
    .lt('scheduled_start', bounds.end.toISOString())
    .order('scheduled_start');
  if (error) throw error;
  return (data ?? []).map((row) => {
    const kid = Array.isArray(row.kids) ? row.kids[0] : row.kids;
    const coach = Array.isArray(row.coaches) ? row.coaches[0] : row.coaches;
    const sessionType = Array.isArray(row.session_types) ? row.session_types[0] : row.session_types;
    return {
      id: row.id,
      location_id: row.location_id,
      actual_coach_id: row.actual_coach_id,
      actual_coach_first_name: null,
      actual_coach_last_name: null,
      type_category: sessionType?.type_category ?? '',
      can_correct_instructor: false,
      coach_id: row.coach_id,
      kid_id: row.kid_id,
      is_lead: row.kid_id == null,
      scheduled_start: row.scheduled_start,
      scheduled_end: row.scheduled_end,
      cage_number: row.cage_number,
      status: row.status,
      attended_at: row.attended_at,
      kid_first_name: kid?.first_name ?? null,
      kid_last_name: kid?.last_name ?? null,
      coach_first_name: coach?.first_name ?? null,
      coach_last_name: coach?.last_name ?? null,
      session_type_name: sessionType?.name ?? null,
      membership_status: null,
      pending_assignment_count: 0,
    };
  });
}

async function loadCrmThreads(locationId: string, locationName: string, notices: string[]): Promise<MessageThread[]> {
  const portal = await safe('Messages', notices, async () => {
    const result = await portalSend('GET', `/api/crm?location_id=${encodeURIComponent(locationId)}`);
    if (!result.ok) throw new Error(result.message);
    return readSnapshotThreads(result.json, locationName);
  }, [] as MessageThread[]);
  if (portal.length) return portal;
  const snapshot = await safe('Messages snapshot', notices, async () => {
    const { data, error } = await supabase.rpc('crm_snapshot', { p_location: locationId });
    if (error) throw error;
    return data;
  }, null);
  return readSnapshotThreads(snapshot, locationName);
}

async function loadThreads(locationId: string, locationName: string, notices: string[]): Promise<MessageThread[]> {
  if (!isUuid(locationId)) return [];
  const [crmThreads, appThreads] = await Promise.all([
    loadCrmThreads(locationId, locationName, notices),
    safe('Family messages', notices, () => loadCoachMessageThreads(locationId, locationName), [] as MessageThread[]),
  ]);
  return mergeLocationThreads(crmThreads, appThreads);
}

async function loadCoachMessageThreads(locationId: string, locationName: string): Promise<MessageThread[]> {
  const { data, error } = await db
    .from('coach_messages')
    .select(
      'id, created_at, sender_user_id, sender_display, recipient_family_id, recipient_kid_id, recipient_coach_user_id, message_text, viewed_at, ' +
      'recipient_kid:recipient_kid_id(first_name, last_name), ' +
      'recipient_family:recipient_family_id(primary_location_id, parent_first_name, parent_last_name, parent_phone)',
    )
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return buildAppMessageThreads((data ?? []) as unknown as AppMessageRow[], locationId, locationName);
}

export function mapMembershipStatus(status: string | null | undefined): MemberProfile['status'] {
  if (status === 'paused') return 'paused';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'payment_overdue') return 'payment_overdue';
  if (status === 'pending_enrollment') return 'pending';
  return 'active';
}

async function loadMembers(locationId: string, notices: string[]): Promise<MemberProfile[]> {
  if (!isUuid(locationId)) return [];
  return safe('People', notices, async () => {
    const families: Array<{
      id: string;
      parent_first_name: string | null;
      parent_last_name: string | null;
      parent_phone: string | null;
      parent_email: string | null;
      card_brand: string | null;
      card_last4: string | null;
      last_active_at: string | null;
      primary_location_id: string | null;
    }> = [];
    for (let from = 0; from < 5000; from += 500) {
      const page = await supabase
        .from('families')
        .select('id, parent_first_name, parent_last_name, parent_phone, parent_email, card_brand, card_last4, last_active_at, primary_location_id')
        .eq('primary_location_id', locationId)
        .range(from, from + 499);
      if (page.error) throw page.error;
      const rows = page.data ?? [];
      families.push(...rows);
      if (rows.length < 500) break;
    }
    const ids = uuidList(families.map((family) => family.id));
    if (!ids.length) return [];
    const [kidsRes, membershipRes, waiverRes, payRes] = await Promise.all([
      supabase.from('kids').select('id, family_id, first_name, last_name, points_balance').in('family_id', ids),
      supabase.from('memberships').select('id, family_id, kid_id, plan_name, status, sessions_remaining, expires_at, cancel_requested_at, payment_failed_at').in('family_id', ids).order('started_at', { ascending: false }),
      supabase.from('family_waivers').select('family_id, signed_at').in('family_id', ids),
      supabase.from('payment_events').select('id, family_id, membership_id, amount_cents, created_at, status, stripe_payment_intent_id').in('family_id', ids).eq('status', 'paid').order('created_at', { ascending: false }).limit(400),
    ]);
    if (kidsRes.error) throw kidsRes.error;
    const kidList = kidsRes.data ?? [];
    const kidIds = uuidList(kidList.map((kid) => kid.id));
    const visits = kidIds.length
      ? await supabase.from('bookings').select('id, kid_id, scheduled_start, status').in('kid_id', kidIds).order('scheduled_start', { ascending: false }).limit(120)
      : { data: [], error: null };
    if (visits.error) throw visits.error;
    const signed = new Set((waiverRes.data ?? []).map((row) => row.family_id));
    const now = Date.now();
    return kidList.map((kid) => {
      const family = families.find((item) => item.id === kid.family_id);
      const membership =
        (membershipRes.data ?? []).find((item) => item.kid_id === kid.id && item.status !== 'cancelled')
        ?? (membershipRes.data ?? []).find((item) => item.kid_id === kid.id)
        ?? null;
      const parentName = family ? [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ') : 'Parent';
      const name = [kid.first_name, kid.last_name].filter(Boolean).join(' ');
      const expires = membership?.expires_at ? new Date(membership.expires_at).getTime() : null;
      const lastActive = family?.last_active_at ? new Date(family.last_active_at).getTime() : null;
      const credits = membership?.sessions_remaining ?? null;
      return {
        id: kid.id,
        kidId: kid.id,
        familyId: kid.family_id,
        contactKind: 'member' as const,
        name,
        initials: initials(name),
        status: mapMembershipStatus(membership?.status),
        waiverSigned: signed.has(kid.family_id),
        parentName,
        phone: family?.parent_phone ?? null,
        email: family?.parent_email ?? null,
        points: kid.points_balance,
        packName: membership?.plan_name ?? 'No active pack',
        credits,
        autoRenews: membership?.status === 'active' && credits != null,
        membershipId: membership?.id ?? null,
        atRisk: membership?.status === 'paused' || membership?.status === 'payment_overdue' || !!membership?.payment_failed_at || (lastActive != null && now - lastActive > 21 * 86400000),
        cancelling: !!membership?.cancel_requested_at || membership?.status === 'cancelled',
        expiringPack: expires != null && expires - now < 14 * 86400000 && expires > now,
        lowCredits: credits != null && credits <= 2,
        locationId,
        cardLabel: family?.card_last4 ? `${family.card_brand ?? 'Card'} •• ${family.card_last4}` : null,
        lifetimeCents: (payRes.data ?? []).filter((row) => row.family_id === kid.family_id).reduce((sum, row) => sum + row.amount_cents, 0),
        visits: (visits.data ?? []).filter((row) => row.kid_id === kid.id).slice(0, 6).map((row) => ({
          id: row.id,
          title: 'Visit',
          when: new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(row.scheduled_start)),
          coach: '',
          state: row.status === 'completed' ? 'Checked in' : row.status,
        })),
        purchases: (payRes.data ?? []).filter((row) => row.family_id === kid.family_id).slice(0, 6).map((row) => ({
          id: row.id,
          title: (membershipRes.data ?? []).find((item) => item.id === row.membership_id)?.plan_name ?? 'Payment',
          when: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(row.created_at)),
          amount: moneyExact(row.amount_cents),
          reference: paymentReference(row.id, row.stripe_payment_intent_id),
        })),
      } satisfies MemberProfile;
    });
  }, []);
}

async function loadAnnouncements(locationId: string, notices: string[]): Promise<AnnouncementDraft[]> {
  if (!isUuid(locationId)) return [];
  return safe('Announcements', notices, async () => {
    const { data, error } = await db
      .from('announcements')
      .select('id, title, body, published_at')
      .eq('location_id', locationId)
      .order('published_at', { ascending: false })
      .limit(8);
    if (error) throw error;
    return ((data ?? []) as { id: string; title: string; body: string; published_at: string }[]).map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      atLabel: row.published_at,
    }));
  }, []);
}

export async function liveCheckIn(bookingId: string, instructorId?: string | null): Promise<void> {
  await checkInBookingRpc(bookingId, instructorId ?? undefined);
}

export async function liveUndo(bookingId: string): Promise<void> {
  await undoCheckInRpc(bookingId);
}

export async function liveUndoNoShow(bookingId: string): Promise<void> {
  await undoNoShowRpc(bookingId);
}

export async function liveNoShow(bookingId: string): Promise<void> {
  await markNoShowRpc(bookingId);
}

/** Lead appointments record their outcome through the web calendar, as the portal does. */
export async function liveLeadOutcome(
  locationId: string,
  appointmentId: string,
  status: 'completed' | 'no_show' | 'cancelled',
): Promise<void> {
  const result = await portalSend('POST', `/api/crm/calendars?location_id=${encodeURIComponent(locationId)}`, {
    command: { kind: status === 'cancelled' ? 'cancel' : 'outcome', id: appointmentId, status },
  });
  if (!result.ok) throw new Error(result.status === 0 ? 'Network request failed' : result.message);
}

/**
 * Cancels for staff. The database returns the credit when the gym is cancelling,
 * or when a member asked before the cut-off, and reports whether it did.
 */
export async function liveCancelSpot(bookingId: string, byGym: boolean): Promise<{ creditRestored: boolean | null; alreadyCancelled: boolean }> {
  const result = byGym
    ? await cancelBookingByGymRpc(bookingId)
    : await cancelBookingRpc(bookingId, 'Member asked staff to cancel', true);
  if (!('ok' in result)) {
    if (result.code === 'ALREADY_CANCELLED') return { creditRestored: null, alreadyCancelled: true };
    throw new Error(result.code);
  }
  const restored = (result as { credit_restored?: unknown }).credit_restored;
  return { creditRestored: typeof restored === 'boolean' ? restored : null, alreadyCancelled: false };
}

export async function liveMoveBooking(bookingId: string, targetBookingId: string): Promise<void> {
  // The database takes the time, type and coach from a booking already in that session.
  const { error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc('move_staff_booking', { p_booking_id: bookingId, p_target_booking_id: targetBookingId });
  if (!error) return;
  if (error.code === 'PGRST202') {
    throw new Error('Moving athletes is not switched on yet: a database update still needs to be applied. Nothing was changed.');
  }
  const reasons: Record<string, string> = {
    undo_check_in_first: 'Undo the check-in first, then move this athlete.',
    session_full: 'That session is full.',
    session_ended: 'That session has already ended.',
    athlete_already_booked: 'This athlete already has a booking at that time.',
    slot_not_available: 'There is no room or the coach is busy at that time.',
    resource_not_available: 'No cage is free for that session.',
    membership_ends_before_session: 'This athlete’s membership ends before that session starts.',
    booking_not_editable: 'This booking is changed from where it was made, not moved here.',
    camp_schedule_locked: 'Camp sessions are changed in Camps & Clinics.',
    move_same_day_only: 'Athletes can only be moved within the same day.',
  };
  const known = Object.keys(reasons).find((code) => error.message.includes(code));
  throw new Error(known ? reasons[known] : formatStaffBookingError(error.message));
}

export async function liveAssignCoach(bookingIds: string[], coachId: string): Promise<void> {
  // Signed-in users cannot update bookings directly; this checked function can.
  const { error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc('assign_session_coach', { p_booking_ids: bookingIds, p_coach_id: coachId });
  if (!error) return;
  if (error.code === 'PGRST202') {
    throw new Error('Coach assignment is not switched on yet: a database update still needs to be applied. Nothing was changed.');
  }
  if (error.message.includes('slot_not_available')) {
    throw new Error('That coach already has a booking at this time.');
  }
  if (error.message.includes('camp_schedule_locked')) {
    throw new Error('Camp sessions are changed in Camps & Clinics.');
  }
  throw new Error(formatStaffBookingError(error.message));
}

export async function livePromoteGroup(waitlistId: string): Promise<string | null> {
  // The generated database types do not list this function yet. The call is the
  // signed-in owner's promote_group_waitlist RPC.
  const rpc = supabase.rpc as unknown as (
    fn: 'promote_group_waitlist',
    args: { p_waitlist_id: string },
  ) => Promise<{ data: { id?: string } | null; error: { message: string } | null }>;
  const { data, error } = await rpc('promote_group_waitlist', { p_waitlist_id: waitlistId });
  if (error) throw error;
  return typeof data?.id === 'string' ? data.id : null;
}

export function formatStaffBookingError(raw: string | null | undefined): string {
  const msg = (raw ?? '').trim();
  if (msg.includes('camp_or_clinic_event_workflow_required')) {
    return 'This session belongs to a camp or clinic event and must be booked through Camps & Clinics.';
  }
  if (msg.includes('event_or_appointment_workflow_required')) {
    return 'This session type must be booked through its dedicated scheduling workflow.';
  }
  const known: [string, string][] = [
    ['slot_not_available', 'That time is no longer open. Choose another time.'],
    ['resource_not_available', 'That cage is already taken for this time. Choose another.'],
    ['lead_or_member_resource_conflict', 'That time overlaps an appointment. Choose another time.'],
    ['rental_cage_required', 'Choose a cage for this rental.'],
    ['resource_policy_required', 'That cage is not set up for this session type.'],
    ['capacity_policy_required', 'Set this location’s booking capacity in the portal schedule first.'],
    ['coach_not_eligible_at_location', 'That coach is not assigned to this location.'],
    ['invalid_booking_dates_or_duration', 'That time is no longer valid for this session. Choose another.'],
    ['booking_already_started', 'This session has already started and cannot be edited.'],
    ['booking_not_editable', 'This booking cannot be edited here.'],
    ['booking_not_found', 'This booking no longer exists.'],
    ['membership_paused', 'Cannot book: this membership is paused for the selected date.'],
    ['membership_cancelled', 'Cannot book: this membership has been cancelled.'],
    ['booking_past_pack_expiration', 'Cannot book: that date is past the session pack expiration.'],
    ['pack_expired', 'Cannot book: this session pack has expired.'],
    ['no_session_credits', 'Cannot book: no session credits remaining.'],
    ['membership_payment_overdue', 'Cannot book: membership payment is past due.'],
    ['membership_pending', 'Cannot book: enrollment is still pending payment.'],
    ['no_active_membership', 'Cannot book: an active membership or session pack is required.'],
    ['PERMISSION_DENIED', 'You do not have permission to change bookings at this location.'],
  ];
  const match = known.find(([code]) => msg.includes(code));
  if (match) return match[1];
  return msg || 'Booking could not be completed. Please try again.';
}

function extractBookingId(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (typeof obj.id === 'string' && obj.id) return obj.id;
  if (obj.booking && typeof obj.booking === 'object') {
    const nested = obj.booking as Record<string, unknown>;
    if (typeof nested.id === 'string' && nested.id) return nested.id;
  }
  return null;
}

export async function liveBook(input: {
  kidId: string;
  locationId: string;
  sessionTypeId: string;
  startIso: string;
  endIso: string;
  coachId: string | null;
  cageNumber?: string | null;
}): Promise<string | null> {
  const requestId = uuidv4();
  const portal = await portalSend('POST', '/api/owner/bookings/create', {
    kid_id: input.kidId,
    location_id: input.locationId,
    session_type_id: input.sessionTypeId,
    scheduled_start: input.startIso,
    scheduled_end: input.endIso,
    coach_id: input.coachId,
    cage_number: input.cageNumber ?? null,
    request_id: requestId,
  });
  if (portal.ok) {
    return extractBookingId(portal.json?.booking) ?? extractBookingId(portal.json);
  }
  const { data, error } = await supabase.rpc('create_staff_booking', {
    p_kid_id: input.kidId,
    p_location_id: input.locationId,
    p_session_type_id: input.sessionTypeId,
    p_scheduled_start: input.startIso,
    p_scheduled_end: input.endIso,
    p_coach_id: input.coachId ?? undefined,
    p_cage_number: input.cageNumber ?? undefined,
    p_request_id: requestId,
  });
  if (error) {
    throw new Error(formatStaffBookingError(portal.status === 0 ? error.message : (portal.message || error.message)));
  }
  return extractBookingId(data);
}

export async function liveUpdateBooking(input: {
  bookingId: string;
  locationId: string;
  sessionTypeId: string;
  startIso: string;
  endIso: string;
  coachId: string | null;
  cageNumber?: string | null;
}): Promise<void> {
  // Signed-in users cannot update bookings directly; this checked function can.
  // The generated database types do not list it yet.
  const { error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc('update_staff_booking', {
    p_booking_id: input.bookingId,
    p_location_id: input.locationId,
    p_session_type_id: input.sessionTypeId,
    p_scheduled_start: input.startIso,
    p_scheduled_end: input.endIso,
    p_coach_id: input.coachId,
    p_cage_number: input.cageNumber ?? null,
  });
  if (!error) return;
  if (error.code === 'PGRST202') {
    throw new Error('Editing is not switched on yet: a database update still needs to be applied. The original booking is unchanged.');
  }
  throw new Error(formatStaffBookingError(error.message));
}

export async function liveStartCall(locationId: string, threadId: string, revision: number): Promise<string> {
  const result = await portalSend('POST', `/api/crm/calls?location_id=${encodeURIComponent(locationId)}`, {
    action: 'start',
    thread_id: threadId,
    revision,
    key: `owner-call-${uuidv4()}`,
    method: 'phone',
    mode: 'off',
  }, 10_000);
  if (!result.ok) {
    throw new Error(result.status === 0
      ? 'In-app calling needs the front desk portal link. The device dialer is not used.'
      : result.message);
  }
  const calling = result.json?.calling as { calls?: { status?: string; id?: string }[] } | undefined;
  const latest = calling?.calls?.[0];
  return latest?.status ? `Call ${latest.status}` : 'Call started through the front desk.';
}

export async function liveCallStatus(locationId: string, threadId: string): Promise<string> {
  const result = await portalSend('GET', `/api/crm/calls?location_id=${encodeURIComponent(locationId)}&thread_id=${encodeURIComponent(threadId)}`);
  if (!result.ok) return result.message;
  const calling = result.json?.calling as { calls?: { status?: string }[] } | undefined;
  return calling?.calls?.[0]?.status || 'No active call';
}

export async function liveRetry(membershipId: string): Promise<{
  message: string;
  /** True only when the invoice was collected, not merely retried. */
  paid: boolean;
  amountCents: number | null;
  invoiceId: string | null;
}> {
  const unpaid = (message: string) => ({ message, paid: false, amountCents: null, invoiceId: null });
  const base = process.env.EXPO_PUBLIC_PORTAL_URL?.replace(/\/$/, '');
  if (!base) {
    return unpaid('This phone can see the failed charge. Card retry stays on the front desk until the portal link is set.');
  }
  const { data: { session } } = await supabase.auth.getSession();
  const response = await fetch(`${base}/api/owner/memberships/${membershipId}/retry-payment`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session?.access_token ?? ''}`,
      'Content-Type': 'application/json',
    },
  });
  if (response.status === 401 || response.status === 403) {
    return unpaid('Retry needs the front-desk web session. No charge was made from this phone.');
  }
  const body = await response.json().catch(() => null) as
    { error?: string; status?: string; amount_cents?: number; invoice_id?: string } | null;
  if (!response.ok) return unpaid(body?.error || 'The card was not charged. Try again from the front desk.');
  return {
    message: 'Card retry sent.',
    paid: body?.status === 'paid',
    amountCents: typeof body?.amount_cents === 'number' ? body.amount_cents : null,
    invoiceId: typeof body?.invoice_id === 'string' ? body.invoice_id : null,
  };
}

export async function livePause(membershipId: string): Promise<void> {
  const end = new Date();
  end.setDate(end.getDate() + 14);
  await pauseMembership(membershipId, end.toISOString());
}

export async function liveSaveCredits(membershipId: string, credits: number): Promise<void> {
  const result = await portalSend('PATCH', '/api/memberships/sessions', {
    membership_id: membershipId,
    sessions_remaining: credits,
  });
  if (!result.ok) {
    throw new Error(result.status === 0
      ? 'Credit changes are not allowed by the phone’s database access. The front desk link is not set, so nothing was saved.'
      : result.message);
  }
}

export interface LiveSendSmsResult {
  revision: number;
  thread: MessageThread | null;
}

export async function liveSendSms(
  locationId: string,
  threadId: string,
  revision: number,
  text: string,
  locationName = 'Location',
): Promise<LiveSendSmsResult> {
  const sendViaPortal = (rev: number) => portalSend('POST', `/api/crm?location_id=${encodeURIComponent(locationId)}`, {
    location_id: locationId,
    command: {
      kind: 'send',
      key: `owner-v2-${uuidv4()}`,
      thread_id: threadId,
      revision: rev,
      text,
    },
  });

  const portal = await sendViaPortal(revision);
  if (portal.ok) {
    const updated = extractThreadFromSnapshot(portal.json, threadId, locationName);
    return { revision: updated?.revision ?? (revision + 1), thread: updated };
  }

  if (isRevisionConflictError(portal.status, portal.message)) {
    let freshThread = extractThreadFromSnapshot(portal.json, threadId, locationName);
    if (!freshThread) {
      const refreshed = await portalSend('GET', `/api/crm?location_id=${encodeURIComponent(locationId)}`);
      if (refreshed.ok) {
        freshThread = extractThreadFromSnapshot(refreshed.json, threadId, locationName);
      }
    }
    if (freshThread) {
      const retryPortal = await sendViaPortal(freshThread.revision);
      if (retryPortal.ok) {
        const updated = extractThreadFromSnapshot(retryPortal.json, threadId, locationName);
        return { revision: updated?.revision ?? (freshThread.revision + 1), thread: updated };
      }
      throw new Error(retryPortal.message);
    }
  }

  if (portal.status !== 0) {
    throw new Error(portal.message);
  }

  const sendViaRpc = (rev: number) => supabase.rpc('crm_execute', {
    p_location: locationId,
    p_command: {
      kind: 'send',
      key: `owner-v2-${uuidv4()}`,
      thread_id: threadId,
      revision: rev,
      text,
    },
  });

  const firstRpc = await sendViaRpc(revision);
  if (!firstRpc.error) {
    const updated = extractThreadFromSnapshot(firstRpc.data, threadId, locationName);
    return { revision: updated?.revision ?? (revision + 1), thread: updated };
  }

  if (/conversation changed|revision/i.test(firstRpc.error.message)) {
    const snap = await supabase.rpc('crm_snapshot', { p_location: locationId });
    const freshThread = !snap.error ? extractThreadFromSnapshot(snap.data, threadId, locationName) : null;
    if (freshThread) {
      const retryRpc = await sendViaRpc(freshThread.revision);
      if (!retryRpc.error) {
        const updated = extractThreadFromSnapshot(retryRpc.data, threadId, locationName);
        return { revision: updated?.revision ?? (freshThread.revision + 1), thread: updated };
      }
      throw new Error(retryRpc.error.message);
    }
  }

  throw new Error(firstRpc.error.message);
}

export async function liveSendAppMessage(input: {
  userId: string;
  tenantId: string;
  familyId: string;
  kidId: string;
  text: string;
  senderDisplay?: string;
}): Promise<{ id: string; createdAt: string }> {
  const { data, error } = await db
    .from('coach_messages')
    .insert({
      sender_user_id: input.userId,
      sender_display: input.senderDisplay || 'Infinite Hitting',
      recipient_kid_id: input.kidId,
      recipient_family_id: input.familyId,
      message_text: input.text,
      video_id: null,
      label: null,
      tenant_id: input.tenantId,
    })
    .select('id, created_at')
    .single();
  if (error) throw new Error(error.message);
  return {
    id: String((data as { id?: string } | null)?.id ?? uuidv4()),
    createdAt: String((data as { created_at?: string } | null)?.created_at ?? new Date().toISOString()),
  };
}

export async function liveStartCrmConversation(input: {
  locationId: string;
  contactId: string;
  locationName: string;
}): Promise<{ ok: true; threadId: string; thread: MessageThread | null } | { ok: false; error: string }> {
  const profile = await portalSend(
    'GET',
    `/api/crm/contact-workspace?location_id=${encodeURIComponent(input.locationId)}&contact_id=${encodeURIComponent(input.contactId)}`,
  );
  if (!profile.ok) {
    return { ok: false, error: profile.message };
  }
  const workspace = (profile.json?.workspace && typeof profile.json.workspace === 'object')
    ? profile.json.workspace as {
      contact?: { version?: number; name?: string; phone?: string };
      threads?: Array<{ id?: string }>;
    }
    : null;
  const existingThreadId = workspace?.threads?.find((t) => typeof t.id === 'string' && t.id)?.id ?? null;
  let threadId = existingThreadId;

  if (!threadId) {
    const version = typeof workspace?.contact?.version === 'number' ? workspace.contact.version : 0;
    const started = await portalSend('POST', '/api/crm/contact-workspace', {
      location_id: input.locationId,
      command: {
        kind: 'conversation_start',
        contact_id: input.contactId,
        version,
      },
    });
    if (!started.ok) {
      return { ok: false, error: started.message };
    }
    const startedWorkspace = (started.json?.workspace && typeof started.json.workspace === 'object')
      ? started.json.workspace as { thread_id?: string; threads?: Array<{ id?: string }> }
      : null;
    threadId = (typeof started.json?.thread_id === 'string' ? started.json.thread_id : null)
      ?? (typeof startedWorkspace?.thread_id === 'string' ? startedWorkspace.thread_id : null)
      ?? startedWorkspace?.threads?.find((t) => typeof t.id === 'string' && t.id)?.id
      ?? null;
  }

  if (!threadId) {
    return { ok: false, error: 'Could not start a CRM conversation for this contact.' };
  }

  const snap = await portalSend('GET', `/api/crm?location_id=${encodeURIComponent(input.locationId)}`);
  const thread = snap.ok ? extractThreadFromSnapshot(snap.json, threadId, input.locationName) : null;
  return { ok: true, threadId, thread };
}

export async function liveAnnounce(locationId: string, userId: string, tenantId: string, title: string, body: string): Promise<void> {
  const { error } = await db.from('announcements').insert({
    tenant_id: tenantId,
    location_id: locationId,
    category: 'announcement',
    title,
    body,
    created_by: userId,
    updated_by: userId,
  });
  if (error) throw error;
}

export async function liveToggleChecklist(serverId: string, done: boolean, locationId: string): Promise<void> {
  const result = await portalSend('POST', '/api/owner/checklist/items', {
    itemId: serverId,
    completed: done,
    locationId,
    via: 'ui',
  });
  if (!result.ok) {
    throw new Error(result.status === 0
      ? 'Checklist checks are not granted to this phone. The front desk link is not set, so the check was not saved.'
      : result.message);
  }
}

export async function liveSaveCoachHours(input: {
  coachId: string;
  locationId: string;
  windows: { day_of_week: number; start_time: string; end_time: string }[];
}): Promise<void> {
  const result = await portalSend('POST', '/api/owner/coaches/availability', input);
  if (!result.ok) {
    throw new Error(result.status === 0
      ? 'Weekly hours are saved through the front desk. The portal link is not set, so nothing was written.'
      : result.message);
  }
}

export async function liveFetchMemberProfile(
  locationId: string,
  memberId: string,
  options: { membershipId?: string | null; paymentsPage?: number; sessionsPage?: number } = {},
): Promise<
  | { ok: true; timeline: TimelineEvent[] | null; detail: MemberDetailData | null; record: MemberRecord | null }
  | { ok: false; error: string }
> {
  const query = new URLSearchParams({ location_id: locationId, id: memberId });
  if (options.membershipId) query.set('membership_id', options.membershipId);
  if (options.paymentsPage && options.paymentsPage > 1) query.set('payments_page', String(options.paymentsPage));
  if (options.sessionsPage && options.sessionsPage > 1) query.set('sessions_page', String(options.sessionsPage));
  const result = await portalSend('GET', `/api/owner/people/profile?${query.toString()}`, undefined, 30_000);
  if (!result.ok || !result.json?.profile || typeof result.json.profile !== 'object') {
    return { ok: false, error: result.message };
  }
  const profile = result.json.profile as {
    timeline?: TimelineEvent[];
    detail?: MemberDetailData | null;
    record?: MemberRecord | null;
  };
  return {
    ok: true,
    timeline: Array.isArray(profile.timeline) ? profile.timeline : null,
    detail: profile.detail ?? null,
    record: profile.record ?? null,
  };
}

/** One portal call for a member-page control; the portal's own refusal text is passed through. */
export async function liveMemberAction(
  method: 'POST' | 'PATCH',
  path: string,
  body: Record<string, unknown>,
): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; error: string }> {
  const result = await portalSend(method, path, body, 25_000);
  if (!result.ok) {
    const promoReason: Record<string, string> = {
      INVALID: 'That code does not exist or is inactive.',
      EXPIRED: 'That code has expired.',
      EXHAUSTED: 'That code has been fully used.',
      PLAN_MISMATCH: 'That code does not apply to this plan.',
      FORBIDDEN: 'You cannot use promo codes.',
    };
    const code = typeof result.json?.error_code === 'string' ? promoReason[result.json.error_code] : undefined;
    const detail = code ?? (typeof result.json?.message === 'string' ? result.json.message : null);
    return { ok: false, error: detail ?? result.message };
  }
  return { ok: true, json: result.json ?? {} };
}

export async function liveFetchMembershipPlans(): Promise<MembershipPlanOption[]> {
  const result = await portalSend('GET', '/api/owner/membership-plans');
  if (!result.ok) return [];
  const raw = result.json as unknown;
  if (Array.isArray(raw)) return raw as MembershipPlanOption[];
  return [];
}

export async function liveUpdateMembership(
  membershipId: string,
  payload: {
    kid_first_name?: string;
    kid_last_name?: string | null;
    parent_first_name?: string;
    parent_last_name?: string | null;
    parent_email?: string;
    parent_phone?: string | null;
    plan_name?: string;
    birthday?: string | null;
    sport_type?: string | null;
    age_group?: string | null;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await portalSend('PATCH', `/api/owner/memberships/${encodeURIComponent(membershipId)}/update`, payload);
  if (!result.ok) return { ok: false, error: result.message };
  return { ok: true };
}

export async function liveActivateMembership(
  membershipId: string,
  options?: { promoCode?: string; linkOnly?: boolean },
): Promise<
  { ok: true; message: string; confirmed: boolean; charged: boolean; nextBillingAt: string | null }
  | { ok: false; error: string }
> {
  const body: Record<string, unknown> = {
    membership_id: membershipId,
    ...(options?.linkOnly ? { link_only: true } : {}),
    ...(options?.promoCode?.trim() ? { promo_code: options.promoCode.trim().toUpperCase() } : {}),
    idempotencyKey: `${options?.linkOnly ? 'link' : 'activate'}:${membershipId}:${options?.promoCode?.trim().toUpperCase() || 'none'}`,
  };
  const result = await portalSend('POST', '/api/memberships/activate', body, 30_000);
  if (!result.ok) return { ok: false, error: result.message };
  const skipped = Boolean(result.json?.stripe_skipped);
  const subscription = result.json?.subscription_status;
  // An incomplete first invoice is not an activation yet.
  const confirmed = skipped || subscription === 'active' || subscription === 'trialing';
  return {
    ok: true,
    confirmed,
    charged: !skipped,
    nextBillingAt: typeof result.json?.next_billing_at === 'string' ? result.json.next_billing_at : null,
    message: !confirmed
      ? 'Billing was started, but the first payment is not confirmed yet.'
      : skipped
        ? 'Membership activated.'
        : options?.linkOnly
          ? 'Stripe billing linked and active.'
          : 'Membership activated and billing started.',
  };
}

export async function liveRenewMembership(
  membershipId: string,
  payload: {
    duration_months?: number;
    new_end_date?: string;
    add_sessions?: number;
    payment_amount_cents?: number;
    payment_method?: 'cash' | 'card' | 'eft';
    note?: string;
  },
): Promise<{ ok: true; newEndDate?: string; paymentEventId: string | null } | { ok: false; error: string }> {
  const result = await portalSend('POST', `/api/owner/memberships/${encodeURIComponent(membershipId)}/renew`, payload);
  if (!result.ok) return { ok: false, error: result.message };
  return {
    ok: true,
    newEndDate: typeof result.json?.new_end_date === 'string' ? result.json.new_end_date : undefined,
    paymentEventId: typeof result.json?.payment_event_id === 'string' ? result.json.payment_event_id : null,
  };
}

export async function liveCancelMembership(
  membershipId: string,
  payload: { cancel_date?: string; immediate: boolean },
): Promise<{ ok: true; cancelledImmediately: boolean; cancelEffectiveAt?: string | null } | { ok: false; error: string }> {
  const result = await portalSend('POST', '/api/stripe/subscription/cancel', {
    membership_id: membershipId,
    ...payload,
  }, 25_000);
  if (!result.ok) return { ok: false, error: result.message };
  return {
    ok: true,
    cancelledImmediately: Boolean(result.json?.cancelled_immediately || payload.immediate),
    cancelEffectiveAt: (result.json?.cancel_effective_at as string | null) ?? (result.json?.cancel_at as string | null) ?? null,
  };
}

export async function liveReinstateMembership(
  membershipId: string,
  note?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await portalSend('POST', `/api/owner/memberships/${encodeURIComponent(membershipId)}/reinstate`, {
    ...(note?.trim() ? { note: note.trim() } : {}),
  }, 25_000);
  if (!result.ok) return { ok: false, error: result.message };
  return { ok: true };
}

export async function livePauseMembership(payload: {
  membershipId: string;
  pauseStartDate: string;
  pauseMonths: number;
  expectedResumeDate: string;
  reason: string;
}): Promise<{ ok: true; scheduled: boolean } | { ok: false; error: string }> {
  const result = await portalSend('POST', '/api/owner/memberships/pause', payload, 25_000);
  if (!result.ok) return { ok: false, error: result.message };
  return { ok: true, scheduled: Boolean(result.json?.scheduled) };
}

export async function liveResumeMembership(
  membershipId: string,
): Promise<{ ok: true; cancelledScheduledPause: boolean } | { ok: false; error: string }> {
  const result = await portalSend('POST', '/api/memberships/resume', { membership_id: membershipId }, 25_000);
  if (!result.ok) return { ok: false, error: result.message };
  return { ok: true, cancelledScheduledPause: Boolean(result.json?.cancelled_scheduled_pause) };
}

export async function liveRetryMembershipPayment(
  membershipId: string,
): Promise<
  { ok: true; message: string; paid: boolean; amountCents: number | null; invoiceId: string | null }
  | { ok: false; error: string }
> {
  const result = await portalSend('POST', `/api/owner/memberships/${encodeURIComponent(membershipId)}/retry-payment`, {}, 25_000);
  if (!result.ok) {
    const detailMsg = typeof result.json?.message === 'string' && result.json.message.trim()
      ? result.json.message.trim()
      : result.message;
    return { ok: false, error: detailMsg };
  }
  const msg = typeof result.json?.message === 'string' && result.json.message.trim()
    ? result.json.message.trim()
    : 'Payment retry succeeded.';
  return {
    ok: true,
    message: msg,
    paid: result.json?.status === 'paid',
    amountCents: typeof result.json?.amount_cents === 'number' ? result.json.amount_cents : null,
    invoiceId: typeof result.json?.invoice_id === 'string' ? result.json.invoice_id : null,
  };
}

export async function liveLogReEval(
  kidId: string,
  payload: {
    recorded_on: string;
    average_ev: number;
    peak_ev: number;
    unit: 'mph' | 'km/h';
    source: 'manual';
    max_distance_ft: number | null;
    notes: string | null;
  },
): Promise<{ ok: true; measurement: MemberMeasurement } | { ok: false; error: string }> {
  const result = await portalSend('POST', `/api/owner/players/${encodeURIComponent(kidId)}/reeval`, payload);
  if (!result.ok || !result.json?.measurement) {
    return { ok: false, error: result.message };
  }
  return { ok: true, measurement: result.json.measurement as MemberMeasurement };
}

