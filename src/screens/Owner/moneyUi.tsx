import { useMemo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

function useMoneyUi() {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return { palette, styles };
}

export function Segmented({
  options,
  value,
  onChange,
}: {
  options: { id: string; label: string; testID: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { styles } = useMoneyUi();
  return (
    <View style={styles.segment}>
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <Pressable
            key={option.id}
            testID={option.testID}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.id)}
            style={[styles.segmentItem, selected && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextOn]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SwitchToggle({
  testID,
  on,
  onPress,
  label,
}: {
  testID: string;
  on: boolean;
  onPress: () => void;
  label: string;
}) {
  const { styles } = useMoneyUi();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={styles.switchHit}
    >
      <View style={[styles.switchTrack, on && styles.switchTrackOn]}>
        <View style={[styles.switchKnob, on && styles.switchKnobOn]} />
      </View>
    </Pressable>
  );
}

export function PrimaryButton({
  testID,
  label,
  onPress,
  disabled,
}: {
  testID: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { styles } = useMoneyUi();
  return (
    <Pressable testID={testID} accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.primary, disabled && styles.disabled]}>
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

export function QuietButton({
  testID,
  label,
  onPress,
  disabled,
  selected,
  style,
}: {
  testID: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { styles } = useMoneyUi();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(selected) }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.quiet, selected && styles.quietOn, style, disabled && styles.disabled]}
    >
      <Text numberOfLines={1} style={[styles.quietText, selected && styles.quietTextOn]}>{label}</Text>
    </Pressable>
  );
}

export function SectionHead({ title, meta }: { title: string; meta?: string }) {
  const { styles } = useMoneyUi();
  return (
    <View style={styles.sectionHead}>
      <Text style={styles.section}>{title}</Text>
      {meta ? <Text style={styles.sectionMeta}>{meta}</Text> : null}
    </View>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const { styles } = useMoneyUi();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
    </View>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
    segment: {
      flexDirection: 'row',
      backgroundColor: ownerBright.quiet,
      borderRadius: 16,
      padding: 4,
      marginHorizontal: 16,
      marginBottom: 14,
    },
    segmentItem: {
      flex: 1,
      minHeight: ownerHit.min,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
    },
    segmentOn: {
      backgroundColor: ownerBright.card,
      shadowColor: ownerBright.ink,
      shadowOpacity: 0.06,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
    },
    segmentText: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.secondary },
    segmentTextOn: { color: ownerBright.ink },
    switchHit: { minWidth: ownerHit.min, minHeight: ownerHit.min, alignItems: 'center', justifyContent: 'center' },
    switchTrack: {
      width: 52,
      height: 32,
      borderRadius: 16,
      backgroundColor: ownerBright.hairline,
      justifyContent: 'center',
      paddingHorizontal: 3,
    },
    switchTrackOn: { backgroundColor: ownerBright.success },
    switchKnob: { width: 26, height: 26, borderRadius: 13, backgroundColor: ownerBright.card },
    switchKnobOn: { alignSelf: 'flex-end' },
    primary: {
      minHeight: 56,
      borderRadius: 18,
      backgroundColor: ownerBright.ink,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    primaryText: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.onInk },
    quiet: {
      minHeight: ownerHit.min,
      borderRadius: 16,
      backgroundColor: ownerBright.quiet,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
      alignSelf: 'stretch',
    },
    quietOn: {
      backgroundColor: ownerBright.ink,
    },
    quietText: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.ink, textAlign: 'center' },
    quietTextOn: { color: ownerBright.onInk },
    disabled: { opacity: 0.4 },
    sectionHead: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      paddingHorizontal: 20,
      marginBottom: 8,
      marginTop: 8,
    },
    section: { fontFamily: fontFamilies.interBold, fontSize: 20, color: ownerBright.ink },
    sectionMeta: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.muted },
    field: {
      minHeight: 48,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      borderTopWidth: 1,
      borderTopColor: ownerBright.hairline,
    },
    fieldLabel: { fontFamily: fontFamilies.interMedium, fontSize: 15, color: ownerBright.secondary },
  });
}
