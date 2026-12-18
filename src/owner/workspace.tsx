import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/error';
import { uuidv4 } from '@/utils/uuid';

import { readTodayCache, writeTodayCache } from './cache';
import { createOwnerState } from './fixtures';
import { currentToday, findMember, findSession } from './logic';
import {
  liveAnnounce,
  liveAssignCoach,
  liveBook,
  liveCancelSpot,
  liveCheckIn,
  liveMoveBooking,
  liveNoShow,
  livePause,
  liveRetry,
  liveSaveCredits,
  liveSendSms,
  liveToggleChecklist,
  liveUndo,
  loadLiveOwner,
} from './live';
import { holdFreshOnLoad, publishQaBridge } from './qa';
import { ownerReducer, type OwnerAction } from './reducer';
import type { MemberProfile, MessageThread, OwnerSession, OwnerState, TodaySnapshot } from './types';

export interface OwnerApi {
  preview: boolean;
  loading: boolean;
  hydration: 'none' | 'cache' | 'fresh';
  notice: string | null;
  state: OwnerState;
  today: TodaySnapshot | null;
  clearNotice: () => void;
  setLocation: (locationId: string) => void;
  setCoachFilter: (coachId: string | null) => void;
  toggleChecklist: (id: string) => void;
  checkIn: (bookingId: string) => void;
  undoCheckIn: (bookingId: string) => void;
  promote: (waitlistId: string) => void;
  saveCredits: (memberId: string, credits: number | null) => void;
  markNoShow: (bookingId: string) => void;
  markOpenNoShows: () => void;
  cancelSpot: (bookingId: string, refund: boolean) => void;
  moveBooking: (bookingId: string, toSessionId: string) => void;
  assignCoach: (sessionId: string, coachId: string) => void;
  cancelSession: (sessionId: string, refund: boolean) => void;
  retryPayment: (attentionId: string, membershipId?: string) => void;
  pauseMember: (memberId: string) => void;
  bookMember: (sessionId: string, memberId: string) => void;
  sendMessage: (threadId: string, text: string) => void;
  retryMessage: (threadId: string, messageId: string) => void;
  announce: (title: string, body: string) => void;
  session: (sessionId: string) => OwnerSession | null;
  member: (memberId: string) => MemberProfile | null;
  thread: (threadId: string) => MessageThread | null;
  nowMs: () => number;
}

const OwnerContext = createContext<OwnerApi | null>(null);

function nowLabel(): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date());
}

export function OwnerWorkspace({ preview, children }: { preview: boolean; children: ReactNode }) {
  const auth = useAuth();
  const [state, setState] = useState<OwnerState>(() => createOwnerState());
  const [loading, setLoading] = useState(!preview);
  const [hydration, setHydration] = useState<'none' | 'cache' | 'fresh'>(preview ? 'none' : 'none');
  const [notice, setNotice] = useState<string | null>(null);
  const failNext = useRef(false);
  const releaseFresh = useRef<(() => void) | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const dispatch = useCallback((action: OwnerAction) => {
    setState((current) => ownerReducer(current, action));
  }, []);

  const run = useCallback(async (optimistic: OwnerAction, task?: () => Promise<void>, revert?: OwnerAction) => {
    dispatch(optimistic);
    if (preview || !task) return;
    try {
      await task();
    } catch (error) {
      if (revert) dispatch(revert);
      setNotice(errorMessage(error));
    }
  }, [dispatch, preview]);

  useEffect(() => {
    if (!preview) return;
    let cancelled = false;
    const locationId = createOwnerState().locationId;
    publishQaBridge({
      failNextSend: () => {
        failNext.current = true;
      },
      releaseFresh: () => {
        releaseFresh.current?.();
        releaseFresh.current = null;
      },
    });
    void (async () => {
      const cached = await readTodayCache(locationId);
      if (cancelled) return;
      if (cached) {
        dispatch({ type: 'hydrate-today', today: cached });
        setHydration('cache');
      }
      if (holdFreshOnLoad()) {
        await new Promise<void>((resolve) => {
          releaseFresh.current = resolve;
        });
      }
      if (cancelled) return;
      const fresh = createOwnerState();
      dispatch({ type: 'replace', state: fresh });
      setHydration('fresh');
      const today = fresh.todayByLocation[fresh.locationId];
      if (today) await writeTodayCache(today);
    })();
    return () => {
      cancelled = true;
      publishQaBridge(null);
    };
  }, [dispatch, preview]);

  useEffect(() => {
    const user = auth.user;
    if (preview || !user) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const locationId = stateRef.current.locationId;
      const cached = await readTodayCache(locationId);
      if (!cancelled && cached && cached.locationId === locationId) {
        dispatch({ type: 'hydrate-today', today: cached });
        setHydration('cache');
        setLoading(false);
      }
      try {
        const loaded = await loadLiveOwner({
          rawAppRole: auth.rawAppRole,
          userId: user.id,
          locationId: stateRef.current.locations.some((location) => location.id === locationId) ? locationId : null,
        });
        if (cancelled) return;
        dispatch({ type: 'replace', state: loaded.state });
        setHydration('fresh');
        setNotice(loaded.notices[0] ?? null);
        const today = loaded.state.todayByLocation[loaded.state.locationId];
        if (today) await writeTodayCache(today);
      } catch (error) {
        if (!cancelled) setNotice(errorMessage(error));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.rawAppRole, auth.user, dispatch, preview]);

  const api = useMemo<OwnerApi>(() => {
    const today = currentToday(state);
    return {
      preview,
      loading,
      hydration,
      notice,
      state,
      today,
      clearNotice: () => setNotice(null),
      setLocation: (locationId) => {
        dispatch({ type: 'set-location', locationId });
        if (preview || !auth.user) return;
        void loadLiveOwner({
          rawAppRole: auth.rawAppRole,
          userId: auth.user.id,
          locationId,
        }).then((loaded) => {
          dispatch({ type: 'replace', state: loaded.state });
          setHydration('fresh');
          setNotice(loaded.notices[0] ?? null);
          const next = loaded.state.todayByLocation[loaded.state.locationId];
          if (next) void writeTodayCache(next);
        }).catch((error) => setNotice(errorMessage(error)));
      },
      setCoachFilter: (coachId) => dispatch({ type: 'set-coach-filter', coachId }),
      toggleChecklist: (id) => {
        const item = today?.checklist.find((row) => row.id === id);
        dispatch({ type: 'toggle-checklist', id });
        if (!preview && item?.serverId) {
          void liveToggleChecklist(item.serverId, !item.done).catch((error) => setNotice(errorMessage(error)));
        }
      },
      checkIn: (bookingId) => {
        const at = state.nowIso ?? new Date().toISOString();
        void run(
          { type: 'check-in', bookingId, at },
          () => liveCheckIn(bookingId),
          { type: 'undo-check-in', bookingId, force: true, nowMs: Date.now() },
        );
      },
      undoCheckIn: (bookingId) => {
        void run(
          { type: 'undo-check-in', bookingId, nowMs: state.nowIso ? new Date(state.nowIso).getTime() : Date.now() },
          () => liveUndo(bookingId),
          { type: 'check-in', bookingId, at: new Date().toISOString() },
        );
      },
      promote: (waitlistId) => {
        const session = today?.sessions.find((item) => item.waitlist.some((person) => person.id === waitlistId));
        const person = session?.waitlist.find((item) => item.id === waitlistId);
        void run({ type: 'promote', waitlistId }, person && session ? () => liveBook({
          kidId: person.kidId,
          locationId: session.locationId,
          sessionTypeId: person.sessionTypeId,
          startIso: session.startIso,
          endIso: session.endIso,
          coachId: person.coachId,
        }) : undefined);
      },
      saveCredits: (memberId, credits) => {
        const member = findMember(state, memberId);
        void run(
          { type: 'save-credits', memberId, credits },
          member?.membershipId && credits != null ? () => liveSaveCredits(member.membershipId!, credits) : undefined,
        );
      },
      markNoShow: (bookingId) => {
        void run({ type: 'mark-no-show', bookingId }, () => liveNoShow(bookingId));
      },
      markOpenNoShows: () => {
        const ids = today?.sessions
          .filter((session) => session.phase === 'needs-outcome')
          .flatMap((session) => session.roster.filter((person) => person.status === 'expected').map((person) => person.bookingId))
          ?? [];
        void run({ type: 'mark-open-no-shows' }, async () => {
          for (const id of ids) await liveNoShow(id);
        });
      },
      cancelSpot: (bookingId, refund) => {
        void run({ type: 'cancel-spot', bookingId, refund }, () => liveCancelSpot(bookingId, refund));
      },
      moveBooking: (bookingId, toSessionId) => {
        const target = findSession(state, toSessionId);
        void run(
          { type: 'move-booking', bookingId, toSessionId },
          target ? () => liveMoveBooking(bookingId, target.startIso, target.endIso, target.coachId) : undefined,
        );
      },
      assignCoach: (sessionId, coachId) => {
        const session = findSession(state, sessionId);
        const ids = session?.roster.filter((person) => person.status !== 'cancelled').map((person) => person.bookingId) ?? [];
        void run(
          { type: 'assign-coach', sessionId, coachId },
          () => liveAssignCoach(ids, coachId),
        );
      },
      cancelSession: (sessionId, refund) => {
        const session = findSession(state, sessionId);
        const ids = session?.roster.filter((person) => person.status !== 'cancelled').map((person) => person.bookingId) ?? [];
        void run({ type: 'cancel-session', sessionId, refund }, async () => {
          for (const id of ids) await liveCancelSpot(id, refund);
        });
      },
      retryPayment: (attentionId, membershipId) => {
        void run({ type: 'retry-payment', attentionId }, async () => {
          if (!membershipId) {
            setNotice('This charge has no membership to retry.');
            return;
          }
          const message = await liveRetry(membershipId);
          setNotice(message);
        });
      },
      pauseMember: (memberId) => {
        const member = findMember(state, memberId);
        void run(
          { type: 'pause-member', memberId },
          member?.membershipId ? () => livePause(member.membershipId!) : undefined,
        );
      },
      bookMember: (sessionId, memberId) => {
        const session = findSession(state, sessionId);
        const member = findMember(state, memberId);
        const bookingId = `book-${uuidv4()}`;
        void run(
          { type: 'book-member', sessionId, memberId, bookingId },
          session && member ? () => liveBook({
            kidId: member.kidId,
            locationId: session.locationId,
            sessionTypeId: session.sessionTypeId,
            startIso: session.startIso,
            endIso: session.endIso,
            coachId: session.coachId,
          }) : undefined,
        );
      },
      sendMessage: (threadId, text) => {
        const thread = state.threads.find((item) => item.id === threadId);
        const messageId = uuidv4();
        const trimmed = text.trim();
        if (!trimmed || !thread) return;
        dispatch({ type: 'send-message', threadId, messageId, text: trimmed, atLabel: nowLabel() });
        const shouldFail = failNext.current;
        failNext.current = false;
        if (preview) {
          if (shouldFail) {
            dispatch({ type: 'fail-message', threadId, messageId });
            setNotice('Couldn’t send. Check the connection and retry.');
          } else {
            dispatch({ type: 'settle-message', threadId, messageId });
          }
          return;
        }
        void (async () => {
          try {
            if (today) await liveSendSms(today.locationId, threadId, thread.revision, trimmed);
            dispatch({ type: 'settle-message', threadId, messageId });
          } catch (error) {
            dispatch({ type: 'fail-message', threadId, messageId });
            setNotice(errorMessage(error));
          }
        })();
      },
      retryMessage: (threadId, messageId) => {
        const thread = state.threads.find((item) => item.id === threadId);
        const message = thread?.messages.find((item) => item.id === messageId);
        if (!thread || !message) return;
        dispatch({ type: 'retry-message', threadId, messageId });
        if (preview) {
          dispatch({ type: 'settle-message', threadId, messageId });
          setNotice(null);
          return;
        }
        void liveSendSms(today?.locationId ?? '', threadId, thread.revision, message.text)
          .then(() => {
            dispatch({ type: 'settle-message', threadId, messageId });
            setNotice(null);
          })
          .catch((error) => {
            dispatch({ type: 'fail-message', threadId, messageId });
            setNotice(errorMessage(error));
          });
      },
      announce: (title, body) => {
        const id = uuidv4();
        dispatch({ type: 'announce', id, title, body, atLabel: nowLabel() });
        if (preview || !auth.user || !auth.tenantId || !today) return;
        void liveAnnounce(today.locationId, auth.user.id, auth.tenantId, title, body).catch((error) => {
          setNotice(errorMessage(error));
        });
      },
      session: (sessionId) => findSession(state, sessionId),
      member: (memberId) => findMember(state, memberId),
      thread: (threadId) => state.threads.find((item) => item.id === threadId) ?? null,
      nowMs: () => (state.nowIso ? new Date(state.nowIso).getTime() : Date.now()),
    };
  }, [auth.rawAppRole, auth.tenantId, auth.user, dispatch, hydration, loading, notice, preview, run, state]);

  return <OwnerContext.Provider value={api}>{children}</OwnerContext.Provider>;
}

export function useOwner(): OwnerApi {
  const value = useContext(OwnerContext);
  if (!value) throw new Error('useOwner must be used inside OwnerWorkspace');
  return value;
}
