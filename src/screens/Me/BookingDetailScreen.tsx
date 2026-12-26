/**
 * BookingDetailScreen — full info for a single booking + policy-aware cancel.
 *
 * Cancellation flow:
 *  1. User taps "Cancel booking"
 *  2. App calls cancel_booking RPC (no override) via useCancelBookingPolicy
 *  3a. { ok: true } → queries invalidated, navigate back
 *  3b. { code: 'LATE_CANCEL' } → bottom sheet shown with policy + fee
 *        "Go Back"       — dismiss, booking unchanged
 *        "Cancel Anyway" — re-calls RPC with override=true
 */

import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { CheckCircle, ChevronLeft } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { gymWallDate } from '@/utils/gymTime';
import { useGymZones } from '@/hooks/useGymZones';
import { SkeletonDetail } from '@/components/ui/Skeleton';
import type { FamilyBooking } from '@/api/bookings';
import { useBooking } from '@/hooks/useBooking';
import { useCancelBookingPolicy } from '@/hooks/useCancelBookingPolicy';
import { useMemberSelfCheckIn } from '@/hooks/useMemberSelfCheckIn';
import type { MeStackParamList, MeStackScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { errorMessage } from '@/utils/error';
import {
  canMemberSelfCheckIn,
  PARENT_SELF_CHECK_IN_ENABLED,
  formatSelfCheckInError,
  isBookingCheckedIn,
} from '@/utils/selfCheckIn';

import StatusBadge from './components/StatusBadge';

type Nav = MeStackScreenProps<'BookingDetail'>['navigation'];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

function formatLongDate(iso: string, timeZone: string): string {
  const d = gymWallDate(iso, timeZone);
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function formatTime(iso: string, timeZone: string): string {
  const d = gymWallDate(iso, timeZone);
  const h24 = d.getHours();
  const m = d.getMinutes().toString().padStart(2, '0');
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${m} ${period}`;
}

function formatTimeRange(startISO: string, endISO: string, timeZone: string): string {
  return `${formatTime(startISO, timeZone)} – ${formatTime(endISO, timeZone)}`;
}

function isCancellable(b: FamilyBooking): boolean {
  if (b.status !== 'confirmed' && b.status !== 'pending') return false;
  return new Date(b.scheduled_start).getTime() > Date.now();
}

function formatFeeDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.fieldValue}>{value}</Text>
    </View>
  );
}

type LateSheet = {
  window_hours: number;
  fee_cents: number;
  pendingReason?: string;
};

export default function BookingDetailScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<MeStackParamList, 'BookingDetail'>>();
  const { bookingId } = route.params;

  const { data: booking, isPending, isError, error, refetch } = useBooking(bookingId);
  const zoneOf = useGymZones();
  const cancelMut = useCancelBookingPolicy();
  const selfCheckInMut = useMemberSelfCheckIn();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [lateSheet, setLateSheet] = useState<LateSheet | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const handleSelfCheckIn = useCallback(async () => {
    setCheckInError(null);
    try {
      await selfCheckInMut.mutateAsync(bookingId);
    } catch (err) {
      setCheckInError(formatSelfCheckInError(err));
    }
  }, [bookingId, selfCheckInMut]);

  useLayoutEffect(() => {
    const handleBack = () => {
      // If there is a screen before BookingDetail in the Me stack (e.g. the
      // user came from BookingsListScreen), go back to it normally.
      // Otherwise (cross-tab navigation from Home/Book), stay in the Me tab
      // and land on the main screen instead of jumping to another tab.
      const state = navigation.getState();
      if (state && state.index > 0) {
        navigation.goBack();
      } else {
        navigation.navigate('MeHome');
      }
    };

    navigation.setOptions({
      headerLeft: () => (
        <Pressable
          onPress={handleBack}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={{ paddingRight: 8, justifyContent: 'center' }}
        >
          <ChevronLeft size={24} color={colors.gold} />
        </Pressable>
      ),
    });
  }, [navigation]);

  const cancellable = useMemo(() => (booking ? isCancellable(booking) : false), [booking]);

  const performCancel = (reason?: string, override = false) => {
    setSubmitError(null);
    cancelMut.mutate(
      { bookingId, reason, override },
      {
        onSuccess: (result) => {
          if ('ok' in result && result.ok) {
            navigation.goBack();
            return;
          }
          if ('code' in result && result.code === 'LATE_CANCEL') {
            setLateSheet({
              window_hours: (result as { window_hours: number }).window_hours,
              fee_cents: (result as { fee_cents: number }).fee_cents,
              pendingReason: reason,
            });
            return;
          }
          if ('code' in result) {
            setSubmitError((result as { message: string }).message);
          }
        },
        onError: (err) => setSubmitError(errorMessage(err)),
      },
    );
  };

  const handleCancelPress = () => {
    if (Platform.OS === 'ios' && typeof Alert.prompt === 'function') {
      Alert.prompt(
        'Reason (optional)',
        'Let your coach know why if you want.',
        [
          { text: 'Skip', style: 'cancel', onPress: () => performCancel() },
          { text: 'Send', onPress: (text?: string) => performCancel(text) },
        ],
        'plain-text',
      );
    } else {
      performCancel();
    }
  };

  const handleCancelAnyway = () => {
    const reason = lateSheet?.pendingReason;
    setLateSheet(null);
    performCancel(reason, true);
  };

  if (isPending) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <SkeletonDetail rows={4} />
      </SafeAreaView>
    );
  }

  if (isError || !booking) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.centered}>
          <Text style={styles.errorTitle}>Couldn&apos;t load booking</Text>
          <Text style={styles.errorMessage}>
            {isError ? errorMessage(error) : 'This booking is no longer available.'}
          </Text>
          <TouchableOpacity onPress={() => refetch()} style={styles.retryBtn}>
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const kidName = booking.kid
    ? `${booking.kid.first_name} ${booking.kid.last_name}`.trim()
    : 'Unknown kid';
  const coachName = booking.coach
    ? `Coach ${booking.coach.first_name} ${booking.coach.last_name}`.trim()
    : 'Coach TBD';
  const locationName = booking.location?.name ?? 'Location TBD';
  const sessionLabel = booking.session_type
    ? `${booking.session_type.name} · ${booking.session_type.duration_minutes} min`
    : 'Session';

  const checkedIn = isBookingCheckedIn(booking);
  const showSelfCheckIn = PARENT_SELF_CHECK_IN_ENABLED && canMemberSelfCheckIn(booking, nowMs);

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.gold}
            colors={[colors.gold]}
          />
        }
      >
        <View style={styles.headerRow}>
          <Text style={styles.title}>{sessionLabel}</Text>
          <StatusBadge status={booking.status} />
        </View>

        <Text style={styles.dateLine}>{formatLongDate(booking.scheduled_start, zoneOf(booking.location_id))}</Text>
        <Text style={styles.timeLine}>
          {formatTimeRange(booking.scheduled_start, booking.scheduled_end, zoneOf(booking.location_id))}
        </Text>

        {checkedIn ? (
          <View style={styles.checkedInBanner} accessibilityRole="text">
            <CheckCircle size={18} color="#34D399" />
            <Text style={styles.checkedInBannerText}>
              {booking.attended_at
                ? `Checked In · ${formatTime(booking.attended_at, zoneOf(booking.location_id))}`
                : 'Checked In'}
            </Text>
          </View>
        ) : showSelfCheckIn ? (
          <View style={styles.checkInWrap}>
            <TouchableOpacity
              onPress={() => void handleSelfCheckIn()}
              style={[styles.checkInBtn, selfCheckInMut.isPending && styles.cancelBtnDisabled]}
              disabled={selfCheckInMut.isPending}
              accessibilityRole="button"
              accessibilityLabel="Check In"
            >
              {selfCheckInMut.isPending ? (
                <ActivityIndicator color="#34D399" />
              ) : (
                <>
                  <CheckCircle size={18} color="#34D399" />
                  <Text style={styles.checkInBtnText}>Check In</Text>
                </>
              )}
            </TouchableOpacity>
            {checkInError ? (
              <Text style={styles.inlineError}>{checkInError}</Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.card}>
          <Field label="Athlete" value={kidName} />
          <Field label="Coach" value={coachName} />
          <Field label="Location" value={locationName} />
          {booking.cage_number != null ? (
            <Field label="Cage" value={`#${booking.cage_number}`} />
          ) : null}
          {booking.session_type?.type_category ? (
            <Field
              label="Type"
              value={
                booking.session_type.type_category.charAt(0).toUpperCase() +
                booking.session_type.type_category.slice(1)
              }
            />
          ) : null}
          {booking.notes ? <Field label="Notes" value={booking.notes} /> : null}
        </View>

        {booking.status === 'cancelled' ? (
          <View style={styles.card}>
            <Field
              label="Cancelled"
              value={booking.cancelled_at ? formatLongDate(booking.cancelled_at, zoneOf(booking.location_id)) : '—'}
            />
            {booking.cancellation_reason ? (
              <Field label="Reason" value={booking.cancellation_reason} />
            ) : null}
          </View>
        ) : null}

        {cancellable ? (
          <>
            <TouchableOpacity
              onPress={handleCancelPress}
              style={[styles.cancelBtn, cancelMut.isPending && styles.cancelBtnDisabled]}
              disabled={cancelMut.isPending}
            >
              {cancelMut.isPending ? (
                <ActivityIndicator color={colors.danger} />
              ) : (
                <Text style={styles.cancelText}>Cancel booking</Text>
              )}
            </TouchableOpacity>
            {submitError ? (
              <Text style={styles.inlineError}>{submitError}</Text>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {/* Late cancellation warning bottom sheet */}
      <Modal
        visible={lateSheet !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setLateSheet(null)}
      >
        <Pressable style={styles.sheetOverlay} onPress={() => setLateSheet(null)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Cancellation Policy</Text>
            <Text style={styles.sheetBody}>
              This booking is within the{' '}
              <Text style={styles.sheetEmphasis}>
                {lateSheet?.window_hours}-hour cancellation window
              </Text>
              .
              {lateSheet?.fee_cents && lateSheet.fee_cents > 0
                ? ` A late cancellation fee of ${formatFeeDollars(lateSheet.fee_cents)} may be collected at the front desk.`
                : ' No fee applies, but your coach has limited time to fill the slot.'}
            </Text>
            <Text style={styles.sheetSubtext}>
              You can go back and keep this booking, or cancel it anyway.
            </Text>
            <View style={styles.sheetActions}>
              <TouchableOpacity
                style={styles.sheetBackBtn}
                onPress={() => setLateSheet(null)}
              >
                <Text style={styles.sheetBackText}>Go Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sheetCancelBtn, cancelMut.isPending && styles.cancelBtnDisabled]}
                onPress={handleCancelAnyway}
                disabled={cancelMut.isPending}
              >
                {cancelMut.isPending ? (
                  <ActivityIndicator color={colors.danger} size="small" />
                ) : (
                  <Text style={styles.sheetCancelText}>Cancel Anyway</Text>
                )}
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  content: {
    padding: spacing['3xl'],
    paddingBottom: spacing['6xl'],
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['4xl'],
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  title: {
    flex: 1,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['2xl'],
    color: colors.textOnDark,
    marginRight: spacing.lg,
  },
  dateLine: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.lg,
    color: colors.gold,
  },
  timeLine: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textLight,
    marginBottom: spacing['3xl'],
  },
  checkedInBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing['2xl'],
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: '#065f46',
    backgroundColor: 'rgba(6,78,59,0.28)',
    marginBottom: spacing['2xl'],
  },
  checkedInBannerText: {
    color: '#34D399',
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.md,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  checkInWrap: {
    marginBottom: spacing['2xl'],
  },
  checkInBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderColor: '#065f46',
    backgroundColor: 'rgba(6,78,59,0.35)',
    borderWidth: 1,
    borderRadius: radius.xl,
    paddingVertical: spacing['2xl'],
  },
  checkInBtnText: {
    color: '#34D399',
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.lg,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  card: {
    backgroundColor: colors.darker,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius['2xl'],
    padding: spacing['2xl'],
    marginBottom: spacing['2xl'],
  },
  field: {
    marginBottom: spacing.lg,
  },
  fieldLabel: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
    marginBottom: spacing.xs,
  },
  fieldValue: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.lg,
  },
  cancelBtn: {
    marginTop: spacing.lg,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing['3xl'],
    alignItems: 'center',
  },
  cancelBtnDisabled: {
    opacity: 0.6,
  },
  cancelText: {
    color: colors.danger,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.lg,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  inlineError: {
    color: colors.danger,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    marginTop: spacing.lg,
    textAlign: 'center',
  },
  errorTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.danger,
    marginBottom: spacing.sm,
  },
  errorMessage: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textLight,
    textAlign: 'center',
    marginBottom: spacing['3xl'],
  },
  retryBtn: {
    borderColor: colors.gold,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing['2xl'],
    paddingHorizontal: spacing['4xl'],
  },
  retryText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.md,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },

  // Late cancel bottom sheet
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.darker,
    borderTopLeftRadius: radius['3xl'],
    borderTopRightRadius: radius['3xl'],
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.border,
    padding: spacing['3xl'],
    paddingBottom: spacing['6xl'],
  },
  sheetHandle: {
    width: 40,
    height: 4,
    backgroundColor: colors.border,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: spacing['3xl'],
  },
  sheetTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['2xl'],
    color: colors.textOnDark,
    marginBottom: spacing.lg,
  },
  sheetBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textLight,
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  sheetEmphasis: {
    fontFamily: fontFamilies.interBold,
    color: colors.danger,
  },
  sheetSubtext: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    marginBottom: spacing['4xl'],
  },
  sheetActions: {
    flexDirection: 'row',
    gap: spacing.lg,
  },
  sheetBackBtn: {
    flex: 1,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing['2xl'],
    alignItems: 'center',
  },
  sheetBackText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.md,
  },
  sheetCancelBtn: {
    flex: 1,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing['2xl'],
    alignItems: 'center',
  },
  sheetCancelText: {
    color: colors.danger,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.md,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
});
