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

import { getCheckInInstructors } from '@/api/bookings';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/error';
import { uuidv4 } from '@/utils/uuid';

import { chargedLine, previewEnrollmentReceipt, receiptCardLabel } from './enrollReceipt';
import { confirmationRows, receiptReference, saleConfirmation, type PurchaseConfirmation } from './purchaseConfirmation';
import { attendanceFailure, cancelledMessage, type AttendanceResult, type AttendanceVerb } from './attendanceMessages';
import { findThreadForMember } from './comms';
import { readTodayCache, writeTodayCache } from './cache';
import { createEmptyOwnerState } from './empty';
import { createOwnerState } from './fixtures';
import { isUuid } from './ids';
import { resolvePosCustomer } from './posCustomer';
import { activeRoster, currentToday, findBooking, findMember, findSession, sessionKey } from './logic';
import {
  liveAnnounce,
  liveAssignCoach,
  liveBook,
  livePromoteGroup,
  liveCancelSpot,
  liveCheckIn,
  liveLeadOutcome,
  loadLiveDay,
  liveMoveBooking,
  liveNoShow,
  liveUndoNoShow,
  livePause,
  liveRetry,
  liveSaveCoachHours,
  liveSaveCredits,
  liveSendAppMessage,
  liveSendSms,
  liveStartCrmConversation,
  liveToggleChecklist,
  liveUndo,
  loadLiveOwner,
  liveUpdateBooking,
} from './live';
import { buildAppThreadForMember, resolveThreadChannel } from './snapshot';
import { cancelSmsSummary, textsForCancelledSession } from './cancelSms';
import { buildEnrollBody } from './enrollPayload';
import { rasterizeSignaturePaths } from './signaturePng';
import { GROUP_PROMOTE_MESSAGE, phoneCanBookCategory } from './groupPromote';
import { parentNames, textCheckoutOutcome } from './checkoutPeople';
import { signupEnrollPath, textCheckoutReady } from './signupEnroll';
import {
  attachMobileSignupPayment,
  chargeMobileSignupTestCard,
  createMobileSignupEnrollment,
  fetchMobileSetupIntent,
  sendMobileSignupCardLink,
  settleMobileSignupDesk,
  type SignupPaymentIntent,
} from './signupPayment';
import { finishPhonePromote, phoneGroupPromoteBody } from './promoteFallback';
import { REVIEWS_NOT_CONNECTED } from './reviewsCopy';
import { happyReviewThreadIds } from './reviewRecipients';
import { quoteCheckout, cartChargeSummary, formatSplitMethodLabel, isE2eLabel, moneyExact, planCharge, posIntentItems, validateSignup, type ChargeInput } from './money';
import type { PosPaymentIntent } from '@/screens/Owner/PosPaymentSheet';
import { liveValidatePromo, PORTAL_ENROLL_TIMEOUT_MS, portalPost, portalSend } from './moneyLive';
import { holdFreshOnLoad, publishQaBridge } from './qa';
import { leadFromThread, peopleDirectory } from './people';
import { leadCreateBody, validateLeadDraft } from './saveLead';
import { ownerReducer, type OwnerAction } from './reducer';
import type { CheckoutDraft, MemberProfile, MessageThread, OwnerSession, OwnerState, SignupForm, TodaySnapshot } from './types';
import type { CallRecap } from './callRecap';

export interface OwnerApi {
  preview: boolean;
  loading: boolean;
  hydration: 'none' | 'cache' | 'fresh';
  notice: string | null;
  state: OwnerState;
  today: TodaySnapshot | null;
  clearNotice: () => void;
  setLocation: (locationId: string) => void;
  /** Whether the selected location's members have arrived. */
  memberLoad: 'loading' | 'ready' | 'failed';
  retryMembers: () => void;
  setCoachFilter: (coachId: string | null) => void;
  toggleChecklist: (id: string) => void;
  /** Attendance rows change only once the server has saved them. */
  checkIn: (bookingId: string, instructorId?: string) => Promise<AttendanceResult>;
  undoCheckIn: (bookingId: string) => Promise<AttendanceResult>;
  undoNoShow: (bookingId: string) => Promise<AttendanceResult>;
  /** The action now saving, per booking. */
  savingBookings: Record<string, AttendanceVerb>;
  loadInstructors: (locationId: string) => Promise<{ id: string; name: string }[]>;
  /** Reloads only today’s board. Resolves false when the old list had to stay. */
  refreshToday: () => Promise<boolean>;
  promote: (waitlistId: string) => void;
  saveCredits: (memberId: string, credits: number | null) => void;
  markNoShow: (bookingId: string) => Promise<AttendanceResult>;
  markOpenNoShows: () => void;
  /** `byGym` returns the credit whatever the notice; otherwise the member cut-off applies. */
  cancelSpot: (bookingId: string, refund: boolean, byGym?: boolean) => Promise<AttendanceResult>;
  /** Resolves to true once the move is saved live. */
  moveBooking: (bookingId: string, toSessionId: string) => Promise<boolean>;
  /** Resolves to the session's new id once saved live, otherwise null. */
  /** `nextId` is the session’s id under its new coach, or null when it cannot be followed. */
  assignCoach: (sessionId: string, coachId: string) => Promise<{ nextId: string | null; result: AttendanceResult }>;
  cancelSession: (sessionId: string, refund: boolean) => Promise<AttendanceResult>;
  retryPayment: (attentionId: string, membershipId?: string) => void;
  pauseMember: (memberId: string) => void;
  /** Pass `picked` for a search result that may not be in the loaded members. */
  bookMember: (sessionId: string, memberId: string, picked?: MemberProfile) => void;
  bookSlot: (input: { memberId: string; kidId?: string; memberName?: string; sessionTypeId: string; startIso: string; endIso: string; coachId: string | null; cageNumber?: string | null }) => Promise<string | null>;
  updateBookingSlot: (input: { bookingId: string; memberName?: string; sessionTypeId: string; startIso: string; endIso: string; coachId: string | null; cageNumber?: string | null }) => Promise<void>;
  refreshLive: () => Promise<void>;
  sendMessage: (threadId: string, text: string) => void;
  retryMessage: (threadId: string, messageId: string) => void;
  startConversation: (member: MemberProfile) => Promise<{ ok: true; threadId: string } | { ok: false; error: string }>;
  announce: (title: string, body: string) => void;
  patchCheckout: (patch: Partial<CheckoutDraft>) => void;
  applyPromo: (code: string) => void;
  chargeCheckout: (input: ChargeInput) => void;
  posPayment: PosPaymentIntent | null;
  posPaymentLinkUrl: string | null;
  /** True while a sale is being sent, so it cannot be sent twice. */
  posBusy: boolean;
  startPosCardPayment: () => void;
  finishPosCardPayment: () => void;
  cancelPosCardPayment: () => void;
  failPosCardPayment: (message: string) => void;
  retryFailedCharge: (id: string) => void;
  /** Set only once a payment or purchase is confirmed. */
  purchaseConfirmation: PurchaseConfirmation | null;
  showPurchaseConfirmation: (confirmation: PurchaseConfirmation) => void;
  closePurchaseConfirmation: () => void;
  /** Counts cleared sales so screens can drop their own cart and customer. */
  clearedSales: number;
  sendFailedLink: (id: string) => void;
  addTask: (title: string) => void;
  completeTask: (id: string) => void;
  sendReviewRequests: () => void;
  replyReviews: () => void;
  saveDraft: () => void;
  resumeDraft: (id: string) => void;
  patchSignup: (patch: Partial<SignupForm>) => void;
  resetSignup: (options?: { customerMode?: 'new' | 'existing'; keepPlan?: boolean }) => void;
  submitSignup: (input: ChargeInput | { method: 'later' }) => Promise<boolean>;
  signupPayment: SignupPaymentIntent | null;
  finishSignupPayment: () => void;
  cancelSignupPayment: () => void;
  failSignupPayment: (message: string) => void;
  closeBookPrompt: () => void;
  closePaymentConfirmation: (next?: 'book') => void;
  saveCoachHours: (coachId: string, start: string, end: string) => void;
  session: (sessionId: string) => OwnerSession | null;
  member: (memberId: string) => MemberProfile | null;
  thread: (threadId: string) => MessageThread | null;
  nowMs: () => number;
  addPerson: (person: { name: string; phone: string; email: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
  refreshPeople: () => Promise<void>;
  rememberCallRecap: (recap: OwnerState['callRecaps'][number]) => void;
}

const OwnerContext = createContext<OwnerApi | null>(null);

function nowLabel(): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date());
}

function memberIdFor(name: string): string {
  return isE2eLabel(name) ? `e2e-${uuidv4()}` : `member-${uuidv4()}`;
}

function enrollBodyFromState(current: OwnerState) {
  const form = current.money.signup;
  const plan = current.money.catalog.find((item) => item.id === form.planId);
  const signatureImageData = form.signatureImageData
    || (form.signaturePaths.length > 0 ? rasterizeSignaturePaths(form.signaturePaths) : null);
  return buildEnrollBody({
    name: form.name,
    firstName: form.firstName,
    lastName: form.lastName,
    phone: form.phone,
    email: form.email,
    athlete: form.athlete,
    athleteFirstName: form.athleteFirstName,
    athleteLastName: form.athleteLastName,
    birthday: form.birthday,
    ageGroup: form.ageGroup,
    sportType: form.sportType,
    crmContactId: form.crmContactId,
    existingFamilyId: form.existingFamilyId,
    existingKidId: form.existingKidId,
    planId: plan?.planId ?? form.planId,
    waiverId: current.money.waiverId ?? '',
    locationId: current.locationId,
    signatureImageData,
  });
}

async function enrollNewMember(current: OwnerState): Promise<{ ok: true; linkSent?: boolean; message?: string; familyId?: string | null; kidId?: string | null; membershipId?: string | null } | { ok: false; error: string }> {
  const form = current.money.signup;
  const path = signupEnrollPath(form);
  if (path.path === 'blocked') return { ok: false, error: path.error };
  if (path.path === 'text') {
    const parent = { first: form.firstName.trim() || parentNames(form.name).first, last: form.lastName.trim() || parentNames(form.name).last };
    const ready = textCheckoutReady(form);
    if (!ready.ok) return ready;
    const sent = await portalSend(
      'POST',
      '/api/owner/enroll/text-link',
      {
        parent_email: form.email,
        parent_phone: form.phone,
        parent_first_name: parent.first,
        parent_last_name: parent.last,
        kid_first_name: ready.name.split(/\s+/)[0] ?? '',
        kid_age: ready.age,
        plan_id: current.money.catalog.find((item) => item.id === form.planId)?.planId ?? form.planId,
        waiver_id: current.money.waiverId ?? '',
        location_id: current.locationId,
      },
      PORTAL_ENROLL_TIMEOUT_MS,
    );
    return textCheckoutOutcome(sent);
  }
  const built = enrollBodyFromState(current);
  if (!built.ok) return built;
  const result = await portalSend('POST', '/api/owner/enroll', built.body, PORTAL_ENROLL_TIMEOUT_MS);
  if (!result.ok) return { ok: false, error: result.message };
  return {
    ok: true,
    familyId: typeof result.json?.family_id === 'string' ? result.json.family_id : null,
    kidId: typeof result.json?.kid_id === 'string' ? result.json.kid_id : null,
    membershipId: typeof result.json?.membership_id === 'string' ? result.json.membership_id : null,
  };
}

/** Who bought what, read from the desk as it was when the charge was sent. */
function saleSummary(current: OwnerState) {
  const { checkout } = current.money;
  const member = checkout.memberId === 'walk-in'
    ? null
    : current.members.find((row) => row.id === checkout.memberId) ?? null;
  return {
    customer: member?.name ?? 'Walk-in',
    items: cartChargeSummary(current.money),
    cardLabel: member?.cardLabel ?? null,
    note: membershipNote(current.money),
  };
}

const UNCONFIRMED_CARD = 'The card payment is not confirmed. Check billing history before charging again.';

function membershipNote(desk: OwnerState['money']): string {
  return quoteCheckout(desk, 0).lines.some((line) => line.item.category === 'membership')
    ? ' Recurring membership billing is not started from this phone.'
    : '';
}

export function OwnerWorkspace({ preview, children }: { preview: boolean; children: ReactNode }) {
  const auth = useAuth();
  const [state, setState] = useState<OwnerState>(() => (preview ? createOwnerState() : createEmptyOwnerState()));
  const [loading, setLoading] = useState(!preview);
  const [hydration, setHydration] = useState<'none' | 'cache' | 'fresh'>(preview ? 'none' : 'none');
  const [notice, setNotice] = useState<string | null>(null);
  const [signupPayment, setSignupPayment] = useState<SignupPaymentIntent | null>(null);
  const [posPayment, setPosPayment] = useState<PosPaymentIntent | null>(null);
  const [posPaymentLinkUrl, setPosPaymentLinkUrl] = useState<string | null>(null);
  const [posBusy, setPosBusy] = useState(false);
  const [purchaseConfirmation, setPurchaseConfirmation] = useState<PurchaseConfirmation | null>(null);
  const [clearedSales, setClearedSales] = useState(0);
  /** The sale behind the open card sheet. */
  const cardSale = useRef<ReturnType<typeof saleSummary> | null>(null);
  const finishingSignup = useRef<SignupPaymentIntent | null>(null);
  const posInFlight = useRef(false);
  const failNext = useRef(false);
  const failCharge = useRef(false);
  const releaseFresh = useRef<(() => void) | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [memberLoad, setMemberLoad] = useState<OwnerApi['memberLoad']>(preview ? 'ready' : 'loading');
  /** Moves on each location choice, so earlier answers can be told apart. */
  const locationEpoch = useRef(0);

  const dispatch = useCallback((action: OwnerAction) => {
    const next = ownerReducer(stateRef.current, action);
    stateRef.current = next;
    setState(next);
  }, []);

  /** Moves on each saved attendance change, so older loads can be told apart. */
  const attendanceVersion = useRef(0);
  const todaySeq = useRef(0);
  const savingRef = useRef(new Set<string>());
  const [savingBookings, setSavingBookings] = useState<Record<string, AttendanceVerb>>({});
  const signedInUserId = auth.user?.id ?? null;

  const refreshToday = useCallback(async (): Promise<boolean> => {
    if (preview || !signedInUserId) return true;
    const { locationId, locations } = stateRef.current;
    const location = locations.find((item) => item.id === locationId);
    if (!location || !isUuid(locationId)) return true;
    const seq = ++todaySeq.current;
    const epoch = locationEpoch.current;
    const version = attendanceVersion.current;
    const notices: string[] = [];
    try {
      const { today } = await loadLiveDay({
        locationId,
        locationName: location.name,
        timezone: location.timezone,
        notices,
        threads: async () => stateRef.current.threads,
      });
      // A newer reload or save makes this answer out of date.
      if (seq !== todaySeq.current || epoch !== locationEpoch.current || version !== attendanceVersion.current) return true;
      const failed = (label: string) => notices.some((item) => item.startsWith(`${label}:`));
      if (['Today’s schedule', 'Session details', 'Session types', 'Athletes', 'Memberships', 'Lead names'].some(failed)) return false;
      const previous = stateRef.current.todayByLocation[locationId];
      if (previous && failed('Waitlist')) {
        for (const session of today.sessions) {
          session.waitlist = previous.sessions.find((item) => item.id === session.id)?.waitlist ?? [];
        }
      }
      if (previous && failed('GM checklist')) {
        today.checklist = previous.checklist;
        today.checklistShared = previous.checklistShared;
      }
      dispatch({ type: 'hydrate-today', today });
      setHydration('fresh');
      void writeTodayCache(today);
      return true;
    } catch {
      return false;
    }
  }, [dispatch, preview, signedInUserId]);

  /** Saves one attendance change. A second tap while saving does nothing. */
  const attend = useCallback(async (
    bookingId: string,
    verb: AttendanceVerb,
    work: (target: NonNullable<ReturnType<typeof findBooking>>) => Promise<AttendanceResult>,
  ): Promise<AttendanceResult> => {
    if (savingRef.current.has(bookingId)) return { ok: false, message: null };
    const target = findBooking(stateRef.current, bookingId);
    if (!target) return { ok: false, message: 'This booking is no longer on today’s list.' };
    savingRef.current.add(bookingId);
    setSavingBookings((current) => ({ ...current, [bookingId]: verb }));
    try {
      const result = await work(target);
      if (result.ok) {
        attendanceVersion.current += 1;
        void refreshToday();
      }
      return result;
    } catch (error) {
      // Another screen may have changed this booking; show what is saved now.
      void refreshToday();
      return attendanceFailure(error, verb);
    } finally {
      savingRef.current.delete(bookingId);
      setSavingBookings((current) => {
        const next = { ...current };
        delete next[bookingId];
        return next;
      });
    }
  }, [refreshToday]);

  /**
   * Loads and applies one location. Resolves null, changing nothing, when
   * another location was chosen while this one was in flight.
   */
  const loadOwner = useCallback(async (input: Parameters<typeof loadLiveOwner>[0]) => {
    const epoch = locationEpoch.current;
    const version = attendanceVersion.current;
    try {
      const loaded = await loadLiveOwner(input);
      if (epoch !== locationEpoch.current) return null;
      const noLocations = loaded.notices.some((item) => item.startsWith('Locations:'));
      setMemberLoad(noLocations || loaded.notices.some((item) => item.startsWith('People:')) ? 'failed' : 'ready');
      // A failed location list must not swap the chosen location for a blank one.
      if (noLocations && isUuid(input.locationId) && loaded.state.locationId !== input.locationId) {
        setNotice(loaded.notices[0] ?? null);
        return null;
      }
      dispatch({ type: 'replace', state: loaded.state });
      // Attendance saved while this was loading is not in it.
      if (version !== attendanceVersion.current) void refreshToday();
      return loaded;
    } catch (error) {
      if (epoch !== locationEpoch.current) return null;
      // A failed refresh leaves an already loaded list in place.
      setMemberLoad((current) => (current === 'loading' ? 'failed' : current));
      throw error;
    }
  }, [dispatch, refreshToday]);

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
      failNextCharge: () => {
        failCharge.current = true;
      },
      purgeE2e: () => {
        dispatch({ type: 'purge-e2e' });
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

  const rawAppRoleRef = useRef(auth.rawAppRole);
  rawAppRoleRef.current = auth.rawAppRole;

  useEffect(() => {
    if (preview || !signedInUserId) return;
    let cancelled = false;
    setLoading(true);
    locationEpoch.current += 1;
    setMemberLoad('loading');
    void (async () => {
      const locationId = isUuid(stateRef.current.locationId) ? stateRef.current.locationId : '';
      const cached = locationId ? await readTodayCache(locationId) : null;
      if (!cancelled && cached && cached.locationId === locationId) {
        dispatch({ type: 'hydrate-today', today: cached });
        setHydration('cache');
        setLoading(false);
      }
      try {
        const loaded = await loadOwner({
          rawAppRole: rawAppRoleRef.current,
          userId: signedInUserId,
          locationId: isUuid(locationId) && (stateRef.current.locations.length === 0 || stateRef.current.locations.some((location) => location.id === locationId)) ? locationId : null,
        });
        if (cancelled || !loaded) return;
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
  }, [dispatch, loadOwner, preview, signedInUserId]);

  const api = useMemo<OwnerApi>(() => {
    const today = currentToday(state);
    // The booking is already saved at this point, so a failed reload must not
    // read as a failed booking (which would invite booking it twice).
    const refreshAfterBooking = async (): Promise<boolean> => {
      if (!auth.user) return false;
      try {
        await loadOwner({
          rawAppRole: auth.rawAppRole,
          userId: auth.user.id,
          locationId: stateRef.current.locationId,
        });
        return true;
      } catch {
        setNotice('Saved, but the schedule could not reload. Pull to refresh.');
        return false;
      }
    };

    const reloadLocation = (locationId: string) => {
      if (preview || !auth.user) return;
      locationEpoch.current += 1;
      setMemberLoad('loading');
      void loadOwner({
        rawAppRole: auth.rawAppRole,
        userId: auth.user.id,
        locationId: isUuid(locationId) ? locationId : null,
      }).then((loaded) => {
        if (!loaded) return;
        setHydration('fresh');
        setNotice(loaded.notices[0] ?? null);
        const next = loaded.state.todayByLocation[loaded.state.locationId];
        if (next) void writeTodayCache(next);
      }).catch((error) => setNotice(errorMessage(error)));
    };

    return {
      preview,
      loading,
      hydration,
      memberLoad,
      retryMembers: () => reloadLocation(stateRef.current.locationId),
      notice,
      state,
      today,
      clearNotice: () => setNotice(null),
      setLocation: (locationId) => {
        dispatch({ type: 'set-location', locationId });
        if (isUuid(locationId)) reloadLocation(locationId);
      },
      setCoachFilter: (coachId) => dispatch({ type: 'set-coach-filter', coachId }),
      toggleChecklist: (id) => {
        const item = today?.checklist.find((row) => row.id === id);
        dispatch({ type: 'toggle-checklist', id });
        if (!preview && item?.serverId && today) {
          void liveToggleChecklist(item.serverId, !item.done, today.locationId).catch((error) => setNotice(errorMessage(error)));
        }
      },
      checkIn: (bookingId, instructorId) => attend(bookingId, 'checkin', async ({ session, person }) => {
        const at = state.nowIso ?? new Date().toISOString();
        if (!preview && person.leadAppointmentId) {
          await liveLeadOutcome(session.locationId, person.leadAppointmentId, 'completed');
        } else {
          const coachId = instructorId ?? session.coachId;
          if (!coachId && session.bookingCategory !== 'cage') {
            return { ok: false, message: 'Choose who taught this lesson.', needsInstructor: true };
          }
          if (!preview) await liveCheckIn(bookingId, coachId);
        }
        dispatch({ type: 'check-in', bookingId, at });
        return { ok: true, message: `${person.name} is checked in.` };
      }),
      undoNoShow: (bookingId) => attend(bookingId, 'undo_noshow', async ({ person }) => {
        if (!preview) await liveUndoNoShow(bookingId);
        dispatch({ type: 'undo-no-show', bookingId });
        return { ok: true, message: `No-show undone for ${person.name}.` };
      }),
      undoCheckIn: (bookingId) => attend(bookingId, 'undo', async ({ person }) => {
        const nowMs = state.nowIso ? new Date(state.nowIso).getTime() : Date.now();
        if (!preview) await liveUndo(bookingId);
        dispatch({ type: 'undo-check-in', bookingId, nowMs, force: !preview });
        return { ok: true, message: `Check-in undone for ${person.name}.` };
      }),
      savingBookings,
      refreshToday,
      loadInstructors: async (locationId) => {
        if (preview) return today?.sessions.flatMap((session) => session.coaches.map((coach) => ({ id: coach.id, name: coach.name })))
          .filter((coach, index, all) => all.findIndex((item) => item.id === coach.id) === index) ?? [];
        const rows = await getCheckInInstructors(locationId);
        return rows.map((row) => ({ id: row.id, name: [row.first_name, row.last_name].filter(Boolean).join(' ') || 'Coach' }));
      },
      promote: (waitlistId) => {
        const session = today?.sessions.find((item) => item.waitlist.some((person) => person.id === waitlistId));
        const person = session?.waitlist.find((item) => item.id === waitlistId);
        if (!preview && session && !phoneCanBookCategory(session.bookingCategory, session.kind)) {
          setNotice(GROUP_PROMOTE_MESSAGE);
          return;
        }
        if (!preview && person && session) {
          void (async () => {
            const result = await portalSend('POST', '/api/owner/promote', phoneGroupPromoteBody(session, person));
            try {
              const outcome = await finishPhonePromote({
                category: session.bookingCategory,
                portalStatus: result.status,
                portalBooked: result.ok && result.json?.booked === true,
                bookPrivate: async () => { await liveBook({
                  kidId: person.kidId,
                  locationId: session.locationId,
                  sessionTypeId: session.sessionTypeId,
                  startIso: session.startIso,
                  endIso: session.endIso,
                  coachId: session.coachId,
                }); },
                promoteGroup: () => livePromoteGroup(person.id),
              });
              if (outcome === 'booked') {
                dispatch({ type: 'promote', waitlistId });
                return;
              }
            } catch (error) {
              setNotice(errorMessage(error));
              return;
            }
            setNotice(result.message || GROUP_PROMOTE_MESSAGE);
          })();
          return;
        }
        void run({ type: 'promote', waitlistId });
      },
      saveCredits: (memberId, credits) => {
        const member = findMember(state, memberId);
        void run(
          { type: 'save-credits', memberId, credits },
          member?.membershipId && credits != null ? () => liveSaveCredits(member.membershipId!, credits) : undefined,
        );
      },
      markNoShow: (bookingId) => attend(bookingId, 'noshow', async ({ session, person }) => {
        if (!preview) {
          if (person.leadAppointmentId) await liveLeadOutcome(session.locationId, person.leadAppointmentId, 'no_show');
          else await liveNoShow(bookingId);
        }
        dispatch({ type: 'mark-no-show', bookingId });
        return { ok: true, message: `${person.name} is marked no-show.` };
      }),
      markOpenNoShows: () => {
        const ids = today?.sessions
          .filter((session) => session.phase === 'needs-outcome')
          .flatMap((session) => session.roster.filter((person) => person.status === 'expected').map((person) => person.bookingId))
          ?? [];
        void run({ type: 'mark-open-no-shows' }, async () => {
          for (const id of ids) await liveNoShow(id);
        });
      },
      cancelSpot: (bookingId, refund, byGym = false) => attend(bookingId, 'cancel', async ({ session, person }) => {
        const kind = person.leadAppointmentId || person.personKind === 'lead' ? 'lead' : 'member';
        let creditRestored: boolean | null = kind === 'member' && refund && person.credits != null;
        if (!preview && person.leadAppointmentId) {
          await liveLeadOutcome(session.locationId, person.leadAppointmentId, 'cancelled');
          creditRestored = false;
        } else if (!preview) {
          const result = await liveCancelSpot(bookingId, byGym);
          if (result.alreadyCancelled) throw new Error('ALREADY_CANCELLED');
          creditRestored = result.creditRestored;
        }
        dispatch({ type: 'cancel-spot', bookingId, refund: creditRestored === true });
        return { ok: true, message: cancelledMessage(person.name, kind, creditRestored) };
      }),
      moveBooking: async (bookingId, toSessionId) => {
        if (preview) {
          dispatch({ type: 'move-booking', bookingId, toSessionId });
          return false;
        }
        const inTarget = findSession(state, toSessionId)?.roster.find((person) => person.status !== 'cancelled');
        if (!inTarget) {
          setNotice('That session has no booking to join. Use Book Session instead.');
          return false;
        }
        try {
          await liveMoveBooking(bookingId, inTarget.bookingId);
        } catch (error) {
          setNotice(errorMessage(error));
          return false;
        }
        await refreshAfterBooking();
        return true;
      },
      assignCoach: async (sessionId, coachId) => {
        const session = findSession(state, sessionId);
        const coach = session?.coaches.find((item) => item.id === coachId);
        if (!session || !coach) return { nextId: null, result: { ok: false, message: 'This session changed. Pull to refresh.' } };
        const saved = `${coach.name} is now assigned.`;
        if (preview) {
          dispatch({ type: 'assign-coach', sessionId, coachId });
          return { nextId: null, result: { ok: true, message: saved } };
        }
        try {
          await liveAssignCoach(activeRoster(session.roster).map((person) => person.bookingId), coachId);
        } catch (error) {
          await refreshToday();
          const raw = errorMessage(error);
          // Database codes are never shown to staff.
          const message = raw === 'This booking no longer exists.'
            ? 'This session changed somewhere else, so the coach was not changed. The list is now up to date.'
            : /[a-z]_[a-z]|[A-Z]_[A-Z]/.test(raw) ? 'The coach was not changed. Please try again.' : raw;
          return { nextId: null, result: { ok: false, message } };
        }
        attendanceVersion.current += 1;
        const nextId = sessionKey(session.startIso, session.title, coachId, session.locationId);
        const reloaded = await refreshToday();
        if (reloaded && !findSession(stateRef.current, nextId)) await refreshToday();
        if (!findSession(stateRef.current, nextId)) {
          return { nextId: null, result: { ok: true, message: `${saved} Pull to refresh to see it.` } };
        }
        return { nextId, result: { ok: true, message: saved } };
      },
      cancelSession: async (sessionId, refund) => {
        const session = findSession(state, sessionId);
        if (!session) return { ok: false, message: 'This session changed. Pull to refresh.' };
        if (preview) {
          dispatch({ type: 'cancel-session', sessionId, refund });
          return { ok: true, message: 'Session cancelled.' };
        }
        // Checked-in and no-show bookings are attendance history; only expected ones can be cancelled.
        const people = session.roster.filter((person) => person.status === 'expected' && !savingRef.current.has(person.bookingId));
        if (!people.length) return { ok: false, message: 'There is nothing left to cancel in this session.' };
        for (const person of people) savingRef.current.add(person.bookingId);
        setSavingBookings((current) => ({ ...current, ...Object.fromEntries(people.map((person) => [person.bookingId, 'cancel' as const])) }));

        const cancelled: typeof people = [];
        let members = 0;
        let returned = 0;
        let failure: string | null = null;
        try {
          for (const person of people) {
            try {
              if (person.leadAppointmentId) {
                await liveLeadOutcome(session.locationId, person.leadAppointmentId, 'cancelled');
              } else {
                // A whole session is only ever cancelled by the gym.
                const result = await liveCancelSpot(person.bookingId, true);
                // Cancelled or marked elsewhere: nothing was saved here, so no text.
                if (result.alreadyCancelled) continue;
                members += 1;
                if (result.creditRestored === true) returned += 1;
              }
              cancelled.push(person);
              attendanceVersion.current += 1;
            } catch (error) {
              failure = attendanceFailure(error, 'cancel').message;
            }
          }

          let texts = '';
          if (cancelled.length) {
            const plan = textsForCancelledSession({
              members: state.members,
              threads: state.threads,
              rosterMemberIds: cancelled.map((person) => person.memberId),
              // Only promise a credit the cancellation policy actually returned.
              text: returned === cancelled.length
                ? `${session.title} is cancelled. Your session credit is back.`
                : `${session.title} is cancelled.`,
            });
            try {
              for (const send of plan.sends) await liveSendSms(session.locationId, send.threadId, send.revision, send.text);
              texts = cancelSmsSummary(plan.sends.length + plan.untexted, plan.sends.length);
            } catch {
              texts = 'Session cancelled, but a text could not be sent. Message them from Messages.';
            }
          }
          await refreshToday();

          if (failure) {
            return { ok: false, message: cancelled.length ? `${cancelled.length} of ${people.length} bookings were cancelled. ${failure}` : failure };
          }
          if (!cancelled.length) return { ok: false, message: 'These bookings were already changed somewhere else.' };
          const credit = !members ? ''
            : returned === members ? (members === 1 ? ' The session credit was returned.' : ' Session credits were returned.')
              : returned === 0 ? ' No session credit was returned.'
                : ` ${returned} of ${members} session credits were returned.`;
          return { ok: true, message: `${texts}${credit}` };
        } finally {
          for (const person of people) savingRef.current.delete(person.bookingId);
          setSavingBookings((current) => {
            const next = { ...current };
            for (const person of people) delete next[person.bookingId];
            return next;
          });
        }
      },
      retryPayment: (attentionId, membershipId) => {
        void run({ type: 'retry-payment', attentionId }, async () => {
          if (!membershipId) {
            setNotice('This charge has no membership to retry.');
            return;
          }
          setNotice((await liveRetry(membershipId)).message);
        });
      },
      pauseMember: (memberId) => {
        const member = findMember(state, memberId);
        void run(
          { type: 'pause-member', memberId },
          member?.membershipId ? () => livePause(member.membershipId!) : undefined,
        );
      },
      bookMember: (sessionId, memberId, picked) => {
        const session = findSession(state, sessionId);
        const member = picked ?? findMember(state, memberId);
        const bookingId = `book-${uuidv4()}`;
        void run(
          { type: 'book-member', sessionId, memberId, bookingId },
          session && member ? async () => {
            try {
              await liveBook({
                kidId: member.kidId,
                locationId: session.locationId,
                sessionTypeId: session.sessionTypeId,
                startIso: session.startIso,
                endIso: session.endIso,
                coachId: session.coachId,
              });
            } finally {
              // Show what was saved: a rejected athlete must not stay on the list.
              void refreshToday();
            }
          } : undefined,
        );
      },
      bookSlot: async (input) => {
        const member = findMember(state, input.memberId);
        const kidId = member?.kidId ?? input.kidId ?? null;
        if (!kidId) throw new Error('That member is not on this location’s list.');
        if (preview) return `preview-booking-${uuidv4()}`;
        const bookingId = await liveBook({
          kidId,
          locationId: state.locationId,
          sessionTypeId: input.sessionTypeId,
          startIso: input.startIso,
          endIso: input.endIso,
          coachId: input.coachId,
          cageNumber: input.cageNumber ?? null,
        });
        await refreshAfterBooking();
        return bookingId;
      },
      updateBookingSlot: async (input) => {
        if (preview) return;
        await liveUpdateBooking({
          bookingId: input.bookingId,
          locationId: state.locationId,
          sessionTypeId: input.sessionTypeId,
          startIso: input.startIso,
          endIso: input.endIso,
          coachId: input.coachId,
          cageNumber: input.cageNumber ?? null,
        });
        await refreshAfterBooking();
      },
      refreshLive: async () => {
        if (preview || !auth.user) return;
        try {
          const loaded = await loadOwner({
            rawAppRole: auth.rawAppRole,
            userId: auth.user.id,
            locationId: isUuid(stateRef.current.locationId) ? stateRef.current.locationId : null,
          });
          if (loaded) setNotice(loaded.notices[0] ?? null);
        } catch (error) {
          setNotice(errorMessage(error));
        }
      },
      sendMessage: (threadId, text) => {
        const thread = stateRef.current.threads.find((item) => item.id === threadId);
        const messageId = uuidv4();
        const trimmed = text.trim();
        if (!trimmed || !thread) return;
        dispatch({ type: 'send-message', threadId, messageId, text: trimmed, atLabel: nowLabel() });
        const shouldFail = failNext.current;
        failNext.current = false;
        if (preview) {
          if (shouldFail) {
            const reason = 'Check the connection and retry.';
            dispatch({ type: 'fail-message', threadId, messageId, error: reason });
            setNotice(`Couldn’t send. ${reason}`);
          } else {
            dispatch({ type: 'settle-message', threadId, messageId, revision: thread.revision + 1 });
          }
          return;
        }
        const channel = resolveThreadChannel(thread);
        const activeToday = currentToday(stateRef.current);
        const locationId = activeToday?.locationId ?? stateRef.current.locationId;
        const locationName = activeToday?.locationName ?? 'Location';
        void (async () => {
          try {
            if (channel === 'app') {
              const familyId = thread.familyId;
              const kidId = thread.kidId
                ?? stateRef.current.members.find((m) => m.contactKind !== 'lead' && (m.familyId === familyId || m.id === familyId))?.kidId
                ?? null;
              if (!auth.user?.id || !auth.tenantId || !familyId || !kidId) {
                throw new Error('Missing family or athlete profile for this in-app thread.');
              }
              await liveSendAppMessage({
                userId: auth.user.id,
                tenantId: auth.tenantId,
                familyId,
                kidId,
                text: trimmed,
              });
              dispatch({ type: 'settle-message', threadId, messageId });
              return;
            }
            const latestThread = stateRef.current.threads.find((item) => item.id === threadId);
            const result = await liveSendSms(locationId, threadId, latestThread?.revision ?? thread.revision, trimmed, locationName);
            dispatch({ type: 'settle-message', threadId, messageId, revision: result.revision, serverThread: result.thread });
          } catch (error) {
            const reason = errorMessage(error);
            dispatch({ type: 'fail-message', threadId, messageId, error: reason });
            setNotice(reason);
          }
        })();
      },
      retryMessage: (threadId, messageId) => {
        const thread = stateRef.current.threads.find((item) => item.id === threadId);
        const message = thread?.messages.find((item) => item.id === messageId);
        if (!thread || !message) return;
        dispatch({ type: 'retry-message', threadId, messageId });
        if (preview) {
          dispatch({ type: 'settle-message', threadId, messageId, revision: thread.revision + 1 });
          setNotice(null);
          return;
        }
        const channel = resolveThreadChannel(thread);
        const activeToday = currentToday(stateRef.current);
        const locationId = activeToday?.locationId ?? stateRef.current.locationId;
        const locationName = activeToday?.locationName ?? 'Location';
        void (async () => {
          try {
            if (channel === 'app') {
              const familyId = thread.familyId;
              const kidId = thread.kidId
                ?? stateRef.current.members.find((m) => m.contactKind !== 'lead' && (m.familyId === familyId || m.id === familyId))?.kidId
                ?? null;
              if (!auth.user?.id || !auth.tenantId || !familyId || !kidId) {
                throw new Error('Missing family or athlete profile for this in-app thread.');
              }
              await liveSendAppMessage({
                userId: auth.user.id,
                tenantId: auth.tenantId,
                familyId,
                kidId,
                text: message.text,
              });
              dispatch({ type: 'settle-message', threadId, messageId });
              setNotice(null);
              return;
            }
            const latestThread = stateRef.current.threads.find((item) => item.id === threadId);
            const result = await liveSendSms(locationId, threadId, latestThread?.revision ?? thread.revision, message.text, locationName);
            dispatch({ type: 'settle-message', threadId, messageId, revision: result.revision, serverThread: result.thread });
            setNotice(null);
          } catch (error) {
            const reason = errorMessage(error);
            dispatch({ type: 'fail-message', threadId, messageId, error: reason });
            setNotice(reason);
          }
        })();
      },
      startConversation: async (member) => {
        const current = stateRef.current;
        const existing = findThreadForMember(current.threads, member);
        if (existing) {
          return { ok: true, threadId: existing.id };
        }
        const activeToday = currentToday(current);
        const locationId = activeToday?.locationId ?? current.locationId;
        const locationName = activeToday?.locationName ?? 'Location';

        if (preview) {
          const isLead = member.contactKind === 'lead';
          const useSms = !!member.phone?.trim();
          const thread: MessageThread = useSms
            ? {
              id: member.threadId ?? `thread-${uuidv4()}`,
              name: member.parentName || member.name,
              initials: member.initials,
              phone: member.phone ?? '',
              locationLabel: locationName,
              stage: isLead ? 'New Lead' : 'Member',
              atLabel: nowLabel(),
              lastAtMs: Date.now(),
              channel: 'SMS',
              unreplied: false,
              isNewLead: isLead,
              revision: 0,
              familyId: isLead ? null : (member.familyId ?? member.id),
              kidId: isLead ? null : member.kidId,
              messages: [],
            }
            : buildAppThreadForMember(member, locationName, nowLabel());
          dispatch({ type: 'upsert-thread', thread });
          return { ok: true, threadId: thread.id };
        }

        if (member.contactKind === 'lead') {
          if (member.threadId) {
            if (isUuid(member.threadId) && isUuid(locationId)) {
              const started = await liveStartCrmConversation({
                locationId,
                contactId: `thread:${member.threadId}`,
                locationName,
              });
              if (started.ok) {
                const thread: MessageThread = started.thread ?? {
                  id: started.threadId,
                  name: member.name,
                  initials: member.initials,
                  phone: member.phone ?? '',
                  locationLabel: locationName,
                  stage: member.packName || 'New Lead',
                  atLabel: nowLabel(),
                  lastAtMs: Date.now(),
                  channel: 'SMS',
                  unreplied: false,
                  isNewLead: true,
                  revision: 0,
                  familyId: null,
                  kidId: null,
                  messages: [],
                };
                dispatch({ type: 'upsert-thread', thread });
                return { ok: true, threadId: thread.id };
              }
            }
            const fallbackLeadThread: MessageThread = {
              id: member.threadId,
              name: member.name,
              initials: member.initials,
              phone: member.phone ?? '',
              locationLabel: locationName,
              stage: member.packName || 'New Lead',
              atLabel: nowLabel(),
              lastAtMs: Date.now(),
              channel: 'SMS',
              unreplied: false,
              isNewLead: true,
              revision: 0,
              familyId: null,
              kidId: null,
              messages: [],
            };
            dispatch({ type: 'upsert-thread', thread: fallbackLeadThread });
            return { ok: true, threadId: fallbackLeadThread.id };
          }
          if (member.phone?.trim() && isUuid(locationId)) {
            const saved = await portalSend('POST', '/api/owner/leads', leadCreateBody(locationId, {
              name: member.name,
              phone: member.phone.trim(),
              email: member.email ?? '',
            }));
            if (saved.ok && typeof saved.json?.thread_id === 'string') {
              const rev = typeof saved.json.revision === 'number' ? saved.json.revision : 0;
              const thread: MessageThread = {
                id: saved.json.thread_id,
                name: member.name,
                initials: member.initials,
                phone: member.phone.trim(),
                locationLabel: locationName,
                stage: 'New Lead',
                atLabel: nowLabel(),
                lastAtMs: Date.now(),
                channel: 'SMS',
                unreplied: false,
                isNewLead: true,
                revision: rev,
                familyId: null,
                kidId: null,
                messages: [],
              };
              dispatch({ type: 'upsert-thread', thread });
              return { ok: true, threadId: thread.id };
            }
            const err = saved.message || 'Could not start a conversation with this lead.';
            setNotice(err);
            return { ok: false, error: err };
          }
          const err = 'Add a phone number before starting a conversation with this lead.';
          setNotice(err);
          return { ok: false, error: err };
        }

        const familyId = member.familyId ?? (isUuid(member.id) ? member.id : null);
        if (familyId && isUuid(familyId) && member.phone?.trim() && isUuid(locationId)) {
          const started = await liveStartCrmConversation({
            locationId,
            contactId: `family:${familyId}`,
            locationName,
          });
          if (started.ok) {
            const thread: MessageThread = started.thread ?? {
              id: started.threadId,
              name: member.parentName || member.name,
              initials: member.initials,
              phone: member.phone.trim(),
              locationLabel: locationName,
              stage: 'Member',
              atLabel: nowLabel(),
              lastAtMs: Date.now(),
              channel: 'SMS',
              unreplied: false,
              isNewLead: false,
              revision: 0,
              familyId,
              kidId: member.kidId || null,
              messages: [],
            };
            dispatch({ type: 'upsert-thread', thread });
            return { ok: true, threadId: thread.id };
          }
        }

        // Fall back to an in-app parent-to-GM thread when the member has no CRM phone
        // or CRM is not configured for this location.
        const appThread = buildAppThreadForMember(member, locationName, nowLabel());
        dispatch({ type: 'upsert-thread', thread: appThread });
        return { ok: true, threadId: appThread.id };
      },
      patchCheckout: (patch) => dispatch({ type: 'checkout-patch', patch }),
      applyPromo: (code) => {
        const trimmed = code.trim();
        if (preview || !trimmed) {
          dispatch({ type: 'apply-promo', code: trimmed });
          return;
        }
        const item = state.money.catalog.find((row) => row.id === state.money.checkout.itemId);
        void liveValidatePromo(trimmed, cartChargeSummary(state.money) || item?.name || null).then((result) => {
          if (!result.ok) {
            dispatch({ type: 'checkout-patch', patch: { promoError: result.error } });
            return;
          }
          dispatch({ type: 'remember-promo', promo: result.promo });
        });
      },
      chargeCheckout: (input) => {
        const current = stateRef.current;
        setPosPaymentLinkUrl(null);
        if (!preview && input.method === 'card' && !current.money.checkout.splitOn) {
          dispatch({ type: 'fail-charge', message: 'Use Collect card or Send payment link to take a card payment. Nothing was charged.' });
          return;
        }
        const member = current.money.checkout.memberId === 'walk-in'
          ? null
          : current.members.find((row) => row.id === current.money.checkout.memberId) ?? null;
        const planned = planCharge(
          current.money,
          member?.points ?? 0,
          member?.cardLabel ?? null,
          input,
          current.nowIso ? new Date(current.nowIso) : new Date(),
        );
        if (!planned.ok) {
          dispatch({ type: 'fail-charge', message: planned.error });
          return;
        }
        const shouldFail = failCharge.current;
        failCharge.current = false;
        const sale = saleSummary(current);
        const confirmSale = (method: string, receipt?: string | null) => setPurchaseConfirmation(saleConfirmation({
          customer: sale.customer,
          items: sale.items,
          totalCents: planned.totalCents,
          method,
          receipt,
          note: sale.note,
        }));
        const { splitOn, splitFirst, splitSecond, splitFirstCents } = current.money.checkout;
        const splitMethod = () => `${formatSplitMethodLabel(splitFirst, sale.cardLabel)} ${moneyExact(splitFirstCents ?? 0)} + ${formatSplitMethodLabel(splitSecond, sale.cardLabel)} ${moneyExact(planned.totalCents - (splitFirstCents ?? 0))}`;
        // A split with a card link is only part paid until the family pays it.
        const partPaid = splitOn && (splitFirst === 'link' || splitSecond === 'link');
        const cardText = () => sale.cardLabel ?? 'Saved card';
        if (preview) {
          if (shouldFail) {
            dispatch({ type: 'fail-charge', message: 'The card was declined. Nothing was charged.' });
            return;
          }
          dispatch({ type: 'complete-charge', status: planned.status, receipt: planned.receipt, last4: planned.last4, totalCents: planned.totalCents });
          if (planned.status === 'paid' && !partPaid) {
            confirmSale(splitOn ? splitMethod()
              : planned.method === 'cash' ? 'Cash'
              : planned.method === 'card' ? `Card •• ${planned.last4}`
              : cardText());
          }
          return;
        }
        if (posInFlight.current) return;
        posInFlight.current = true;
        setPosBusy(true);
        void (async () => {
          const items = posIntentItems(current.money);
          const intentItems = items.length > 0
            ? items
            : [{ item_type: 'custom' as const, name: 'Sale', unit_price_cents: planned.totalCents, quantity: 1, category: 'misc' }];
          const locationUuid = isUuid(current.locationId) ? current.locationId : null;
          const posCustomer = resolvePosCustomer(member);

          // ── Split Pay (handle BEFORE single-method branches so saved-card / link legs never charge the full total) ──
          if (current.money.checkout.splitOn) {
            const quoteTotal = planned.totalCents;
            const first = current.money.checkout.splitFirstCents ?? 0;
            const legs = [
              { method: current.money.checkout.splitFirst!, amountCents: first },
              { method: current.money.checkout.splitSecond!, amountCents: quoteTotal - first },
            ];
            const savedCardLeg = legs.find((leg) => leg.method === 'saved-card') ?? null;
            const linkLeg = legs.find((leg) => leg.method === 'link') ?? null;
            const cashLeg = legs.find((leg) => leg.method === 'cash') ?? null;
            const receiptParts: string[] = [];
            let splitReceipt: string | null = null;

            if (savedCardLeg) {
              const cardResult = await portalSend('POST', '/api/owner/pos/create-intent', {
                location_id: locationUuid,
                customer_type: posCustomer.customerType,
                family_id: posCustomer.familyId,
                customer_name: posCustomer.customerName,
                customer_email: posCustomer.customerEmail,
                payment_mode: 'saved_card',
                promo_code: current.money.checkout.promoCode,
                idempotency_key: uuidv4(),
                items: intentItems,
                split_card_amount_cents: savedCardLeg.amountCents,
              });
              if (!cardResult.ok) {
                dispatch({ type: 'fail-charge', message: cardResult.message });
                return;
              }
              if (cardResult.json?.status !== 'succeeded') {
                dispatch({ type: 'fail-charge', message: UNCONFIRMED_CARD });
                return;
              }
              splitReceipt = receiptReference(cardResult.json.transaction_id, cardResult.json.payment_intent_id);
              receiptParts.push(`Charged saved card ${moneyExact(savedCardLeg.amountCents)}`);
            }

            if (linkLeg) {
              const linkResult = await portalSend('POST', '/api/owner/pos/send-link', {
                location_id: locationUuid,
                customer_type: posCustomer.customerType,
                family_id: posCustomer.familyId,
                customer_name: posCustomer.customerName,
                customer_email: input.linkEmail?.trim() || posCustomer.customerEmail,
                promo_code: current.money.checkout.promoCode,
                idempotency_key: uuidv4(),
                items: intentItems,
                amount_cents: linkLeg.amountCents,
              });
              if (!linkResult.ok) {
                dispatch({ type: 'fail-charge', message: linkResult.message });
                return;
              }
              const url = typeof linkResult.json?.payment_url === 'string' ? linkResult.json.payment_url : null;
              if (url) setPosPaymentLinkUrl(url);
              receiptParts.push(`Payment link sent for ${moneyExact(linkLeg.amountCents)}`);
            }

            if (cashLeg) {
              const cashResult = await portalSend('POST', '/api/owner/pos/record-tender', {
                locationId: current.locationId,
                familyId: posCustomer.familyId,
                description: `${cartChargeSummary(current.money)} (split cash)`,
                customerName: posCustomer.customerName,
                legs: [{ method: 'cash' as const, amountCents: cashLeg.amountCents }],
              });
              if (!cashResult.ok) {
                dispatch({ type: 'fail-charge', message: cashResult.message });
                return;
              }
              receiptParts.push(`Recorded ${moneyExact(cashLeg.amountCents)} cash on desk ledger`);
            }

            dispatch({
              type: 'complete-charge',
              status: 'paid',
              receipt: `${receiptParts.join(' · ')}.`,
              last4: planned.last4,
              totalCents: planned.totalCents,
            });
            if (!linkLeg) confirmSale(splitMethod(), splitReceipt);
            return;
          }

          if (planned.method === 'saved-card') {
            const result = await portalPost('/api/owner/pos/create-intent', {
              location_id: locationUuid,
              customer_type: posCustomer.customerType,
              family_id: posCustomer.familyId,
              customer_name: posCustomer.customerName,
              customer_email: posCustomer.customerEmail,
              payment_mode: 'saved_card',
              promo_code: current.money.checkout.promoCode,
              idempotency_key: uuidv4(),
              items: intentItems,
            });
            if (!result.ok) {
              dispatch({ type: 'fail-charge', message: result.message });
              return;
            }
            if (result.json?.status !== 'succeeded') {
              dispatch({ type: 'fail-charge', message: UNCONFIRMED_CARD });
              return;
            }
            dispatch({ type: 'complete-charge', status: 'paid', receipt: `${result.message}${membershipNote(current.money)}`, last4: planned.last4, totalCents: planned.totalCents });
            confirmSale(cardText(), receiptReference(result.json.transaction_id, result.json.payment_intent_id));
            return;
          }
          if (planned.method === 'cash') {
            const result = await portalSend('POST', '/api/owner/pos/record-tender', {
              locationId: current.locationId,
              familyId: posCustomer.familyId,
              description: cartChargeSummary(current.money),
              customerName: posCustomer.customerName,
              legs: [{ method: 'cash' as const, amountCents: planned.totalCents }],
            });
            if (!result.ok) {
              dispatch({ type: 'fail-charge', message: result.message });
              return;
            }
            dispatch({
              type: 'complete-charge',
              status: 'paid',
              receipt: `${planned.receipt} Recorded on the desk ledger. Cash is not a Stripe charge.`,
              last4: planned.last4,
              totalCents: planned.totalCents,
            });
            const recorded: unknown = result.json?.recorded;
            confirmSale('Cash (desk ledger)', receiptReference(Array.isArray(recorded) ? recorded[0] : null));
            return;
          }
          if (planned.method === 'link') {
            const result = await portalSend('POST', '/api/owner/pos/send-link', {
              location_id: locationUuid,
              customer_type: posCustomer.customerType,
              family_id: posCustomer.familyId,
              customer_name: posCustomer.customerName,
              customer_email: input.linkEmail?.trim() || posCustomer.customerEmail,
              promo_code: current.money.checkout.promoCode,
              idempotency_key: uuidv4(),
              items: intentItems,
            });
            if (!result.ok) {
              dispatch({ type: 'fail-charge', message: result.message });
              return;
            }
            const url = typeof result.json?.payment_url === 'string' ? result.json.payment_url : null;
            setPosPaymentLinkUrl(url);
            const serverMessage = typeof result.json?.message === 'string' && result.json.message.trim()
              ? result.json.message.trim()
              : `Payment link sent for ${moneyExact(planned.totalCents)}. Nothing was charged yet.`;
            dispatch({ type: 'complete-charge', status: 'link-sent', receipt: serverMessage, last4: null, totalCents: planned.totalCents });
            return;
          }
          dispatch({ type: 'complete-charge', status: planned.status, receipt: planned.receipt, last4: planned.last4, totalCents: planned.totalCents });
        })().finally(() => {
          posInFlight.current = false;
          setPosBusy(false);
        });
      },
      posPayment,
      posPaymentLinkUrl,
      posBusy,
      purchaseConfirmation,
      showPurchaseConfirmation: setPurchaseConfirmation,
      clearedSales,
      closePurchaseConfirmation: () => {
        const kind = purchaseConfirmation?.kind;
        setPurchaseConfirmation(null);
        if (kind !== 'sale') return;
        // Nothing left to charge again: no customer, method, promo or split.
        const { itemId } = stateRef.current.money.checkout;
        dispatch({
          type: 'checkout-patch',
          patch: {
            memberId: '', method: null, cart: itemId ? [{ id: itemId, qty: 1 }] : [], promoCode: null, promoError: null,
            redeemRewards: false, splitOn: false, splitFirst: null, splitSecond: null, splitFirstCents: null,
            status: 'editing', receipt: null, error: null,
          },
        });
        setPosPaymentLinkUrl(null);
        setClearedSales((count) => count + 1);
      },
      startPosCardPayment: () => {
        const current = stateRef.current;
        if (preview || posInFlight.current) return;
        const member = current.money.checkout.memberId === 'walk-in'
          ? null
          : current.members.find((row) => row.id === current.money.checkout.memberId) ?? null;
        const posCustomer = resolvePosCustomer(member);
        const items = posIntentItems(current.money);
        if (items.length === 0) {
          dispatch({ type: 'fail-charge', message: 'Choose what they are buying before taking a card.' });
          return;
        }
        dispatch({ type: 'checkout-patch', patch: { error: null } });
        cardSale.current = saleSummary(current);
        posInFlight.current = true;
        setPosBusy(true);
        void (async () => {
          const result = await portalSend('POST', '/api/owner/pos/create-intent', {
            location_id: isUuid(current.locationId) ? current.locationId : null,
            customer_type: posCustomer.customerType,
            family_id: posCustomer.familyId,
            customer_name: posCustomer.customerName,
            customer_email: posCustomer.customerEmail,
            payment_mode: 'new_card',
            promo_code: current.money.checkout.promoCode,
            idempotency_key: uuidv4(),
            items,
          });
          if (!result.ok) {
            dispatch({ type: 'fail-charge', message: result.message });
            return;
          }
          const clientSecret = typeof result.json?.client_secret === 'string' ? result.json.client_secret : '';
          const orderId = typeof result.json?.order_id === 'string' ? result.json.order_id : '';
          const paymentIntentId = typeof result.json?.payment_intent_id === 'string' ? result.json.payment_intent_id : '';
          const totalCents = typeof result.json?.total_cents === 'number' ? result.json.total_cents : 0;
          if (!clientSecret || !orderId || !paymentIntentId) {
            dispatch({ type: 'fail-charge', message: 'Secure card entry could not start. Nothing was charged.' });
            return;
          }
          setPosPayment({
            client_secret: clientSecret,
            order_id: orderId,
            payment_intent_id: paymentIntentId,
            total_cents: totalCents,
          });
        })().finally(() => {
          posInFlight.current = false;
          setPosBusy(false);
        });
      },
      finishPosCardPayment: () => {
        const active = posPayment;
        setPosPayment(null);
        if (!active) return;
        posInFlight.current = true;
        setPosBusy(true);
        void (async () => {
          const confirmed = await portalSend('POST', '/api/owner/pos/confirm', {
            order_id: active.order_id,
            payment_intent_id: active.payment_intent_id,
          });
          if (!confirmed.ok) {
            dispatch({ type: 'fail-charge', message: confirmed.message });
            return;
          }
          if (confirmed.json?.status !== 'succeeded') {
            dispatch({ type: 'fail-charge', message: UNCONFIRMED_CARD });
            return;
          }
          const sale = cardSale.current ?? saleSummary(stateRef.current);
          const last4 = typeof confirmed.json?.card_last4 === 'string' ? confirmed.json.card_last4 : null;
          dispatch({
            type: 'complete-charge',
            status: 'paid',
            receipt: `Card charged ${moneyExact(active.total_cents)}.${last4 ? ` •• ${last4}.` : ''}${membershipNote(stateRef.current.money)}`,
            last4,
            totalCents: active.total_cents,
          });
          setPurchaseConfirmation(saleConfirmation({
            customer: sale.customer,
            items: sale.items,
            totalCents: active.total_cents,
            method: last4 ? `Card •• ${last4}` : 'Card',
            receipt: receiptReference(confirmed.json.transaction_id, active.payment_intent_id),
            note: sale.note,
          }));
        })().finally(() => {
          posInFlight.current = false;
          setPosBusy(false);
        });
      },
      cancelPosCardPayment: () => {
        setPosPayment(null);
        dispatch({ type: 'checkout-patch', patch: { error: 'Card entry was canceled. Nothing was charged.' } });
      },
      failPosCardPayment: (message: string) => {
        setPosPayment(null);
        dispatch({ type: 'fail-charge', message });
      },
      retryFailedCharge: (id) => {
        const charge = state.money.books.flatMap((book) => book.failed).find((row) => row.id === id);
        const shouldFail = failCharge.current;
        failCharge.current = false;
        const confirmRetry = (amountCents: number | null, receipt: string | null) => setPurchaseConfirmation({
          kind: 'retry',
          title: 'Payment successful',
          details: confirmationRows([
            ['customer', 'Member', charge?.name],
            ['amount', 'Amount', amountCents == null ? null : moneyExact(amountCents)],
            ['method', 'Paid with', 'Card on file'],
            ['receipt', 'Receipt', receipt],
          ]),
        });
        if (preview) {
          dispatch(shouldFail
            ? { type: 'retry-failed', id, outcome: 'failed', error: 'The card was declined. Nothing was charged.' }
            : { type: 'retry-failed', id, outcome: 'retried', error: null });
          if (!shouldFail && charge) confirmRetry(charge.amountCents, null);
          return;
        }
        void (async () => {
          if (!charge?.membershipId) {
            dispatch({ type: 'retry-failed', id, outcome: 'failed', error: 'This charge has no membership to retry. Nothing was charged.' });
            return;
          }
          const retried = await liveRetry(charge.membershipId);
          dispatch(retried.message === 'Card retry sent.'
            ? { type: 'retry-failed', id, outcome: 'retried', error: null }
            : { type: 'retry-failed', id, outcome: 'failed', error: retried.message });
          if (retried.paid) confirmRetry(retried.amountCents, retried.invoiceId);
        })();
      },
      sendFailedLink: (id) => {
        const charge = state.money.books.flatMap((book) => book.failed).find((row) => row.id === id);
        if (preview) {
          dispatch({ type: 'send-failed-link', id });
          setNotice(charge ? `Card link ready for ${charge.name}. Nothing was charged.` : 'Card link ready. Nothing was charged.');
          return;
        }
        void (async () => {
          if (!charge?.membershipId) {
            setNotice('There is no membership to send a card link for. Nothing was charged.');
            return;
          }
          const result = await portalPost('/api/owner/enroll/resend-link', { membership_id: charge.membershipId });
          if (!result.ok) {
            setNotice(result.message);
            return;
          }
          dispatch({ type: 'send-failed-link', id });
          setNotice(`Card link sent to ${charge.name}. Nothing was charged yet.`);
        })();
      },
      addTask: (title) => {
        const trimmed = title.trim();
        if (!trimmed) return;
        dispatch({
          type: 'add-task',
          task: {
            id: isE2eLabel(trimmed) ? `e2e-task-${uuidv4()}` : `task-${uuidv4()}`,
            title: trimmed,
            detail: 'Added just now',
            action: 'text',
            done: false,
          },
        });
      },
      completeTask: (id) => dispatch({ type: 'complete-task', id }),
      sendReviewRequests: () => {
        if (preview) {
          dispatch({ type: 'send-review-requests' });
          setNotice('Review requests ready for 3 happy sessions.');
          return;
        }
        const today = currentToday(state);
        const threadIds = happyReviewThreadIds({
          roster: today?.sessions.flatMap((session) => session.roster) ?? [],
          members: state.members,
          threads: state.threads,
        });
        void portalSend('POST', '/api/owner/reviews', {
          locationId: state.locationId,
          action: 'send',
          confirm: true,
          threadIds,
        }).then((result) => {
          if (result.json?.sent === true) {
            dispatch({ type: 'send-review-requests' });
            setNotice(typeof result.json.message === 'string' ? result.json.message : result.message);
            return;
          }
          setNotice(result.status === 0 ? REVIEWS_NOT_CONNECTED : result.message);
        });
      },
      replyReviews: () => {
        if (preview) {
          dispatch({ type: 'reply-reviews' });
          setNotice('Replies saved on this phone.');
          return;
        }
        void portalSend('POST', '/api/owner/reviews', { locationId: state.locationId, action: 'reply' }).then((result) => {
          setNotice(result.status === 0 ? REVIEWS_NOT_CONNECTED : result.message);
        });
      },
      saveDraft: () => dispatch({ type: 'save-draft' }),
      resumeDraft: (id) => dispatch({ type: 'resume-draft', id }),
      patchSignup: (patch) => dispatch({ type: 'signup-patch', patch }),
      resetSignup: (options) => {
        setSignupPayment(null);
        dispatch({
          type: 'signup-reset',
          customerMode: options?.customerMode,
          keepPlan: options?.keepPlan,
        });
      },
      submitSignup: async (input) => {
        const current = stateRef.current;
        const valid = validateSignup(current.money.signup);
        if (!valid.ok) {
          dispatch({ type: 'signup-patch', patch: { status: 'failed', error: valid.error } });
          return false;
        }
        const refreshLiveAfterEnroll = () => {
          if (preview || !auth.user) return;
          void loadOwner({
            rawAppRole: auth.rawAppRole,
            userId: auth.user.id,
            locationId: isUuid(stateRef.current.locationId) ? stateRef.current.locationId : null,
          }).catch((error) => setNotice(errorMessage(error)));
        };
        const ensureMobileEnrollment = async (): Promise<
          { ok: true; membershipId: string; familyId: string; kidId: string | null } | { ok: false; error: string }
        > => {
          const latest = stateRef.current;
          const signup = latest.money.signup;
          if (signup.enrollmentMembershipId && signup.enrollmentFamilyId) {
            return {
              ok: true,
              membershipId: signup.enrollmentMembershipId,
              familyId: signup.enrollmentFamilyId,
              kidId: signup.enrollmentKidId ?? null,
            };
          }
          const built = enrollBodyFromState(latest);
          if (!built.ok) return built;
          const requestId = signup.enrollmentRequestId || uuidv4();
          if (!signup.enrollmentRequestId) {
            dispatch({ type: 'signup-patch', patch: { enrollmentRequestId: requestId, error: null } });
          }
          const created = await createMobileSignupEnrollment(built.body, requestId);
          if (!created.ok) return created;
          dispatch({
            type: 'signup-patch',
            patch: {
              enrollmentRequestId: requestId,
              enrollmentMembershipId: created.membershipId,
              enrollmentFamilyId: created.familyId,
              enrollmentKidId: created.kidId,
              error: null,
            },
          });
          return created;
        };
        const desk = {
          ...current.money,
          checkout: {
            ...current.money.checkout,
            memberId: 'walk-in' as const,
            itemId: current.money.signup.planId,
            cart: current.money.signup.planId ? [{ id: current.money.signup.planId, qty: 1 }] : [],
            category: 'membership' as const,
            method: input.method === 'later' ? null : input.method,
            promoCode: null,
            redeemRewards: false,
            splitOn: input.method === 'later' ? false : current.money.checkout.splitOn,
          },
        };
        if (input.method === 'later') {
          let createdIds: { familyId?: string | null; kidId?: string | null; membershipId?: string | null } = {};
          if (!preview) {
            const enrolled = await enrollNewMember(current);
            if (!enrolled.ok) {
              dispatch({ type: 'signup-patch', patch: { status: 'failed', error: enrolled.error } });
              return false;
            }
            if (enrolled.linkSent) {
              dispatch({ type: 'signup-patch', patch: { status: 'link-sent', error: null, signed: false } });
              setNotice(enrolled.message ?? '');
              return true;
            }
            createdIds = enrolled;
          }
          dispatch({
            type: 'complete-charge',
            status: 'later',
            receipt: 'Charge later. Nothing was taken today.',
            last4: null,
            totalCents: 0,
          });
          dispatch({
            type: 'create-member',
            memberId: createdIds.kidId || createdIds.familyId || memberIdFor(current.money.signup.name),
            familyId: createdIds.familyId ?? null,
            kidId: createdIds.kidId ?? null,
            membershipId: createdIds.membershipId ?? null,
            confirmed: { amountCents: null, paymentMethod: 'Charge later' },
          });
          refreshLiveAfterEnroll();
          return true;
        }
        if (input.method === 'card') {
          const path = signupEnrollPath(current.money.signup);
          if (path.path === 'blocked') {
            dispatch({ type: 'signup-patch', patch: { status: 'failed', error: path.error } });
            return false;
          }
          if (path.path === 'text') {
            dispatch({
              type: 'signup-patch',
              patch: { status: 'failed', error: 'Have them sign on this phone to take a card here, or tap Text payment + waiver link.' },
            });
            return false;
          }
          const planned = planCharge(desk, 0, null, input, current.nowIso ? new Date(current.nowIso) : new Date());
          if (!planned.ok) {
            dispatch({ type: 'signup-patch', patch: { status: 'failed', error: planned.error } });
            return false;
          }
          if (preview) {
            const plan = current.money.catalog.find((item) => item.id === current.money.signup.planId);
            // Enrollment charges the plan price; the POS quote's tax is not collected.
            const receipt = previewEnrollmentReceipt({
              planName: plan?.name ?? 'Membership',
              amountCents: plan?.priceCents ?? planned.totalCents,
              cardLast4: planned.last4,
              paidAt: current.nowIso ?? new Date().toISOString(),
            });
            dispatch({
              type: 'complete-charge',
              status: 'paid',
              receipt: chargedLine(receipt),
              last4: receipt.card_last4,
              totalCents: receipt.amount_cents,
            });
            dispatch({ type: 'create-member', memberId: memberIdFor(current.money.signup.name), receipt });
            return true;
          }
          const created = await ensureMobileEnrollment();
          if (!created.ok) {
            dispatch({ type: 'signup-patch', patch: { status: 'failed', error: created.error } });
            return false;
          }
          if (input.pan) {
            const charged = await chargeMobileSignupTestCard({
              membershipId: created.membershipId,
              familyId: created.familyId,
              pan: input.pan,
              exp: input.exp ?? '',
              cvc: input.cvc ?? '',
            });
            if (!charged.ok) {
              dispatch({ type: 'signup-patch', patch: { status: 'failed', error: charged.error } });
              return false;
            }
            dispatch({
              type: 'complete-charge',
              status: 'paid',
              receipt: charged.receipt ? chargedLine(charged.receipt) : planned.receipt,
              last4: charged.receipt?.card_last4 ?? planned.last4,
              totalCents: charged.receipt?.amount_cents ?? planned.totalCents,
            });
            dispatch({
              type: 'create-member',
              memberId: created.kidId || created.familyId,
              familyId: created.familyId,
              kidId: created.kidId,
              membershipId: created.membershipId,
              receipt: charged.receipt,
              confirmed: {
                amountCents: planned.totalCents,
                paymentMethod: planned.last4 ? `Card •• ${planned.last4}` : 'Card',
              },
            });
            refreshLiveAfterEnroll();
            return true;
          }
          const intent = await fetchMobileSetupIntent(created.membershipId, created.familyId, created.kidId);
          if (!intent.ok) {
            dispatch({ type: 'signup-patch', patch: { status: 'failed', error: intent.error } });
            return false;
          }
          setSignupPayment(intent.intent);
          return true;
        }
        const planned = planCharge(desk, 0, null, input, current.nowIso ? new Date(current.nowIso) : new Date());
        if (!planned.ok) {
          dispatch({ type: 'fail-charge', message: planned.error });
          dispatch({ type: 'signup-patch', patch: { status: 'failed', error: planned.error } });
          return false;
        }
        const shouldFail = failCharge.current;
        failCharge.current = false;
        if (shouldFail && preview) {
          const message = 'The card was declined. Nothing was charged.';
          dispatch({ type: 'fail-charge', message });
          dispatch({ type: 'signup-patch', patch: { status: 'failed', error: message } });
          return false;
        }
        let liveCreated: { membershipId: string; familyId: string; kidId: string | null } | null = null;
        if (!preview) {
          const path = signupEnrollPath(current.money.signup);
          if (path.path === 'text') {
            const enrolled = await enrollNewMember(current);
            if (!enrolled.ok) {
              dispatch({ type: 'fail-charge', message: enrolled.error });
              dispatch({ type: 'signup-patch', patch: { status: 'failed', error: enrolled.error } });
              return false;
            }
            dispatch({ type: 'signup-patch', patch: { status: 'link-sent', error: null, signed: false } });
            setNotice(enrolled.message ?? '');
            return true;
          }
          if (path.path === 'blocked') {
            dispatch({ type: 'signup-patch', patch: { status: 'failed', error: path.error } });
            return false;
          }
          const created = await ensureMobileEnrollment();
          if (!created.ok) {
            dispatch({ type: 'signup-patch', patch: { status: 'failed', error: created.error } });
            return false;
          }
          liveCreated = created;
          if (desk.checkout.splitOn) {
            const amount = planned.totalCents;
            const first = current.money.checkout.splitFirstCents ?? 0;
            const recorded = await portalSend(
              'POST',
              '/api/owner/pos/record-tender',
              {
                locationId: current.locationId,
                familyId: created.familyId,
                description: current.money.signup.name || 'New member',
                customerName: current.money.signup.name,
                legs: [
                  { method: 'cash', amountCents: first },
                  { method: 'card', amountCents: Math.max(0, amount - first) },
                ],
              },
              PORTAL_ENROLL_TIMEOUT_MS,
            );
            if (!recorded.ok) {
              dispatch({ type: 'signup-patch', patch: { status: 'failed', error: recorded.message } });
              return false;
            }
          } else if (input.method === 'cash') {
            const settled = await settleMobileSignupDesk({
              membershipId: created.membershipId,
              familyId: created.familyId,
              method: 'cash',
              amountCents: planned.totalCents,
            });
            if (!settled.ok) {
              dispatch({ type: 'signup-patch', patch: { status: 'failed', error: settled.error } });
              return false;
            }
          } else if (input.method === 'link') {
            const sent = await sendMobileSignupCardLink(created.membershipId);
            if (!sent.ok) {
              dispatch({ type: 'signup-patch', patch: { status: 'failed', error: sent.error } });
              return false;
            }
            const receipt = sent.message || 'Card link sent. Membership stays pending until they pay. Nothing was charged yet.';
            dispatch({ type: 'signup-patch', patch: { status: 'created', error: null } });
            dispatch({
              type: 'complete-charge',
              status: 'link-sent',
              receipt,
              last4: null,
              totalCents: planned.totalCents,
            });
            setNotice(receipt);
            dispatch({
              type: 'create-member',
              memberId: created.kidId || created.familyId,
              familyId: created.familyId,
              kidId: created.kidId,
              membershipId: created.membershipId,
            });
            refreshLiveAfterEnroll();
            return true;
          }
        }
        dispatch({ type: 'complete-charge', status: planned.status, receipt: planned.receipt, last4: planned.last4, totalCents: planned.totalCents });
        dispatch({
          type: 'create-member',
          memberId: liveCreated ? (liveCreated.kidId || liveCreated.familyId) : memberIdFor(current.money.signup.name),
          familyId: liveCreated?.familyId ?? null,
          kidId: liveCreated?.kidId ?? null,
          membershipId: liveCreated?.membershipId ?? null,
          // Only cash is money in hand here; a split still has a part to collect.
          confirmed: input.method === 'cash' && !desk.checkout.splitOn
            ? { amountCents: planned.totalCents, paymentMethod: 'Cash (desk ledger)' }
            : null,
        });
        refreshLiveAfterEnroll();
        return true;
      },
      signupPayment,
      finishSignupPayment: () => {
        const intent = signupPayment;
        const current = stateRef.current;
        // The card sheet can report success again on a re-render; confirm once.
        if (!intent || finishingSignup.current === intent) return;
        finishingSignup.current = intent;
        void (async () => {
          const attached = await attachMobileSignupPayment(intent);
          setSignupPayment(null);
          if (!attached.ok) {
            dispatch({ type: 'signup-patch', patch: { status: 'failed', error: attached.error } });
            return;
          }
          dispatch({
            type: 'complete-charge',
            status: 'paid',
            receipt: 'Card saved. Membership is active.',
            last4: attached.receipt?.card_last4 ?? null,
            totalCents: attached.receipt?.amount_cents
              ?? current.money.catalog.find((item) => item.id === current.money.signup.planId)?.priceCents
              ?? 0,
          });
          dispatch({
            type: 'create-member',
            memberId: intent.kid_id || intent.family_id,
            familyId: intent.family_id,
            kidId: intent.kid_id ?? null,
            membershipId: intent.membership_id,
            receipt: attached.receipt,
            confirmed: {
              amountCents: current.money.catalog.find((item) => item.id === current.money.signup.planId)?.priceCents ?? null,
              paymentMethod: (attached.receipt && receiptCardLabel(attached.receipt)) || 'Card',
            },
          });
          if (!preview && auth.user) {
            void loadOwner({
              rawAppRole: auth.rawAppRole,
              userId: auth.user.id,
              locationId: isUuid(stateRef.current.locationId) ? stateRef.current.locationId : null,
            }).catch((error) => setNotice(errorMessage(error)));
          }
        })();
      },
      cancelSignupPayment: () => {
        setSignupPayment(null);
        dispatch({ type: 'signup-patch', patch: { status: 'failed', error: 'Card entry was cancelled. Nothing was charged.' } });
      },
      failSignupPayment: (message: string) => {
        setSignupPayment(null);
        dispatch({ type: 'signup-patch', patch: { status: 'failed', error: message } });
      },
      closeBookPrompt: () => dispatch({ type: 'close-book-prompt' }),
      closePaymentConfirmation: (next?: 'book') => dispatch({ type: 'close-payment-confirmation', next }),
      saveCoachHours: (coachId: string, start: string, end: string) => {
        const locationId = state.locationId;
        if (preview) {
          setNotice('Weekly hours were not written. This preview has no front desk connection.');
          return;
        }
        const day = new Date().getDay();
        void liveSaveCoachHours({
          coachId,
          locationId,
          windows: [{ day_of_week: day, start_time: start, end_time: end }],
        }).then(() => setNotice('Weekly hours saved.')).catch((error) => setNotice(errorMessage(error)));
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
      member: (memberId) => peopleDirectory(state).find((person) => person.id === memberId || person.kidId === memberId) ?? findMember(state, memberId),
      thread: (threadId) => state.threads.find((item) => item.id === threadId) ?? null,
      nowMs: () => (state.nowIso ? new Date(state.nowIso).getTime() : Date.now()),
      addPerson: async ({ name, phone, email }) => {
        const valid = validateLeadDraft({ name, phone, email });
        if (!valid.ok) return valid;
        if (preview) {
          const threadId = `lead-${uuidv4()}`;
          const thread: MessageThread = {
            id: threadId,
            name: valid.name,
            initials: valid.name.split(' ').map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase(),
            phone: valid.phone,
            locationLabel: today?.locationName ?? 'Location',
            stage: 'New Lead',
            atLabel: nowLabel(),
            lastAtMs: Date.now(),
            channel: 'SMS',
            unreplied: false,
            isNewLead: true,
            revision: 0,
            familyId: null,
            kidId: null,
            messages: [],
          };
          dispatch({ type: 'replace', state: { ...stateRef.current, threads: [thread, ...stateRef.current.threads], members: [leadFromThread(thread, stateRef.current.locationId), ...stateRef.current.members] } });
          setNotice(`${valid.name} was saved as a lead.`);
          return { ok: true };
        }
        const saved = await portalSend('POST', '/api/owner/leads', leadCreateBody(stateRef.current.locationId, valid));
        if (!saved.ok) return { ok: false, error: saved.message };
        const threadId = typeof saved.json?.thread_id === 'string' ? saved.json.thread_id : uuidv4();
        const revision = typeof saved.json?.revision === 'number' && Number.isFinite(saved.json.revision)
          ? saved.json.revision
          : 0;
        const thread: MessageThread = {
          id: threadId,
          name: valid.name,
          initials: valid.name.split(' ').map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase(),
          phone: valid.phone,
          locationLabel: today?.locationName ?? 'Location',
          stage: 'New Lead',
          atLabel: nowLabel(),
          lastAtMs: Date.now(),
          channel: 'SMS',
          unreplied: false,
          isNewLead: true,
          revision,
          familyId: null,
          kidId: null,
          messages: [],
        };
        const dedupedThreads = [thread, ...stateRef.current.threads.filter((item) => item.id !== threadId)];
        const leadProfile = leadFromThread(thread, stateRef.current.locationId);
        const dedupedMembers = [leadProfile, ...stateRef.current.members.filter((item) => item.id !== leadProfile.id)];
        dispatch({ type: 'replace', state: { ...stateRef.current, threads: dedupedThreads, members: dedupedMembers } });
        setNotice(`${valid.name} was saved to the CRM.`);
        return { ok: true };
      },
      rememberCallRecap: (recap: CallRecap) => {
        const current = stateRef.current;
        const existing = current.callRecaps ?? [];
        dispatch({ type: 'replace', state: { ...current, callRecaps: [recap, ...existing.filter((item) => item.callId !== recap.callId)] } });
      },
      refreshPeople: async () => {
        if (preview || !auth.user) return;
        const loaded = await loadOwner({
          rawAppRole: auth.rawAppRole,
          userId: auth.user.id,
          locationId: stateRef.current.locationId,
        });
        if (!loaded) return;
        setNotice(loaded.notices.find((item) => item.startsWith('People:')) ?? loaded.notices[0] ?? null);
      },
    };
  }, [auth.rawAppRole, auth.tenantId, auth.user, dispatch, hydration, loading, notice, posBusy, posPayment, posPaymentLinkUrl, loadOwner, memberLoad, preview, run, signupPayment, state, purchaseConfirmation, clearedSales, attend, refreshToday, savingBookings]);

  return <OwnerContext.Provider value={api}>{children}</OwnerContext.Provider>;
}

export function useOwner(): OwnerApi {
  const value = useContext(OwnerContext);
  if (!value) throw new Error('useOwner must be used inside OwnerWorkspace');
  return value;
}
