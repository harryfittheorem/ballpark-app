import { useNavigation } from '@react-navigation/native';
import { ChevronLeft } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies, fontSizes } from '@/theme';

export function leaveCoachTool(navigation: { canGoBack: () => boolean; goBack: () => void; getParent?: () => { canGoBack?: () => boolean; goBack: () => void } | undefined }): void {
  const parent = navigation.getParent?.();
  if (parent?.canGoBack?.()) {
    parent.goBack();
    return;
  }
  if (navigation.canGoBack()) {
    navigation.goBack();
    return;
  }
  parent?.goBack();
}

export function CoachBackBar({
  label = 'Back',
  title,
  onBack,
}: {
  label?: string;
  title: string;
  onBack?: () => void;
}) {
  const navigation = useNavigation();
  const palette = useOwnerPalette();
  return (
    <View style={styles.bar}>
      <Pressable
        testID="header-back"
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onBack ?? (() => leaveCoachTool(navigation))}
        style={styles.back}
      >
        <ChevronLeft color={palette.ink} size={22} strokeWidth={2.2} />
        <Text style={[styles.backText, { color: palette.ink }]}>{label}</Text>
      </Pressable>
      <Text style={[styles.title, { color: palette.ink }]} numberOfLines={1}>{title}</Text>
      <View style={styles.spacer} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  back: { minHeight: 44, minWidth: 88, flexDirection: 'row', alignItems: 'center' },
  backText: { fontFamily: fontFamilies.interMedium, fontSize: fontSizes.md },
  title: { flex: 1, textAlign: 'center', fontFamily: fontFamilies.interBold, fontSize: fontSizes.lg },
  spacer: { minWidth: 88 },
});
