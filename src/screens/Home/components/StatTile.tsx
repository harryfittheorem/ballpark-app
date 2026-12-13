import { Info } from 'lucide-react-native';
import { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  colors,
  fontFamilies,
  fontSizes,
  radius,
  spacing,
  tracking,
} from '@/theme';

type Props = {
  label: string;
  value: string | number;
  icon?: ReactNode;
  accent?: 'gold' | 'default';
  onPress?: () => void;
};

export default function StatTile({ label, value, icon, accent = 'default', onPress }: Props) {
  const content = (
    <>
      <View style={styles.labelRow}>
        {icon ? <View style={styles.icon}>{icon}</View> : null}
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        {onPress ? <Info size={11} color={colors.textMuted} /> : null}
      </View>
      <Text
        style={[styles.value, accent === 'gold' && styles.valueGold]}
        numberOfLines={1}
      >
        {value}
      </Text>
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`${label} ${value}. Tap to learn how this metric is calculated.`}
      >
        {content}
      </Pressable>
    );
  }

  return <View style={styles.tile}>{content}</View>;
}

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    backgroundColor: colors.darker,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  pressed: {
    opacity: 0.8,
    borderColor: colors.borderGold,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  icon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    flex: 1,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    letterSpacing: tracking.wide,
  },
  value: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['2xl'],
    color: colors.textOnDark,
    letterSpacing: -tracking.tight,
  },
  valueGold: {
    color: colors.gold,
  },
});
