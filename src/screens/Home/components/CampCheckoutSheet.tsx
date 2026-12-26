import { StripeProvider, useStripe } from '@stripe/stripe-react-native';
import { Calendar, CheckCircle2, CreditCard, MapPin, Users, WifiOff, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  confirmCampCheckout,
  createCampCheckoutIntent,
  type CampCheckoutIntentResponse,
  type FamilyUpcomingCamp,
} from '@/api/homeFeed';
import { Button } from '@/components/ui/Button';
import { paymentReference } from '@/owner/enrollReceipt';
import { SuccessConfirmationModal } from '@/screens/Owner/SuccessConfirmationModal';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { ownerDark } from '@/theme/ownerBright';
import { errorMessage } from '@/utils/error';

import { gymWallDate } from '@/utils/gymTime';
import { useGymZones } from '@/hooks/useGymZones';

type Props = {
  camp: FamilyUpcomingCamp | null;
  kidId: string;
  kidFirstName: string;
  onClose: () => void;
  onEnrolled: () => void;
};

function makeIdempotencyKey(eventId: string, kidId: string): string {
  const rand = 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
  return `camp-${eventId.slice(0, 8)}-${kidId.slice(0, 8)}-${rand}`;
}

function formatDayWindow(startsAt: string, endsAt: string, timeZone: string): string {
  const start = gymWallDate(startsAt, timeZone);
  const end = gymWallDate(endsAt, timeZone);
  const datePart = start.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const startTime = start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const endTime = end.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${datePart} · ${startTime} – ${endTime}`;
}

/**
 * Inner presenter mounted inside a nested `<StripeProvider stripeAccountId={...}>`
 * so PaymentSheet operates directly against the location's connected Stripe account.
 */
function CampPaymentSheetPresenter({
  intent,
  onSuccess,
  onCancel,
  onError,
}: {
  intent: CampCheckoutIntentResponse;
  onSuccess: () => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const launchedRef = useRef(false);

  useEffect(() => {
    if (launchedRef.current) return;
    launchedRef.current = true;

    async function launch() {
      if (!intent.client_secret || !intent.customer_id || !intent.ephemeral_key_secret) {
        onError('Payment session details were incomplete. Please try again.');
        return;
      }

      const { error: initError } = await initPaymentSheet({
        merchantDisplayName: 'Clubhouse by Infinite Hitting',
        paymentIntentClientSecret: intent.client_secret,
        customerId: intent.customer_id,
        customerEphemeralKeySecret: intent.ephemeral_key_secret,
        style: 'alwaysDark',
        appearance: {
          colors: {
            primary: '#E8A747',
            background: '#1C1B1A',
            componentBackground: '#2D2B2A',
            componentBorder: '#3A3836',
            componentDivider: '#3A3836',
            primaryText: '#FAF6E8',
            secondaryText: '#A8A29E',
            componentText: '#FAF6E8',
            placeholderText: '#78716C',
            icon: '#E8A747',
            error: '#EF4444',
          },
        },
      });

      if (initError) {
        onError(initError.localizedMessage ?? initError.message ?? 'Payment setup failed.');
        return;
      }

      const { error: presentError } = await presentPaymentSheet();
      if (presentError) {
        if (presentError.code === 'Canceled') {
          onCancel();
          return;
        }
        onError(presentError.localizedMessage ?? presentError.message ?? 'Payment failed.');
        return;
      }

      onSuccess();
    }

    void launch();
  }, [initPaymentSheet, presentPaymentSheet, intent, onSuccess, onCancel, onError]);

  return (
    <View style={styles.presentingWrap}>
      <ActivityIndicator color={colors.gold} size="small" />
      <Text style={styles.presentingText}>Opening secure Stripe checkout…</Text>
    </View>
  );
}

export default function CampCheckoutSheet({
  camp,
  kidId,
  kidFirstName,
  onClose,
  onEnrolled,
}: Props) {
  const zoneOf = useGymZones();
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [activeIntent, setActiveIntent] = useState<CampCheckoutIntentResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [enrolled, setEnrolled] = useState<{ bookings: number; paymentIntentId: string | null } | null>(null);
  const idempotencyRef = useRef<{ campId: string; kidId: string; key: string } | null>(null);

  useEffect(() => {
    setLoading(false);
    setConfirming(false);
    setActiveIntent(null);
    setErrorMsg(null);
    setEnrolled(null);
  }, [camp?.id, kidId]);

  const finishConfirmation = useCallback(
    async (intent: CampCheckoutIntentResponse) => {
      setActiveIntent(null);
      setConfirming(true);
      setErrorMsg(null);
      try {
        const res = await confirmCampCheckout({
          checkoutIntentId: intent.checkout_intent_id,
          paymentIntentId: intent.payment_intent_id,
        });
        setEnrolled({ bookings: res.booking_ids.length, paymentIntentId: intent.payment_intent_id ?? null });
        onEnrolled();
      } catch (err) {
        setErrorMsg(errorMessage(err));
      } finally {
        setConfirming(false);
      }
    },
    [onEnrolled],
  );

  const handleStartCheckout = useCallback(async () => {
    if (!camp) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      if (
        !idempotencyRef.current ||
        idempotencyRef.current.campId !== camp.id ||
        idempotencyRef.current.kidId !== kidId
      ) {
        idempotencyRef.current = {
          campId: camp.id,
          kidId,
          key: makeIdempotencyKey(camp.id, kidId),
        };
      }

      const intent = await createCampCheckoutIntent({
        eventId: camp.id,
        kidId,
        idempotencyKey: idempotencyRef.current.key,
      });

      if (intent.already_enrolled) {
        // Nothing was taken by this tap, so the pop-up states no payment.
        setEnrolled({ bookings: camp.days.length, paymentIntentId: null });
        onEnrolled();
        return;
      }

      if (intent.payment_status === 'succeeded') {
        await finishConfirmation(intent);
        return;
      }

      setActiveIntent(intent);
    } catch (err) {
      setErrorMsg(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [camp, kidId, onEnrolled, finishConfirmation]);

  if (!camp) return null;

  const priceFormatted = `$${(camp.price_cents / 100).toFixed(2)}`;
  const soldOut = camp.remaining_spots <= 0;
  const disabled = loading || confirming || soldOut || camp.already_enrolled || !camp.stripe_ready;

  if (enrolled) {
    const paid = enrolled.paymentIntentId;
    const rows: Array<[string, string, string | null]> = [
      ['who', 'Athlete', kidFirstName],
      ['item', 'Registered for', camp.name],
      ['sessions', 'Sessions added', `${enrolled.bookings} ${enrolled.bookings === 1 ? 'session' : 'daily sessions'}`],
      ['amount', 'Paid', paid ? priceFormatted : null],
      ['method', 'Paid with', paid ? 'Card' : null],
      ['receipt', 'Receipt', paid ? paymentReference('', paid) : null],
    ];
    return (
      <Modal visible transparent animationType="fade" onRequestClose={onClose}>
        <SuccessConfirmationModal
          testID="camp-success"
          embedded
          visible
          palette={ownerDark}
          title="You’re enrolled!"
          subtitle="The camp days are on your upcoming schedule."
          details={rows.flatMap(([key, label, value]) => (value ? [{ label, value, testID: `camp-success-${key}` }] : []))}
          dismissOnBackdrop={false}
          onPrimary={onClose}
        />
      </Modal>
    );
  }

  return (
    <Modal visible={!!camp} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>{camp.offering_category.toUpperCase()} CHECKOUT</Text>
              <Text style={styles.title} numberOfLines={2}>
                {camp.name}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <X size={20} color={colors.textLight} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {camp.description ? <Text style={styles.desc}>{camp.description}</Text> : null}

            <View style={styles.metaCard}>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Athlete</Text>
                <Text style={styles.metaValue}>{kidFirstName}</Text>
              </View>
              <View style={styles.metaRow}>
                <View style={styles.metaIconLabel}>
                  <MapPin size={14} color={colors.gold} />
                  <Text style={styles.metaLabel}>Location</Text>
                </View>
                <Text style={styles.metaValue}>{camp.location_name}</Text>
              </View>
              <View style={styles.metaRow}>
                <View style={styles.metaIconLabel}>
                  <Users size={14} color={colors.gold} />
                  <Text style={styles.metaLabel}>Availability</Text>
                </View>
                <Text style={styles.metaValue}>
                  {soldOut
                    ? 'Sold Out'
                    : `${camp.remaining_spots} of ${camp.capacity} spots left`}
                </Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Total</Text>
                <Text style={styles.priceValue}>{priceFormatted}</Text>
              </View>
            </View>

            <View style={styles.daysBlock}>
              <View style={styles.daysHeader}>
                <Calendar size={14} color={colors.gold} />
                <Text style={styles.daysTitle}>
                  SCHEDULE ({camp.days.length} {camp.days.length === 1 ? 'DAY' : 'DAYS'})
                </Text>
              </View>
              {camp.days.map((day) => (
                <View key={day.id} style={styles.dayRow}>
                  <Text style={styles.dayBadge}>Day {day.day_number}</Text>
                  <Text style={styles.dayText}>{formatDayWindow(day.starts_at, day.ends_at, zoneOf(camp.location_id))}</Text>
                </View>
              ))}
            </View>

            {!camp.stripe_ready ? (
              <View style={styles.banner}>
                <WifiOff size={18} color={colors.textMuted} />
                <Text style={styles.bannerText}>
                  Online card checkout is not yet enabled at {camp.location_name}. Please register at the front desk.
                </Text>
              </View>
            ) : null}

            {camp.already_enrolled ? (
              <View style={styles.enrolledBanner}>
                <CheckCircle2 size={18} color={colors.gold} />
                <Text style={styles.enrolledBannerText}>
                  {kidFirstName} is already enrolled in this {camp.offering_category}.
                </Text>
              </View>
            ) : null}

            {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

            {confirming ? (
              <View style={styles.presentingWrap}>
                <ActivityIndicator color={colors.gold} size="small" />
                <Text style={styles.presentingText}>Confirming enrollment &amp; creating daily bookings…</Text>
              </View>
            ) : null}

            {activeIntent && activeIntent.publishable_key ? (
              <StripeProvider
                publishableKey={activeIntent.publishable_key}
                stripeAccountId={activeIntent.connected_account_id || undefined}
                urlScheme="ballpark"
              >
                <CampPaymentSheetPresenter
                  intent={activeIntent}
                  onSuccess={() => void finishConfirmation(activeIntent)}
                  onCancel={() => setActiveIntent(null)}
                  onError={(msg) => {
                    setActiveIntent(null);
                    setErrorMsg(msg);
                  }}
                />
              </StripeProvider>
            ) : null}

            <View style={styles.actions}>
              {!camp.already_enrolled ? (
                <Button
                  label={
                    loading
                      ? 'Starting checkout…'
                      : soldOut
                        ? 'Sold Out'
                        : `Pay ${priceFormatted} & Enroll`
                  }
                  leftIcon={
                    <CreditCard
                      size={18}
                      color={disabled ? colors.textMuted : colors.dark}
                    />
                  }
                  onPress={() => void handleStartCheckout()}
                  loading={loading}
                  disabled={disabled || !!activeIntent}
                  fullWidth
                />
              ) : null}
              <Button label="Close" variant="secondary" onPress={onClose} fullWidth />
            </View>

            <Text style={styles.disclaimer}>
              Payments are processed securely by Stripe. Enrollment and daily camp sessions are added automatically upon confirmation.
            </Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.65)' },
  sheet: {
    backgroundColor: colors.darker,
    borderTopLeftRadius: radius['3xl'],
    borderTopRightRadius: radius['3xl'],
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.borderGold,
    maxHeight: '86%',
    paddingBottom: spacing['4xl'],
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing['2xl'],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  eyebrow: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: tracking.wider,
  },
  title: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.textOnDark,
    marginTop: 2,
  },
  closeBtn: { padding: spacing.xs },
  body: {
    padding: spacing['3xl'],
    gap: spacing['2xl'],
  },
  desc: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textLight,
    lineHeight: 21,
  },
  metaCard: {
    backgroundColor: colors.dark,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing['2xl'],
    gap: spacing.md,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaIconLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaLabel: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },
  metaValue: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.md,
    color: colors.textOnDark,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.xs,
  },
  priceValue: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['2xl'],
    color: colors.gold,
  },
  daysBlock: {
    gap: spacing.sm,
  },
  daysHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  daysTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: tracking.wider,
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.dark,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  dayBadge: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    textTransform: 'uppercase',
    minWidth: 46,
  },
  dayText: {
    flex: 1,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textOnDark,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.dark,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  bannerText: {
    flex: 1,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    lineHeight: 19,
  },
  enrolledBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: 'rgba(232,167,71,0.1)',
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderGold,
    padding: spacing.lg,
  },
  enrolledBannerText: {
    flex: 1,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
  },
  errorText: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.danger,
    textAlign: 'center',
  },
  presentingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
  presentingText: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textLight,
  },
  actions: {
    gap: spacing.md,
  },
  disclaimer: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 17,
  },
});
