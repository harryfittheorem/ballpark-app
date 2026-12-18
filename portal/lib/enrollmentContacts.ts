import {
  CUSTOMER_LABELS,
  membershipKind,
  type ContactMembership,
  type CustomerKind,
} from '@/lib/crm/contacts-model';

export type EnrollContactAthlete = {
  id: string;
  first_name: string;
  last_name: string;
  full_name: string;
  age_group: string | null;
  birthday: string | null;
  sport_type: string | null;
};

export type EnrollContactOption = {
  contact_id: string; // 'family:<uuid>' | 'thread:<uuid>'
  family_id: string | null;
  thread_id: string | null;
  location_id: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string;
  phone: string;
  status_kind: CustomerKind | 'paying';
  status_label: string;
  source: string | null;
  owner: string | null;
  athletes: EnrollContactAthlete[];
  has_active_membership: boolean;
  active_plans: string[];
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCrmContactId(raw: string | null | undefined): {
  kind: 'family' | 'thread';
  id: string;
  canonical: string;
} | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(family|thread):([0-9a-fA-F-]{36})$/);
  if (!match) return null;
  const kind = match[1].toLowerCase() as 'family' | 'thread';
  const id = match[2];
  if (!UUID_PATTERN.test(id)) return null;
  return { kind, id, canonical: `${kind}:${id}` };
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
  return (phone ?? '').replace(/\D+/g, '');
}

export function splitContactName(fullName: string | null | undefined): {
  firstName: string;
  lastName: string;
} {
  const cleaned = (fullName ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return { firstName: '', lastName: '' };
  const parts = cleaned.split(' ');
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

export function matchesContactQuery(
  candidate: {
    fullName?: string | null;
    email?: string | null;
    phone?: string | null;
    athleteNames?: string[];
  },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const haystack = [
    candidate.fullName ?? '',
    candidate.email ?? '',
    candidate.phone ?? '',
    ...(candidate.athleteNames ?? []),
  ]
    .join(' ')
    .toLowerCase();
  if (haystack.includes(q)) return true;

  const qDigits = normalizePhoneDigits(q);
  if (qDigits.length >= 3) {
    const phoneDigits = normalizePhoneDigits(candidate.phone);
    if (phoneDigits && phoneDigits.includes(qDigits)) return true;
  }
  return false;
}

export type RawMembershipForStatus = {
  id: string;
  plan_name: string | null;
  plan_type: string | null;
  status: string | null;
  amount_cents?: number | null;
  sessions_remaining?: number | null;
  expires_at?: string | null;
  created_at?: string | null;
  stripe_subscription_id?: string | null;
  cancel_at_period_end?: boolean | null;
  billing_type?: string | null;
};

/**
 * Classifies a family's customer status using the existing Contacts business
 * rules (`membershipKind` in contacts-model.ts), while ensuring $0.00 free
 * lessons / unpaid deposits do not falsely classify a lead as a Paying Customer.
 */
export function classifyFamilyContactStatus(
  memberships: RawMembershipForStatus[],
  now = Date.now(),
): {
  status_kind: CustomerKind | 'paying';
  status_label: string;
  has_active_membership: boolean;
  active_plans: string[];
} {
  const activePaidPlans: string[] = [];
  const kinds = new Set<CustomerKind>();

  for (const m of memberships) {
    const amount = typeof m.amount_cents === 'number' ? m.amount_cents : null;
    const isFree = m.billing_type === 'free' || amount === 0;
    if (m.status === 'active' && !isFree) {
      if (m.plan_name) activePaidPlans.push(m.plan_name);
    }
    // Pending enrollments or $0.00 complimentary lessons never promote a Lead to Paying Customer.
    if (m.status === 'pending_enrollment' || isFree) {
      continue;
    }

    const adapted: ContactMembership = {
      id: m.id,
      plan: m.plan_name ?? '',
      type: m.plan_type ?? '',
      status: m.status ?? '',
      remaining: typeof m.sessions_remaining === 'number' ? m.sessions_remaining : null,
      expires_at: m.expires_at ?? null,
      expiry_known: true,
      started_at: m.created_at ?? null,
      subscription: Boolean(m.stripe_subscription_id),
      ending: Boolean(m.cancel_at_period_end),
    };
    kinds.add(membershipKind(adapted, now));
  }

  if (kinds.has('autopay')) {
    return {
      status_kind: 'autopay',
      status_label: CUSTOMER_LABELS.autopay,
      has_active_membership: true,
      active_plans: activePaidPlans,
    };
  }
  if (kinds.has('package')) {
    return {
      status_kind: 'package',
      status_label: CUSTOMER_LABELS.package,
      has_active_membership: true,
      active_plans: activePaidPlans,
    };
  }
  if (activePaidPlans.length > 0) {
    return {
      status_kind: 'paying',
      status_label: 'Paying Customer',
      has_active_membership: true,
      active_plans: activePaidPlans,
    };
  }
  if (kinds.has('former')) {
    return {
      status_kind: 'former',
      status_label: CUSTOMER_LABELS.former,
      has_active_membership: false,
      active_plans: [],
    };
  }
  if (kinds.has('review')) {
    return {
      status_kind: 'review',
      status_label: CUSTOMER_LABELS.review,
      has_active_membership: false,
      active_plans: [],
    };
  }
  return {
    status_kind: 'lead',
    status_label: CUSTOMER_LABELS.lead,
    has_active_membership: false,
    active_plans: [],
  };
}
