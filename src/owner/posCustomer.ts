import { isUuid } from './ids';
import type { MemberProfile } from './types';

export interface ResolvedPosCustomer {
  familyId: string | null;
  customerType: 'family' | 'walk_in';
  customerName: string;
  customerEmail: string | null;
}

/**
 * Resolve the household family UUID and customer mode for POS requests.
 *
 * `member.id` is `kid.id` (or a lead id), never `families.id`. Always read
 * `member.familyId` and fall back to `walk_in` mode when a selected person
 * (such as a CRM lead) does not have a household family record yet.
 */
export function resolvePosCustomer(
  member: Pick<MemberProfile, 'familyId' | 'name' | 'email'> | null | undefined,
): ResolvedPosCustomer {
  const familyId = member?.familyId && isUuid(member.familyId) ? member.familyId : null;
  const customerName = member?.name?.trim() || 'Walk-in';
  const customerEmail = member?.email?.trim() || null;
  return {
    familyId,
    customerType: familyId ? 'family' : 'walk_in',
    customerName,
    customerEmail,
  };
}
