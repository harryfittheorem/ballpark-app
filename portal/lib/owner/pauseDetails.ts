import { formatIsoDateLong } from './membershipLifecycle';

const labels = new Map([
  ['travel', 'Travel / Out of town'], ['injury', 'Injury / Medical'],
  ['school', 'School / Exams'], ['financial', 'Financial hardship'], ['other', 'Other'],
]);
const missing = 'Reason not recorded';

type PauseMember = { status: string; pauseStart?: string | null; pauseEnd?: string | null };
type AdminEvent = { eventType: string; note: string | null; createdBy: string };

export function hasPause(member: PauseMember) {
  return member.status === 'paused' || (!!member.pauseStart && ['active', 'at-risk'].includes(member.status));
}

// The owner endpoint stores dates, duration and reason together in the audit note.
// Match its complete prefix, keeping any parentheses in the explanation intact.
export function readPauseNote(note: string | null) {
  const match = /^(Pause scheduled|Paused|Membership paused)(?: for (\d+ months?(?: \(\d+ days\))?))? (?:from|starting) (\d{4}-\d{2}-\d{2})(?: to (\d{4}-\d{2}-\d{2}))?(?: \(reason: ([\s\S]*)\))?$/.exec(note ?? '');
  const raw = match?.[5]?.trim();
  const reason = !raw || raw === 'Paused from Member Directory' ? missing
    : labels.get(raw.toLowerCase()) ?? raw.replace(/^Other:\s*/i, 'Other — ');
  return {
    scheduled: match?.[1] === 'Pause scheduled', duration: match?.[2],
    start: match?.[3] ?? null, end: match?.[4] ?? null, reason,
    shortReason: reason.startsWith('Other — ') ? 'Other' : reason,
  };
}

// Events are newest first. Never search past a resume or a different pause.
export function currentPause(member: PauseMember, events: AdminEvent[], unavailable = false) {
  if (!hasPause(member)) return null;
  const event = events.find(e => e.eventType === 'pause' || e.eventType === 'resume');
  const parsed = readPauseNote(event?.note ?? null);
  const matches = event?.eventType === 'pause' && !!parsed.start && parsed.start === member.pauseStart
    && parsed.end === (member.pauseEnd ?? null) && (member.status === 'paused' || parsed.scheduled);
  const fallback = unavailable ? 'Reason unavailable' : missing;
  return {
    scheduled: member.status !== 'paused',
    reason: matches ? parsed.reason : fallback,
    shortReason: matches ? parsed.shortReason : fallback,
    by: matches ? event.createdBy : null,
    start: member.pauseStart ? formatIsoDateLong(member.pauseStart) : 'Not recorded',
    end: member.pauseEnd ? formatIsoDateLong(member.pauseEnd) : 'Not scheduled',
  };
}

export type PauseDetails = NonNullable<ReturnType<typeof currentPause>>;

export function pauseHistory(event: AdminEvent) {
  const p = readPauseNote(event.note);
  return {
    title: p.scheduled ? 'Pause scheduled' : 'Membership paused',
    detail: [p.reason, !p.start && event.note, p.start && `From ${formatIsoDateLong(p.start)}`,
      p.duration, p.end && `Resumes ${formatIsoDateLong(p.end)}`].filter(Boolean).join(' · '),
  };
}
