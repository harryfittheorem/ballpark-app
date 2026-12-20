import { memberMatches } from './logic';
import type { ContactKind, MemberProfile, MessageThread, OwnerState, PeopleFilter } from './types';

export interface PeopleGroups {
  members: MemberProfile[];
  leads: MemberProfile[];
}

const HOME_ONLY = ['calls due', 'in today', "who's coming", 'waitlist', 'check in'];

export function digitsOnly(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

export function isLeadProfile(person: MemberProfile): boolean {
  return person.contactKind === 'lead';
}

export function profileKey(person: Pick<MemberProfile, 'id' | 'kidId' | 'contactKind'>): string {
  if (person.contactKind === 'lead') return person.id;
  return person.kidId || person.id;
}

/** A message thread is a lead only when it is not already a household at this location. */
export function threadIsLead(thread: MessageThread, members: MemberProfile[]): boolean {
  if (thread.familyId && members.some((member) => member.familyId === thread.familyId || member.id === thread.familyId)) {
    return false;
  }
  const phone = digitsOnly(thread.phone);
  if (phone && members.some((member) => digitsOnly(member.phone) === phone && member.contactKind !== 'lead')) {
    return false;
  }
  const name = thread.name.trim().toLowerCase();
  if (name && members.some((member) => member.contactKind !== 'lead' && member.parentName.trim().toLowerCase() === name)) {
    return false;
  }
  return thread.familyId == null;
}

export function leadFromThread(thread: MessageThread, locationId: string): MemberProfile {
  return {
    id: `lead:${thread.id}`,
    kidId: thread.kidId ?? thread.id,
    name: thread.name,
    initials: thread.initials,
    status: 'active',
    waiverSigned: false,
    parentName: thread.name,
    phone: thread.phone || null,
    email: null,
    points: 0,
    packName: thread.stage || 'Lead',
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
    contactKind: 'lead',
    threadId: thread.id,
  };
}

export function collectLeads(state: OwnerState): MemberProfile[] {
  const members = state.members.filter((person) => person.contactKind !== 'lead');
  const fromThreads = state.threads
    .filter((thread) => threadIsLead(thread, members))
    .map((thread) => leadFromThread(thread, state.locationId));
  const saved = state.members.filter((person) => person.contactKind === 'lead');
  const seen = new Set<string>();
  const leads: MemberProfile[] = [];
  for (const lead of [...saved, ...fromThreads]) {
    const key = lead.threadId ?? lead.id;
    if (seen.has(key)) continue;
    seen.add(key);
    leads.push(lead);
  }
  return leads;
}

export function peopleDirectory(state: OwnerState): MemberProfile[] {
  const members = state.members
    .filter((person) => person.locationId === state.locationId && person.contactKind !== 'lead')
    .map((person) => {
      const thread = state.threads.find((item) => item.familyId && (item.familyId === person.familyId || item.familyId === person.id))
        ?? state.threads.find((item) => digitsOnly(item.phone) && digitsOnly(item.phone) === digitsOnly(person.phone));
      return {
        ...person,
        contactKind: (person.contactKind ?? 'member') as ContactKind,
        familyId: person.familyId ?? person.id,
        threadId: person.threadId ?? thread?.id ?? null,
      };
    });
  return [...members, ...collectLeads(state).filter((lead) => lead.locationId === state.locationId)];
}

export function filterPeople(people: MemberProfile[], query: string, filter: PeopleFilter | null): PeopleGroups {
  const matched = people.filter((person) => {
    if (filter === 'leads') return isLeadProfile(person) && memberMatches(person, query, null);
    if (filter === 'members') return !isLeadProfile(person) && memberMatches(person, query, null);
    if (filter === 'recently-active') {
      return !!person.threadId && memberMatches(person, query, null);
    }
    if (isLeadProfile(person)) return memberMatches(person, query, null) && filter == null;
    return memberMatches(person, query, filter);
  });
  return {
    members: matched.filter((person) => !isLeadProfile(person)),
    leads: matched.filter((person) => isLeadProfile(person)),
  };
}

export function peopleHomeItems(): string[] {
  return HOME_ONLY;
}

export function defaultPeopleShowsFullList(): boolean {
  return false;
}

export function searchCoversLoadedCap(loadedCount: number, locationCount: number): boolean {
  return locationCount <= loadedCount;
}
