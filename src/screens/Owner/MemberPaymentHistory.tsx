import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { moneyExact } from '@/owner/money';
import { formatDisputeLabel } from '@/owner/memberDetail';
import type { MemberDetailData, MemberPaymentEvent } from '@/owner/types';
import { fontFamilies } from '@/theme';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';

import { Pill } from './chrome';

export function DeclinedPaymentBanner({
  detail,
  retrying,
  onRetry,
}: {
  detail: MemberDetailData;
  retrying: boolean;
  onRetry: () => void;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  if (!detail.hasDeclinedPayment) return null;

  const failed = detail.latestFailedPayment;
  const subtitle = failed
    ? `${moneyExact(Math.round(failed.amount * 100))} declined on ${failed.date}${failed.errorCode ? ` · ${failed.errorCode}` : ''}`
    : 'This membership has an overdue or declined invoice.';

  return (
    <View testID="declined-payment-banner" style={styles.banner}>
      <View style={styles.bannerCopy}>
        <Text style={styles.bannerTitle}>Payment Declined / Overdue</Text>
        <Text style={styles.bannerSub}>{subtitle}</Text>
      </View>
      {detail.membershipId ? (
        <Pill
          testID="profile-retry-payment"
          label={retrying ? 'Retrying…' : 'Retry Payment'}
          tone="danger"
          onPress={onRetry}
          disabled={retrying}
        />
      ) : null}
    </View>
  );
}

export function MemberPaymentHistory({
  payments,
  lifetimeDollars,
  cardLabel,
}: {
  payments: MemberPaymentEvent[];
  lifetimeDollars: number | null;
  cardLabel: string | null;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  return (
    <View testID="profile-payment-history">
      <View style={styles.sectionHead}>
        <Text style={styles.section}>Payment History{lifetimeDollars == null ? '' : ` · $${lifetimeDollars.toLocaleString()} lifetime`}</Text>
        <Text style={styles.meta}>{cardLabel ?? 'No card on file'}</Text>
      </View>

      {payments.length === 0 ? (
        <Text style={styles.empty}>No payment activity recorded yet.</Text>
      ) : (
        payments.map((payment) => {
          const statusStyle = payment.status === 'paid'
            ? styles.badgeSuccess
            : payment.status === 'failed'
              ? styles.badgeDanger
              : styles.badgeWarning;
          const statusTextStyle = payment.status === 'paid'
            ? styles.badgeTextSuccess
            : payment.status === 'failed'
              ? styles.badgeTextDanger
              : styles.badgeTextWarning;
          const statusLabel = payment.status === 'failed'
            ? 'Declined'
            : payment.status === 'refunded'
              ? 'Refunded'
              : payment.status === 'paid'
                ? 'Paid'
                : String(payment.status).replace(/_/g, ' ');
          const adjustments = payment.adjustments ?? [];

          return (
            <View key={payment.id} testID={`payment-${payment.id}`} style={styles.card}>
              <View style={styles.row}>
                <View style={styles.copy}>
                  <Text style={styles.amount}>${payment.amount.toFixed(2)}</Text>
                  <Text style={styles.meta}>
                    {payment.date} · {payment.method}
                    {'packageName' in payment ? ` · ${String(payment.packageName)}` : payment.plan ? ` · ${payment.plan}` : ''}
                    {payment.reference ? ` · ${payment.reference}` : ''}
                    {payment.status === 'failed' && payment.errorCode ? ` · ${payment.errorCode}` : ''}
                  </Text>
                </View>
                <View style={[styles.badge, statusStyle]}>
                  <Text style={[styles.badgeText, statusTextStyle]}>{statusLabel}</Text>
                </View>
              </View>

              {adjustments.length > 0 ? (
                <View style={styles.adjWrap}>
                  {adjustments.map((adj) => {
                    const label = adj.kind === 'dispute'
                      ? formatDisputeLabel(adj.state)
                      : (adj.amount < payment.amount ? 'Partial refund' : 'Refund');
                    const isDanger = adj.kind === 'dispute'
                      && adj.state !== 'won'
                      && adj.state !== 'warning_closed'
                      && adj.state !== 'under_review'
                      && adj.state !== 'warning_under_review';
                    const isSuccess = adj.kind === 'dispute'
                      && (adj.state === 'won' || adj.state === 'warning_closed');
                    return (
                      <View key={adj.id} style={styles.adjRow}>
                        <Text
                          style={[
                            styles.adjTitle,
                            isDanger ? styles.textDanger : isSuccess ? styles.textSuccess : styles.textWarning,
                          ]}
                        >
                          -${adj.amount.toFixed(2)} · {label}
                        </Text>
                        <Text style={styles.adjMeta}>
                          {adj.date}{adj.reason ? ` · ${adj.reason}` : ''}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    banner: {
      marginHorizontal: 16,
      marginTop: 12,
      backgroundColor: palette.dangerBg,
      borderRadius: 18,
      padding: 14,
      gap: 10,
    },
    bannerCopy: { gap: 2 },
    bannerTitle: { fontFamily: fontFamilies.interBold, fontSize: 15, color: palette.danger },
    bannerSub: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.ink },
    sectionHead: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 8,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    section: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: palette.ink },
    meta: { color: palette.secondary, fontFamily: fontFamilies.interRegular, fontSize: 13 },
    empty: { marginHorizontal: 16, marginBottom: 8, color: palette.secondary, fontFamily: fontFamilies.interRegular, fontSize: 14 },
    card: {
      marginHorizontal: 16,
      marginBottom: 8,
      backgroundColor: palette.card,
      borderRadius: 18,
      padding: 14,
      gap: 8,
    },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    copy: { flex: 1, gap: 2 },
    amount: { fontFamily: fontFamilies.interBold, fontSize: 16, color: palette.ink },
    badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
    badgeSuccess: { backgroundColor: palette.successBg },
    badgeDanger: { backgroundColor: palette.dangerBg },
    badgeWarning: { backgroundColor: palette.warningBg },
    badgeText: { fontFamily: fontFamilies.interSemiBold, fontSize: 12 },
    badgeTextSuccess: { color: palette.success },
    badgeTextDanger: { color: palette.danger },
    badgeTextWarning: { color: palette.warning },
    adjWrap: {
      paddingLeft: 10,
      borderLeftWidth: 2,
      borderLeftColor: palette.hairline,
      gap: 6,
    },
    adjRow: { gap: 2 },
    adjTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
    adjMeta: { fontFamily: fontFamilies.interRegular, fontSize: 12, color: palette.muted },
    textDanger: { color: palette.danger },
    textSuccess: { color: palette.success },
    textWarning: { color: palette.warning },
  });
}
