import type {
  FollowUpChip,
  MemberProfile,
  OwnerSession,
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

export function needsOutcomeSessions(sessions: OwnerSession[]): OwnerSession[] {
  return sessions.filter((session) => !session.cancelled && session.phase === 'needs-outcome');
}

export function memberMatches(member: MemberProfile, query: string, chip: FollowUpChip | null): boolean {
  const needle = query.trim().toLowerCase();
  if (needle) {
    const haystack = [member.name, member.parentName, member.phone ?? '', member.email ?? '']
      .join(' ')
      .toLowerCase();
    const digits = needle.replace(/\D/g, '');
    const phoneDigits = (member.phone ?? '').replace(/\D/g, '');
    const phoneHit = digits.length >= 3 && phoneDigits.includes(digits);
    if (!haystack.includes(needle) && !phoneHit) return false;
  }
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
  return state.members.find((member) => member.id === memberId || member.kidId === memberId) ?? null;
}

export function unrepliedThreads(state: OwnerState) {
  return state.threads.filter((thread) => thread.unreplied);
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

/** Group a flat staff roster into the sessions the Today and Who's Here screens render. */
export function groupRoster(rows: RosterSourceRow[]): OwnerSession[] {
  const map = new Map<string, OwnerSession>();
  for (const row of rows) {
    const key = `${row.start}__${row.sessionName}__${row.coachId ?? 'none'}__${row.locationId}`;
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
