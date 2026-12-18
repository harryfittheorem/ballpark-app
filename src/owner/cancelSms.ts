export interface CancelThread {
  id: string;
  phone: string;
  revision: number;
}

export interface CancelMember {
  id: string;
  phone: string | null;
}

/** Last 10 digits, so (512) 555-0100 matches 5125550100. */
export function phoneKey(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Session cancel texts only the members who already have a message thread.
 * There is no separate SMS sender for a bare phone number.
 */
export function textsForCancelledSession(input: {
  members: CancelMember[];
  threads: CancelThread[];
  rosterMemberIds: string[];
  text: string;
}): { sends: { threadId: string; revision: number; text: string }[]; untexted: number } {
  const threadByPhone = new Map<string, CancelThread>();
  for (const thread of input.threads) {
    const key = phoneKey(thread.phone);
    if (key) threadByPhone.set(key, thread);
  }
  const memberById = new Map(input.members.map((member) => [member.id, member]));
  const sends: { threadId: string; revision: number; text: string }[] = [];
  const seen = new Set<string>();
  let untexted = 0;
  for (const memberId of input.rosterMemberIds) {
    const member = memberById.get(memberId);
    const thread = threadByPhone.get(phoneKey(member?.phone));
    if (!thread || seen.has(thread.id)) {
      untexted += 1;
      continue;
    }
    seen.add(thread.id);
    sends.push({ threadId: thread.id, revision: thread.revision, text: input.text });
  }
  return { sends, untexted };
}

export function cancelSmsSummary(booked: number, texted: number): string {
  if (booked === 0) return 'Session cancelled. Nobody was booked, so no text was sent.';
  if (texted === 0) {
    return `Session cancelled for ${booked}. No text was sent — none of them have a message thread on this phone.`;
  }
  const missed = booked - texted;
  if (missed > 0) {
    return `Session cancelled. Texted ${texted}. ${missed} had no message thread, so they were not texted.`;
  }
  return `Session cancelled. Texted ${texted}.`;
}
