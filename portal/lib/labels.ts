export type LabelPreset = "standard" | "sports-academy" | "gym";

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

interface PresetWords {
  staff: string;
  room: string;
  appointment: string;
  attendeeTitle: string;
  attendeeName: string;
  attendeeAge: string;
  attendeeRequired: boolean;
  contactHint: string;
  intro: string;
  who: string;
}

const PRESETS: Record<LabelPreset, PresetWords> = {
  standard: {
    staff: "Staff",
    room: "Room",
    appointment: "Consultation",
    attendeeTitle: "Attending, if someone else",
    attendeeName: "Name",
    attendeeAge: "Age",
    attendeeRequired: false,
    contactHint: "",
    intro: "Choose a time. Save the management link after you confirm. No email is sent.",
    who: "Who is this for?",
  },
  "sports-academy": {
    staff: "Coach",
    room: "Cage",
    appointment: "Evaluation",
    attendeeTitle: "Athlete",
    attendeeName: "Athlete name",
    attendeeAge: "Athlete age",
    attendeeRequired: true,
    contactHint: "Parent or guardian",
    intro: "Book an evaluation. Save the management link after you confirm. No email is sent.",
    who: "Who is coming?",
  },
  gym: {
    staff: "Trainer",
    room: "Studio",
    appointment: "Intro session",
    attendeeTitle: "Attending, if someone else",
    attendeeName: "Name",
    attendeeAge: "Age",
    attendeeRequired: false,
    contactHint: "",
    intro: "Choose a time. Save the management link after you confirm. No email is sent.",
    who: "Who is this for?",
  },
};

/** Documented Infinite Hitting tenant. Other tenants stay on Standard until listed here. */
const TENANT_PRESETS: Record<string, LabelPreset> = {
  "00000000-0000-0000-0000-000000000001": "sports-academy",
};

const SLUG_PRESETS: Record<string, LabelPreset> = {
  infinitehitting: "sports-academy",
  "infinite-hitting": "sports-academy",
};

export const LEAD_INTAKE_REQUIRES_ATTENDEE = true;

export function presetForTenant(tenant: { id?: string | null; slug?: string | null; name?: string | null } | null | undefined): LabelPreset {
  const id = tenant?.id ?? "";
  if (TENANT_PRESETS[id]) return TENANT_PRESETS[id];
  const slug = (tenant?.slug ?? "").trim().toLowerCase();
  if (SLUG_PRESETS[slug]) return SLUG_PRESETS[slug];
  const name = (tenant?.name ?? "").trim().toLowerCase();
  if (name.includes("infinite hitting")) return "sports-academy";
  return "standard";
}

export function publicBookingCopy(preset: LabelPreset): PublicBookingCopy {
  const words = PRESETS[preset];
  const fieldsRequired = words.attendeeRequired || LEAD_INTAKE_REQUIRES_ATTENDEE;
  return {
    preset,
    contactName: "Contact name",
    contactHint: words.contactHint,
    attendeeTitle: words.attendeeTitle,
    attendeeName: words.attendeeName,
    attendeeAge: words.attendeeAge,
    attendeeRequired: words.attendeeRequired,
    intakeRequiresAttendee: LEAD_INTAKE_REQUIRES_ATTENDEE,
    fieldsRequired,
    staff: words.staff,
    room: words.room,
    appointment: words.appointment,
    intro: words.intro,
    who: words.who,
  };
}

export function presetWords(preset: LabelPreset): Pick<PresetWords, "staff" | "room" | "appointment"> {
  const words = PRESETS[preset];
  return { staff: words.staff, room: words.room, appointment: words.appointment };
}
