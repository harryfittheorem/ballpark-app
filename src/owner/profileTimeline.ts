import type { CallRecapRecord, MemberProfile, MessageThread, TimelineEvent } from './types';

function stamp(label: string, fallback: number): number {
  const parsed = Date.parse(label);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export function timelineFromProfile(person: MemberProfile, thread: MessageThread | null, recaps: CallRecapRecord[] = []): TimelineEvent[] {
  const events: TimelineEvent[] = [...(person.timeline ?? [])];
  recaps
    .filter((recap) => recap.threadId === person.threadId || recap.threadId === thread?.id || recap.personName === person.name || recap.personName === person.parentName)
    .forEach((recap) => {
      events.push({
        id: `call-${recap.callId}`,
        kind: 'call',
        title: 'Call recap',
        detail: `${recap.summary} Outcome: ${recap.outcome}. Follow-up draft: ${recap.followUp}`,
        atLabel: recap.atLabel,
        atMs: Date.now(),
      });
    });
  person.visits.forEach((visit, index) => {
    events.push({
      id: `visit-${visit.id}`,
      kind: 'visit',
      title: visit.title,
      detail: [visit.when, visit.coach, visit.state].filter(Boolean).join(' · '),
      atLabel: visit.when,
      atMs: stamp(visit.when, 1_000 - index),
    });
  });
  person.purchases.forEach((purchase, index) => {
    events.push({
      id: `pay-${purchase.id}`,
      kind: 'payment',
      title: purchase.title,
      detail: purchase.amount,
      atLabel: purchase.when,
      atMs: stamp(purchase.when, 900 - index),
    });
  });
  if (thread) {
    thread.messages.forEach((message, index) => {
      events.push({
        id: `msg-${message.id}`,
        kind: 'message',
        title: message.from === 'us' ? 'Staff message' : 'Message',
        detail: message.text,
        atLabel: message.atLabel,
        atMs: stamp(message.atLabel, 800 - index),
      });
    });
  }
  const seen = new Set<string>();
  return events
    .filter((event) => {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
      return true;
    })
    .sort((a, b) => b.atMs - a.atMs);
}

export function previewSummary(person: MemberProfile): string {
  if (person.contactKind === 'lead') {
    return `${person.name} is a lead at this location. Follow up from Messages or save them as a member when they are ready.`;
  }
  const credits = person.credits == null ? 'an unlimited pack' : `${person.credits} credit${person.credits === 1 ? '' : 's'} left`;
  return `${person.name} trains with ${person.parentName}. Current pack: ${person.packName}, ${credits}.`;
}
