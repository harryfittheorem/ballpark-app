/**
 * OrdersListScreen — chronological history of every order (redemption or
 * purchase) the family has placed. Shows the redemption code for ordered
 * items so the parent can present it at the front desk.
 */

import { useNavigation } from '@react-navigation/native';
import { ChevronLeft } from 'lucide-react-native';
import { useLayoutEffect, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SkeletonList } from '@/components/ui/Skeleton';
import type { OrderWithProduct } from '@/api/earn';
import { useOrders } from '@/hooks/useOrders';
import type { MeStackScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { errorMessage } from '@/utils/error';

const STATUS_LABEL: Record<string, string> = {
  ordered: 'Ordered',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  payment_failed: 'Payment failed',
};

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const m = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()];
  const h24 = d.getHours();
  const min = d.getMinutes().toString().padStart(2, '0');
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${m} ${d.getDate()} · ${h12}:${min} ${period}`;
}

function OrderRow({ order }: { order: OrderWithProduct }) {
  const [showQR, setShowQR] = useState(false);
  const isPoints = order.payment_method === 'points';
  const cost = isPoints
    ? `${order.amount_paid_points?.toLocaleString() ?? 0} pts`
    : order.amount_paid_cents !== null
      ? `$${(order.amount_paid_cents / 100).toFixed(2)}`
      : '';
  const productName = order.product?.name ?? 'Unknown product';
  const kidName = order.kid ? `${order.kid.first_name}` : '';
  const statusLabel = STATUS_LABEL[order.status] ?? order.status;
  const showCode = order.status === 'ordered' || order.status === 'fulfilled';
  const isFailed = order.status === 'payment_failed';

  return (
    <View style={styles.row}>
      <View style={styles.rowHeader}>
        <Text style={styles.productName}>{productName}</Text>
        <View style={[
          styles.badge,
          order.status === 'fulfilled' && styles.badgeFulfilled,
          isFailed && styles.badgeFailed,
        ]}>
          <Text style={[styles.badgeText, order.status === 'fulfilled' && styles.badgeTextFulfilled, isFailed && styles.badgeTextFailed]}>
            {statusLabel}
          </Text>
        </View>
      </View>
      <Text style={styles.meta}>
        {kidName ? `${kidName} · ` : ''}
        {cost} · {formatDateTime(order.created_at)}
      </Text>
      {showCode && !isFailed ? (
        <View style={styles.codeBox}>
          <Text style={styles.codeLabel}>Front-desk code</Text>
          <Text style={styles.codeValue}>{order.redemption_code}</Text>
          {order.status === 'ordered' && order.redemption_code ? (
            <>
              <TouchableOpacity
                onPress={() => setShowQR((v) => !v)}
                style={styles.showQRBtn}
                activeOpacity={0.7}
              >
                <Text style={styles.showQRText}>{showQR ? 'Hide QR' : 'Show QR'}</Text>
              </TouchableOpacity>
              {showQR ? (
                <View style={styles.qrWrap}>
                  <QRCode
                    value={order.redemption_code}
                    size={160}
                    color={colors.dark}
                    backgroundColor={colors.cream}
                  />
                </View>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
      {isFailed ? (
        <Text style={styles.failedNote}>
          Payment was not successful. Please try again or visit the front desk.
        </Text>
      ) : null}
    </View>
  );
}

export default function OrdersListScreen() {
  const navigation = useNavigation<MeStackScreenProps<'Orders'>['navigation']>();
  const { data, isPending, isError, error, refetch, isRefetching } = useOrders();

  useLayoutEffect(() => {
    navigation.setOptions({
      headerBackVisible: false,
      headerLeft: () => (
        <Pressable
          onPress={() => {
            if (navigation.canGoBack()) {
              navigation.goBack();
            } else {
              navigation.navigate('MeHome');
            }
          }}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [
            { flexDirection: 'row', alignItems: 'center', gap: 2, paddingRight: 8 },
            pressed && { opacity: 0.7 },
          ]}
        >
          <ChevronLeft size={22} color={colors.gold} />
          <Text
            style={{
              color: colors.gold,
              fontFamily: fontFamilies.interSemiBold,
              fontSize: fontSizes.md,
            }}
          >
            Back
          </Text>
        </Pressable>
      ),
    });
  }, [navigation]);

  if (isPending) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={{ flex: 1, padding: 16 }}><SkeletonList rows={6} trailing /></View>
      </SafeAreaView>
    );
  }
  if (isError) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.centered}>
          <Text style={styles.errorTitle}>Couldn&apos;t load orders</Text>
          <Text style={styles.errorMsg}>{errorMessage(error)}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <FlatList
        data={data ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={(data ?? []).length === 0 ? styles.emptyContent : styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={refetch}
            tintColor={colors.gold}
            colors={[colors.gold]}
          />
        }
        renderItem={({ item }) => <OrderRow order={item} />}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No orders yet</Text>
            <Text style={styles.emptyMsg}>
              Redeem a reward in the Earn tab and it will show up here.
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  listContent: {
    padding: spacing['3xl'],
    paddingBottom: spacing['6xl'],
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing['4xl'],
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['4xl'],
  },
  row: {
    backgroundColor: colors.darker,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius['2xl'],
    padding: spacing['3xl'],
    marginBottom: spacing.lg,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  productName: {
    flex: 1,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.textOnDark,
    marginRight: spacing.lg,
  },
  badge: {
    backgroundColor: colors.darkest,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: 2,
  },
  badgeFulfilled: {
    backgroundColor: colors.successBg,
    borderColor: colors.success,
  },
  badgeFailed: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
  },
  badgeTextFulfilled: {
    color: colors.success,
  },
  badgeTextFailed: {
    color: colors.danger,
  },
  failedNote: {
    marginTop: spacing.lg,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.danger,
  },
  badgeText: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: tracking.wide,
    textTransform: 'uppercase',
  },
  meta: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textLight,
  },
  codeBox: {
    marginTop: spacing.lg,
    backgroundColor: colors.darkest,
    borderColor: colors.borderGold,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing['2xl'],
  },
  codeLabel: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: tracking.wider,
    marginBottom: 2,
  },
  codeValue: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['2xl'],
    color: colors.gold,
    letterSpacing: 4,
  },
  showQRBtn: {
    marginTop: spacing.lg,
  },
  showQRText: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    textDecorationLine: 'underline',
  },
  qrWrap: {
    marginTop: spacing.lg,
    alignSelf: 'center',
    backgroundColor: colors.cream,
    padding: spacing['2xl'],
    borderRadius: radius.lg,
  },
  emptyBox: {
    alignItems: 'center',
  },
  emptyTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['2xl'],
    color: colors.gold,
    marginBottom: spacing.sm,
  },
  emptyMsg: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.lg,
    color: colors.textLight,
    textAlign: 'center',
  },
  errorTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.danger,
    marginBottom: spacing.sm,
  },
  errorMsg: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textLight,
    textAlign: 'center',
  },
});
