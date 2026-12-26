import type { MemberProfile, MessageThread, SignupForm } from './types';
import { deriveAgeGroupFromBirthday } from './athleteProfile';

export interface EnrollContactAthlete {
  id: string;
  first_name: string;
  last_name: string;
  full_name: string;
  age_group: string | null;
  birthday: string | null;
  sport_type: string | null;
}

export interface EnrollContactOption {
  contact_id: string;
  family_id: string | null;
  thread_id: string | null;
  location_id: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string;
  phone: string;
  status_kind: string;
  status_label: string;
  athletes: EnrollContactAthlete[];
}

export function contactsSearchPath(query: string, locationId: string): string {
  const params = new URLSearchParams({ q: query.trim(), limit: '15' });
  if (locationId) params.set('location_id', locationId);
  return `/api/owner/enroll/contacts?${params.toString()}`;
}

export function readEnrollContacts(json: Record<string, unknown> | null): EnrollContactOption[] {
  const rows = json?.contacts;
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is EnrollContactOption => {
    if (!row || typeof row !== 'object') return false;
    const contact = row as Partial<EnrollContactOption>;
    return typeof contact.contact_id === 'string' && typeof contact.full_name === 'string';
  }).map((contact) => ({
    ...contact,
    athletes: Array.isArray(contact.athletes) ? contact.athletes : [],
    email: contact.email ?? '',
    phone: contact.phone ?? '',
    first_name: contact.first_name ?? '',
    last_name: contact.last_name ?? '',
    status_kind: contact.status_kind ?? 'lead',
    status_label: contact.status_label ?? 'Lead',
    family_id: contact.family_id ?? null,
    thread_id: contact.thread_id ?? null,
    location_id: contact.location_id ?? null,
  }));
}

function digits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D+/g, '');
}

function matchesQuery(haystack: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  if (haystack.toLowerCase().includes(needle)) return true;
  const queryDigits = digits(needle);
  return queryDigits.length >= 3 && digits(haystack).includes(queryDigits);
}

/** Preview-only search across fixture members and lead threads. */
export function searchPreviewContacts(
  query: string,
  members: MemberProfile[],
  threads: MessageThread[],
): EnrollContactOption[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const contacts: EnrollContactOption[] = [];
  const seen = new Set<string>();

  for (const member of members) {
    const parent = member.parentName || member.name;
    const blob = [parent, member.name, member.email, member.phone].filter(Boolean).join(' ');
    if (!matchesQuery(blob, trimmed)) continue;
    const contactId = `family:${member.id}`;
    if (seen.has(contactId)) {
      const existing = contacts.find((row) => row.contact_id === contactId);
      if (existing && !existing.athletes.some((athlete) => athlete.id === member.kidId)) {
        const parts = member.name.trim().split(/\s+/);
        existing.athletes.push({
          id: member.kidId,
          first_name: parts[0] ?? '',
          last_name: parts.slice(1).join(' '),
          full_name: member.name,
          age_group: null,
          birthday: null,
          sport_type: null,
        });
      }
      continue;
    }
    seen.add(contactId);
    const parentParts = parent.trim().split(/\s+/);
    const kidParts = member.name.trim().split(/\s+/);
    contacts.push({
      contact_id: contactId,
      family_id: member.id,
      thread_id: null,
      location_id: member.locationId,
      first_name: parentParts[0] ?? '',
      last_name: parentParts.slice(1).join(' '),
      full_name: parent,
      email: member.email ?? '',
      phone: member.phone ?? '',
      status_kind: member.membershipId ? 'paying' : 'lead',
      status_label: member.membershipId ? 'Member' : 'Lead',
      athletes: [{
        id: member.kidId,
        first_name: kidParts[0] ?? '',
        last_name: kidParts.slice(1).join(' '),
        full_name: member.name,
        age_group: null,
        birthday: null,
        sport_type: null,
      }],
    });
  }

  for (const thread of threads) {
    if (!thread.isNewLead) continue;
    const blob = [thread.name, thread.phone].filter(Boolean).join(' ');
    if (!matchesQuery(blob, trimmed)) continue;
    const contactId = `thread:${thread.id}`;
    if (seen.has(contactId)) continue;
    seen.add(contactId);
    const parts = thread.name.trim().split(/\s+/);
    contacts.push({
      contact_id: contactId,
      family_id: thread.familyId,
      thread_id: thread.id,
      location_id: null,
      first_name: parts[0] ?? '',
      last_name: parts.slice(1).join(' '),
      full_name: thread.name,
      email: '',
      phone: thread.phone,
      status_kind: 'lead',
      status_label: 'Lead',
      athletes: [],
    });
  }

  return contacts.slice(0, 15);
}

export function prefillSignupFromContact(
  contact: EnrollContactOption,
  athlete: EnrollContactAthlete | null,
): Partial<SignupForm> {
  const birthday = athlete?.birthday?.trim() ?? '';
  const derived = birthday ? deriveAgeGroupFromBirthday(birthday) : null;
  const athleteFirst = athlete?.first_name ?? '';
  const athleteLast = athlete?.last_name ?? '';
  return {
    customerMode: 'existing',
    crmContactId: contact.contact_id,
    existingFamilyId: contact.family_id,
    existingKidId: athlete?.id ?? null,
    selectedContactName: contact.full_name,
    firstName: contact.first_name,
    lastName: contact.last_name,
    name: contact.full_name,
    phone: contact.phone,
    email: contact.email,
    athleteFirstName: athleteFirst,
    athleteLastName: athleteLast,
    athlete: `${athleteFirst} ${athleteLast}`.trim(),
    birthday,
    sportType: athlete?.sport_type ?? '',
    ageGroup: athlete?.age_group || derived || '',
    waiver: null,
    signed: false,
    signaturePaths: [],
    signatureImageData: null,
    status: 'editing',
    error: null,
    memberId: null,
    bookOpen: false,
    enrollmentRequestId: null,
    enrollmentMembershipId: null,
    enrollmentFamilyId: null,
    enrollmentKidId: null,
  };
}

export function clearSelectedContact(): Partial<SignupForm> {
  return {
    customerMode: 'existing',
    crmContactId: null,
    existingFamilyId: null,
    existingKidId: null,
    selectedContactName: '',
    name: '',
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    athlete: '',
    athleteFirstName: '',
    athleteLastName: '',
    birthday: '',
    ageGroup: '',
    sportType: '',
    waiver: null,
    signed: false,
    signaturePaths: [],
    signatureImageData: null,
    status: 'editing',
    error: null,
    memberId: null,
    bookOpen: false,
    enrollmentRequestId: null,
    enrollmentMembershipId: null,
    enrollmentFamilyId: null,
    enrollmentKidId: null,
  };
}
