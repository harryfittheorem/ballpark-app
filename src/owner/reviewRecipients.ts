export interface HappyRoster {
  memberId: string;
  status: string;
}

export interface HappyMember {
  id: string;
  kidId: string;
  phone: string | null;
}

export interface HappyThread {
  id: string;
  phone: string;
  kidId: string | null;
}

function isReviewTestRecipient(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (/@(example\.com|ballpark\.test)$/i.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 && digits.includes('555');
}

/**
 * People checked in today, with a test phone and a conversation.
 * Those are the happy sessions the review button asks.
 */
export function happyReviewThreadIds(input: {
  roster: HappyRoster[];
  members: HappyMember[];
  threads: HappyThread[];
}): string[] {
  const here = new Set(input.roster.filter((person) => person.status === 'here').map((person) => person.memberId));
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const memberId of here) {
    const member = input.members.find((row) => row.id === memberId);
    if (!member || !isReviewTestRecipient(member.phone ?? '')) continue;
    const digits = (member.phone ?? '').replace(/\D/g, '').slice(-10);
    const thread = input.threads.find((row) =>
      (member.kidId && row.kidId === member.kidId)
      || (digits.length === 10 && row.phone.replace(/\D/g, '').endsWith(digits)));
    if (!thread || seen.has(thread.id)) continue;
    seen.add(thread.id);
    ids.push(thread.id);
  }
  return ids;
}
