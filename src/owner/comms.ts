import { digitsOnly } from './dayBounds';
import type { MemberProfile, MessageThread } from './types';

export function findThreadForContact(
  threads: MessageThread[],
  input: { familyId?: string | null; kidId?: string | null; phone?: string | null; name?: string | null },
): MessageThread | null {
  if (input.familyId) {
    const byFamily = threads.find((thread) => thread.familyId === input.familyId);
    if (byFamily) return byFamily;
  }
  if (input.kidId) {
    const byKid = threads.find((thread) => thread.kidId === input.kidId);
    if (byKid) return byKid;
  }
  const phone = digitsOnly(input.phone);
  if (phone) {
    const byPhone = threads.find((thread) => digitsOnly(thread.phone) === phone || digitsOnly(thread.phone).endsWith(phone) || phone.endsWith(digitsOnly(thread.phone)));
    if (byPhone) return byPhone;
  }
  const name = input.name?.trim().toLowerCase();
  if (name) {
    const byName = threads.find((thread) => thread.name.trim().toLowerCase() === name);
    if (byName) return byName;
  }
  return null;
}

export function findThreadForMember(threads: MessageThread[], member: MemberProfile): MessageThread | null {
  if (member.threadId) {
    const byId = threads.find((thread) => thread.id === member.threadId);
    if (byId) return byId;
  }
  return findThreadForContact(threads, {
    familyId: member.contactKind === 'lead' ? null : (member.familyId ?? member.id),
    kidId: member.kidId,
    phone: member.phone,
    name: member.parentName || member.name,
  });
}

export interface CallDueItem {
  id: string;
  name: string;
  phone: string;
  reason: string;
  threadId: string | null;
  familyId: string | null;
}
