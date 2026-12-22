/**
 * Optional, owner-chosen narrowing of a delegation. A grant with
 * `capability_groups = null` is a full delegation of the person's current
 * authority; these groups exist only so an owner CAN choose less. They are
 * not risk tiers and none is excluded by default.
 */
export const CAPABILITY_GROUPS = {
  read: 'Look up reports, members, schedule, CRM and settings',
  scheduling: 'Book, cancel and record attendance; capacity, cage changes and daily checklist items',
  memberships: 'Enroll families; edit, pause and resume memberships; packs, homework and game stats',
  payments: 'POS sales on saved cards, refunds and receipts, prices, scheduled charges, retries, waivers and cancellations',
  messaging: 'Email families, coach messages, announcements, bulk and test sends (consent and STOP rules still apply)',
  crm: 'Contacts, custom data, pipelines, forms, calendars, reviews and workflows',
  catalog: 'Products, membership plans, promo codes, camps, homework rules and training videos',
  admin: 'Staff, coaches, checklists, locations and settings, HQ, ad accounts and Stripe Connect',
} as const;

export type CapabilityGroup = keyof typeof CAPABILITY_GROUPS;
export const ALL_GROUPS = Object.keys(CAPABILITY_GROUPS) as CapabilityGroup[];

export function isCapabilityGroup(value: unknown): value is CapabilityGroup {
  return typeof value === 'string' && Object.hasOwn(CAPABILITY_GROUPS,value);
}

export interface GrantLimits {
  /** Owner-chosen ceiling for any single money movement, in cents. */
  max_amount_cents?: number;
}

export interface GrantPolicy {
  capability_groups: CapabilityGroup[] | null;
  limits: GrantLimits;
}

/** Null result = allowed. Otherwise a plain reason the agent can relay. */
export function policyDenial(policy: GrantPolicy, group: CapabilityGroup, amountCents?: number | null): string | null {
  if (policy.capability_groups && !policy.capability_groups.includes(group)) {
    return `This connection was limited by its owner and does not include "${CAPABILITY_GROUPS[group]}". The owner can reconnect with a wider grant.`;
  }
  const max = policy.limits.max_amount_cents;
  if (typeof max === 'number' && typeof amountCents === 'number' && amountCents > max) {
    return `This connection has an owner-chosen limit of $${(max / 100).toFixed(2)} per payment action.`;
  }
  return null;
}

export function parseLimits(value: unknown): GrantLimits {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const max = Number(raw.max_amount_cents);
  return Number.isFinite(max) && max > 0 ? { max_amount_cents: Math.round(max) } : {};
}

/** Roles a superadmin can give a shared team token. Instructor tools need a real coach account. */
export const TEAM_ROLES = ['owner', 'admin', 'staff', 'super_admin'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
export const TEAM_ROLE_NAME: Record<TeamRole, string> = { owner: 'Owner', admin: 'Admin', staff: 'Front desk', super_admin: 'Super admin' };
export function isTeamRole(value: unknown): value is TeamRole {
  return typeof value === 'string' && (TEAM_ROLES as readonly string[]).includes(value);
}
