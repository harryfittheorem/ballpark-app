import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AlertTriangle, Clock, ExternalLink, Info, Star } from 'lucide-react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useMembership } from '@/hooks/useMembership';
import { useFamily } from '@/hooks/useFamily';
import { fetchUpgradePlans, fetchScheduledCharges, type ScheduledCharge } from '@/api/membership';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import type { MeStackParamList } from '@/navigation/types';

const FACILITY_EMAIL = 'info@infinitehitting.com';

function formatDate(isoDate: string): string {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const d = new Date(isoDate + 'T00:00:00');
  return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function nextBillingDate(anchorDay: number | null, nextBillingAt: string | null): string {
  if (nextBillingAt) {
    const d = new Date(nextBillingAt);
    if (!isNaN(d.getTime()) && d > new Date()) return formatDate(d.toISOString().slice(0, 10));
  }
  if (!anchorDay) return '—';
  const now = new Date();
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), anchorDay);
  if (thisMonth > now) return formatDate(thisMonth.toISOString().slice(0, 10));
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, anchorDay);
  return formatDate(nextMonth.toISOString().slice(0, 10));
}

export default function MembershipDetailsScreen() {
  const { membership, loading, refresh } = useMembership();
  const { family } = useFamily();
  const navigation = useNavigation<NativeStackNavigationProp<MeStackParamList>>();

  const [hasUpgradePlans, setHasUpgradePlans] = useState(false);
  const [scheduledCharges, setScheduledCharges] = useState<ScheduledCharge[]>([]);

  // Re-fetch membership when returning from PaymentMethodScreen so the
  // payment_failed_at banner clears immediately on back-navigation.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  useEffect(() => {
    if (!membership || membership.status !== 'active' || membership.plan_type !== 'eft' || !family?.tenant_id) {
      setHasUpgradePlans(false);
      return;
    }
    void fetchUpgradePlans(family.tenant_id as string, membership.amount_cents)
      .then(plans => setHasUpgradePlans(plans.length > 0))
      .catch(() => setHasUpgradePlans(false));
  }, [membership, family?.tenant_id]);

  // Fetch scheduled charges for OTC memberships (split payment balance)
  useEffect(() => {
    if (!membership?.id || membership.plan_type !== 'otc') {
      setScheduledCharges([]);
      return;
    }
    void fetchScheduledCharges(membership.id)
      .then(charges => setScheduledCharges(charges))
      .catch(() => setScheduledCharges([]));
  }, [membership?.id, membership?.plan_type]);

  const pendingCharges = scheduledCharges.filter(c => c.status === 'pending');
  const failedCharges = scheduledCharges.filter(c => c.status === 'failed');

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.centered}>
          <ActivityIndicator color={colors.gold} size="large" />
        </View>
      </SafeAreaView>
    );
  }

  if (!membership) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.centered}>
          <Text style={styles.emptyTitle}>No active membership</Text>
          <Text style={styles.emptyBody}>
            You don't have an active membership on file. Visit us or give us a call — we'd love to get you set up!
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const isPaused = membership.status === 'paused';
  const isCancelled = membership.status === 'cancelled';
  const isPending = membership.status === 'pending_enrollment';
  const isPaymentFailed =
    !isCancelled && (membership.status === 'payment_overdue' || !!membership.payment_failed_at);
  const statusLabel = isCancelled
    ? 'Cancelled'
    : isPaymentFailed
      ? 'Payment Overdue'
      : isPaused
        ? 'Paused'
        : isPending
          ? 'Pending Enrollment'
          : 'Active';
  const statusTone: 'success' | 'gold' | 'danger' =
    isCancelled || isPaymentFailed ? 'danger' : isPaused || isPending ? 'gold' : 'success';
  const planTypeLabel = membership.plan_type === 'eft' ? 'Monthly EFT' : 'Session Pack';
  const amountLabel =
    membership.plan_type === 'eft'
      ? `$${(membership.amount_cents / 100).toFixed(2)}/mo`
      : `$${(membership.amount_cents / 100).toFixed(2)}`;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {isPaymentFailed ? (
          <TouchableOpacity
            style={styles.failedBanner}
            onPress={() => navigation.navigate('PaymentMethod')}
            activeOpacity={0.8}
          >
            <AlertTriangle size={18} color="#fff" />
            <View style={styles.failedBannerText}>
              <Text style={styles.failedBannerTitle}>Payment failed</Text>
              <Text style={styles.failedBannerBody}>Tap to update your card →</Text>
            </View>
          </TouchableOpacity>
        ) : null}

        {failedCharges.length > 0 ? (
          <View style={[styles.failedBanner, { backgroundColor: '#c0392b' }]}>
            <AlertTriangle size={16} color="#fff" />
            <View style={styles.failedBannerText}>
              <Text style={styles.failedBannerTitle}>Balance payment failed</Text>
              <Text style={styles.failedBannerBody}>
                ${(failedCharges[0]!.amount_cents / 100).toFixed(2)} due {failedCharges[0]!.charge_date} — please contact us to resolve.
              </Text>
            </View>
          </View>
        ) : null}

        {pendingCharges.length > 0 ? (
          <View style={styles.balanceDueBanner}>
            <Clock size={15} color={colors.gold} />
            <View style={{ flex: 1, marginLeft: spacing.sm }}>
              <Text style={styles.balanceDueTitle}>Balance payment scheduled</Text>
              <Text style={styles.balanceDueBody}>
                ${(pendingCharges[0]!.amount_cents / 100).toFixed(2)} will be collected automatically on {formatDate(pendingCharges[0]!.charge_date)}.
                {pendingCharges.length > 1 ? ` (+${pendingCharges.length - 1} more)` : ''}
              </Text>
            </View>
          </View>
        ) : null}

        <View style={styles.iconWrap}>
          <Star size={28} color={colors.gold} />
        </View>

        <View style={styles.card}>
          <DetailRow label="Plan" value={membership.plan_name} />
          <DetailRow label="Type" value={planTypeLabel} />
          <DetailRow label="Amount" value={amountLabel} />
          {membership.plan_type === 'eft' && !isCancelled && !isPending && (
            <DetailRow
              label="Next billing"
              value={
                isPaused
                  ? (membership.pause_end ? `Resumes ${formatDate(membership.pause_end)}` : '—')
                  : nextBillingDate(membership.billing_anchor_day, membership.next_billing_at)
              }
            />
          )}
          <DetailRow
            label="Status"
            value={statusLabel}
            valueTone={statusTone}
            last
          />
        </View>

        {membership.contract_url ? (
          <TouchableOpacity
            style={styles.contractLink}
            onPress={() => Linking.openURL(membership.contract_url!)}
            activeOpacity={0.7}
          >
            <ExternalLink size={14} color={colors.gold} />
            <Text style={styles.contractLinkText}>View Contract</Text>
          </TouchableOpacity>
        ) : null}

        {isPaused && membership.pause_end ? (
          <View style={styles.pauseNotice}>
            <Text style={styles.pauseNoticeText}>
              Your membership is paused until {formatDate(membership.pause_end)}. Billing resumes automatically on that date.
            </Text>
          </View>
        ) : null}

        {isCancelled ? (
          <View style={styles.pauseNotice}>
            <Text style={styles.pauseNoticeText}>
              Your membership has been cancelled and cannot be used to book sessions. Contact the front desk to reinstate your membership.
            </Text>
          </View>
        ) : null}

        {isPending ? (
          <View style={styles.pauseNotice}>
            <Text style={styles.pauseNoticeText}>
              Your membership enrollment is pending payment. Complete enrollment or contact the front desk to activate booking access.
            </Text>
          </View>
        ) : null}

        <View style={styles.infoBox}>
          <View style={styles.infoBoxHeader}>
            <Info size={16} color={colors.textMuted} />
            <Text style={styles.infoBoxTitle}>Making changes?</Text>
          </View>
          <Text style={styles.infoBoxBody}>
            To pause or cancel your membership, please{' '}
            <Text
              style={styles.emailLink}
              onPress={() => Linking.openURL(`mailto:${FACILITY_EMAIL}`)}
            >
              email us
            </Text>
            {' '}— we're happy to help!
          </Text>
          <Text style={styles.infoBoxContact}>
            📍 Infinite Hitting{'\n'}
            ✉️ {FACILITY_EMAIL}
          </Text>
        </View>

        {hasUpgradePlans && membership.status === 'active' ? (
          <TouchableOpacity
            style={styles.upgradeButton}
            onPress={() => navigation.navigate('UpgradeMembership')}
            activeOpacity={0.8}
          >
            <Text style={styles.upgradeButtonText}>Upgrade Plan</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function DetailRow({
  label,
  value,
  valueTone,
  last = false,
}: {
  label: string;
  value: string;
  valueTone?: 'success' | 'gold' | 'danger';
  last?: boolean;
}) {
  return (
    <View style={[styles.detailRow, last && styles.detailRowLast]}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text
        style={[
          styles.detailValue,
          valueTone === 'success' ? { color: colors.success } : null,
          valueTone === 'gold' ? { color: colors.gold } : null,
          valueTone === 'danger' ? { color: '#e74c3c' } : null,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  scroll: {
    padding: spacing['3xl'],
    paddingBottom: spacing['7xl'],
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['4xl'],
  },

  emptyTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.textOnDark,
    marginBottom: spacing.lg,
    textAlign: 'center',
  },
  emptyBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 22,
  },

  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: radius['3xl'],
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.borderGold,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: spacing['3xl'],
  },

  card: {
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius['2xl'],
    marginBottom: spacing.lg,
    overflow: 'hidden',
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing['2xl'],
    paddingHorizontal: spacing['2xl'],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  detailRowLast: {
    borderBottomWidth: 0,
  },
  detailLabel: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  detailValue: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.md,
    color: colors.textOnDark,
  },

  contractLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    alignSelf: 'flex-start',
    marginBottom: spacing['2xl'],
    paddingVertical: spacing.xs,
  },
  contractLinkText: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.gold,
    textDecorationLine: 'underline',
  },

  pauseNotice: {
    backgroundColor: `${colors.gold}18`,
    borderWidth: 1,
    borderColor: `${colors.gold}44`,
    borderRadius: radius.xl,
    padding: spacing['2xl'],
    marginBottom: spacing['3xl'],
  },
  pauseNoticeText: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    lineHeight: 20,
  },

  infoBox: {
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius['2xl'],
    padding: spacing['2xl'],
    marginBottom: spacing['3xl'],
  },
  infoBoxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  infoBoxTitle: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.md,
    color: colors.textOnDark,
  },
  infoBoxBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    lineHeight: 20,
    marginBottom: spacing.lg,
  },
  emailLink: {
    color: colors.gold,
    textDecorationLine: 'underline',
  },
  infoBoxContact: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    lineHeight: 22,
  },

  upgradeButton: {
    borderWidth: 1.5,
    borderColor: colors.gold,
    borderRadius: radius['2xl'],
    paddingVertical: spacing['2xl'],
    alignItems: 'center',
  },
  upgradeButtonText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.md,
    color: colors.gold,
    letterSpacing: tracking.wide,
    textTransform: 'uppercase',
  },

  failedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    backgroundColor: '#c0392b',
    borderRadius: radius.xl,
    padding: spacing['2xl'],
    marginBottom: spacing['3xl'],
  },
  failedBannerText: {
    flex: 1,
  },
  failedBannerTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.md,
    color: '#fff',
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
    marginBottom: 2,
  },
  failedBannerBody: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: 'rgba(255,255,255,0.85)',
  },

  balanceDueBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: `${colors.gold}12`,
    borderWidth: 1,
    borderColor: `${colors.gold}40`,
    borderRadius: radius.xl,
    padding: spacing['2xl'],
    marginBottom: spacing['3xl'],
  },
  balanceDueTitle: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
    marginBottom: 2,
  },
  balanceDueBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    lineHeight: 19,
  },
});
