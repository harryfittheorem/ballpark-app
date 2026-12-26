import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import { Calendar as CalendarIcon, CheckCircle } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { ScrollView as ScrollViewType } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { gymWallDate } from '@/utils/gymTime';
import { useGymZones } from '@/hooks/useGymZones';
import { useToast } from '@/components/ui';
import { useActiveMembership } from '@/hooks/useActiveMembership';
import { useBookingEligibility } from '@/hooks/useBookingEligibility';
import { useFamilyBookings } from '@/hooks/useFamilyBookings';
import { useMemberSelfCheckIn } from '@/hooks/useMemberSelfCheckIn';
import { useSelectedKid } from '@/hooks/useSelectedKid';
import { useSlotAvailability } from '@/hooks/useSlotAvailability';
import { useWaitlistEntries } from '@/hooks/useWaitlistEntries';
import type { MainTabScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { formatEligibilityBlockMessage, formatShortDate } from '@/utils/bookingEntitlement';
import {
  canMemberSelfCheckIn,
  PARENT_SELF_CHECK_IN_ENABLED,
  formatSelfCheckInError,
  isBookingCheckedIn,
  SELF_CHECK_IN_LATE_MS,
} from '@/utils/selfCheckIn';

import BookHeader from './components/BookHeader';
import DateSection from './components/DateSection';
import DateStrip from './components/DateStrip';
import SessionTypeSection from './components/SessionTypeSection';
import SummarySection from './components/SummarySection';
import TimeSection from './components/TimeSection';
import { useActiveLocation } from './hooks/useActiveLocation';
import { useSessionTypes } from './hooks/useSessionTypes';
import { styles as flowStyles } from './styles';
import { todayInTimezone } from './utils/availability';
import {
  computeSlotSpotStatus,
  resolveBookingSessionTypes,
  type BookingMode,
} from './utils/bookingDisplay';
import type { Slot } from './utils/slots';

function statusLabel(status: string): string {
  if (status === 'completed') return 'CHECKED IN';
  if (status === 'confirmed') return 'CONFIRMED';
  if (status === 'pending') return 'PENDING';
  return status.toUpperCase();
}

function statusColors(status: string): { bg: string; text: string } {
  if (status === 'completed') return { bg: 'rgba(52,211,153,0.18)', text: '#34D399' };
  if (status === 'confirmed') return { bg: 'rgba(168,198,127,0.18)', text: colors.success };
  if (status === 'pending') return { bg: 'rgba(232,167,71,0.18)', text: colors.warning };
  return { bg: 'rgba(155,149,144,0.18)', text: colors.textLight };
}

function dateBadgeLabel(start: Date, today: Date, tomorrow: Date): { top: string; bottom: string } {
  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  let top: string;
  if (isSameDay(start, today)) {
    top = 'TOD';
  } else if (isSameDay(start, tomorrow)) {
    top = 'TMR';
  } else {
    top = start.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase().slice(0, 3);
  }

  const bottom = start.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return { top, bottom };
}

function formatSelectedDateSubtitle(
  ymd: string | null,
  todayYmd: string,
  timezone: string | null,
): string | undefined {
  if (!ymd) return undefined;
  const [y, m, d] = ymd.split('-').map(Number);
  const anchor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || undefined,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(anchor);
    return ymd === todayYmd ? `Today · ${formatted}` : formatted;
  } catch {
    return ymd;
  }
}

export default function BookScreen() {
  const tabBarHeight = useBottomTabBarHeight();
  const navigation = useNavigation<MainTabScreenProps<'Book'>['navigation']>();
  const { showToast } = useToast();

  const scrollRef = useRef<ScrollViewType>(null);
  const summaryY = useRef<number>(0);

  const [calendarOpen, setCalendarOpen] = useState(false);
  const [bookingMode, setBookingMode] = useState<BookingMode>('lesson');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [selectedCoachId, setSelectedCoachId] = useState<string | null>(null);

  const { data: sessionTypes, isPending: sessionTypesPending } = useSessionTypes();
  const { hittingLesson, cageRental } = useMemo(
    () => resolveBookingSessionTypes(sessionTypes),
    [sessionTypes],
  );
  const selectedSessionType = bookingMode === 'cage' ? cageRental : hittingLesson;
  const selectedSessionTypeId = selectedSessionType?.id ?? null;

  const { kid, loading: familyLoading } = useSelectedKid();
  const activeLocationData = useActiveLocation();
  const timezone = activeLocationData.data?.timezone ?? null;
  const todayYmd = useMemo(() => todayInTimezone(timezone), [timezone]);

  // Default to today in the location's timezone so Mindbody-style slots load immediately
  useEffect(() => {
    if (!selectedDate) {
      setSelectedDate(todayYmd);
    }
  }, [selectedDate, todayYmd]);

  const effectiveDate = selectedDate ?? todayYmd;

  const {
    data: membership,
    weeklyRemaining,
    weeklyTotal,
    refetch: refetchMembership,
  } = useActiveMembership();
  const {
    data: eligibility,
    refetch: refetchEligibility,
  } = useBookingEligibility(kid?.id, selectedSlot?.start ?? null);
  const sessionsRemaining =
    eligibility?.sessions_remaining !== undefined && eligibility?.sessions_remaining !== null
      ? eligibility.sessions_remaining
      : membership?.sessions_remaining !== undefined && membership?.sessions_remaining !== null
        ? membership.sessions_remaining
        : null;

  const { data: familyWaitlist, refetch: refetchWaitlist } = useWaitlistEntries();
  const familyWaitlistBySlotKey = useMemo(() => {
    const map = new Map<string, number>();
    if (!selectedSessionTypeId) return map;
    for (const entry of familyWaitlist ?? []) {
      if (
        entry.session_type_id === selectedSessionTypeId &&
        (entry.status === 'waiting' || entry.status === 'notified')
      ) {
        map.set(entry.session_slot_key, entry.position);
      }
    }
    return map;
  }, [familyWaitlist, selectedSessionTypeId]);

  const familyWaitlistSlotKeys = useMemo(
    () => new Set(familyWaitlistBySlotKey.keys()),
    [familyWaitlistBySlotKey],
  );

  // Slot availability for the selected date — used for spot counts, full check, and waitlist
  const slotAvailability = useSlotAvailability(
    effectiveDate,
    selectedSessionTypeId,
    selectedSessionType?.type_category ?? null,
    timezone,
  );

  // Canonical slot key for the selected slot
  const selectedWaitlistSlotKey = selectedSlot
    ? `${selectedSlot.coach_id}_${new Date(selectedSlot.start).toISOString().replace(/\.\d{3}Z$/, 'Z')}`
    : null;

  const selectedSlotInfo = selectedWaitlistSlotKey
    ? slotAvailability.data?.get(selectedWaitlistSlotKey)
    : null;

  const selectedSlotStatus = useMemo(
    () => computeSlotSpotStatus(selectedSlotInfo, selectedSessionType?.capacity),
    [selectedSlotInfo, selectedSessionType?.capacity],
  );

  const slotIsFull = !!selectedSlot && selectedSlotStatus.isFull;
  const slotRemainingSpots = selectedSlot ? selectedSlotStatus.available : null;
  const existingWaitlistPosition = selectedWaitlistSlotKey
    ? (familyWaitlistBySlotKey.get(selectedWaitlistSlotKey) ?? null)
    : null;

  const { data: bookings, refetch: refetchBookings } = useFamilyBookings();
  const selfCheckInMut = useMemberSelfCheckIn();
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refetchBookings(),
        slotAvailability.refetch(),
        refetchMembership(),
        refetchEligibility(),
        refetchWaitlist(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [
    refetchBookings,
    slotAvailability,
    refetchMembership,
    refetchEligibility,
    refetchWaitlist,
  ]);

  const handleSelfCheckIn = useCallback(
    async (bookingId: string) => {
      setCheckingInId(bookingId);
      try {
        await selfCheckInMut.mutateAsync(bookingId);
        showToast('Checked in!');
      } catch (err) {
        showToast(formatSelfCheckInError(err));
      } finally {
        setCheckingInId(null);
      }
    },
    [selfCheckInMut, showToast],
  );

  const zoneOf = useGymZones();

  const upcoming = useMemo(() => {
    if (!bookings) return [];
    return bookings
      .filter(
        (b) =>
          b.status !== 'cancelled' &&
          b.status !== 'no_show' &&
          new Date(b.scheduled_start).getTime() >= nowMs - SELF_CHECK_IN_LATE_MS &&
          (!kid || b.kid_id === kid.id),
      )
      .sort(
        (a, b) =>
          new Date(a.scheduled_start).getTime() - new Date(b.scheduled_start).getTime(),
      )
      .slice(0, 3);
  }, [bookings, kid, nowMs]);

  const handleSelectMode = useCallback((mode: BookingMode) => {
    setBookingMode(mode);
    setSelectedSlot(null);
    setSelectedCoachId(null);
  }, []);

  const handleSelectDate = useCallback((d: string) => {
    setSelectedDate(d);
    setSelectedSlot(null);
    setSelectedCoachId(null);
  }, []);

  const handleSelectCalendarDate = useCallback((d: string) => {
    setSelectedDate(d);
    setSelectedSlot(null);
    setSelectedCoachId(null);
    setCalendarOpen(false);
  }, []);

  const scrollToSummary = useCallback(() => {
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: summaryY.current, animated: true });
    }, 80);
  }, []);

  const handleSelectSlot = useCallback(
    (slot: Slot, _eligible: string[]) => {
      setSelectedSlot(slot);
      // Always auto-assign coach — names are not shown to the member
      setSelectedCoachId(slot.coach_id);
      scrollToSummary();
    },
    [scrollToSummary],
  );

  const selectedSlotKey = selectedSlot
    ? `${selectedSlot.coach_id}|${selectedSlot.start}`
    : null;

  // When the keyboard opens (user tapped a field in the BAF form), scroll
  // to the end so the Confirm button stays visible above the keyboard.
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 100);
    });
    return () => sub.remove();
  }, []);

  const resetSelection = useCallback(() => {
    setSelectedSlot(null);
    setSelectedCoachId(null);
    setCalendarOpen(false);
  }, []);

  const handleBooked = useCallback(
    (formattedWhen: string) => {
      resetSelection();
      navigation.navigate('Home', { screen: 'HomeMain' });
      showToast(`Session booked for ${formattedWhen}`);
    },
    [navigation, resetSelection, showToast],
  );

  const handleWaitlistJoined = useCallback(
    (position: number) => {
      showToast(`You're #${position} on the waitlist!`);
    },
    [showToast],
  );

  const summaryLocked =
    !selectedSessionTypeId || !effectiveDate || !selectedSlot || !selectedCoachId;

  const sessionsTotal =
    eligibility?.sessions_total !== undefined && eligibility?.sessions_total !== null
      ? eligibility.sessions_total
      : membership?.sessions_total !== undefined && membership?.sessions_total !== null
        ? membership.sessions_total
        : null;

  const handleAddAthlete = useCallback(() => {
    navigation.navigate('Me', { screen: 'AddKid', params: { fromMe: true } });
  }, [navigation]);

  const handleUpdatePaymentMethod = useCallback(() => {
    navigation.navigate('Me', { screen: 'PaymentMethod' });
  }, [navigation]);

  const noAthlete = !familyLoading && !kid;
  const noLocation = !activeLocationData.isPending && !activeLocationData.data;

  const blockedMessage = noAthlete
    ? 'Add an athlete profile and activate a membership to book sessions or join waitlists.'
    : noLocation
      ? 'No facility location is linked to your account. Contact the front desk to complete setup.'
      : eligibility && !eligibility.eligible
        ? formatEligibilityBlockMessage(eligibility)
        : null;

  const blockedAction = noAthlete
    ? { label: 'Add Athlete', onPress: handleAddAthlete }
    : eligibility && !eligibility.eligible && eligibility.reason === 'membership_payment_overdue'
      ? { label: 'Update Payment Method', onPress: handleUpdatePaymentMethod }
      : null;

  const creditsLabel = (() => {
    if (blockedMessage) return null;
    const planType = eligibility?.plan_type ?? membership?.plan_type ?? null;
    const expiresLabel = formatShortDate(eligibility?.expires_at ?? membership?.expires_at);
    const effWeeklyTotal = eligibility?.weekly_total ?? weeklyTotal;
    const effWeeklyRemaining = eligibility?.weekly_remaining ?? weeklyRemaining;

    if (!planType) return null;
    if (planType === 'otc' && sessionsRemaining !== null && sessionsTotal !== null) {
      const base = `${sessionsRemaining} of ${sessionsTotal} credit${sessionsTotal === 1 ? '' : 's'} remaining`;
      return expiresLabel ? `${base} · Expires ${expiresLabel}` : base;
    }
    if (planType === 'eft') {
      if (effWeeklyTotal !== null && effWeeklyRemaining !== null) {
        return `${effWeeklyRemaining} of ${effWeeklyTotal} credit${effWeeklyTotal === 1 ? '' : 's'} this week`;
      }
      return 'Membership active';
    }
    return null;
  })();

  const selectedDateSubtitle = formatSelectedDateSubtitle(
    effectiveDate,
    todayYmd,
    timezone,
  );

  const modeUnavailable = !sessionTypesPending && !selectedSessionType;

  return (
    <SafeAreaView style={flowStyles.safe} edges={['top']}>
      <BookHeader />
      <KeyboardAvoidingView
        style={shellStyles.keyboardAvoid}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          ref={scrollRef}
          style={flowStyles.scroll}
          contentContainerStyle={[
            flowStyles.scrollContent,
            { paddingBottom: tabBarHeight + spacing['4xl'] },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.gold}
              colors={[colors.gold]}
            />
          }
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Eligibility / credit balance banner ----------------------------- */}
          {blockedMessage ? (
            <View style={shellStyles.blockedBanner} accessibilityRole="alert">
              <Text style={shellStyles.blockedTitle}>BOOKING UNAVAILABLE</Text>
              <Text style={shellStyles.blockedText}>{blockedMessage}</Text>
              {blockedAction ? (
                <Pressable
                  onPress={blockedAction.onPress}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    shellStyles.blockedActionBtn,
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <Text style={shellStyles.blockedActionText}>{blockedAction.label}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : creditsLabel ? (
            <View style={shellStyles.creditsBanner}>
              <Text style={shellStyles.creditsText}>{creditsLabel}</Text>
            </View>
          ) : null}

          {/* Session type selector: Hitting Lesson | Cage Rental ------------- */}
          <View style={shellStyles.modeWrap}>
            <SessionTypeSection
              selectedMode={bookingMode}
              onSelectMode={handleSelectMode}
            />
          </View>

          {/* Mindbody-style selectable date strip + top calendar trigger ----- */}
          <View style={flowStyles.section}>
            <DateStrip
              durationMinutes={selectedSessionType?.duration_minutes ?? null}
              selectedDate={effectiveDate}
              calendarOpen={calendarOpen}
              onSelectDate={handleSelectDate}
              onToggleCalendar={() => setCalendarOpen((v) => !v)}
            />

            {calendarOpen ? (
              <View style={shellStyles.topCalendarWrap}>
                <DateSection
                  title="Select a Date"
                  locked={!selectedSessionType}
                  durationMinutes={selectedSessionType?.duration_minutes ?? null}
                  selectedDate={effectiveDate}
                  onSelectDate={handleSelectCalendarDate}
                />
              </View>
            ) : null}
          </View>

          {/* Time slots for the selected date -------------------------------- */}
          <View style={flowStyles.section}>
            {modeUnavailable ? (
              <View style={shellStyles.emptyCard}>
                <CalendarIcon size={18} color={colors.gold} />
                <Text style={shellStyles.emptyText}>
                  {bookingMode === 'cage'
                    ? 'Cage rentals are not currently available at this location.'
                    : 'Hitting lessons are not currently available at this location.'}
                </Text>
              </View>
            ) : (
              <TimeSection
                title="Available Times"
                subtitle={selectedDateSubtitle}
                locked={!selectedSessionType}
                lockedHint="Loading session availability…"
                date={effectiveDate}
                sessionTypeId={selectedSessionTypeId}
                sessionTypeCapacity={selectedSessionType?.capacity ?? 1}
                durationMinutes={selectedSessionType?.duration_minutes ?? null}
                selectedSlotKey={selectedSlotKey}
                familyWaitlistSlotKeys={familyWaitlistSlotKeys}
                onSelectSlot={handleSelectSlot}
              />
            )}
          </View>

          {/* SUMMARY --------------------------------------------------------- */}
          <View
            style={flowStyles.section}
            onLayout={(e) => {
              summaryY.current = e.nativeEvent.layout.y;
            }}
          >
            <SummarySection
              locked={summaryLocked}
              lockedHint="Tap any time slot above to see your booking summary."
              sessionType={selectedSessionType}
              date={effectiveDate}
              slot={selectedSlot}
              selectedCoachId={selectedCoachId}
              slotIsFull={slotIsFull}
              slotRemainingSpots={slotRemainingSpots}
              waitlistCount={selectedSlotStatus.waitlistCount}
              waitlistCapacity={selectedSlotStatus.waitlistCapacity}
              existingWaitlistPosition={existingWaitlistPosition}
              onBooked={handleBooked}
              onWaitlistJoined={handleWaitlistJoined}
              onBafError={scrollToSummary}
              onAddAthlete={handleAddAthlete}
              onUpdatePaymentMethod={handleUpdatePaymentMethod}
            />
          </View>

          {/* YOUR UPCOMING --------------------------------------------------- */}
          <View style={flowStyles.section}>
            <Text style={shellStyles.sectionLabel}>YOUR UPCOMING</Text>
            {upcoming.length === 0 ? (
              <View style={shellStyles.emptyCard}>
                <CalendarIcon size={18} color={colors.gold} />
                <Text style={shellStyles.emptyText}>
                  No upcoming sessions. Pick a date and time above.
                </Text>
              </View>
            ) : (
              upcoming.map((b) => {
                // "Today" and the clock both follow the gym, not the phone.
                const zone = zoneOf(b.location_id);
                const badge = dateBadgeLabel(
                  gymWallDate(b.scheduled_start, zone),
                  gymWallDate(nowMs, zone),
                  gymWallDate(nowMs + 24 * 60 * 60 * 1000, zone),
                );
                const sc = statusColors(b.status ?? 'pending');
                const locationSub = b.location?.name ?? null;
                const checkedIn = isBookingCheckedIn(b);
                const showCheckIn = PARENT_SELF_CHECK_IN_ENABLED && canMemberSelfCheckIn(b, nowMs);
                const isCheckingIn = checkingInId === b.id;
                return (
                  <View key={b.id} style={shellStyles.upcomingCard}>
                    <Pressable
                      onPress={() =>
                        navigation.navigate('Me', {
                          screen: 'BookingDetail',
                          params: { bookingId: b.id },
                        })
                      }
                      style={({ pressed }) => [
                        shellStyles.upcomingRowInner,
                        pressed && { opacity: 0.85 },
                      ]}
                    >
                      <View style={shellStyles.dateBadge}>
                        <Text style={shellStyles.dateBadgeTop} numberOfLines={1}>
                          {badge.top}
                        </Text>
                        <Text
                          style={shellStyles.dateBadgeBottom}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                        >
                          {badge.bottom}
                        </Text>
                      </View>
                      <View style={shellStyles.upcomingMiddle}>
                        <Text style={shellStyles.upcomingTitle} numberOfLines={1}>
                          {b.session_type?.name ?? 'Session'}
                        </Text>
                        {locationSub ? (
                          <Text style={shellStyles.upcomingSub} numberOfLines={1}>
                            {locationSub}
                          </Text>
                        ) : null}
                      </View>
                      <View style={[shellStyles.statusPill, { backgroundColor: sc.bg }]}>
                        {checkedIn ? <CheckCircle size={12} color={sc.text} /> : null}
                        <Text style={[shellStyles.statusPillText, { color: sc.text }]}>
                          {statusLabel(b.status ?? 'pending')}
                        </Text>
                      </View>
                    </Pressable>
                    {showCheckIn ? (
                      <Pressable
                        onPress={() => void handleSelfCheckIn(b.id)}
                        disabled={isCheckingIn}
                        accessibilityRole="button"
                        accessibilityLabel={`Check in for ${b.session_type?.name ?? 'Session'}`}
                        style={({ pressed }) => [
                          shellStyles.selfCheckInBtn,
                          pressed && { opacity: 0.88 },
                          isCheckingIn && { opacity: 0.65 },
                        ]}
                      >
                        {isCheckingIn ? (
                          <ActivityIndicator size="small" color="#34D399" />
                        ) : (
                          <>
                            <CheckCircle size={16} color="#34D399" />
                            <Text style={shellStyles.selfCheckInBtnText}>Check In</Text>
                          </>
                        )}
                      </Pressable>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const shellStyles = StyleSheet.create({
  keyboardAvoid: {
    flex: 1,
  },
  sectionLabel: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wider,
    marginBottom: spacing.lg,
  },
  creditsBanner: {
    marginBottom: spacing.lg,
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.base,
    borderRadius: radius.xl,
    backgroundColor: 'rgba(241, 229, 173, 0.08)',
    borderWidth: 1,
    borderColor: colors.borderGold,
    alignItems: 'center',
  },
  creditsText: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.base,
    letterSpacing: tracking.wide,
    textAlign: 'center',
  },
  blockedBanner: {
    marginBottom: spacing.lg,
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: 'rgba(220, 76, 65, 0.14)',
    borderWidth: 1,
    borderColor: colors.danger,
    gap: spacing.xs,
  },
  blockedTitle: {
    color: colors.danger,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wider,
  },
  blockedText: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.base,
    lineHeight: 20,
  },
  blockedActionBtn: {
    alignSelf: 'flex-start',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.gold,
  },
  blockedActionText: {
    color: colors.dark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wide,
    textTransform: 'uppercase',
  },
  modeWrap: {
    marginBottom: spacing['2xl'],
  },
  topCalendarWrap: {
    marginTop: spacing.lg,
  },
  emptyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing['2xl'],
    backgroundColor: colors.dark,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
  },
  emptyText: {
    flex: 1,
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
  },
  upcomingCard: {
    padding: spacing['2xl'],
    backgroundColor: colors.dark,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.borderGold,
    marginBottom: spacing.lg,
    gap: spacing.lg,
  },
  upcomingRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  selfCheckInBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: '#065f46',
    backgroundColor: 'rgba(6,78,59,0.35)',
  },
  selfCheckInBtnText: {
    color: '#34D399',
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.md,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  dateBadge: {
    minWidth: 64,
    minHeight: 54,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.xl,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  dateBadgeTop: {
    color: colors.dark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.base,
    letterSpacing: tracking.wide,
    lineHeight: 18,
  },
  dateBadgeBottom: {
    color: colors.dark,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    lineHeight: 14,
    marginTop: 2,
  },
  upcomingMiddle: {
    flex: 1,
  },
  upcomingTitle: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.md,
  },
  upcomingSub: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.base,
    marginTop: 2,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.xxs,
    borderRadius: radius.full,
    flexShrink: 0,
  },
  statusPillText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    letterSpacing: tracking.wide,
  },
});
