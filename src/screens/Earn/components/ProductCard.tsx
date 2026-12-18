import { Coins, ShoppingBag } from 'lucide-react-native';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import type { Product } from '@/api/earn';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';

export default function ProductCard({
  product,
  mode,
  pointsBalance,
  onPress,
  pendingOrder,
}: {
  product: Product;
  mode: 'redeem' | 'store';
  pointsBalance: number;
  onPress: () => void;
  pendingOrder?: { id: string } | null;
}) {
  const showPoints = mode === 'redeem';
  const canAfford =
    !showPoints || (product.points_cost !== null && pointsBalance >= product.points_cost);
  const soldOut = product.inventory_count !== null && product.inventory_count <= 0;
  const hasPending = !!pendingOrder;
  const disabled = soldOut || (showPoints && !canAfford && !hasPending);

  return (
    <TouchableOpacity
      style={[
        styles.card,
        hasPending && styles.cardPending,
        disabled && styles.cardDisabled,
      ]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <View style={styles.thumb}>
        {product.image_url ? (
          <Image
            source={{ uri: product.image_url }}
            style={styles.thumbImage}
            resizeMode="cover"
          />
        ) : showPoints ? (
          <Coins size={28} color={colors.gold} />
        ) : (
          <ShoppingBag size={28} color={colors.gold} />
        )}
      </View>
      <Text style={styles.name} numberOfLines={2}>
        {product.name}
      </Text>
      <Text style={styles.category}>{product.category}</Text>
      <View style={styles.priceRow}>
        {showPoints && product.points_cost !== null ? (
          <Text style={styles.priceGold}>{product.points_cost.toLocaleString()} PTS</Text>
        ) : null}
        {!showPoints && product.dollar_price_cents !== null ? (
          <Text style={styles.priceGold}>
            ${(product.dollar_price_cents / 100).toFixed(2)}
          </Text>
        ) : null}
      </View>
      {soldOut ? <Text style={styles.tag}>SOLD OUT</Text> : null}
      {hasPending ? <Text style={styles.tagPending}>PENDING PICKUP · TAP FOR QR</Text> : null}
      {showPoints && !canAfford && !soldOut && !hasPending ? (
        <Text style={styles.tagMuted}>NEED {product.points_cost! - pointsBalance} MORE</Text>
      ) : null}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: colors.darker,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius['2xl'],
    padding: spacing['2xl'],
    minHeight: 180,
  },
  cardPending: {
    borderColor: colors.borderGold,
  },
  cardDisabled: {
    opacity: 0.55,
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: radius.lg,
    backgroundColor: colors.darkest,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderGold,
    overflow: 'hidden',
  },
  thumbImage: {
    width: 56,
    height: 56,
  },
  name: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    color: colors.textOnDark,
    marginBottom: spacing.xs,
  },
  category: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: tracking.wider,
    marginBottom: spacing.lg,
  },
  priceRow: {
    marginTop: 'auto',
  },
  priceGold: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    color: colors.gold,
    letterSpacing: tracking.wide,
  },
  tag: {
    marginTop: spacing.xs,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
    color: colors.danger,
    letterSpacing: tracking.wide,
  },
  tagPending: {
    marginTop: spacing.xs,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: tracking.wide,
  },
  tagMuted: {
    marginTop: spacing.xs,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    letterSpacing: tracking.wide,
  },
});
