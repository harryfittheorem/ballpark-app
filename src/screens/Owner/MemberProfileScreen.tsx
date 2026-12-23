import { useNavigation, useRoute } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SkeletonCards } from '@/components/ui/Skeleton';
import type { OwnerPeopleStackParamList, OwnerTabParamList } from '@/navigation/types';
import { summarizePerson } from '@/owner/askAssistant';
import { findThreadForMember } from '@/owner/comms';
import { receiptDate } from '@/owner/enrollReceipt';
import { moneyExact } from '@/owner/money';
import { confirmationRows, receiptReference } from '@/owner/purchaseConfirmation';
import {
  liveActivateMembership,
  liveCancelMembership,
  liveFetchMemberProfile,
  liveFetchMembershipPlans,
  liveLogReEval,
  liveMemberAction,
  livePauseMembership,
  liveReinstateMembership,
  liveRenewMembership,
  liveResumeMembership,
  liveRetryMembershipPayment,
  liveUpdateMembership,
} from '@/owner/live';
import {
  detailFromPreviewMember,
  extractIsoDate,
  formatIsoDateShort,
  getEngagementBand,
  resolveLifecycleBadges,
  resolveMemberStatusBadge,
  type StatusTone,
} from '@/owner/memberDetail';
import { previewActivityTimeline, previewSummary, timelineFromProfile } from '@/owner/profileTimeline';
import { sellNavigation } from '@/owner/sellPath';
import type { MemberDetailData, MemberRecord, MembershipPlanOption, TimelineEvent } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { fontFamilies } from '@/theme';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { uuidv4 } from '@/utils/uuid';

import { BookSessionSheet } from './BookSessionSheet';
import { CallSheet } from './CallSheet';
import {
  CancelMembershipSheet,
  ConfirmLifecycleSheet,
  EditMembershipSheet,
  PauseMembershipSheet,
  RenewMembershipSheet,
} from './MemberLifecycleSheets';
import { MemberActivityTimeline, MemberEvPerformance } from './MemberActivity';
import { DeclinedPaymentBanner, MemberPaymentHistory } from './MemberPaymentHistory';
import { MemberReEvalSection } from './MemberReEvalSection';
import { MembershipPanels, PlayerPanels, openCompleteEnrollment, type RunMemberAction } from './MemberWebPanels';
import { Avatar, BackHeader, Notice, OwnerPage, Pill, useOwnerFrame } from './chrome';

type ActiveSheet =
  | null
  | 'edit'
  | 'pause'
  | 'resume'
  | 'renew'
  | 'cancel'
  | 'reinstate'
  | 'activate'
  | 'retry';

export default function MemberProfileScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerPeopleStackParamList, 'MemberProfile'>>();
  const tabs = navigation.getParent<BottomTabNavigationProp<OwnerTabParamList>>();
  const route = useRoute<RouteProp<OwnerPeopleStackParamList, 'MemberProfile'>>();
  const member = owner.member(route.params.memberId);
  const thread = member
    ? (findThreadForMember(owner.state.threads, member)
      ?? owner.state.threads.find((item) => item.id === member.threadId || item.kidId === member.kidId || item.familyId === member.familyId)
      ?? null)
    : null;
  const [draft, setDraft] = useState<number | null>(member?.credits ?? null);
  const [bookOpen, setBookOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [openingText, setOpeningText] = useState(false);
  const [link, setLink] = useState('');
  const [remoteTimeline, setRemoteTimeline] = useState<TimelineEvent[] | null>(null);
  const [detail, setDetail] = useState<MemberDetailData | null>(null);
  const [plans, setPlans] = useState<MembershipPlanOption[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [record, setRecord] = useState<MemberRecord | null>(null);
  const [view, setView] = useState<{ membershipId: string | null; paymentsPage: number; sessionsPage: number }>(
    { membershipId: null, paymentsPage: 1, sessionsPage: 1 },
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const lead = member?.contactKind === 'lead';
  const loadSequence = useRef(0);

  const loadDetail = useCallback(async () => {
    if (!member) return;
    if (owner.preview) {
      setRemoteTimeline(null);
      setDetail(lead ? null : detailFromPreviewMember(member));
      return;
    }
    const request = ++loadSequence.current;
    const result = await liveFetchMemberProfile(owner.state.locationId, member.id, view);
    // A slower, older response must not overwrite the person or package now on screen.
    if (request !== loadSequence.current) return;
    if (!result.ok) {
      setLoadError(result.error);
      return;
    }
    setLoadError(null);
    if (result.timeline) setRemoteTimeline(result.timeline);
    setDetail(result.detail);
    setRecord(result.record);
    setDraft(result.detail?.sessionsRemaining ?? null);
  }, [lead, member, owner.preview, owner.state.locationId, view]);

  useEffect(() => {
    if (!member) return;
    setSummary(owner.preview ? previewSummary(member) : null);
    setDraft(member.credits ?? null);
    setLocalNotice(null);
    setDetail(null);
    setRemoteTimeline(null);
    setPlans([]);
    setActiveSheet(null);
    setRecord(null);
    setLoadError(null);
    setView({ membershipId: null, paymentsPage: 1, sessionsPage: 1 });
    if (!owner.preview && !lead) {
      void liveFetchMembershipPlans().then(setPlans);
    }
    if (!owner.preview) {
      void summarizePerson({
        name: member.name,
        kidId: lead ? null : member.kidId,
        preview: false,
        state: owner.state,
        fallback: previewSummary(member),
      }).then((text) => setSummary(text));
    }
    // Reload when the person or location changes. owner.state is read for the summary fallback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member?.id, owner.preview, owner.state.locationId]);

  // Loads on open and whenever the selected package or a history page changes.
  useEffect(() => {
    void loadDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member?.id, owner.preview, owner.state.locationId, view]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      // The offline demo has nothing newer to fetch, and reloading would undo its sample edits.
      if (!owner.preview) await Promise.all([loadDetail(), owner.refreshPeople()]);
    } finally {
      setRefreshing(false);
    }
  };

  const effectiveDetail = !lead ? detail : null;
  const effectiveCredits = effectiveDetail ? effectiveDetail.sessionsRemaining : (member?.credits ?? null);
  const credits = draft ?? effectiveCredits ?? null;
  const delta = effectiveCredits != null && credits != null ? credits - effectiveCredits : 0;

  const timeline = remoteTimeline
    ? timelineFromProfile({ ...(member as NonNullable<typeof member>), timeline: remoteTimeline }, thread, owner.state.callRecaps)
    : (member ? timelineFromProfile(member, thread, owner.state.callRecaps) : []);

  const statusBadge = member
    ? (lead ? { label: 'Lead', tone: 'gold' as StatusTone } : resolveMemberStatusBadge(effectiveDetail, member.status))
    : null;
  const lifecycleBadges = !lead ? resolveLifecycleBadges(effectiveDetail) : [];

  const openSheet = (sheet: ActiveSheet) => {
    setActionError(null);
    setActiveSheet(sheet);
  };

  // A confirmed purchase is announced by the pop-up, so it passes no message.
  const refreshAfterMutation = async (message: string | null) => {
    setActiveSheet(null);
    await loadDetail();
    setLocalNotice(message);
    if (!owner.preview) {
      await owner.refreshPeople();
    }
  };

  // Actions need the loaded detail: every confirmation sheet is built from it.
  const membershipId = effectiveDetail?.membershipId ?? null;
  const rawStatus = effectiveDetail?.rawStatus ?? member?.status ?? 'active';
  const planType = effectiveDetail?.planType ?? (member?.credits != null ? 'otc' : 'eft');
  const isPendingEnrollment = rawStatus === 'pending_enrollment';
  const noSubscription = effectiveDetail?.subscriptionStatus === 'none';
  const isLinkingActiveEft = rawStatus === 'active' && planType === 'eft' && !effectiveDetail?.stripeSubscriptionId;
  const canActivate = Boolean(
    membershipId && noSubscription && rawStatus !== 'cancelled' && (planType === 'eft' || rawStatus !== 'active'),
  );
  const isPaused = rawStatus === 'paused';
  const isPauseScheduled = Boolean(effectiveDetail?.pauseScheduled && !isPaused);
  const isCancelled = rawStatus === 'cancelled';
  const isPendingCancel = Boolean(
    !isCancelled && (effectiveDetail?.cancelEffectiveAt || effectiveDetail?.cancelAt || effectiveDetail?.cancelRequestedAt),
  );
  const canRenew = Boolean(
    membershipId && ['active', 'at-risk', 'paused'].includes(effectiveDetail?.status ?? rawStatus) && !isCancelled,
  );
  const canPause = Boolean(membershipId && (rawStatus === 'active' || rawStatus === 'at-risk') && !isPauseScheduled);
  const canResume = Boolean(membershipId && (isPaused || isPauseScheduled));
  const canCancel = Boolean(membershipId && !isCancelled && !isPendingCancel);
  const canReinstate = Boolean(membershipId && isCancelled);

  const run: RunMemberAction = async (method, path, body, success) => {
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await liveMemberAction(method, path, body);
      if (!res.ok) {
        setActionError(res.error);
        setLocalNotice(res.error);
        return false;
      }
      await refreshAfterMutation(typeof success === 'function' ? success(res.json) : success);
      return true;
    } finally {
      setActionBusy(false);
    }
  };

  const confirmPurchase = (
    title: string,
    rows: Array<[string, string, string | null | undefined]>,
    subtitle?: string,
  ) => {
    const name = [effectiveDetail?.kidFirstName, effectiveDetail?.kidLastName].filter(Boolean).join(' ') || member?.name;
    owner.showPurchaseConfirmation({
      kind: 'membership',
      title,
      ...(subtitle ? { subtitle } : {}),
      details: confirmationRows([['customer', 'Member', name], ['plan', 'Membership', effectiveDetail?.program], ...rows]),
    });
  };
  const savedCard = () => (effectiveDetail?.cardLast4
    ? `${(effectiveDetail.cardBrand ?? 'Card').toUpperCase()} •• ${effectiveDetail.cardLast4}`
    : member?.cardLabel ?? 'Card on file');

  const confirmRenewal = (
    payload: Parameters<typeof liveRenewMembership>[1],
    paymentEventId: string | null,
    newEndDate?: string,
  ) => {
    const method = payload.payment_method === 'cash' ? 'Cash' : payload.payment_method === 'eft' ? 'EFT' : 'Card';
    confirmPurchase('Membership renewed', [
      ['amount', 'Amount', moneyExact(payload.payment_amount_cents!)],
      ['method', 'Paid with', `${method} (recorded at the desk)`],
      ['until', 'Renewed through', newEndDate ? formatIsoDateShort(newEndDate) : null],
      ['receipt', 'Receipt', receiptReference(paymentEventId)],
    ]);
  };

  const handleEditSave = async (payload: Parameters<typeof liveUpdateMembership>[1]) => {
    if (!membershipId) {
      if (member) await run('PATCH', `/api/owner/players/${member.kidId}/update`, payload, 'Profile updated.');
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => prev ? {
          ...prev,
          kidFirstName: payload.kid_first_name ?? prev.kidFirstName,
          kidLastName: payload.kid_last_name !== undefined ? payload.kid_last_name : prev.kidLastName,
          parentFirstName: payload.parent_first_name ?? prev.parentFirstName,
          parentLastName: payload.parent_last_name !== undefined ? payload.parent_last_name : prev.parentLastName,
          parentEmail: payload.parent_email ?? prev.parentEmail,
          parentPhone: payload.parent_phone !== undefined ? payload.parent_phone : prev.parentPhone,
          program: payload.plan_name ?? prev.program,
          birthday: payload.birthday !== undefined ? payload.birthday : prev.birthday,
          sportType: payload.sport_type !== undefined ? payload.sport_type : prev.sportType,
          ageGroup: payload.age_group !== undefined ? payload.age_group : prev.ageGroup,
        } : prev);
        setLocalNotice('Membership and profile updated.');
        setActiveSheet(null);
        return;
      }
      const res = await liveUpdateMembership(membershipId, payload);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      await refreshAfterMutation('Membership and profile updated.');
    } finally {
      setActionBusy(false);
    }
  };

  const handlePauseConfirm = async (payload: {
    pauseStartDate: string;
    pauseMonths: number;
    expectedResumeDate: string;
    reason: string;
  }) => {
    if (!membershipId) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => prev ? {
          ...prev,
          rawStatus: 'paused',
          status: 'paused',
          derivedStatus: 'paused',
          subscriptionStatus: 'paused',
          pauseStart: payload.pauseStartDate,
          pauseEnd: payload.expectedResumeDate,
          pauseScheduled: false,
        } : prev);
        setLocalNotice('Membership paused.');
        setActiveSheet(null);
        return;
      }
      const res = await livePauseMembership({ membershipId, ...payload });
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      await refreshAfterMutation(res.scheduled ? 'Pause scheduled.' : 'Membership paused.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleResumeConfirm = async () => {
    if (!membershipId) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => prev ? {
          ...prev,
          rawStatus: 'active',
          status: 'active',
          derivedStatus: 'active',
          subscriptionStatus: 'active',
          pauseStart: null,
          pauseEnd: null,
          pauseScheduled: false,
        } : prev);
        setLocalNotice('Membership resumed.');
        setActiveSheet(null);
        return;
      }
      const res = await liveResumeMembership(membershipId);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      await refreshAfterMutation(
        res.cancelledScheduledPause ? 'Scheduled pause cancelled.' : 'Membership resumed and active.',
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleRenewConfirm = async (payload: Parameters<typeof liveRenewMembership>[1]) => {
    if (!membershipId) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setActiveSheet(null);
        if (payload.payment_amount_cents) confirmRenewal(payload, null);
        else setLocalNotice('Membership renewed.');
        return;
      }
      const res = await liveRenewMembership(membershipId, payload);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      // Only a renewal that took money is a purchase.
      if (payload.payment_amount_cents) {
        confirmRenewal(payload, res.paymentEventId, res.newEndDate);
        await refreshAfterMutation(null);
        return;
      }
      await refreshAfterMutation(
        res.newEndDate ? `Membership renewed through ${formatIsoDateShort(res.newEndDate)}.` : 'Membership renewed.',
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelConfirm = async (payload: { cancel_date?: string; immediate: boolean }) => {
    if (!membershipId) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => prev ? {
          ...prev,
          rawStatus: payload.immediate ? 'cancelled' : prev.rawStatus,
          status: payload.immediate ? 'cancelled' : prev.status,
          derivedStatus: payload.immediate ? 'cancelled' : prev.derivedStatus,
          subscriptionStatus: payload.immediate ? 'cancelled' : prev.subscriptionStatus,
          cancelEffectiveAt: payload.immediate ? null : (payload.cancel_date ?? null),
        } : prev);
        setLocalNotice(payload.immediate ? 'Membership cancelled immediately.' : 'Cancellation scheduled.');
        setActiveSheet(null);
        return;
      }
      const res = await liveCancelMembership(membershipId, payload);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      await refreshAfterMutation(
        res.cancelledImmediately
          ? 'Membership cancelled immediately.'
          : `Cancellation scheduled${res.cancelEffectiveAt ? ` for ${formatIsoDateShort(res.cancelEffectiveAt)}` : ''}.`,
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleReinstateConfirm = async () => {
    if (!membershipId) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => prev ? {
          ...prev,
          rawStatus: 'active',
          status: 'active',
          derivedStatus: 'active',
          subscriptionStatus: 'active',
          cancelAt: null,
          cancelEffectiveAt: null,
          cancelRequestedAt: null,
        } : prev);
        setLocalNotice('Membership reinstated and active.');
        setActiveSheet(null);
        return;
      }
      const res = await liveReinstateMembership(membershipId);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      await refreshAfterMutation('Membership reinstated and active.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleActivateConfirm = async (promoCode?: string) => {
    if (!membershipId) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => prev ? {
          ...prev,
          rawStatus: 'active',
          status: 'active',
          derivedStatus: 'active',
          subscriptionStatus: 'active',
          stripeSubscriptionId: 'sub_preview_active',
        } : prev);
        setActiveSheet(null);
        confirmPurchase('Membership activated', [['method', 'Payment', savedCard()]]);
        return;
      }
      if (promoCode) {
        const check = await liveMemberAction('POST', '/api/admin/promo-codes/validate', {
          code: promoCode.toUpperCase(),
          plan_name: effectiveDetail?.program,
        });
        if (!check.ok) {
          setActionError(`Promo code not accepted: ${check.error}`);
          return;
        }
      }
      const res = await liveActivateMembership(membershipId, {
        promoCode,
        linkOnly: isLinkingActiveEft,
      });
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      if (!res.confirmed) {
        await refreshAfterMutation(res.message);
        return;
      }
      confirmPurchase(isLinkingActiveEft ? 'Billing started' : 'Membership activated', [
        ['method', 'Payment', res.charged ? savedCard() : 'No charge now'],
        ['next-billing', 'Next billing', res.nextBillingAt ? receiptDate(res.nextBillingAt) : null],
      ]);
      await refreshAfterMutation(null);
    } finally {
      setActionBusy(false);
    }
  };

  const handleRetryConfirm = async () => {
    if (!membershipId) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => prev ? {
          ...prev,
          rawStatus: 'active',
          status: 'active',
          derivedStatus: 'active',
          subscriptionStatus: 'active',
          hasDeclinedPayment: false,
        } : prev);
        setActiveSheet(null);
        confirmPurchase('Payment successful', [['method', 'Paid with', savedCard()]]);
        return;
      }
      const res = await liveRetryMembershipPayment(membershipId);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      if (!res.paid) {
        await refreshAfterMutation(res.message);
        return;
      }
      confirmPurchase('Payment successful', [
        ['amount', 'Amount', res.amountCents == null ? null : moneyExact(res.amountCents)],
        ['method', 'Paid with', savedCard()],
        ['receipt', 'Receipt', res.invoiceId],
      ]);
      await refreshAfterMutation(null);
    } finally {
      setActionBusy(false);
    }
  };

  const handleLogReEval = async (payload: Parameters<typeof liveLogReEval>[1]): Promise<boolean> => {
    if (!member) return false;
    setActionBusy(true);
    setActionError(null);
    try {
      if (owner.preview) {
        setDetail((prev) => {
          if (!prev) return prev;
          const created = {
            id: `prev-${Date.now()}`,
            recordedOn: payload.recorded_on,
            averageEv: payload.average_ev,
            peakEv: payload.peak_ev,
            avgDistanceFt: payload.max_distance_ft,
            unit: payload.unit,
            source: 'manual',
          };
          const nextMeasurements = [created, ...prev.measurements];
          const bestPeak = Math.max(prev.bestPeakEv ?? 0, payload.peak_ev);
          const bestDist = payload.max_distance_ft != null
            ? Math.max(prev.bestDistanceFt ?? 0, payload.max_distance_ft)
            : prev.bestDistanceFt;
          return {
            ...prev,
            measurements: nextMeasurements,
            measurementCount: nextMeasurements.length,
            daysSinceLastMeasurement: 0,
            bestPeakEv: bestPeak,
            bestVeloMph: Math.max(prev.bestVeloMph ?? 0, payload.peak_ev),
            bestDistanceFt: bestDist,
          };
        });
        setLocalNotice('Re-evaluation logged.');
        return true;
      }
      const res = await liveLogReEval(member.kidId, payload);
      if (!res.ok) {
        setActionError(res.error);
        return false;
      }
      await refreshAfterMutation('Re-evaluation logged.');
      return true;
    } finally {
      setActionBusy(false);
    }
  };

  const engagementBand = effectiveDetail ? getEngagementBand(effectiveDetail.engagementScore) : null;
  const displayName = effectiveDetail
    ? [effectiveDetail.kidFirstName, effectiveDetail.kidLastName].filter(Boolean).join(' ')
    : record ? [record.athlete.firstName, record.athlete.lastName].filter(Boolean).join(' ') : (member?.name ?? '');
  const displayParent = effectiveDetail
    ? [effectiveDetail.parentFirstName, effectiveDetail.parentLastName].filter(Boolean).join(' ')
    : record ? [record.parent.firstName, record.parent.lastName].filter(Boolean).join(' ') : (member?.parentName ?? '');
  const displayPhone = effectiveDetail ? effectiveDetail.parentPhone : record ? record.parent.phone : (member?.phone ?? null);
  const displayCardLabel = effectiveDetail?.cardLast4
    ? `${(effectiveDetail.cardBrand ?? 'Card').toUpperCase()} •• ${effectiveDetail.cardLast4}`
    : (member?.cardLabel ?? null);

  const waiverSigned = record ? record.waiverStatus === 'signed'
    : effectiveDetail ? effectiveDetail.waiverStatus === 'signed' : Boolean(member?.waiverSigned);
  // Offline demo keeps the roster's numbers; live data follows the web page's session-pack rule.
  const showCreditStepper = owner.preview
    ? effectiveCredits != null
    : effectiveDetail?.planType === 'otc' && effectiveDetail.sessionsTotal != null && effectiveCredits != null;
  const editSubject: MemberDetailData | null = effectiveDetail ?? (record && member ? {
    ...detailFromPreviewMember(member),
    membershipId: null,
    kidFirstName: record.athlete.firstName,
    kidLastName: record.athlete.lastName,
    parentFirstName: record.parent.firstName,
    parentLastName: record.parent.lastName,
    parentEmail: record.parent.email,
    parentPhone: record.parent.phone,
    birthday: record.athlete.birthday,
    sportType: record.athlete.sportType,
    ageGroup: record.athlete.ageGroup,
    program: '',
  } : null);
  const panelProps = member && record ? {
    kidId: member.kidId,
    familyId: member.familyId ?? '',
    athleteName: displayName,
    record,
    detail: effectiveDetail,
    busy: actionBusy,
    error: actionError,
    run,
    clearError: () => setActionError(null),
  } : null;

  return (
    <OwnerPage testID="profile-screen">
      <View testID="link-intent" accessibilityLabel={link} />
      <ScrollView
        testID="profile-scroll"
        contentContainerStyle={{ paddingBottom: 120 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void handleRefresh(); }} tintColor={ownerBright.gold} />}
      >
        <View style={frame.page}>
          <BackHeader
            backLabel="People"
            title={lead ? 'Lead' : 'Member'}
            onBack={() => navigation.goBack()}
            right={statusBadge && (lead || owner.preview || (record && record.memberships.length > 0)) ? (
              <Text
                testID="profile-status-badge"
                style={[styles.statusBadge, badgeToneStyle(styles, statusBadge.tone)]}
              >
                {statusBadge.label}
              </Text>
            ) : null}
          />
          <Notice text={localNotice ?? owner.notice} onDismiss={() => { setLocalNotice(null); owner.clearNotice(); }} />

          {member ? (
            <>
              <View style={styles.identity}>
                <Avatar initials={member.initials} gold />
                <View style={styles.identityCopy}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name}>{displayName}</Text>
                    {!lead && waiverSigned
                      ? <Text testID="waiver-badge" style={styles.waiver}>Waiver Signed ✓</Text>
                      : !lead
                        ? <Text testID="waiver-badge" style={styles.waiverOff}>Waiver needed</Text>
                        : null}
                  </View>
                  <Text style={styles.meta}>
                    Parent: {displayParent}{displayPhone ? ` · ${formatPhone(displayPhone)}` : ''}
                  </Text>
                  {!lead ? (
                    <Text testID="points" style={styles.points}>
                      ★ {effectiveDetail?.pointsBalance ?? member.points} pts
                    </Text>
                  ) : null}
                </View>
              </View>

              {!lead && !owner.preview && !record ? (
                <View testID="profile-loading" style={styles.summary}>
                  {loadError ? (
                    <Text style={styles.meta}>{loadError}</Text>
                  ) : (
                    <SkeletonCards count={2} lines={3} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
                  )}
                  {loadError ? <Pill testID="profile-reload" label="Try Again" tone="quiet" onPress={() => { setLoadError(null); void loadDetail(); }} /> : null}
                </View>
              ) : null}

              {record && record.memberships.length > 1 ? (
                <View testID="profile-packages" style={styles.lifecycleRow}>
                  {record.memberships.map((item) => (
                    <Pill
                      key={item.id}
                      testID={`package-${item.id}`}
                      label={`${item.planName} · ${item.status.replace(/_/g, ' ')}${item.planType === 'otc' && item.sessionsRemaining != null && item.sessionsTotal != null
                        ? ` (${item.sessionsRemaining}/${item.sessionsTotal})`
                        : ''}`}
                      tone={item.id === effectiveDetail?.membershipId ? 'ink' : 'quiet'}
                      onPress={() => setView((prev) => ({ ...prev, membershipId: item.id }))}
                    />
                  ))}
                </View>
              ) : null}

              {record && record.memberships.length === 0 ? (
                <View testID="profile-no-membership" style={styles.pack}>
                  <Text style={styles.packName}>No linked memberships</Text>
                  <Text style={styles.meta}>This athlete has no active or past membership. You can update their profile, message the family, or start an enrollment.</Text>
                  <View style={styles.actionWrap}>
                    <Pill testID="profile-edit-membership" label="Edit" tone="quiet" onPress={() => openSheet('edit')} />
                    <Pill testID="profile-start-enrollment" label="Start Enrollment" tone="ink" onPress={() => tabs?.navigate('Money', sellNavigation(member.id))} />
                  </View>
                </View>
              ) : null}

              {lifecycleBadges.length > 0 ? (
                <View testID="profile-lifecycle-badges" style={styles.lifecycleRow}>
                  {lifecycleBadges.map((badge) => (
                    <Text
                      key={badge.label}
                      style={[styles.lifecycleBadge, badgeToneStyle(styles, badge.tone)]}
                    >
                      {badge.label}
                    </Text>
                  ))}
                </View>
              ) : null}

              {!lead && effectiveDetail ? (
                <DeclinedPaymentBanner
                  detail={effectiveDetail}
                  retrying={actionBusy && activeSheet === 'retry'}
                  onRetry={() => openSheet('retry')}
                />
              ) : null}

              {!lead && effectiveDetail ? (
                <View testID="profile-kpis" style={styles.kpiGrid}>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiLabel}>Member Tenure</Text>
                    <Text testID="kpi-tenure" style={styles.kpiValue}>
                      {effectiveDetail.tenureMonths > 0 ? `${effectiveDetail.tenureMonths} mo` : '—'}
                    </Text>
                    <Text style={styles.kpiSub}>Since {effectiveDetail.joinedDate}</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiLabel}>Sessions Done</Text>
                    <Text testID="kpi-sessions" style={styles.kpiValue}>{effectiveDetail.bookingCount}</Text>
                    <Text style={styles.kpiSub}>completed</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiLabel}>Engagement</Text>
                    <Text
                      testID="kpi-engagement"
                      style={[
                        styles.kpiValue,
                        engagementBand?.tone === 'success'
                          ? styles.toneSuccess
                          : engagementBand?.tone === 'warning'
                            ? styles.toneWarning
                            : styles.toneDanger,
                      ]}
                    >
                      {effectiveDetail.engagementScore}
                    </Text>
                    <Text style={styles.kpiSub}>{engagementBand?.label ?? '—'} · /100</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiLabel}>Best Exit Velo</Text>
                    <Text
                      testID="kpi-best-ev"
                      style={[styles.kpiValue, effectiveDetail.bestVeloMph != null && styles.toneSuccess]}
                    >
                      {effectiveDetail.bestVeloMph != null ? `${effectiveDetail.bestVeloMph} mph` : '—'}
                    </Text>
                    <Text style={styles.kpiSub}>exit velocity</Text>
                  </View>
                </View>
              ) : null}

              {summary ? (
                <View testID="profile-summary" style={styles.summary}>
                  <Text style={styles.section}>Summary</Text>
                  <Text style={styles.meta}>{summary}</Text>
                </View>
              ) : null}

              {!lead && (owner.preview || effectiveDetail) ? (
                <View testID="profile-membership-card" style={styles.pack}>
                  <View style={styles.packHeader}>
                    <View style={styles.identityCopy}>
                      <Text style={styles.packName}>
                        {effectiveDetail?.program ?? member.packName}
                      </Text>
                      <Text style={styles.meta}>
                        {effectiveDetail
                          ? (effectiveDetail.planType === 'eft'
                            ? `EFT · $${effectiveDetail.mrr}/mo · Next: ${effectiveDetail.nextCharge}`
                            : `OTC Pack · $${effectiveDetail.lifetime.toLocaleString()} lifetime`)
                          : (member.autoRenews ? 'Auto-renews when depleted' : 'Does not auto-renew')}
                      </Text>
                    </View>
                    {membershipId && effectiveDetail ? (
                      <Pressable
                        testID="profile-edit-membership"
                        accessibilityRole="button"
                        onPress={() => openSheet('edit')}
                        style={styles.editBtn}
                      >
                        <Text style={styles.editBtnText}>Edit</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <Text testID="profile-credits" style={styles.credits}>
                    {effectiveCredits == null
                      ? 'Unlimited'
                      : `${effectiveCredits} credit${effectiveCredits === 1 ? '' : 's'} left`}
                  </Text>

                  {effectiveDetail?.expiresAt ? (
                    <Text style={styles.meta}>Ends {formatIsoDateShort(effectiveDetail.expiresAt)}</Text>
                  ) : null}

                  {isPaused || isPauseScheduled ? (
                    <View style={styles.infoBanner}>
                      <Text style={styles.infoBannerText}>
                        {isPauseScheduled ? 'Pause scheduled' : 'Paused'}
                        {effectiveDetail?.pauseStart ? ` · starts ${formatIsoDateShort(effectiveDetail.pauseStart)}` : ''}
                        {effectiveDetail?.pauseEnd ? ` · resumes ${formatIsoDateShort(effectiveDetail.pauseEnd)}` : ''}
                      </Text>
                    </View>
                  ) : null}

                  {isPendingCancel ? (
                    <View style={styles.dangerBannerInline}>
                      <Text style={styles.dangerBannerText}>
                        Cancellation scheduled
                        {(effectiveDetail?.cancelEffectiveAt || effectiveDetail?.cancelAt)
                          ? ` · ends ${formatIsoDateShort(extractIsoDate(effectiveDetail?.cancelEffectiveAt ?? effectiveDetail?.cancelAt))}`
                          : ''}
                      </Text>
                    </View>
                  ) : null}

                  {showCreditStepper ? (
                    <View style={styles.creditBlock}>
                      <View style={styles.stepper}>
                        <Pressable
                          testID="profile-credit-minus"
                          style={styles.step}
                          onPress={() => setDraft(Math.max(0, (draft ?? effectiveCredits ?? 0) - 1))}
                        >
                          <Text style={styles.stepText}>−</Text>
                        </Pressable>
                        <Text style={styles.stepValue}>{credits}</Text>
                        <Pressable
                          testID="profile-credit-plus"
                          style={[styles.step, styles.stepOn]}
                          onPress={() => setDraft(Math.min(effectiveDetail?.sessionsTotal ?? 9999, (draft ?? effectiveCredits ?? 0) + 1))}
                        >
                          <Text style={styles.stepOnText}>+</Text>
                        </Pressable>
                      </View>
                      <Pill
                        testID="profile-save-credit"
                        label={delta > 0 ? `Save +${delta} Credit` : delta < 0 ? `Save ${delta} Credit` : 'Save Credit'}
                        tone="ink"
                        onPress={() => {
                          if (owner.preview) {
                            owner.saveCredits(member.id, credits);
                            setDetail((prev) => (prev ? { ...prev, sessionsRemaining: credits } : prev));
                            return;
                          }
                          if (credits == null || delta === 0) return;
                          void run('PATCH', '/api/memberships/sessions', { membership_id: membershipId, sessions_remaining: credits }, 'Session credits updated.');
                        }}
                      />
                    </View>
                  ) : null}

                  <View style={styles.actionWrap}>
                    {canActivate ? (
                      <Pill
                        testID="profile-activate"
                        label={isLinkingActiveEft ? 'Link Billing' : 'Activate'}
                        tone="ink"
                        onPress={() => openSheet('activate')}
                      />
                    ) : null}
                    {isPendingEnrollment && membershipId ? (
                      <>
                        <Pill
                          testID="profile-complete-enrollment"
                          label="Complete Enrollment"
                          tone="gold"
                          onPress={() => {
                            if (!openCompleteEnrollment(membershipId)) setLocalNotice('The front desk portal link is not set on this phone.');
                          }}
                        />
                        <Pill
                          testID="profile-resend-link"
                          label="Resend Enrollment Link"
                          tone="quiet"
                          disabled={actionBusy}
                          onPress={() => {
                            void run(
                              'POST',
                              '/api/owner/enroll/resend-link',
                              { membership_id: membershipId, idempotencyKey: uuidv4() },
                              (json) => (json.emailSent
                                ? `Enrollment link resent to ${String(json.parentEmail ?? effectiveDetail?.parentEmail ?? 'the parent')}.`
                                : 'Email delivery is not configured. Use Complete Enrollment to finish payment.'),
                            );
                          }}
                        />
                      </>
                    ) : null}
                    {canRenew ? (
                      <Pill
                        testID="profile-renew"
                        label="Renew"
                        tone="quiet"
                        onPress={() => openSheet('renew')}
                      />
                    ) : null}
                    {canPause ? (
                      <Pressable
                        testID="profile-pause"
                        accessibilityRole="button"
                        onPress={() => openSheet('pause')}
                        style={styles.pause}
                      >
                        <Text style={styles.pauseText}>⏸ Pause</Text>
                      </Pressable>
                    ) : null}
                    {canResume ? (
                      <Pressable
                        testID="profile-pause"
                        accessibilityRole="button"
                        onPress={() => openSheet('resume')}
                        style={styles.pause}
                      >
                        <Text style={styles.pauseText}>
                          {isPauseScheduled ? '✕ Cancel Pause' : '▶ Resume'}
                        </Text>
                      </Pressable>
                    ) : null}
                    {canCancel ? (
                      <Pill
                        testID="profile-cancel"
                        label="Cancel"
                        tone="danger"
                        onPress={() => openSheet('cancel')}
                      />
                    ) : null}
                    {canReinstate ? (
                      <Pill
                        testID="profile-reinstate"
                        label="Reinstate"
                        tone="success"
                        onPress={() => openSheet('reinstate')}
                      />
                    ) : null}
                  </View>
                </View>
              ) : null}

              {!lead && panelProps ? <MembershipPanels key={effectiveDetail?.membershipId ?? 'none'} {...panelProps} /> : null}

              {!lead && effectiveDetail ? (
                <MemberReEvalSection
                  memberName={displayName}
                  measurements={effectiveDetail.measurements}
                  measurementCount={effectiveDetail.measurementCount}
                  daysSinceLastMeasurement={effectiveDetail.daysSinceLastMeasurement}
                  bestPeakEv={effectiveDetail.bestPeakEv}
                  bestDistanceFt={effectiveDetail.bestDistanceFt}
                  saving={actionBusy}
                  error={actionError}
                  onLogReEval={handleLogReEval}
                />
              ) : null}

              {!lead && (owner.preview || record) ? (
                <MemberPaymentHistory
                  payments={(record?.payments.rows ?? effectiveDetail?.paymentHistory ?? []) as NonNullable<typeof effectiveDetail>['paymentHistory']}
                  lifetimeDollars={effectiveDetail ? effectiveDetail.lifetime : null}
                  cardLabel={displayCardLabel}
                />
              ) : null}

              {!lead && panelProps ? (
                <PlayerPanels
                  key={member.id}
                  {...panelProps}
                  onOpenSibling={(kidId) => navigation.push('MemberProfile', { memberId: kidId })}
                  onPaymentsPage={(paymentsPage) => setView((prev) => ({ ...prev, paymentsPage }))}
                  onSessionsPage={(sessionsPage) => setView((prev) => ({ ...prev, sessionsPage }))}
                />
              ) : null}

              {lead ? (
                <>
                  <View style={styles.sectionHead}>
                    <Text style={styles.section}>Timeline</Text>
                  </View>
                  <View testID="profile-timeline">
                    {timeline.length ? timeline.map((item) => (
                      <View key={item.id} testID={`timeline-${item.kind}-${item.id}`} style={styles.visit}>
                        <View style={styles.identityCopy}>
                          <Text style={styles.visitTitle}>{item.title}</Text>
                          <Text style={styles.meta}>{item.detail}</Text>
                          <Text style={styles.meta}>{item.atLabel}</Text>
                        </View>
                        <Text style={styles.kind}>{item.kind}</Text>
                      </View>
                    )) : <Text style={styles.metaPad}>No messages, visits, payments, drills, notes, or videos are on file yet.</Text>}
                  </View>
                </>
              ) : effectiveDetail?.membershipId ? (
                <>
                  <MemberEvPerformance detail={effectiveDetail} />
                  <MemberActivityTimeline
                    key={effectiveDetail.membershipId}
                    items={owner.preview
                      ? previewActivityTimeline(member, thread, owner.state.callRecaps)
                      : (effectiveDetail.activityTimeline ?? [])}
                  />
                </>
              ) : null}
            </>
          ) : <Text testID="profile-missing" style={styles.metaPad}>That person is not on this location’s list.</Text>}
        </View>
      </ScrollView>

      <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <DockButton testID="action-call" label="Call" onPress={() => { setLink('in-app-call'); setCallOpen(true); }} />
        <DockButton
          testID="action-text"
          label={openingText ? 'Opening…' : 'Text'}
          onPress={() => {
            setLink('in-app-text');
            if (thread) {
              tabs?.navigate('Messages', { threadId: thread.id });
              return;
            }
            if (!member || openingText) return;
            setOpeningText(true);
            void owner.startConversation(member).then((result) => {
              setOpeningText(false);
              if (result.ok) {
                tabs?.navigate('Messages', { threadId: result.threadId });
              }
            });
          }}
        />
        <DockButton
          testID="action-book"
          label="Book"
          gold
          onPress={() => {
            if (isPaused) {
              setLocalNotice('Membership is paused — resume before booking sessions.');
              return;
            }
            setBookOpen(true);
          }}
        />
        <DockButton
          testID="action-sell"
          label="Sell"
          dark
          onPress={() => {
            if (!member || lead) return;
            const next = sellNavigation(member.id);
            tabs?.navigate('Money', next);
          }}
        />
      </View>

      <CallSheet
        visible={callOpen}
        thread={thread}
        name={displayParent || displayName || 'Member'}
        phone={displayPhone ?? ''}
        onClose={() => setCallOpen(false)}
        onFollowUp={(text) => {
          if (thread) {
            tabs?.navigate('Messages', { threadId: thread.id, draft: text });
            return;
          }
          if (!member) return;
          void owner.startConversation(member).then((result) => {
            if (result.ok) {
              tabs?.navigate('Messages', { threadId: result.threadId, draft: text });
            }
          });
        }}
      />
      <BookSessionSheet visible={bookOpen} member={member ?? null} onClose={() => setBookOpen(false)} />

      {editSubject ? (
        <EditMembershipSheet
            visible={activeSheet === 'edit'}
            detail={editSubject}
            plans={plans}
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onSave={(payload) => { void handleEditSave(payload); }}
          />
      ) : null}

      {effectiveDetail ? (
        <>
          <PauseMembershipSheet
            visible={activeSheet === 'pause'}
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onConfirm={(payload) => { void handlePauseConfirm(payload); }}
          />
          <RenewMembershipSheet
            visible={activeSheet === 'renew'}
            detail={effectiveDetail}
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onConfirm={(payload) => { void handleRenewConfirm(payload); }}
          />
          <CancelMembershipSheet
            visible={activeSheet === 'cancel'}
            detail={effectiveDetail}
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onConfirm={(payload) => { void handleCancelConfirm(payload); }}
          />
          <ConfirmLifecycleSheet
            visible={activeSheet === 'resume'}
            testID="resume-membership-sheet"
            title={isPauseScheduled ? 'Cancel Scheduled Pause?' : 'Resume Membership?'}
            description={
              isPauseScheduled
                ? 'The membership will stay active and billing will continue as normal.'
                : 'Access restores immediately and Stripe billing resumes on the next billing date.'
            }
            confirmLabel={isPauseScheduled ? 'Cancel Scheduled Pause' : 'Resume Membership'}
            tone="ink"
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onConfirm={() => { void handleResumeConfirm(); }}
          />
          <ConfirmLifecycleSheet
            visible={activeSheet === 'reinstate'}
            testID="reinstate-membership-sheet"
            title="Reinstate Membership?"
            description={`Restore ${displayName}'s ${effectiveDetail.program} membership to active status? For recurring EFT plans, Stripe billing will resume on their saved card.`}
            confirmLabel="Reinstate Membership"
            tone="success"
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onConfirm={() => { void handleReinstateConfirm(); }}
          />
          <ConfirmLifecycleSheet
            visible={activeSheet === 'activate'}
            testID="activate-membership-sheet"
            title={isLinkingActiveEft ? 'Link Stripe Billing?' : 'Activate Membership?'}
            description={
              isLinkingActiveEft
                ? `Start recurring Stripe billing for ${displayName}'s active ${effectiveDetail.program} membership using their saved card.`
                : `Activate ${displayName}'s ${effectiveDetail.program} membership and start billing on their saved card.`
            }
            confirmLabel={isLinkingActiveEft ? 'Link Billing' : 'Activate Membership'}
            tone="ink"
            showPromo={effectiveDetail.planType === 'eft'}
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onConfirm={(promo) => { void handleActivateConfirm(promo); }}
          />
          <ConfirmLifecycleSheet
            visible={activeSheet === 'retry'}
            testID="retry-payment-sheet"
            title="Retry Overdue Payment?"
            description={`Attempt to charge ${displayName}'s saved card for the open overdue invoice now?`}
            confirmLabel="Retry Payment"
            tone="danger"
            saving={actionBusy}
            error={actionError}
            onClose={() => { if (!actionBusy) setActiveSheet(null); }}
            onConfirm={() => { void handleRetryConfirm(); }}
          />
        </>
      ) : null}
    </OwnerPage>
  );
}

function badgeToneStyle(styles: ReturnType<typeof makeStyles>, tone: StatusTone) {
  switch (tone) {
    case 'success':
      return styles.toneBadgeSuccess;
    case 'warning':
      return styles.toneBadgeWarning;
    case 'danger':
      return styles.toneBadgeDanger;
    case 'gold':
      return styles.toneBadgeGold;
    default:
      return styles.toneBadgeQuiet;
  }
}

function DockButton({ testID, label, onPress, gold, dark }: { testID: string; label: string; onPress: () => void; gold?: boolean; dark?: boolean }) {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={[styles.dockBtn, gold && styles.dockGold, dark && styles.dockDark]}>
      <Text style={[styles.dockText, gold && styles.dockTextGold, dark && styles.dockTextLight]}>{label}</Text>
    </Pressable>
  );
}

function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length !== 10) return phone;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
    identity: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, marginTop: 6 },
    identityCopy: { flex: 1 },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    name: { fontFamily: fontFamilies.interBold, fontSize: 26, color: ownerBright.ink },
    waiver: { color: ownerBright.success, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
    waiverOff: { color: ownerBright.warning, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
    meta: { marginTop: 2, color: ownerBright.secondary, fontFamily: fontFamilies.interRegular, fontSize: 14 },
    metaPad: { marginHorizontal: 16, marginTop: 8, color: ownerBright.secondary, fontFamily: fontFamilies.interRegular, fontSize: 14 },
    points: { marginTop: 4, color: ownerBright.gold, fontFamily: fontFamilies.interSemiBold },
    lifecycleRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingHorizontal: 16,
      marginTop: 10,
    },
    lifecycleBadge: {
      overflow: 'hidden',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 12,
    },
    statusBadge: {
      overflow: 'hidden',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 12,
    },
    toneBadgeSuccess: { color: ownerBright.success, backgroundColor: ownerBright.successBg },
    toneBadgeWarning: { color: ownerBright.warning, backgroundColor: ownerBright.warningBg },
    toneBadgeDanger: { color: ownerBright.danger, backgroundColor: ownerBright.dangerBg },
    toneBadgeGold: { color: ownerBright.gold, backgroundColor: ownerBright.champagne },
    toneBadgeQuiet: { color: ownerBright.secondary, backgroundColor: ownerBright.quiet },
    kpiGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingHorizontal: 16,
      marginTop: 14,
    },
    kpiCard: {
      width: '48%',
      flexGrow: 1,
      backgroundColor: ownerBright.card,
      borderRadius: 16,
      padding: 12,
      gap: 2,
    },
    kpiLabel: {
      fontFamily: fontFamilies.interBold,
      fontSize: 11,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      color: ownerBright.muted,
    },
    kpiValue: { fontFamily: fontFamilies.interBold, fontSize: 22, color: ownerBright.ink },
    kpiSub: { fontFamily: fontFamilies.interRegular, fontSize: 12, color: ownerBright.secondary },
    toneSuccess: { color: ownerBright.success },
    toneWarning: { color: ownerBright.warning },
    toneDanger: { color: ownerBright.danger },
    summary: { marginHorizontal: 16, marginTop: 14, backgroundColor: ownerBright.card, borderRadius: 18, padding: 14 },
    pack: {
      margin: 16,
      backgroundColor: ownerBright.champagne,
      borderRadius: 22,
      padding: 16,
      gap: 8,
    },
    packHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
    packName: { color: ownerBright.gold, fontFamily: fontFamilies.interBold, fontSize: 15 },
    editBtn: {
      minHeight: 34,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: ownerBright.card,
      alignItems: 'center',
      justifyContent: 'center',
    },
    editBtnText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: ownerBright.ink },
    credits: { fontFamily: fontFamilies.interBold, fontSize: 26, color: ownerBright.ink },
    infoBanner: {
      backgroundColor: ownerBright.warningBg,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    infoBannerText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: ownerBright.warning },
    dangerBannerInline: {
      backgroundColor: ownerBright.dangerBg,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    dangerBannerText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: ownerBright.danger },
    creditBlock: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      marginTop: 4,
    },
    actionWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 6,
    },
    pause: {
      minHeight: ownerHit.min,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: ownerBright.card,
      justifyContent: 'center',
    },
    pauseText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 14 },
    stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    step: { width: 44, height: 44, borderRadius: 22, backgroundColor: ownerBright.card, alignItems: 'center', justifyContent: 'center' },
    stepText: { color: ownerBright.ink, fontSize: 18 },
    stepOn: { backgroundColor: ownerBright.ink },
    stepOnText: { color: ownerBright.onInk, fontSize: 18 },
    stepValue: { fontFamily: fontFamilies.interBold, fontSize: 22, color: ownerBright.ink },
    sectionHead: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8, flexDirection: 'row', justifyContent: 'space-between' },
    section: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
    visit: {
      marginHorizontal: 16,
      marginBottom: 8,
      backgroundColor: ownerBright.card,
      borderRadius: 18,
      padding: 14,
      flexDirection: 'row',
      alignItems: 'center',
    },
    visitTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
    kind: { color: ownerBright.muted, fontFamily: fontFamilies.interSemiBold, fontSize: 12, textTransform: 'capitalize' },
    dock: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
      backgroundColor: ownerBright.canvas,
    },
    dockBtn: { flex: 1, minHeight: ownerHit.primary, borderRadius: 16, backgroundColor: ownerBright.quiet, alignItems: 'center', justifyContent: 'center' },
    dockGold: { backgroundColor: ownerBright.champagne },
    dockDark: { backgroundColor: ownerBright.ink },
    dockText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink },
    dockTextGold: { color: ownerBright.gold },
    dockTextLight: { color: ownerBright.onInk },
  });
}
