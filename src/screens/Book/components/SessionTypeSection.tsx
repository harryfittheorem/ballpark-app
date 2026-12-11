import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  colors,
  fontFamilies,
  fontSizes,
  radius,
  spacing,
  tracking,
} from '@/theme';

import type { BookingMode } from '../utils/bookingDisplay';

type Props = {
  selectedMode: BookingMode;
  onSelectMode: (mode: BookingMode) => void;
};

const OPTIONS: Array<{ mode: BookingMode; label: string }> = [
  { mode: 'lesson', label: 'Hitting Lesson' },
  { mode: 'cage', label: 'Cage Rental' },
];

export default function SessionTypeSection({
  selectedMode,
  onSelectMode,
}: Props) {
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {OPTIONS.map((opt) => {
        const active = selectedMode === opt.mode;
        return (
          <Pressable
            key={opt.mode}
            onPress={() => onSelectMode(opt.mode)}
            style={({ pressed }) => [
              styles.tab,
              active && styles.tabActive,
              pressed && !active && styles.tabPressed,
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={opt.label}
          >
            <Text style={[styles.tabText, active && styles.tabTextActive]}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darker,
    padding: 3,
    gap: 4,
  },
  tab: {
    flex: 1,
    paddingVertical: spacing.lg,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabActive: {
    backgroundColor: colors.gold,
  },
  tabPressed: {
    backgroundColor: 'rgba(241, 229, 173, 0.1)',
  },
  tabText: {
    color: colors.textLight,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wider,
    textTransform: 'uppercase',
  },
  tabTextActive: {
    color: colors.darkest,
  },
});
