import { blankCheckout } from './money';
import { creditDetail } from './format';
import { isUndoAvailable } from './logic';
import { reduceMoney, type MoneyAction } from './moneyReducer';
import { preserveSignupOnReplace } from './signupPreserve';
import type { MemberProfile, MessageThread, OwnerSession, OwnerState, RosterPerson, TodaySnapshot } from './types';

export type OwnerAction =
  | { type: 'hydrate-today'; today: TodaySnapshot }
  | { type: 'replace'; state: OwnerState }
  | { type: 'set-location'; locationId: string }
  | { type: 'set-coach-filter'; coachId: string | null }
  | { type: 'toggle-checklist'; id: string }
  | { type: 'check-in'; bookingId: string; at: string }
  | { type: 'undo-check-in'; bookingId: string; force?: boolean; nowMs: number }
  | { type: 'promote'; waitlistId: string }
  | { type: 'save-credits'; memberId: string; credits: number | null }
  | { type: 'mark-no-show'; bookingId: string }
  | { type: 'undo-no-show'; bookingId: string }
  | { type: 'mark-open-no-shows' }
  | { type: 'cancel-spot'; bookingId: string; refund: boolean }
  | { type: 'move-booking'; bookingId: string; toSessionId: string }
  | { type: 'assign-coach'; sessionId: string; coachId: string }
  | { type: 'cancel-session'; sessionId: string; refund: boolean }
  | { type: 'retry-payment'; attentionId: string }
  | { type: 'pause-member'; memberId: string }
  | { type: 'book-member'; sessionId: string; memberId: string; bookingId: string }
  | { type: 'send-message'; threadId: string; messageId: string; text: string; atLabel: string }
  | { type: 'fail-message'; threadId: string; messageId: string; error?: string }
  | { type: 'retry-message'; threadId: string; messageId: string }
  | { type: 'settle-message'; threadId: string; messageId: string; revision?: number; serverThread?: MessageThread | null }
  | { type: 'upsert-thread'; thread: MessageThread }
  | { type: 'announce'; id: string; title: string; body: string; atLabel: string }
  | { type: 'add-person'; person: MemberProfile }
  | MoneyAction;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function mapToday(state: OwnerState, locationId: string, update: (today: TodaySnapshot) => void): OwnerState {
  const next = clone(state);
  const today = next.todayByLocation[locationId];
  if (!today) return state;
  update(today);
  next.todayByLocation[locationId] = today;
  return next;
}

function syncMemberCredits(state: OwnerState, memberId: string, credits: number | null) {
  const member = state.members.find((item) => item.id === memberId);
  if (member) {
    member.credits = credits;
    member.lowCredits = credits != null && credits <= 2;
  }
  for (const today of Object.values(state.todayByLocation)) {
    for (const session of today.sessions) {
      for (const person of session.roster) {
        if (person.memberId === memberId) person.credits = credits;
      }
      for (const person of session.waitlist) {
        if (person.memberId === memberId) person.credits = credits;
      }
    }
  }
}

function findPerson(state: OwnerState, bookingId: string): { today: TodaySnapshot; session: OwnerSession; person: RosterPerson } | null {
  for (const today of Object.values(state.todayByLocation)) {
    for (const session of today.sessions) {
      const person = session.roster.find((row) => row.bookingId === bookingId);
      if (person) return { today, session, person };
    }
  }
  return null;
}

export function ownerReducer(state: OwnerState, action: OwnerAction): OwnerState {
  switch (action.type) {
    case 'replace': {
      // A roster reloaded right after enrollment may not list the new member yet,
      // and they must stay selectable for their first booking.
      const { signup } = state.money;
      const enrolled = signup.status === 'created' && (signup.bookOpen || signup.confirmation)
        ? state.members.find((row) => row.id === signup.memberId)
        : undefined;
      const missing = enrolled && !action.state.members.some((row) => row.id === enrolled.id);
      // A reload of the same location must not wipe the sale being rung up.
      const sale = state.money.checkout;
      const keepSale = state.locationId === action.state.locationId
        && Boolean(sale.cart?.length || sale.memberId || sale.promoCode);
      return {
        ...action.state,
        members: missing ? [enrolled, ...action.state.members] : action.state.members,
        money: {
          ...action.state.money,
          signup: preserveSignupOnReplace(state.money.signup, action.state.money.signup),
          drafts: state.money.drafts.length ? state.money.drafts : action.state.money.drafts,
          ...(keepSale ? { checkout: sale, promos: state.money.promos } : {}),
        },
      };
    }
    case 'hydrate-today': {
      const next = clone(state);
      next.todayByLocation[action.today.locationId] = action.today;
      return next;
    }
    case 'set-location': {
      if (!state.todayByLocation[action.locationId]) return state;
      if (state.locationId === action.locationId) return { ...state, coachFilterId: null };
      // The cart belongs to the location it was rung up at.
      return {
        ...state,
        locationId: action.locationId,
        coachFilterId: null,
        money: { ...state.money, checkout: { ...blankCheckout('', ''), category: state.money.checkout.category } },
      };
    }
    case 'set-coach-filter':
      return { ...state, coachFilterId: action.coachId };
    case 'toggle-checklist':
      return mapToday(state, state.locationId, (today) => {
        today.checklist = today.checklist.map((item) =>
          item.id === action.id ? { ...item, done: !item.done } : item,
        );
      });
    case 'check-in': {
      const next = clone(state);
      const found = findPerson(next, action.bookingId);
      if (!found || found.person.status === 'cancelled') return state;
      found.person.status = 'here';
      found.person.checkedInAt = action.at;
      return next;
    }
    case 'undo-check-in': {
      const next = clone(state);
      const found = findPerson(next, action.bookingId);
      if (!found || found.person.status !== 'here') return state;
      if (!action.force && !isUndoAvailable(found.person.checkedInAt, action.nowMs, found.person.status)) return state;
      found.person.status = 'expected';
      found.person.checkedInAt = null;
      return next;
    }
    case 'undo-no-show': {
      const next = clone(state);
      const found = findPerson(next, action.bookingId);
      if (!found || found.person.status !== 'no-show') return state;
      found.person.status = 'expected';
      return next;
    }
    case 'promote': {
      const next = clone(state);
      const today = next.todayByLocation[next.locationId];
      if (!today) return state;
      for (const session of today.sessions) {
        const index = session.waitlist.findIndex((person) => person.id === action.waitlistId);
        if (index < 0) continue;
        const [person] = session.waitlist.splice(index, 1);
        session.waitlist.forEach((row, position) => {
          row.position = position + 1;
        });
        const member = next.members.find((item) => item.id === person.memberId);
        session.roster.push({
          bookingId: `book-${person.id}`,
          memberId: person.memberId,
          kidId: person.kidId,
          name: person.name,
          initials: member?.initials ?? person.name.slice(0, 2).toUpperCase(),
          packName: member?.packName ?? 'Session pack',
          credits: person.credits,
          status: 'expected',
          checkedInAt: null,
          membershipId: member?.membershipId ?? null,
        });
        today.attention = today.attention.filter((item) => item.id !== 'att-wait' || session.waitlist.length > 0);
        if (session.waitlist.length === 0) {
          today.attention = today.attention.filter((item) => item.action !== 'promote' || item.sessionId !== session.id);
        } else {
          today.attention = today.attention.map((item) =>
            item.sessionId === session.id && item.action === 'promote'
              ? { ...item, title: `1 open spot · ${session.waitlist.length} on waitlist` }
              : item,
          );
        }
      }
      return next;
    }
    case 'save-credits': {
      const next = clone(state);
      syncMemberCredits(next, action.memberId, action.credits);
      return next;
    }
    case 'mark-no-show': {
      const next = clone(state);
      const found = findPerson(next, action.bookingId);
      if (!found) return state;
      found.person.status = 'no-show';
      found.person.checkedInAt = null;
      return next;
    }
    case 'mark-open-no-shows': {
      const next = clone(state);
      const today = next.todayByLocation[next.locationId];
      if (!today) return state;
      let marked = 0;
      for (const session of today.sessions) {
        if (session.phase !== 'needs-outcome') continue;
        let touched = false;
        for (const person of session.roster) {
          if (person.status === 'expected') {
            person.status = 'no-show';
            touched = true;
          }
        }
        if (touched) {
          session.phase = 'done';
          marked += 1;
        }
      }
      if (marked > 0) {
        today.attention = today.attention.filter((item) => item.action !== 'mark-noshows');
      }
      return next;
    }
    case 'cancel-spot': {
      const next = clone(state);
      const found = findPerson(next, action.bookingId);
      if (!found) return state;
      const nextCredits = action.refund && found.person.credits != null ? found.person.credits + 1 : null;
      found.person.status = 'cancelled';
      if (nextCredits != null) syncMemberCredits(next, found.person.memberId, nextCredits);
      return next;
    }
    case 'move-booking': {
      const next = clone(state);
      const today = next.todayByLocation[next.locationId];
      if (!today) return state;
      let moving: RosterPerson | null = null;
      for (const session of today.sessions) {
        const index = session.roster.findIndex((person) => person.bookingId === action.bookingId);
        if (index >= 0) {
          moving = session.roster.splice(index, 1)[0] ?? null;
        }
      }
      const target = today.sessions.find((session) => session.id === action.toSessionId);
      if (!moving || !target || target.cancelled) return state;
      target.roster.push(moving);
      return next;
    }
    case 'assign-coach':
      return mapToday(state, state.locationId, (today) => {
        const session = today.sessions.find((item) => item.id === action.sessionId);
        if (!session) return;
        const coach = session.coaches.find((item) => item.id === action.coachId);
        if (!coach) return;
        session.coaches = session.coaches.map((item) => ({
          ...item,
          assigned: item.id === action.coachId,
          detail: item.id === action.coachId ? 'Currently assigned' : item.detail.replace('Currently assigned · ', ''),
        }));
        session.coachId = coach.id;
        session.coachName = coach.name;
      });
    case 'cancel-session':
      return mapToday(state, state.locationId, (today) => {
        const session = today.sessions.find((item) => item.id === action.sessionId);
        if (!session) return;
        session.cancelled = true;
        session.refundCredits = action.refund;
        session.roster = session.roster.map((person) => ({ ...person, status: 'cancelled' }));
      });
    case 'retry-payment':
      return mapToday(state, state.locationId, (today) => {
        today.attention = today.attention.filter((item) => item.id !== action.attentionId);
      });
    case 'pause-member': {
      const next = clone(state);
      const member = next.members.find((item) => item.id === action.memberId);
      if (!member) return state;
      member.status = member.status === 'paused' ? 'active' : 'paused';
      return next;
    }
    case 'book-member': {
      const next = clone(state);
      const today = next.todayByLocation[next.locationId];
      const session = today?.sessions.find((item) => item.id === action.sessionId);
      const member = next.members.find((item) => item.id === action.memberId);
      if (!today || !session || !member || session.cancelled) return state;
      if (session.roster.some((person) => person.memberId === member.id && person.status !== 'cancelled')) return state;
      session.roster.push(memberToRoster(member, action.bookingId));
      return next;
    }
    case 'send-message': {
      const next = clone(state);
      const thread = next.threads.find((item) => item.id === action.threadId);
      if (!thread) return state;
      thread.messages = [
        ...thread.messages,
        { id: action.messageId, from: 'us', text: action.text, atLabel: action.atLabel, pending: true },
      ];
      thread.atLabel = action.atLabel;
      thread.lastAtMs = Date.now();
      thread.unreplied = false;
      thread.isNewLead = false;
      return next;
    }
    case 'fail-message': {
      const next = clone(state);
      const thread = next.threads.find((item) => item.id === action.threadId);
      const message = thread?.messages.find((item) => item.id === action.messageId);
      if (!message) return state;
      message.pending = false;
      message.failed = true;
      message.error = action.error?.trim() || undefined;
      return next;
    }
    case 'retry-message': {
      const next = clone(state);
      const thread = next.threads.find((item) => item.id === action.threadId);
      const message = thread?.messages.find((item) => item.id === action.messageId);
      if (!message) return state;
      message.pending = true;
      message.failed = false;
      message.error = undefined;
      return next;
    }
    case 'settle-message': {
      const next = clone(state);
      const thread = next.threads.find((item) => item.id === action.threadId);
      const message = thread?.messages.find((item) => item.id === action.messageId);
      if (!thread || !message) return state;
      message.pending = false;
      message.failed = false;
      message.error = undefined;
      if (typeof action.revision === 'number' && Number.isFinite(action.revision)) {
        thread.revision = action.revision;
      }
      if (action.serverThread) {
        thread.revision = action.serverThread.revision;
        if (action.serverThread.stage) thread.stage = action.serverThread.stage;
        if (action.serverThread.atLabel) thread.atLabel = action.serverThread.atLabel;
        if (action.serverThread.lastAtMs) thread.lastAtMs = action.serverThread.lastAtMs;
      }
      return next;
    }
    case 'upsert-thread': {
      const next = clone(state);
      const idx = next.threads.findIndex((item) => item.id === action.thread.id);
      if (idx >= 0) {
        next.threads[idx] = { ...next.threads[idx], ...action.thread };
      } else {
        next.threads = [action.thread, ...next.threads];
      }
      return next;
    }
    case 'announce': {
      const next = clone(state);
      next.announcements = [
        { id: action.id, title: action.title, body: action.body, atLabel: action.atLabel },
        ...next.announcements,
      ];
      return next;
    }
    case 'add-person': {
      const next = clone(state);
      if (next.members.some((member) => member.id === action.person.id)) return next;
      next.members = [action.person, ...next.members];
      return next;
    }
    default:
      return reduceMoney(state, action);
  }
}

function memberToRoster(member: MemberProfile, bookingId: string): RosterPerson {
  return {
    bookingId,
    memberId: member.id,
    kidId: member.kidId,
    name: member.name,
    initials: member.initials,
    packName: member.packName,
    credits: member.credits,
    status: 'expected',
    checkedInAt: null,
    membershipId: member.membershipId,
  };
}

export function rosterSubtitle(person: RosterPerson): string {
  return creditDetail(person.packName, person.credits);
}
