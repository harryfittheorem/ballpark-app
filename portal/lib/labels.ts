/** Code-level facility words. Column names in the database stay as they are. */

export type LabelPreset = 'standard' | 'sports-academy' | 'gym';
/**
 * Facility words plus a front-desk-only generic preset.
 * Public booking stays on LabelPreset and never receives 'generic'.
 */
export type LabelPresetId = LabelPreset | 'generic';

export interface FacilityLabels {
  preset: LabelPresetId;
  presetName: string;
  staff: string;
  room: string;
  rooms: string;
  consultation: string;
  appointment: string;
  followUp: string;
  followUpsDue: string;
  attendee: string;
}

export interface PublicBookingCopy {
  preset: LabelPreset;
  contactName: string;
  contactHint: string;
  attendeeTitle: string;
  attendeeName: string;
  attendeeAge: string;
  /** Preset flag. Sports academy is required. Standard and gym are not. */
  attendeeRequired: boolean;
  /**
   * crm_suite_intake still requires athlete name and age. While this is true
   * the public form collects them for every preset. Do not flip it until that
   * function is intentionally changed.
   */
  intakeRequiresAttendee: boolean;
  /** What the form and the server enforce today. */
  fieldsRequired: boolean;
  staff: string;
  room: string;
  appointment: string;
  intro: string;
  who: string;
}

const FACILITY: Record<LabelPresetId, Omit<FacilityLabels, 'preset'>> = {
  standard: {
    presetName: 'Standard',
    staff: 'Staff',
    room: 'Room',
    rooms: 'Rooms',
    consultation: 'Consultation',
    appointment: 'Appointment',
    followUp: 'Follow-up',
    followUpsDue: 'Follow-ups due',
    attendee: 'Attendee',
  },
  'sports-academy': {
    presetName: 'Sports academy',
    staff: 'Coach',
    room: 'Cage',
    rooms: 'Cages',
    consultation: 'Evaluation',
    appointment: 'Lesson',
    followUp: 'Re-evaluation',
    followUpsDue: 'Re-evaluations due',
    attendee: 'Athlete',
  },
  gym: {
    presetName: 'Gym',
    staff: 'Trainer',
    room: 'Studio',
    rooms: 'Studios',
    consultation: 'Intro session',
    appointment: 'PT session',
    followUp: 'Check-in session',
    followUpsDue: 'Check-ins due',
    attendee: 'Member',
  },
  generic: {
    presetName: 'Calendar',
    staff: 'Staff',
    room: 'Calendar',
    rooms: 'Calendars',
    consultation: 'Appointment',
    appointment: 'Appointment',
    followUp: 'Follow-up',
    followUpsDue: 'Follow-ups due',
    attendee: 'Contact',
  },
};

interface BookingWords {
  attendeeTitle: string;
  attendeeName: string;
  attendeeAge: string;
  attendeeRequired: boolean;
  contactHint: string;
  intro: string;
  who: string;
}

const BOOKING: Record<LabelPreset, BookingWords> = {
  standard: {
    attendeeTitle: 'Attending, if someone else',
    attendeeName: 'Name',
    attendeeAge: 'Age',
    attendeeRequired: false,
    contactHint: '',
    intro: 'Choose a time. Save the management link after you confirm. No email is sent.',
    who: 'Who is this for?',
  },
  'sports-academy': {
    attendeeTitle: 'Athlete',
    attendeeName: 'Athlete name',
    attendeeAge: 'Athlete age',
    attendeeRequired: true,
    contactHint: 'Parent or guardian',
    intro: 'Book an evaluation. Save the management link after you confirm. No email is sent.',
    who: 'Who is coming?',
  },
  gym: {
    attendeeTitle: 'Attending, if someone else',
    attendeeName: 'Name',
    attendeeAge: 'Age',
    attendeeRequired: false,
    contactHint: '',
    intro: 'Choose a time. Save the management link after you confirm. No email is sent.',
    who: 'Who is this for?',
  },
};

/** Documented Infinite Hitting tenant. Other tenants stay on Standard until listed here. */
const TENANT_PRESETS: Record<string, LabelPreset> = {
  '00000000-0000-0000-0000-000000000001': 'sports-academy',
};

export type TenantLabelSource = { id?: string | null; slug?: string | null; name?: string | null } | null | undefined;

export function labelsForPreset(preset: LabelPresetId): FacilityLabels {
  return { preset, ...FACILITY[preset] };
}

/**
 * Accepts a tenant id, slug, or name. Callers that only pass slug and name
 * keep the calendar-hub match (both "infinite" and "hitting" anywhere in them).
 */
export function presetForTenant(tenant: TenantLabelSource): LabelPreset {
  const id = tenant?.id ?? '';
  if (TENANT_PRESETS[id]) return TENANT_PRESETS[id];
  const blob = `${tenant?.slug ?? ''} ${tenant?.name ?? ''}`.toLowerCase();
  if (blob.includes('infinite') && blob.includes('hitting')) return 'sports-academy';
  return 'standard';
}

export function labelsForTenant(tenant: TenantLabelSource): FacilityLabels {
  return labelsForPreset(presetForTenant(tenant));
}

export const LEAD_INTAKE_REQUIRES_ATTENDEE = true;

export function publicBookingCopy(preset: LabelPreset): PublicBookingCopy {
  const facility = labelsForPreset(preset);
  const words = BOOKING[preset];
  const fieldsRequired = words.attendeeRequired || LEAD_INTAKE_REQUIRES_ATTENDEE;
  return {
    preset,
    contactName: 'Contact name',
    contactHint: words.contactHint,
    attendeeTitle: words.attendeeTitle,
    attendeeName: words.attendeeName,
    attendeeAge: words.attendeeAge,
    attendeeRequired: words.attendeeRequired,
    intakeRequiresAttendee: LEAD_INTAKE_REQUIRES_ATTENDEE,
    fieldsRequired,
    staff: facility.staff,
    room: facility.room,
    appointment: facility.consultation,
    intro: words.intro,
    who: words.who,
  };
}

export function presetWords(preset: LabelPreset): Pick<PublicBookingCopy, 'staff' | 'room' | 'appointment'> {
  const copy = publicBookingCopy(preset);
  return { staff: copy.staff, room: copy.room, appointment: copy.appointment };
}
