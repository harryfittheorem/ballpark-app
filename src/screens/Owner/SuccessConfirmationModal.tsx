import { Check, Pencil, Sparkles } from 'lucide-react-native';
import { useEffect, useId, useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';
import {
  ANDROID_DISMISS_FALLBACK_MS,
  IOS_DISMISS_FALLBACK_MS,
  nativeSheetCoordinator,
} from '@/utils/sheetCoordinator';

export interface ConfirmationDetailRow {
  label: string;
  value: string;
  testID?: string;
}

/**
 * Reusable celebratory success pop-up for completed GM mobile actions
 * (bookings, edits, subscriptions, purchases, etc.).
 */
export function SuccessConfirmationModal({
  visible,
  title,
  subtitle,
  details,
  primaryLabel = 'Done',
  onPrimary,
  secondaryLabel,
  onSecondary,
  testID = 'success-confirm-modal',
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  details: ConfirmationDetailRow[];
  primaryLabel?: string;
  onPrimary: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  testID?: string;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const modalId = useId();
  const isWeb = Platform.OS === 'web';

  const phase = useSyncExternalStore(
    nativeSheetCoordinator.subscribe,
    () => (isWeb ? (visible ? 'open' : 'hidden') : nativeSheetCoordinator.getPhase(modalId)),
    () => (visible ? 'open' : 'hidden'),
  );

  useEffect(() => {
    if (isWeb) return;
    if (visible) {
      nativeSheetCoordinator.requestOpen(modalId);
    } else {
      nativeSheetCoordinator.requestClose(modalId);
    }
  }, [isWeb, modalId, visible]);

  useEffect(() => {
    if (isWeb) return;
    return () => {
      nativeSheetCoordinator.release(modalId);
    };
  }, [isWeb, modalId]);

  useEffect(() => {
    if (isWeb || phase !== 'closing') return;
    const delayMs = Platform.OS === 'android' ? ANDROID_DISMISS_FALLBACK_MS : IOS_DISMISS_FALLBACK_MS;
    const timer = setTimeout(() => {
      nativeSheetCoordinator.notifyDismissed(modalId);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [isWeb, phase, modalId]);

  if (isWeb) {
    if (!visible) return null;
  } else if (phase !== 'open' && phase !== 'closing') {
    return null;
  }

  const layer = (
    <View style={[styles.backdrop, isWeb && styles.backdropWeb]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onPrimary} />
      <View testID={testID} style={styles.card}>
        <View style={styles.heroWrap}>
          <View style={styles.haloOuter}>
            <View style={styles.haloInner}>
              <Check color={palette.onInk} size={28} strokeWidth={3} />
            </View>
          </View>
          <View style={styles.sparkleBadge}>
            <Sparkles color={palette.gold} size={14} strokeWidth={2.4} />
          </View>
        </View>

        <Text testID={`${testID}-title`} style={styles.title}>
          {title}
        </Text>
        {subtitle ? (
          <Text testID={`${testID}-subtitle`} style={styles.subtitle}>
            {subtitle}
          </Text>
        ) : null}

        {details.length > 0 ? (
          <View testID={`${testID}-details`} style={styles.detailsCard}>
            {details.map((row, index) => (
              <View
                key={`${row.label}-${index}`}
                style={[
                  styles.detailRow,
                  index === details.length - 1 && styles.detailRowLast,
                ]}
              >
                <Text style={styles.detailLabel}>{row.label}</Text>
                <Text
                  testID={row.testID}
                  style={styles.detailValue}
                  numberOfLines={2}
                >
                  {row.value}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.actions}>
          {secondaryLabel && onSecondary ? (
            <Pressable
              testID="success-confirm-edit"
              accessibilityRole="button"
              onPress={onSecondary}
              style={styles.secondaryBtn}
            >
              <Pencil color={palette.ink} size={16} strokeWidth={2.2} />
              <Text style={styles.secondaryText}>{secondaryLabel}</Text>
            </Pressable>
          ) : null}
          <Pressable
            testID="success-confirm-done"
            accessibilityRole="button"
            onPress={onPrimary}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryText}>{primaryLabel}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  if (isWeb && typeof document !== 'undefined') {
    return createPortal(layer, document.body);
  }

  return (
    <Modal
      visible={phase === 'open'}
      transparent
      animationType="fade"
      onRequestClose={onPrimary}
      onDismiss={() => nativeSheetCoordinator.notifyDismissed(modalId)}
    >
      {layer}
    </Modal>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(20,19,18,0.44)',
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 20,
    },
    backdropWeb: {
      position: 'fixed' as unknown as 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 999,
    },
    card: {
      width: '100%',
      maxWidth: 380,
      backgroundColor: palette.card,
      borderRadius: 28,
      paddingHorizontal: 22,
      paddingTop: 26,
      paddingBottom: 20,
      alignItems: 'center',
      shadowColor: palette.ink,
      shadowOpacity: 0.16,
      shadowRadius: 28,
      shadowOffset: { width: 0, height: 14 },
      elevation: 10,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    heroWrap: {
      position: 'relative',
      marginBottom: 14,
    },
    haloOuter: {
      width: 78,
      height: 78,
      borderRadius: 39,
      backgroundColor: palette.champagne,
      alignItems: 'center',
      justifyContent: 'center',
    },
    haloInner: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: palette.success,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sparkleBadge: {
      position: 'absolute',
      top: -2,
      right: -2,
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      fontFamily: fontFamilies.interBold,
      fontSize: 22,
      color: palette.ink,
      textAlign: 'center',
      letterSpacing: -0.3,
    },
    subtitle: {
      marginTop: 4,
      fontFamily: fontFamilies.interRegular,
      fontSize: 14,
      color: palette.secondary,
      textAlign: 'center',
    },
    detailsCard: {
      width: '100%',
      marginTop: 18,
      borderRadius: 18,
      backgroundColor: palette.canvas,
      paddingHorizontal: 14,
      paddingVertical: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.hairline,
    },
    detailRow: {
      minHeight: 44,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.hairline,
    },
    detailRowLast: {
      borderBottomWidth: 0,
    },
    detailLabel: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 13,
      color: palette.muted,
    },
    detailValue: {
      flex: 1,
      textAlign: 'right',
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 14,
      color: palette.ink,
    },
    actions: {
      width: '100%',
      marginTop: 18,
      flexDirection: 'row',
      gap: 10,
    },
    secondaryBtn: {
      flex: 1,
      minHeight: ownerHit.primary,
      borderRadius: 999,
      backgroundColor: palette.quiet,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 14,
    },
    secondaryText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 14,
      color: palette.ink,
    },
    primaryBtn: {
      flex: 1,
      minHeight: ownerHit.primary,
      borderRadius: 999,
      backgroundColor: palette.ink,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    primaryText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 14,
      color: palette.onInk,
    },
  });
}
