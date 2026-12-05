/** One contact per booking. Display only — no schema change. */

export interface BookingContact {
  title: string;
  phone: string | null;
  email: string | null;
  attending: string | null;
  conversationHref: string | null;
  contactHref: string | null;
}

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function samePerson(a: string, b: string): boolean {
  return clean(a).toLowerCase() === clean(b).toLowerCase();
}

export function ageFromDateOfBirth(dob: string | null | undefined, now = new Date()): number | null {
  if (!dob) return null;
  const born = new Date(`${dob.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(born.getTime())) return null;
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const month = now.getUTCMonth() - born.getUTCMonth();
  if (month < 0 || (month === 0 && now.getUTCDate() < born.getUTCDate())) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

export function attendingLine(contactName: string, attendeeName: string | null | undefined, age: number | string | null | undefined): string | null {
  const attendee = clean(attendeeName);
  if (!attendee || samePerson(contactName, attendee)) return null;
  const ageText = age === null || age === undefined || clean(String(age)) === '' ? '' : `, ${clean(String(age))}`;
  return `Attending: ${attendee}${ageText}`;
}

function links(roleBase: string | null, threadId: string | null | undefined, contactHref: string | null): Pick<BookingContact, 'conversationHref' | 'contactHref'> {
  const thread = clean(threadId);
  return {
    conversationHref: roleBase && thread ? `${roleBase}/crm?view=inbox&thread=${encodeURIComponent(thread)}` : null,
    contactHref,
  };
}

export function memberContact(input: {
  parentFirst?: string | null;
  parentLast?: string | null;
  parentPhone?: string | null;
  parentEmail?: string | null;
  kidFirst?: string | null;
  kidLast?: string | null;
  kidId?: string | null;
  age?: number | string | null;
  threadId?: string | null;
  roleBase: string | null;
}): BookingContact {
  const parent = clean([input.parentFirst, input.parentLast].filter(Boolean).join(' '));
  const kid = clean([input.kidFirst, input.kidLast].filter(Boolean).join(' '));
  const title = parent || kid || 'Member';
  const player = input.roleBase === '/owner' && input.kidId ? `/owner/players/${input.kidId}` : null;
  return {
    title,
    phone: clean(input.parentPhone) || null,
    email: clean(input.parentEmail) || null,
    attending: attendingLine(title, kid, input.age),
    ...links(input.roleBase, input.threadId, player),
  };
}

export function leadContact(input: {
  parent?: string | null;
  athlete?: string | null;
  age?: number | string | null;
  phone?: string | null;
  email?: string | null;
  threadId?: string | null;
  roleBase: string | null;
}): BookingContact {
  const parent = clean(input.parent);
  const phone = clean(input.phone);
  const title = parent || phone || 'Lead contact';
  const thread = clean(input.threadId);
  const contactHref = input.roleBase && thread ? `${input.roleBase}/crm?view=contacts&thread=${encodeURIComponent(thread)}` : null;
  return {
    title,
    phone: phone || null,
    email: clean(input.email) || null,
    attending: attendingLine(title, input.athlete, input.age),
    ...links(input.roleBase, thread, contactHref),
  };
}

/** Lead rows record an outcome. Member rows use attendance. Never both. */
export function bookingOutcomeRoute(row: { leadAppointmentId?: string | null }): 'crm_calendar_outcome' | 'record_booking_attendance' {
  return row.leadAppointmentId ? 'crm_calendar_outcome' : 'record_booking_attendance';
}
