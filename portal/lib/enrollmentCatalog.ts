/**
 * Authoritative multi-offering catalog for the web portal "Enroll New Member" kiosk.
 *
 * All five offering types, their stable IDs, exact prices, billing types,
 * lesson counts, and benefits live here as the single source of truth shared
 * by both the kiosk UI and the server-side enrollment / payment routes.
 *
 * Legacy `membership_plans` rows remain untouched for historical records and
 * mobile staff enrollment compatibility.
 */

export type OfferingType =
  | 'membership'
  | 'cage_rental'
  | 'camps_clinics'
  | 'individual_membership'
  | 'package';

export type OfferingBillingType = 'recurring' | 'one_time' | 'free';

export type CageRentalType = 'individual' | 'team';
export type CageRentalDuration = 30 | 60;

export type RevenueCategory = 'membership' | 'drop_in' | 'camp' | 'pack';

export type OfferingTypeMeta = {
  id: OfferingType;
  label: string;
  description: string;
  configured: boolean;
  emptyMessage?: string;
};

export type EnrollmentOffering = {
  id: string;
  offeringType: OfferingType;
  name: string;
  shortLabel: string;
  amountCents: number;
  billingType: OfferingBillingType;
  /** Maps to memberships.plan_type ('eft' for recurring, 'otc' for one-time/free). */
  planType: 'eft' | 'otc';
  revenueCategory: RevenueCategory;
  description: string;
  benefits: string[];
  lessonCount: number | null;
  lessonsPerMonth: number | null;
  rentalType?: CageRentalType;
  durationMinutes?: CageRentalDuration;
};

export type CampSessionOption = {
  id: string;
  name: string;
  offeringCategory: string;
  locationId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  priceCents: number | null;
  status: string;
};

export const INDIVIDUAL_MEMBERSHIP_UNCONFIGURED_MESSAGE =
  'Individual Membership plans are not currently configured.';

/**
 * Exact five offering types shown in Step 1's "Offering Type" dropdown.
 */
export const OFFERING_TYPES: readonly OfferingTypeMeta[] = [
  {
    id: 'membership',
    label: 'Membership',
    description: 'Recurring monthly lesson, cage rental, or travel team memberships.',
    configured: true,
  },
  {
    id: 'cage_rental',
    label: 'Cage Rental',
    description: 'One-time individual or team batting cage rentals.',
    configured: true,
  },
  {
    id: 'camps_clinics',
    label: 'Camps & Clinics',
    description: 'One-time full-week camp, deposit, or single-day camp registrations.',
    configured: true,
  },
  {
    id: 'individual_membership',
    label: 'Individual Membership',
    description: 'Individual membership plans.',
    configured: false,
    emptyMessage: INDIVIDUAL_MEMBERSHIP_UNCONFIGURED_MESSAGE,
  },
  {
    id: 'package',
    label: 'Package',
    description: 'One-time lesson packages, presale deposits, and complimentary or referral lessons.',
    configured: true,
  },
] as const;

export const ENROLLMENT_CATALOG: readonly EnrollmentOffering[] = [
  // ── Membership (7 recurring monthly plans) ────────────────────────────────
  {
    id: 'membership_2_lessons',
    offeringType: 'membership',
    name: '2 Lessons',
    shortLabel: '2 Lessons',
    amountCents: 20000,
    billingType: 'recurring',
    planType: 'eft',
    revenueCategory: 'membership',
    description: '2 private lessons per month with recurring monthly billing.',
    benefits: [
      '2 private coaching lessons every month',
      'Member booking access in the Ballpark app',
      'Automatic monthly recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: 2,
  },
  {
    id: 'membership_4_lessons',
    offeringType: 'membership',
    name: '4 Lessons',
    shortLabel: '4 Lessons',
    amountCents: 35000,
    billingType: 'recurring',
    planType: 'eft',
    revenueCategory: 'membership',
    description: '4 private lessons per month with recurring monthly billing.',
    benefits: [
      '4 private coaching lessons every month',
      'Member booking access in the Ballpark app',
      'Automatic monthly recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: 4,
  },
  {
    id: 'membership_6_lessons',
    offeringType: 'membership',
    name: '6 Lessons',
    shortLabel: '6 Lessons',
    amountCents: 45000,
    billingType: 'recurring',
    planType: 'eft',
    revenueCategory: 'membership',
    description: '6 private lessons per month with recurring monthly billing.',
    benefits: [
      '6 private coaching lessons every month',
      'Member booking access in the Ballpark app',
      'Automatic monthly recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: 6,
  },
  {
    id: 'membership_8_lessons',
    offeringType: 'membership',
    name: '8 Lessons',
    shortLabel: '8 Lessons',
    amountCents: 50000,
    billingType: 'recurring',
    planType: 'eft',
    revenueCategory: 'membership',
    description: '8 private lessons per month with recurring monthly billing.',
    benefits: [
      '8 private coaching lessons every month',
      'Member booking access in the Ballpark app',
      'Automatic monthly recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: 8,
  },
  {
    id: 'membership_unlimited',
    offeringType: 'membership',
    name: 'Unlimited',
    shortLabel: 'Unlimited',
    amountCents: 60000,
    billingType: 'recurring',
    planType: 'eft',
    revenueCategory: 'membership',
    description: 'Unlimited monthly lessons with recurring monthly billing.',
    benefits: [
      'Unlimited monthly coaching lessons',
      'Priority member booking in the Ballpark app',
      'Automatic monthly recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
  },
  {
    id: 'membership_cage_rental',
    offeringType: 'membership',
    name: 'Cage Rental Membership',
    shortLabel: 'Cage Rental Membership',
    amountCents: 9900,
    billingType: 'recurring',
    planType: 'eft',
    revenueCategory: 'membership',
    description: 'Monthly batting cage access with recurring monthly billing.',
    benefits: [
      'Monthly member batting cage access',
      'Member scheduling in the Ballpark app',
      'Automatic monthly recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
  },
  {
    id: 'membership_travel_team_special',
    offeringType: 'membership',
    name: 'Travel Team Special',
    shortLabel: 'Travel Team Special',
    amountCents: 9900,
    billingType: 'recurring',
    planType: 'eft',
    revenueCategory: 'membership',
    description: 'Special monthly membership for travel team athletes.',
    benefits: [
      'Travel team member facility access',
      'Member booking in the Ballpark app',
      'Automatic monthly recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
  },

  // ── Cage Rental (4 one-time combinations: Individual/Team × 30/60 min) ────
  {
    id: 'cage_rental_individual_30',
    offeringType: 'cage_rental',
    name: 'Individual Cage Rental — 30 Minutes',
    shortLabel: 'Individual · 30 Minutes',
    amountCents: 3000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'drop_in',
    description: '30-minute individual batting cage rental (one-time purchase).',
    benefits: [
      '30 minutes of individual batting cage access',
      'One-time payment with no recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
    rentalType: 'individual',
    durationMinutes: 30,
  },
  {
    id: 'cage_rental_individual_60',
    offeringType: 'cage_rental',
    name: 'Individual Cage Rental — 60 Minutes',
    shortLabel: 'Individual · 60 Minutes',
    amountCents: 5000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'drop_in',
    description: '60-minute individual batting cage rental (one-time purchase).',
    benefits: [
      '60 minutes of individual batting cage access',
      'One-time payment with no recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
    rentalType: 'individual',
    durationMinutes: 60,
  },
  {
    id: 'cage_rental_team_30',
    offeringType: 'cage_rental',
    name: 'Team Cage Rental — 30 Minutes',
    shortLabel: 'Team · 30 Minutes',
    amountCents: 5000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'drop_in',
    description: '30-minute team batting cage rental (one-time purchase).',
    benefits: [
      '30 minutes of team batting cage access',
      'One-time payment with no recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
    rentalType: 'team',
    durationMinutes: 30,
  },
  {
    id: 'cage_rental_team_60',
    offeringType: 'cage_rental',
    name: 'Team Cage Rental — 60 Minutes',
    shortLabel: 'Team · 60 Minutes',
    amountCents: 8000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'drop_in',
    description: '60-minute team batting cage rental (one-time purchase).',
    benefits: [
      '60 minutes of team batting cage access',
      'One-time payment with no recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
    rentalType: 'team',
    durationMinutes: 60,
  },

  // ── Camps & Clinics (3 one-time options) ──────────────────────────────────
  {
    id: 'camp_full_week',
    offeringType: 'camps_clinics',
    name: 'Full-Week Camp',
    shortLabel: 'Full-Week Camp',
    amountCents: 25000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'camp',
    description: 'Full-week camp registration (one-time purchase).',
    benefits: [
      'Full-week camp participation',
      'Coached drills, instruction, and live reps',
      'One-time payment with no recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
  },
  {
    id: 'camp_deposit',
    offeringType: 'camps_clinics',
    name: 'Camp Deposit',
    shortLabel: 'Camp Deposit',
    amountCents: 2500,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'camp',
    description: 'One-time deposit to reserve a camp spot.',
    benefits: [
      'Reserves a spot for the selected camp',
      'One-time payment with no recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
  },
  {
    id: 'camp_single_day',
    offeringType: 'camps_clinics',
    name: 'Single-Day Camp',
    shortLabel: 'Single-Day Camp',
    amountCents: 6000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'camp',
    description: 'Single-day camp pass (one-time purchase).',
    benefits: [
      'Single-day camp participation',
      'Coached instruction and live reps',
      'One-time payment with no recurring billing',
    ],
    lessonCount: null,
    lessonsPerMonth: null,
  },

  // ── Package (9 one-time lesson packages, including 2 $0.00 options) ───────
  {
    id: 'package_presale_deposit_2',
    offeringType: 'package',
    name: 'Presale Deposit – 2 Lessons',
    shortLabel: 'Presale Deposit – 2 Lessons',
    amountCents: 9900,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'Presale deposit package including 2 lesson credits.',
    benefits: [
      '2 lesson credits added to the athlete profile',
      'One-time payment with no recurring billing',
    ],
    lessonCount: 2,
    lessonsPerMonth: null,
  },
  {
    id: 'package_2_lessons',
    offeringType: 'package',
    name: '2 Lessons',
    shortLabel: '2 Lessons',
    amountCents: 20000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'One-time 2-lesson package.',
    benefits: [
      '2 lesson credits added to the athlete profile',
      'One-time payment with no recurring billing',
    ],
    lessonCount: 2,
    lessonsPerMonth: null,
  },
  {
    id: 'package_4_lessons',
    offeringType: 'package',
    name: '4 Lessons',
    shortLabel: '4 Lessons',
    amountCents: 50000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'One-time 4-lesson package.',
    benefits: [
      '4 lesson credits added to the athlete profile',
      'One-time payment with no recurring billing',
    ],
    lessonCount: 4,
    lessonsPerMonth: null,
  },
  {
    id: 'package_8_lessons',
    offeringType: 'package',
    name: '8 Lessons',
    shortLabel: '8 Lessons',
    amountCents: 72000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'One-time 8-lesson package.',
    benefits: [
      '8 lesson credits added to the athlete profile',
      'One-time payment with no recurring billing',
    ],
    lessonCount: 8,
    lessonsPerMonth: null,
  },
  {
    id: 'package_12_lessons',
    offeringType: 'package',
    name: '12 Lessons',
    shortLabel: '12 Lessons',
    amountCents: 96000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'One-time 12-lesson package.',
    benefits: [
      '12 lesson credits added to the athlete profile',
      'One-time payment with no recurring billing',
    ],
    lessonCount: 12,
    lessonsPerMonth: null,
  },
  {
    id: 'package_24_lessons',
    offeringType: 'package',
    name: '24 Lessons',
    shortLabel: '24 Lessons',
    amountCents: 168000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'One-time 24-lesson package.',
    benefits: [
      '24 lesson credits added to the athlete profile',
      'One-time payment with no recurring billing',
    ],
    lessonCount: 24,
    lessonsPerMonth: null,
  },
  {
    id: 'package_52_lessons',
    offeringType: 'package',
    name: '52 Lessons',
    shortLabel: '52 Lessons',
    amountCents: 320000,
    billingType: 'one_time',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'One-time 52-lesson package.',
    benefits: [
      '52 lesson credits added to the athlete profile',
      'One-time payment with no recurring billing',
    ],
    lessonCount: 52,
    lessonsPerMonth: null,
  },
  {
    id: 'package_complimentary_lesson',
    offeringType: 'package',
    name: 'Complimentary Lesson',
    shortLabel: 'Complimentary Lesson',
    amountCents: 0,
    billingType: 'free',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'Complimentary 1-lesson credit with no payment required.',
    benefits: [
      '1 complimentary lesson credit added to the athlete profile',
      'No payment card or charge required',
    ],
    lessonCount: 1,
    lessonsPerMonth: null,
  },
  {
    id: 'package_referral_lesson',
    offeringType: 'package',
    name: 'Referral Lesson',
    shortLabel: 'Referral Lesson',
    amountCents: 0,
    billingType: 'free',
    planType: 'otc',
    revenueCategory: 'pack',
    description: 'Referral 1-lesson credit with no payment required.',
    benefits: [
      '1 referral lesson credit added to the athlete profile',
      'No payment card or charge required',
    ],
    lessonCount: 1,
    lessonsPerMonth: null,
  },
] as const;

const OFFERING_BY_ID = new Map<string, EnrollmentOffering>(
  ENROLLMENT_CATALOG.map((item) => [item.id, item]),
);

const OFFERING_TYPE_META_MAP = new Map<OfferingType, OfferingTypeMeta>(
  OFFERING_TYPES.map((item) => [item.id, item]),
);

export function isOfferingType(value: unknown): value is OfferingType {
  return typeof value === 'string' && OFFERING_TYPE_META_MAP.has(value as OfferingType);
}

export function getOfferingTypeMeta(type: OfferingType): OfferingTypeMeta {
  return OFFERING_TYPE_META_MAP.get(type)!;
}

export function getOfferingById(id: string | null | undefined): EnrollmentOffering | null {
  if (!id) return null;
  return OFFERING_BY_ID.get(id) ?? null;
}

export function getOfferingsByType(type: OfferingType): EnrollmentOffering[] {
  return ENROLLMENT_CATALOG.filter((item) => item.offeringType === type);
}

export function getCageRentalOffering(
  rentalType: CageRentalType | '',
  durationMinutes: CageRentalDuration | '' | number,
): EnrollmentOffering | null {
  if (!rentalType || !durationMinutes) return null;
  const dur = Number(durationMinutes);
  return (
    ENROLLMENT_CATALOG.find(
      (item) =>
        item.offeringType === 'cage_rental' &&
        item.rentalType === rentalType &&
        item.durationMinutes === dur,
    ) ?? null
  );
}

export function formatCents(cents: number): string {
  const dollars = cents / 100;
  return dollars.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 && cents > 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function formatOfferingPrice(offering: Pick<EnrollmentOffering, 'amountCents' | 'billingType'>): string {
  if (offering.amountCents === 0) return '$0.00';
  const base = formatCents(offering.amountCents);
  return offering.billingType === 'recurring' ? `${base}/mo` : base;
}

export function getBillingTypeLabel(billingType: OfferingBillingType): string {
  switch (billingType) {
    case 'recurring':
      return 'Recurring Monthly';
    case 'one_time':
      return 'One-Time Payment';
    case 'free':
      return 'No Payment Required ($0.00)';
  }
}

export function getRevenueCategoryForOfferingType(
  offeringType: string | null | undefined,
): RevenueCategory {
  switch (offeringType) {
    case 'cage_rental':
      return 'drop_in';
    case 'camps_clinics':
      return 'camp';
    case 'package':
      return 'pack';
    default:
      return 'membership';
  }
}
