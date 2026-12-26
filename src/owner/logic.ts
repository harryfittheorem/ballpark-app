import { matchesPerson } from './peopleMatch';
import { locationDayKey, zonedWallTimeToUtc } from './dayBounds';
import type {
  FollowUpChip,
  MemberProfile,
  OwnerSession,
  SessionCoach,
  OwnerState,
  RawRole,
  RootFlow,
  RosterPerson,
  SessionPhase,
} from './types';

const UNDO_MS = 5 * 60 * 1000;

/** Owner and location manager land in the V2 shell. Coaches and HQ stay on the existing staff app. Parents stay on the member app. */
export function selectRootFlow(raw: RawRole): RootFlow {
  if (raw === 'owner' || raw === 'admin') return 'owner';
  if (raw === 'coach' || raw === 'super_admin') return 'coach';
  return 'member';
}

export function isUndoAvailable(attendedAt: string | null, nowMs: number, status: RosterPerson['status']): boolean {
  if (status !== 'here' || !attendedAt) return false;
  const at = new Date(attendedAt).getTime();
  if (Number.isNaN(at)) return false;
  return nowMs - at >= 0 && nowMs - at < UNDO_MS;
}

/** A no-show can be undone until the session’s day ends on the gym’s calendar. The database decides. */
export function isNoShowUndoAvailable(startIso: string, timeZone: string | undefined, nowMs: number): boolean {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return day.format(nowMs) <= day.format(new Date(startIso));
}

export function sessionPhase(startIso: string, endIso: string, nowMs: number, openAttendance: boolean): SessionPhase {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 'upcoming';
  if (nowMs >= start && nowMs < end) return 'live';
  if (nowMs >= end) return openAttendance ? 'needs-outcome' : 'done';
  return 'upcoming';
}

export function hereCount(roster: RosterPerson[]): number {
  return roster.filter((person) => person.status === 'here').length;
}

export function activeRoster(roster: RosterPerson[]): RosterPerson[] {
  return roster.filter((person) => person.status !== 'cancelled');
}

export function visibleSchedule(sessions: OwnerSession[]): OwnerSession[] {
  return sessions
    .filter((session) => !session.cancelled && (session.phase === 'live' || session.phase === 'upcoming'))
    .sort((a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime());
}

/** Full location-local day, including sessions that already ended, matching the portal calendar. */
export function todayFloorSchedule(sessions: OwnerSession[]): OwnerSession[] {
  return sessions
    .filter((session) => !session.cancelled)
    .sort((a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime());
}

export function needsOutcomeSessions(sessions: OwnerSession[]): OwnerSession[] {
  return sessions.filter((session) => !session.cancelled && session.phase === 'needs-outcome');
}

export function memberMatches(member: MemberProfile, query: string, chip: FollowUpChip | null): boolean {
  const person = { names: [member.name, member.parentName], phone: member.phone, email: member.email };
  if (!matchesPerson(person, query)) return false;
  if (chip === 'at-risk') return member.atRisk;
  if (chip === 'cancellations') return member.cancelling;
  if (chip === 'expiring-packs') return member.expiringPack;
  if (chip === 'low-credits') return member.lowCredits;
  if (chip === 'recently-active') return member.contactKind !== 'lead' && !!member.threadId;
  return true;
}

export function currentToday(state: OwnerState) {
  return state.todayByLocation[state.locationId] ?? null;
}

export function findSession(state: OwnerState, sessionId: string): OwnerSession | null {
  const today = currentToday(state);
  return today?.sessions.find((session) => session.id === sessionId) ?? null;
}

export function findMember(state: OwnerState, memberId: string): MemberProfile | null {
  return state.members.find((member) => member.id === memberId || member.kidId === memberId || member.familyId === memberId) ?? null;
}

export function unrepliedThreads(state: OwnerState) {
  return state.threads.filter((thread) => thread.unreplied);
}

export interface UnrepliedSections {
  priorities: OwnerState['threads'];
  callbacks: OwnerState['threads'];
  unreplied: OwnerState['threads'];
}

/** The unreplied queue is three full lists: priorities, callbacks, and everyone else still waiting. */
export function unrepliedSections(threads: OwnerState['threads']): UnrepliedSections {
  const waiting = threads.filter((thread) => thread.unreplied);
  const priorities = waiting.filter((thread) => thread.isNewLead);
  const callbacks = waiting.filter((thread) => !thread.isNewLead && /callback/i.test(thread.stage));
  const priorityIds = new Set(priorities.map((thread) => thread.id));
  const callbackIds = new Set(callbacks.map((thread) => thread.id));
  return {
    priorities,
    callbacks,
    unreplied: waiting.filter((thread) => !priorityIds.has(thread.id) && !callbackIds.has(thread.id)),
  };
}

export type MessageFilter = 'recent' | 'unread' | 'starred' | 'all';
export type MessageSort = 'recent' | 'name';

export function filterThreads(
  threads: OwnerState['threads'],
  query: string,
  filter: MessageFilter,
  sort: MessageSort,
): OwnerState['threads'] {
  const needle = query.trim().toLowerCase();
  let rows = threads.filter((thread) => {
    if (filter === 'unread' && !thread.unreplied) return false;
    if (filter === 'starred' && !thread.starred) return false;
    if (!needle) return true;
    const said = thread.messages.map((message) => message.text).join(' ');
    const haystack = `${thread.name} ${thread.phone} ${thread.stage} ${said}`.toLowerCase();
    const parts = thread.name.toLowerCase().split(/\s+/).filter(Boolean);
    const lastName = parts.slice(1).join(' ');
    return haystack.includes(needle) || lastName.includes(needle);
  });
  rows = [...rows];
  if (sort === 'name') rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

export function checklistItemKind(item: { label: string; kind?: 'task' | 'failed-card' }): 'task' | 'failed-card' {
  if (item.kind === 'failed-card') return 'failed-card';
  return /failed card|card failed/i.test(item.label) ? 'failed-card' : 'task';
}

/** Every row the agent saved, including a reminder to call someone. Failed payments are not invented here. */
export function readAgentChecklist(sections: unknown): { id: string; serverId: string; label: string; done: boolean }[] {
  if (!Array.isArray(sections)) return [];
  const items: { id: string; serverId: string; label: string; done: boolean }[] = [];
  for (const section of sections) {
    const rows = (section as { items?: { id?: string; title?: string; completed?: boolean }[] })?.items ?? [];
    for (const item of rows) {
      if (!item?.id || !item.title) continue;
      items.push({ id: item.id, serverId: item.id, label: item.title, done: !!item.completed });
    }
  }
  return items;
}

export interface ArrivalRow {
  bookingId: string;
  memberId: string;
  name: string;
  initials: string;
  personKind?: 'member' | 'lead';
  parentName?: string;
  status: RosterPerson['status'];
  calendarName: string;
  sessionId: string;
  whenLabel: string;
}

/** People coming today, one row per booking, with the calendar they are on. */
export function todayArrivals(sessions: OwnerSession[]): ArrivalRow[] {
  const rows: ArrivalRow[] = [];
  for (const session of todayFloorSchedule(sessions)) {
    for (const person of session.roster) {
      if (person.status === 'cancelled') continue;
      rows.push({
        bookingId: person.bookingId,
        memberId: person.memberId,
        name: person.name,
        initials: person.initials,
        personKind: person.personKind ?? 'member',
        parentName: person.parentName,
        status: person.status,
        calendarName: session.title,
        sessionId: session.id,
        whenLabel: session.startIso,
      });
    }
  }
  return rows;
}

export function membershipStateLabel(member: MemberProfile): string | null {
  if (member.status === 'payment_overdue') return 'Past due';
  if (member.status === 'pending') return 'Payment pending';
  if (member.status === 'paused' && member.cancelling) return 'Paused cancellation';
  if (member.cancelling && member.expiringPack) return 'Cancellation · expiring pack';
  if (member.cancelling) return 'Cancellation';
  if (member.expiringPack) return 'Expiring pack';
  const unlimited = /unlimited/i.test(member.packName);
  if (unlimited && !member.autoRenews) return 'Unlimited · does not renew';
  if (member.status === 'paused') return 'Paused';
  if (member.contactKind === 'lead') return 'Lead';
  return null;
}

export function newLeadThread(state: OwnerState) {
  return state.threads.find((thread) => thread.isNewLead && thread.unreplied) ?? null;
}

export interface RosterSourceRow {
  id: string;
  locationId: string;
  start: string;
  end: string;
  coachId: string | null;
  coachName: string;
  sessionName: string;
  place: string;
  kidId: string;
  kidName: string;
  personKind?: 'member' | 'lead';
  leadAppointmentId?: string | null;
  parentName?: string;
  memberId: string;
  status: string;
  attendedAt: string | null;
  sessionTypeId: string;
  capacity: number;
  kind: 'group' | 'private';
  bookingCategory?: string;
  packName: string;
  credits: number | null;
  membershipId: string | null;
  nowMs: number;
}

function rosterStatus(status: string): RosterPerson['status'] {
  if (status === 'completed' || status === 'attended') return 'here';
  if (status === 'no_show') return 'no-show';
  if (status === 'cancelled') return 'cancelled';
  return 'expected';
}

/** The coach is part of a session's identity, so reassigning changes the id. */
export function sessionKey(start: string, name: string, coachId: string | null, locationId: string): string {
  return `${start}__${name}__${coachId ?? 'none'}__${locationId}`;
}

/** Coaches Manage Session can offer, with why each is or is not free. */
export function sessionCoaches(input: {
  session: OwnerSession;
  sessions: OwnerSession[];
  coaches: { id: string; first_name: string | null; last_name: string | null }[];
  availability: {
    coach_id: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
    effective_from?: string | null;
    effective_until?: string | null;
  }[];
  timezone: string;
}): SessionCoach[] {
  const { session, timezone } = input;
  const startMs = Date.parse(session.startIso);
  const endMs = Date.parse(session.endIso);
  const day = locationDayKey(new Date(startMs), timezone);
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return input.coaches.map((coach) => {
    const name = [coach.first_name, coach.last_name].filter(Boolean).join(' ') || 'Coach';
    const assigned = coach.id === session.coachId;
    const busy = input.sessions.find((other) =>
      other.id !== session.id && other.coachId === coach.id &&
      Date.parse(other.startIso) < endMs && Date.parse(other.endIso) > startMs &&
      other.roster.some((person) => person.status !== 'cancelled'));
    const open = input.availability.some((row) =>
      row.coach_id === coach.id && row.day_of_week === weekday &&
      (!row.effective_from || day >= row.effective_from) &&
      (!row.effective_until || day <= row.effective_until) &&
      zonedWallTimeToUtc(day, String(row.start_time).slice(0, 5), timezone).getTime() <= startMs &&
      zonedWallTimeToUtc(day, String(row.end_time).slice(0, 5), timezone).getTime() >= endMs);
    return {
      id: coach.id,
      name,
      initials: name.split(' ').map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase(),
      detail: assigned
        ? 'Currently assigned'
        : busy
          ? `Busy with ${busy.title} at this time`
          : open ? 'Open at this time' : 'No hours set for this time',
      assigned,
      certified: true,
    };
  });
}

/** Group a flat staff roster into the sessions the Today and Who's Here screens render. */
export function groupRoster(rows: RosterSourceRow[]): OwnerSession[] {
  const map = new Map<string, OwnerSession>();
  // Cancelled rows go last so they never decide a session's time slot, place or phase.
  const ordered = [...rows].sort((a, b) => Number(a.status === 'cancelled') - Number(b.status === 'cancelled'));
  for (const row of ordered) {
    const key = sessionKey(row.start, row.sessionName, row.coachId, row.locationId);
    let session = map.get(key);
    if (!session) {
      const personStatus = rosterStatus(row.status);
      const open = personStatus === 'expected';
      session = {
        id: key,
        title: row.sessionName,
        startIso: row.start,
        endIso: row.end,
        coachId: row.coachId,
        coachName: row.coachName,
        place: row.place,
        kind: row.kind,
        bookingCategory: row.bookingCategory,
        phase: sessionPhase(row.start, row.end, row.nowMs, open),
        capacity: row.capacity,
        sessionTypeId: row.sessionTypeId,
        locationId: row.locationId,
        roster: [],
        waitlist: [],
        coaches: [],
        cancelled: false,
        refundCredits: true,
      };
      map.set(key, session);
    }
    session.roster.push({
      bookingId: row.id,
      memberId: row.memberId,
      kidId: row.kidId,
      name: row.kidName,
      initials: row.kidName.split(' ').map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase(),
      personKind: row.personKind ?? 'member',
      leadAppointmentId: row.leadAppointmentId ?? null,
      parentName: row.parentName,
      packName: row.packName,
      credits: row.credits,
      status: rosterStatus(row.status),
      checkedInAt: row.attendedAt,
      membershipId: row.membershipId,
    });
    if (session.roster.some((person) => person.status === 'expected') && session.phase === 'done') {
      session.phase = 'needs-outcome';
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime(),
  );
}

/** The session and person behind one booking on the selected location’s board. */
export function findBooking(state: OwnerState, bookingId: string): { session: OwnerSession; person: RosterPerson } | null {
  for (const session of currentToday(state)?.sessions ?? []) {
    const person = session.roster.find((row) => row.bookingId === bookingId);
    if (person) return { session, person };
  }
  return null;
}

/** The web calendar records a lead’s attendance only once the appointment has started. */
export function awaitingStart(person: Pick<RosterPerson, 'leadAppointmentId'>, session: Pick<OwnerSession, 'startIso'>, nowMs: number): boolean {
  return !!person.leadAppointmentId && Date.parse(session.startIso) > nowMs;
}
