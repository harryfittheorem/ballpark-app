/** Code-level facility words. Column names in the database stay as they are. */

export type LabelPresetId = 'standard' | 'sports-academy' | 'gym';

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

const PRESETS: Record<LabelPresetId, Omit<FacilityLabels, 'preset'>> = {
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
};

export function labelsForPreset(preset: LabelPresetId): FacilityLabels {
  return { preset, ...PRESETS[preset] };
}

/** Infinite Hitting tenants use the sports-academy preset. Every other tenant uses Standard. */
export function presetForTenant(tenant: { slug?: string | null; name?: string | null } | null | undefined): LabelPresetId {
  const blob = `${tenant?.slug ?? ''} ${tenant?.name ?? ''}`.toLowerCase();
  if (blob.includes('infinite') && blob.includes('hitting')) return 'sports-academy';
  return 'standard';
}

export function labelsForTenant(tenant: { slug?: string | null; name?: string | null } | null | undefined): FacilityLabels {
  return labelsForPreset(presetForTenant(tenant));
}
