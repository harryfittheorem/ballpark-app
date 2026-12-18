import { textsForCancelledSession } from './cancelSms';
import { GROUP_PROMOTE_MESSAGE, phoneCanBookCategory } from './groupPromote';
import { formatClock } from './format';
import { activeRoster, currentToday } from './logic';
import { moneyExact } from './money';
import type { MemberProfile, OwnerSession, OwnerState, RosterPerson, SessionCoach, WaitPerson } from './types';

export type AskCommand =
  | { type: 'swap-coach'; sessionId: string; coachId: string }
  | { type: 'book-member'; sessionId: string; memberId: string }
  | { type: 'retry-card'; chargeId: string }
  | { type: 'check-in'; bookingId: string }
  | { type: 'mark-no-show'; bookingId: string }
  | { type: 'pause-member'; memberId: string }
  | { type: 'cancel-session'; sessionId: string; refund: boolean }
  | { type: 'cancel-spot'; bookingId: string; refund: boolean }
  | { type: 'promote'; waitlistId: string };

export interface AskPreview {
  kind: 'confirm' | 'error' | 'info';
  title: string;
  quote: string;
  summary: string;
  confirmLabel: string | null;
  command: AskCommand | null;
}

interface Clock {
  hour: number;
  minute: number;
}

const EXAMPLES = 'Try “Swap Marcus for Elena at 6 PM”, “Add Maya to 4 PM Youth Strength”, or “Retry Carlos\'s card”.';

/** Lowercase, strip possessives, and turn punctuation into spaces. */
export function normalizeAsk(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .replace(/[’']/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function reviewAsk(raw: string, state: OwnerState): AskPreview {
  const quote = raw.trim();
  const text = normalizeAsk(quote);
  if (!text) {
    return previewError(quote, 'Type a request', 'Type what you want to do. Nothing was changed.');
  }
  const today = currentToday(state);
  const timezone = today?.timezone ?? 'America/Chicago';
  const sessions = (today?.sessions ?? []).filter((session) => session.locationId === state.locationId);
  const members = state.members.filter((member) => member.locationId === state.locationId);

  const swap = text.match(/^swap (.+?) for (.+?)(?: at (.+))?$/);
  if (swap) return reviewSwap(quote, sessions, timezone, swap[1] ?? '', swap[2] ?? '', swap[3] ?? '');

  const add = text.match(/^(?:add|book) (.+?) (?:to|into|onto) (.+)$/);
  if (add) return reviewBook(quote, sessions, members, timezone, add[1] ?? '', add[2] ?? '');

  const retry = text.match(/^retry (.+) card$/);
  if (retry) return reviewRetry(quote, state, members, retry[1] ?? '');

  const checkIn = text.match(/^check in (.+?)(?: at (.+))?$/);
  if (checkIn) return reviewAttendance(quote, 'check-in', sessions, members, timezone, checkIn[1] ?? '', checkIn[2] ?? '');

  const noShow = text.match(/^mark (.+?) no show(?: at (.+))?$/);
  if (noShow) return reviewAttendance(quote, 'mark-no-show', sessions, members, timezone, noShow[1] ?? '', noShow[2] ?? '');

  const pause = text.match(/^(pause|resume) (.+)$/);
  if (pause) return reviewPause(quote, members, pause[1] ?? 'pause', pause[2] ?? '');

  const spot = text.match(/^cancel (.+?) spot(?: at (.+))?$/);
  if (spot) return reviewCancelSpot(quote, sessions, members, timezone, spot[1] ?? '', spot[2] ?? '');

  const cancel = text.match(/^cancel (.+)$/);
  if (cancel) return reviewCancelSession(quote, state, sessions, timezone, cancel[1] ?? '');

  const promote = text.match(/^promote (.+?)(?: (?:at|to|for) (.+))?$/);
  if (promote) return reviewPromote(quote, sessions, members, timezone, promote[1] ?? '', promote[2] ?? '');

  const here = text.match(/^(?:whos here|who here|who is here)(?: at (.+))?$/);
  if (here) return reviewHere(quote, sessions, timezone, here[1] ?? '');

  return previewError(quote, 'Not a command yet', `That isn’t something this bar can do yet. Nothing was changed. ${EXAMPLES}`);
}

function reviewSwap(
  quote: string,
  sessions: OwnerSession[],
  timezone: string,
  fromName: string,
  toName: string,
  when: string,
): AskPreview {
  const pool = when ? matchSessions(sessions, when, timezone, false) : sessions.filter((session) => !session.cancelled);
  if (typeof pool === 'string') return previewError(quote, 'Which session?', pool);
  const hits = pool.filter((session) => session.coaches.some((coach) => nameHit(fromName, coach.name)) && session.coaches.some((coach) => nameHit(toName, coach.name)));
  if (hits.length === 0) {
    return previewError(quote, 'Coach not on that session', 'Those coaches are not both on a session at that time. Nothing was changed.');
  }
  if (hits.length > 1) {
    return previewError(quote, 'Which session?', 'More than one session matches. Add the time. Nothing was changed.');
  }
  const session = hits[0];
  if (!session) return previewError(quote, 'Which session?', 'Name the session. Nothing was changed.');
  const incoming = oneCoach(session.coaches, toName);
  const outgoing = oneCoach(session.coaches, fromName);
  if (typeof incoming === 'string') return previewError(quote, 'Which coach?', incoming);
  if (typeof outgoing === 'string') return previewError(quote, 'Which coach?', outgoing);
  if (!incoming || !outgoing) {
    return previewError(quote, 'Coach not on that session', 'Those coaches are not both on that session. Nothing was changed.');
  }
  if (!incoming.certified) {
    return previewError(quote, 'Coach not certified', `${incoming.name} isn’t certified for ${session.title}. Nothing was changed.`);
  }
  if (incoming.assigned) {
    return previewError(quote, 'Already assigned', `${incoming.name} is already on ${session.title}. Nothing was changed.`);
  }
  if (!outgoing.assigned) {
    return previewError(quote, 'Different coach', `${outgoing.name} is not the coach on ${session.title}. ${session.coachName} is. Nothing was changed.`);
  }
  const booked = activeRoster(session.roster).length;
  const clock = formatClock(session.startIso, timezone);
  const people = booked === 1 ? '1 person stays booked' : `${booked} people stay booked`;
  return confirm(quote, 'Swap coaches', `${incoming.name} takes ${session.title} at ${clock}. ${outgoing.name} comes off that session. ${people}. Nobody is texted.`, 'Confirm Swap', {
    type: 'swap-coach',
    sessionId: session.id,
    coachId: incoming.id,
  });
}

function reviewBook(
  quote: string,
  sessions: OwnerSession[],
  members: MemberProfile[],
  timezone: string,
  memberName: string,
  target: string,
): AskPreview {
  const member = oneMember(members, memberName);
  if (typeof member === 'string') return previewError(quote, 'Which member?', member);
  const found = matchSessions(sessions, target, timezone, false);
  if (typeof found === 'string') return previewError(quote, 'Which session?', found);
  if (found.length === 0) return previewError(quote, 'Session not found', 'No session matches that. Nothing was changed.');
  if (found.length > 1) return previewError(quote, 'Which session?', 'More than one session matches. Add the time. Nothing was changed.');
  const session = found[0];
  if (!session) return previewError(quote, 'Session not found', 'No session matches that. Nothing was changed.');
  const clock = formatClock(session.startIso, timezone);
  if (session.roster.some((person) => person.memberId === member.id && person.status !== 'cancelled')) {
    return previewError(quote, 'Already booked', `${member.name} is already on ${session.title} at ${clock}. Nothing was changed.`);
  }
  const booked = activeRoster(session.roster).length;
  if (session.capacity > 0 && booked >= session.capacity) {
    return previewError(quote, 'Class is full', `${session.title} at ${clock} is full (${booked} of ${session.capacity}). ${member.name} was not added. Nothing was changed.`);
  }
  return confirm(
    quote,
    'Add to session',
    `Add ${member.name} to ${session.title} at ${clock}. The class has room (${booked} of ${session.capacity}). Nobody is texted.`,
    'Confirm Add',
    { type: 'book-member', sessionId: session.id, memberId: member.id },
  );
}

function reviewRetry(quote: string, state: OwnerState, members: MemberProfile[], name: string): AskPreview {
  const book = state.money.books.find((row) => row.locationId === state.locationId);
  const open = (book?.failed ?? []).filter((charge) => charge.state === 'open' || charge.state === 'failed');
  const hits = open.filter((charge) => nameHit(name, charge.name));
  if (hits.length === 0) {
    return previewError(quote, 'No failed card', `No open failed card matches that name. Nothing was charged.`);
  }
  if (hits.length > 1) {
    return previewError(quote, 'Which card?', 'More than one failed card matches. Nothing was charged.');
  }
  const charge = hits[0];
  if (!charge) return previewError(quote, 'No failed card', 'No open failed card matches that name. Nothing was charged.');
  const member = members.find((row) => row.id === charge.memberId);
  const card = member?.cardLabel ? ` on ${member.cardLabel}` : '';
  return confirm(
    quote,
    'Retry card',
    `Retry ${charge.name}’s ${moneyExact(charge.amountCents)} charge${card}. The card is tried again only after you confirm. Cancelling leaves the failed charge as it is.`,
    'Retry card',
    { type: 'retry-card', chargeId: charge.id },
  );
}

function reviewAttendance(
  quote: string,
  kind: 'check-in' | 'mark-no-show',
  sessions: OwnerSession[],
  members: MemberProfile[],
  timezone: string,
  memberName: string,
  when: string,
): AskPreview {
  const member = oneMember(members, memberName);
  if (typeof member === 'string') return previewError(quote, 'Which member?', member);
  const pool = when ? matchSessions(sessions, when, timezone, false) : sessions.filter((session) => !session.cancelled);
  if (typeof pool === 'string') return previewError(quote, 'Which session?', pool);
  const rows: { session: OwnerSession; person: RosterPerson }[] = [];
  for (const session of pool) {
    for (const person of session.roster) {
      if (person.memberId === member.id && person.status !== 'cancelled') rows.push({ session, person });
    }
  }
  if (rows.length === 0) {
    return previewError(quote, 'Not on the list', `${member.name} is not booked on that session. Nothing was changed.`);
  }
  const open = rows.filter((row) => (kind === 'check-in'
    ? row.person.status === 'expected'
    : row.person.status === 'expected' || row.person.status === 'here'));
  if (kind === 'check-in' && open.length === 0 && rows.every((row) => row.person.status === 'here')) {
    return previewError(quote, 'Already here', `${member.name} is already checked in. Nothing was changed.`);
  }
  if (open.length !== 1) {
    return previewError(quote, 'Which session?', `${member.name} is on more than one session. Add the time. Nothing was changed.`);
  }
  const pick = open[0];
  if (!pick) {
    return previewError(quote, 'Which session?', `${member.name} is on more than one session. Add the time. Nothing was changed.`);
  }
  const clock = formatClock(pick.session.startIso, timezone);
  if (kind === 'check-in') {
    if (pick.person.status === 'here') {
      return previewError(quote, 'Already here', `${member.name} is already checked in for ${pick.session.title}. Nothing was changed.`);
    }
    if (pick.person.status !== 'expected') {
      return previewError(quote, 'Can’t check in', `${member.name} is marked ${pick.person.status} for ${pick.session.title}. Nothing was changed.`);
    }
    return confirm(quote, 'Check in', `Mark ${member.name} here for ${pick.session.title} at ${clock}.`, 'Confirm Check In', {
      type: 'check-in',
      bookingId: pick.person.bookingId,
    });
  }
  if (pick.person.status === 'no-show') {
    return previewError(quote, 'Already marked', `${member.name} is already a no-show for ${pick.session.title}. Nothing was changed.`);
  }
  return confirm(quote, 'Mark no-show', `Mark ${member.name} a no-show for ${pick.session.title} at ${clock}.`, 'Confirm No-Show', {
    type: 'mark-no-show',
    bookingId: pick.person.bookingId,
  });
}

function reviewPause(quote: string, members: MemberProfile[], verb: string, memberName: string): AskPreview {
  const member = oneMember(members, memberName);
  if (typeof member === 'string') return previewError(quote, 'Which member?', member);
  const resume = verb === 'resume' || member.status === 'paused';
  if (verb === 'resume' && member.status !== 'paused') {
    return previewError(quote, 'Not paused', `${member.name}’s membership is not paused. Nothing was changed.`);
  }
  if (resume && member.status === 'paused') {
    return confirm(quote, 'Resume membership', `Resume ${member.name}’s membership. It is paused right now.`, 'Resume membership', {
      type: 'pause-member',
      memberId: member.id,
    });
  }
  if (member.status === 'cancelled') {
    return previewError(quote, 'Membership cancelled', `${member.name}’s membership is cancelled. Nothing was changed.`);
  }
  return confirm(quote, 'Pause membership', `Pause ${member.name}’s membership. This uses the same pause control as the profile.`, 'Pause membership', {
    type: 'pause-member',
    memberId: member.id,
  });
}

function reviewCancelSpot(
  quote: string,
  sessions: OwnerSession[],
  members: MemberProfile[],
  timezone: string,
  memberName: string,
  when: string,
): AskPreview {
  const member = oneMember(members, memberName);
  if (typeof member === 'string') return previewError(quote, 'Which member?', member);
  const pool = when ? matchSessions(sessions, when, timezone, false) : sessions.filter((session) => !session.cancelled);
  if (typeof pool === 'string') return previewError(quote, 'Which session?', pool);
  const rows: { session: OwnerSession; person: RosterPerson }[] = [];
  for (const session of pool) {
    for (const person of session.roster) {
      if (person.memberId === member.id && person.status !== 'cancelled') rows.push({ session, person });
    }
  }
  if (rows.length !== 1) {
    return previewError(quote, 'Which spot?', rows.length === 0
      ? `${member.name} does not have a spot to cancel. Nothing was changed.`
      : `${member.name} has more than one spot. Add the time. Nothing was changed.`);
  }
  const row = rows[0];
  if (!row) return previewError(quote, 'Which spot?', 'Nothing was changed.');
  const clock = formatClock(row.session.startIso, timezone);
  const credit = row.person.credits == null ? 'No pack credit is returned.' : 'One session credit is returned.';
  return confirm(quote, 'Cancel spot', `Take ${member.name} off ${row.session.title} at ${clock}. ${credit} Nobody is texted.`, 'Cancel Spot', {
    type: 'cancel-spot',
    bookingId: row.person.bookingId,
    refund: true,
  });
}

function reviewCancelSession(quote: string, state: OwnerState, sessions: OwnerSession[], timezone: string, target: string): AskPreview {
  const found = matchSessions(sessions, target, timezone, true);
  if (typeof found === 'string') return previewError(quote, 'Which session?', found);
  if (found.length === 0) return previewError(quote, 'Session not found', 'No session matches that. Nothing was changed.');
  if (found.length > 1) return previewError(quote, 'Which session?', 'More than one session matches. Add the time. Nothing was changed.');
  const session = found[0];
  if (!session) return previewError(quote, 'Session not found', 'No session matches that. Nothing was changed.');
  if (session.cancelled) {
    return previewError(quote, 'Already cancelled', `${session.title} is already cancelled. Nothing was changed.`);
  }
  const roster = activeRoster(session.roster);
  const plan = textsForCancelledSession({
    members: state.members,
    threads: state.threads,
    rosterMemberIds: roster.map((person) => person.memberId),
    text: `${session.title} is cancelled. Your session credit is back.`,
  });
  const clock = formatClock(session.startIso, timezone);
  const texted = plan.sends.length === 0
    ? 'Nobody is texted, because none of them have a message thread on this phone.'
    : `Text ${plan.sends.length} with a message thread. ${plan.untexted} ${plan.untexted === 1 ? 'is' : 'are'} not texted.`;
  return confirm(
    quote,
    'Cancel session',
    `Cancel ${session.title} at ${clock}. ${roster.length} ${roster.length === 1 ? 'member comes' : 'members come'} off the list and session credits are returned. ${texted}`,
    'Cancel Session',
    { type: 'cancel-session', sessionId: session.id, refund: true },
  );
}

function reviewPromote(
  quote: string,
  sessions: OwnerSession[],
  members: MemberProfile[],
  timezone: string,
  memberName: string,
  when: string,
): AskPreview {
  const member = oneMember(members, memberName);
  if (typeof member === 'string') return previewError(quote, 'Which member?', member);
  const pool = when ? matchSessions(sessions, when, timezone, false) : sessions.filter((session) => !session.cancelled);
  if (typeof pool === 'string') return previewError(quote, 'Which session?', pool);
  const hits: { session: OwnerSession; person: WaitPerson }[] = [];
  for (const session of pool) {
    for (const person of session.waitlist) {
      if (person.memberId === member.id) hits.push({ session, person });
    }
  }
  if (hits.length === 0) {
    return previewError(quote, 'Not waiting', `${member.name} is not on a waitlist for that. Nothing was changed.`);
  }
  if (hits.length > 1) {
    return previewError(quote, 'Which session?', `${member.name} is waiting for more than one session. Name the time. Nothing was changed.`);
  }
  const hit = hits[0];
  if (!hit) return previewError(quote, 'Not waiting', 'Nothing was changed.');
  const booked = activeRoster(hit.session.roster).length;
  const clock = formatClock(hit.session.startIso, timezone);
  if (hit.session.capacity > 0 && booked >= hit.session.capacity) {
    return previewError(quote, 'Class is full', `${hit.session.title} at ${clock} is full (${booked} of ${hit.session.capacity}). ${member.name} stays on the waitlist. Nothing was changed.`);
  }
  if (!phoneCanBookCategory(hit.session.bookingCategory, hit.session.kind)) {
    return previewError(quote, 'Can’t promote', `${GROUP_PROMOTE_MESSAGE}`);
  }
  return confirm(
    quote,
    'Promote',
    `Move ${member.name} off the waitlist into ${hit.session.title} at ${clock} (${booked} of ${hit.session.capacity} filled). A session credit is used if they have a pack. Their waitlist spot is closed when the booking is created. Nobody is texted.`,
    'Confirm Promote',
    { type: 'promote', waitlistId: hit.person.id },
  );
}

function reviewHere(quote: string, sessions: OwnerSession[], timezone: string, when: string): AskPreview {
  const pool = when ? matchSessions(sessions, when, timezone, false) : sessions.filter((session) => session.phase === 'live' && !session.cancelled);
  if (typeof pool === 'string') return previewError(quote, 'Which session?', pool);
  const names = pool.flatMap((session) => activeRoster(session.roster).filter((person) => person.status === 'here').map((person) => person.name));
  const where = when && pool[0] ? `${pool[0].title} at ${formatClock(pool[0].startIso, timezone)}` : 'the floor';
  const summary = names.length
    ? `Here for ${where}: ${names.join(', ')}. Nothing was changed.`
    : `Nobody is checked in for ${where}. Nothing was changed.`;
  return { kind: 'info', title: 'Who’s here', quote, summary, confirmLabel: null, command: null };
}

function matchSessions(sessions: OwnerSession[], phrase: string, timezone: string, includeCancelled: boolean): OwnerSession[] | string {
  const clock = findClock(phrase);
  const words = phrase.replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/g, ' ').replace(/\s+/g, ' ').trim();
  let pool = includeCancelled ? sessions : sessions.filter((session) => !session.cancelled);
  if (clock) {
    pool = pool.filter((session) => {
      const start = clockParts(session.startIso, timezone);
      return start.hour === clock.hour && start.minute === clock.minute;
    });
  }
  if (words) {
    const tokens = words.split(' ').filter((token) => token !== 'session' && token !== 'class');
    const titled = pool.filter((session) => {
      const title = normalizeAsk(session.title);
      return tokens.length > 0 && tokens.every((token) => title.includes(token));
    });
    if (titled.length > 0) pool = titled;
    else if (!clock) return [];
    else if (tokens.length > 0) return 'No session matches that name and time. Nothing was changed.';
  }
  if (!clock && !words) return 'Name the session. Nothing was changed.';
  return pool;
}

function findClock(phrase: string): Clock | null {
  const match = phrase.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (hour < 1 || hour > 12 || minute > 59) return null;
  if (hour === 12) hour = 0;
  if (match[3] === 'pm') hour += 12;
  return { hour, minute };
}

function clockParts(iso: string, timeZone: string): Clock {
  const formatted = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(new Date(iso));
  return {
    hour: Number(formatted.find((part) => part.type === 'hour')?.value ?? '0'),
    minute: Number(formatted.find((part) => part.type === 'minute')?.value ?? '0'),
  };
}

function nameHit(query: string, name: string): boolean {
  const needle = normalizeAsk(query);
  const full = normalizeAsk(name);
  if (!needle || !full) return false;
  const first = full.split(' ')[0] ?? '';
  return full === needle || first === needle;
}

function oneMember(members: MemberProfile[], query: string): MemberProfile | string {
  const hits = members.filter((member) => nameHit(query, member.name));
  if (hits.length === 0) return 'No member matches that name. Nothing was changed.';
  if (hits.length > 1) return 'More than one member matches. Use the full name. Nothing was changed.';
  return hits[0] ?? 'No member matches that name. Nothing was changed.';
}

function oneCoach(coaches: SessionCoach[], query: string): SessionCoach | string | null {
  const hits = coaches.filter((coach) => nameHit(query, coach.name));
  if (hits.length > 1) return 'More than one coach matches. Use the full name. Nothing was changed.';
  return hits[0] ?? null;
}

function confirm(quote: string, title: string, summary: string, confirmLabel: string, command: AskCommand): AskPreview {
  return { kind: 'confirm', title, quote, summary, confirmLabel, command };
}

function previewError(quote: string, title: string, summary: string): AskPreview {
  return { kind: 'error', title, quote, summary, confirmLabel: null, command: null };
}
