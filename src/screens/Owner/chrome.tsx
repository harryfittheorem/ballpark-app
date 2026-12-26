import { ChevronLeft, LogOut, Search, User } from 'lucide-react-native';
import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { signOut } from '@/api/auth';
import { useOptionalAuth } from '@/hooks/useAuth';
import { useKeyboardHeight } from '@/hooks/useKeyboardHeight';
import { formatOwnerAccountEmail, formatOwnerRole } from '@/owner/account';
import { OWNER_SCROLL_CLEARANCE } from '@/owner/money';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { ThemeToggle, useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';
import { errorMessage } from '@/utils/error';
import {
  ANDROID_DISMISS_FALLBACK_MS,
  IOS_DISMISS_FALLBACK_MS,
  nativeSheetCoordinator,
} from '@/utils/sheetCoordinator';
import { computeSheetKeyboardLayout } from '@/utils/sheetKeyboard';

/** Extra room so the last card can scroll fully clear of the bottom tab bar. */
export function useScrollClearance(): number {
  const insets = useSafeAreaInsets();
  return OWNER_SCROLL_CLEARANCE + insets.bottom;
}

export function useOwnerFrame() {
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  return {
    wide,
    page: {
      width: '100%' as const,
      maxWidth: wide ? 760 : undefined,
      alignSelf: 'center' as const,
    },
  };
}

function useChromeStyles() {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return { palette, styles };
}

export function OwnerPage({
  testID,
  children,
}: {
  testID: string;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { styles } = useChromeStyles();
  return (
    <View testID={testID} style={[styles.page, { paddingTop: insets.top }]}>
      {children}
    </View>
  );
}

export function AccountButton() {
  const { palette, styles } = useChromeStyles();
  const auth = useOptionalAuth();
  const owner = useOwner();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const email = formatOwnerAccountEmail(auth?.user?.email, owner.preview);
  const roleLabel = formatOwnerRole(auth?.rawAppRole, owner.preview);
  const locationName =
    owner.today?.locationName
    ?? owner.state.locations.find((loc) => loc.id === owner.state.locationId)?.name
    ?? 'No location selected';

  const handleSignOut = async () => {
    if (signingOut) return;
    if (owner.preview && !auth?.session) {
      setLogoutError('Preview mode has no active login session to sign out of.');
      return;
    }
    setSigningOut(true);
    setLogoutError(null);
    try {
      await signOut();
      setOpen(false);
    } catch (error) {
      setLogoutError(errorMessage(error));
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <>
      <Pressable
        testID="owner-account-button"
        accessibilityRole="button"
        accessibilityLabel="Account"
        onPress={() => {
          setLogoutError(null);
          setOpen(true);
        }}
        style={styles.iconButton}
      >
        <User color={palette.ink} size={18} strokeWidth={2.2} />
      </Pressable>
      <Sheet
        testID="owner-account-sheet"
        visible={open}
        title="Account"
        onClose={() => {
          if (!signingOut) setOpen(false);
        }}
      >
        <View style={styles.accountRows}>
          <View style={styles.accountRow}>
            <Text style={styles.accountLabel}>Signed in as</Text>
            <Text testID="owner-account-email" style={styles.accountValue} numberOfLines={1}>
              {email}
            </Text>
          </View>
          <View style={styles.accountRow}>
            <Text style={styles.accountLabel}>Role</Text>
            <Text testID="owner-account-role" style={styles.accountValue}>
              {roleLabel}
            </Text>
          </View>
          <View style={styles.accountRow}>
            <Text style={styles.accountLabel}>Active location</Text>
            <Text testID="owner-account-location" style={styles.accountValue} numberOfLines={1}>
              {locationName}
            </Text>
          </View>
        </View>
        {logoutError ? (
          <Text testID="owner-logout-error" style={styles.accountError}>
            {logoutError}
          </Text>
        ) : null}
        <Pressable
          testID="owner-logout-button"
          accessibilityRole="button"
          accessibilityLabel="Log out"
          disabled={signingOut}
          onPress={() => { void handleSignOut(); }}
          style={[styles.logoutButton, signingOut && styles.disabled]}
        >
          <LogOut color={palette.danger} size={18} strokeWidth={2.2} />
          <Text style={styles.logoutButtonText}>
            {signingOut ? 'Logging out…' : 'Log out'}
          </Text>
        </Pressable>
      </Sheet>
    </>
  );
}

export function TopBar({
  onLocation,
  locationName,
  onSearch,
  searchLabel = 'Search members',
  trailing,
}: {
  onLocation: () => void;
  locationName: string;
  onSearch?: () => void;
  searchLabel?: string;
  trailing?: ReactNode;
}) {
  const { palette, styles } = useChromeStyles();
  return (
    <View style={styles.topBar}>
      <Pressable
        testID="location-switcher"
        accessibilityRole="button"
        accessibilityLabel={`Location ${locationName}`}
        onPress={onLocation}
        style={styles.locationPill}
      >
        <View style={styles.dot} />
        <Text style={styles.locationText} numberOfLines={1}>{locationName}</Text>
        <Text style={styles.chevron}>▾</Text>
      </Pressable>
      <View style={styles.topActions}>
        <ThemeToggle />
        <AccountButton />
        {trailing ?? (
          <Pressable
            testID="today-search"
            accessibilityRole="button"
            accessibilityLabel={searchLabel}
            onPress={onSearch}
            style={styles.iconButton}
          >
            <Search color={palette.ink} size={18} strokeWidth={2.2} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

export function BackHeader({
  backLabel,
  title,
  onBack,
  right,
}: {
  backLabel: string;
  title: string;
  onBack: () => void;
  right?: ReactNode;
}) {
  const { palette, styles } = useChromeStyles();
  return (
    <View style={styles.backHeader}>
      <Pressable testID="header-back" accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack} style={styles.backHit}>
        <ChevronLeft color={palette.ink} size={22} strokeWidth={2.2} />
        <Text style={styles.backText}>{backLabel}</Text>
      </Pressable>
      <Text style={styles.backTitle}>{title}</Text>
      <View style={styles.backRight}>{right ?? <ThemeToggle />}</View>
    </View>
  );
}

export function Card({ children, testID }: { children: ReactNode; testID?: string }) {
  const { styles } = useChromeStyles();
  return <View testID={testID} style={styles.card}>{children}</View>;
}

export function Pill({
  label,
  tone,
  onPress,
  testID,
  disabled,
  loading,
}: {
  label: string;
  tone: 'ink' | 'danger' | 'quiet' | 'gold' | 'success';
  onPress?: () => void;
  testID?: string;
  disabled?: boolean;
  /** Shows a spinner and blocks taps while the action saves. */
  loading?: boolean;
}) {
  const { styles } = useChromeStyles();
  const toneStyle = {
    ink: styles.pillInk,
    danger: styles.pillDanger,
    quiet: styles.pillQuiet,
    gold: styles.pillGold,
    success: styles.pillSuccess,
  }[tone];
  const textStyle = {
    ink: styles.pillTextInk,
    danger: styles.pillTextDanger,
    quiet: styles.pillTextQuiet,
    gold: styles.pillTextGold,
    success: styles.pillTextSuccess,
  }[tone];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ busy: !!loading, disabled: !!(disabled || loading) }}
      disabled={disabled || loading}
      onPress={onPress}
      style={[styles.pill, toneStyle, loading ? { flexDirection: 'row', gap: 8 } : null, disabled && !loading && styles.disabled]}
    >
      {loading ? <ActivityIndicator size="small" color={StyleSheet.flatten(textStyle).color} /> : null}
      <Text style={[styles.pillText, textStyle]}>{label}</Text>
    </Pressable>
  );
}

export function Avatar({ initials, gold = false }: { initials: string; gold?: boolean }) {
  const { styles } = useChromeStyles();
  return (
    <View style={[styles.avatar, gold && styles.avatarGold]}>
      <Text style={[styles.avatarText, gold && styles.avatarTextGold]}>{initials}</Text>
    </View>
  );
}

export function Sheet({
  visible,
  title,
  onClose,
  children,
  testID,
  header,
  footer,
  scrollEnabled = true,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  testID: string;
  header?: ReactNode;
  footer?: ReactNode;
  scrollEnabled?: boolean;
}) {
  const frame = useOwnerFrame();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const sheetId = useId();
  const isWeb = Platform.OS === 'web';
  const phase = useSyncExternalStore(
    nativeSheetCoordinator.subscribe,
    () => (isWeb ? (visible ? 'open' : 'hidden') : nativeSheetCoordinator.getPhase(sheetId)),
    () => (visible ? 'open' : 'hidden'),
  );

  useEffect(() => {
    if (isWeb) return;
    if (visible) {
      nativeSheetCoordinator.requestOpen(sheetId);
    } else {
      nativeSheetCoordinator.requestClose(sheetId);
    }
  }, [isWeb, sheetId, visible]);

  useEffect(() => {
    if (isWeb) return;
    return () => {
      nativeSheetCoordinator.release(sheetId);
    };
  }, [isWeb, sheetId]);

  useEffect(() => {
    if (isWeb || phase !== 'closing') return;
    const delayMs = Platform.OS === 'android' ? ANDROID_DISMISS_FALLBACK_MS : IOS_DISMISS_FALLBACK_MS;
    const timer = setTimeout(() => {
      nativeSheetCoordinator.notifyDismissed(sheetId);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [isWeb, phase, sheetId]);

  const keyboardHeight = useKeyboardHeight(isWeb ? visible : phase === 'open');
  const { styles } = useChromeStyles();
  if (isWeb) {
    if (!visible) return null;
  } else if (phase !== 'open' && phase !== 'closing') {
    return null;
  }
  const iosModalAvoidance = Platform.OS === 'ios';
  const layout = computeSheetKeyboardLayout({
    windowHeight: height,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
    headerAllowance: header ? 190 : 120,
    handledByKeyboardAvoidingView: iosModalAvoidance,
  });
  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };
  const layer = (
    <View style={[styles.backdrop, Platform.OS === 'web' && styles.backdropWeb, { paddingBottom: layout.backdropPaddingBottom }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} />
      <View
        testID={testID}
        style={[
          styles.sheet,
          frame.page,
          { paddingBottom: layout.sheetPaddingBottom, maxHeight: layout.sheetMaxHeight },
        ]}
      >
        <View style={styles.sheetHead}>
          <View style={styles.handle} />
          {/* A multiline box or number pad has no return key, so offer a way out. */}
          {keyboardHeight > 0 ? (
            <Pressable testID={`${testID}-hide-keyboard`} accessibilityRole="button" onPress={() => Keyboard.dismiss()} style={styles.sheetClose}>
              <Text style={styles.sheetCloseText}>Hide keyboard</Text>
            </Pressable>
          ) : null}
          <Pressable testID={`${testID}-close`} accessibilityRole="button" accessibilityLabel="Close" onPress={handleClose} style={styles.sheetClose}>
            <Text style={styles.sheetCloseText}>Close</Text>
          </Pressable>
        </View>
        <Text style={styles.sheetTitle}>{title}</Text>
        {header ? <View testID={`${testID}-header`} style={styles.sheetHeader}>{header}</View> : null}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          scrollEnabled={scrollEnabled}
          style={[styles.sheetScroll, { maxHeight: layout.scrollMaxHeight }]}
          contentContainerStyle={styles.sheetScrollContent}
        >
          {children}
        </ScrollView>
        {footer ? <View testID={`${testID}-footer`} style={styles.sheetFooter}>{footer}</View> : null}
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
      animationType="slide"
      onRequestClose={handleClose}
      onDismiss={() => nativeSheetCoordinator.notifyDismissed(sheetId)}
    >
      <KeyboardAvoidingView
        style={styles.keyboardHost}
        behavior="padding"
        enabled={iosModalAvoidance}
      >
        {layer}
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Notice({ text, onDismiss }: { text: string | null; onDismiss: () => void }) {
  const { styles } = useChromeStyles();
  if (!text) return null;
  return (
    <Pressable testID="owner-notice" onPress={onDismiss} style={styles.notice}>
      <Text style={styles.noticeText}>{text}</Text>
    </Pressable>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
    page: { flex: 1, backgroundColor: ownerBright.canvas },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 8,
    },
    topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    locationPill: {
      minHeight: ownerHit.min,
      maxWidth: '62%',
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: ownerBright.card,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      shadowColor: ownerBright.ink,
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 2,
    },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: ownerBright.success },
    locationText: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
    chevron: { color: ownerBright.muted, fontSize: 12 },
    iconButton: {
      width: ownerHit.min,
      height: ownerHit.min,
      borderRadius: 22,
      backgroundColor: ownerBright.card,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: ownerBright.ink,
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 2,
    },
    backHeader: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
    },
    backHit: { minHeight: ownerHit.min, minWidth: 88, flexDirection: 'row', alignItems: 'center' },
    backText: { fontFamily: fontFamilies.interMedium, fontSize: 16, color: ownerBright.ink },
    backTitle: { flex: 1, textAlign: 'center', fontFamily: fontFamilies.interBold, fontSize: 17, color: ownerBright.ink },
    backRight: { minWidth: 88, alignItems: 'flex-end' },
    card: {
      backgroundColor: ownerBright.card,
      borderRadius: 22,
      paddingHorizontal: 14,
      paddingVertical: 6,
      shadowColor: ownerBright.ink,
      shadowOpacity: 0.05,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 2,
    },
    pill: {
      minHeight: ownerHit.min,
      paddingHorizontal: 16,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pillText: { fontFamily: fontFamilies.interSemiBold, fontSize: 14 },
    pillInk: { backgroundColor: ownerBright.ink },
    pillTextInk: { color: ownerBright.onInk },
    pillDanger: { backgroundColor: ownerBright.dangerBg },
    pillTextDanger: { color: ownerBright.danger },
    pillQuiet: { backgroundColor: ownerBright.quiet },
    pillTextQuiet: { color: ownerBright.ink },
    pillGold: { backgroundColor: ownerBright.champagne },
    pillTextGold: { color: ownerBright.warning },
    pillSuccess: { backgroundColor: ownerBright.successBg },
    pillTextSuccess: { color: ownerBright.success },
    disabled: { opacity: 0.45 },
    avatar: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: ownerBright.quiet,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarGold: { backgroundColor: ownerBright.champagne },
    avatarText: { fontFamily: fontFamilies.interBold, color: ownerBright.secondary, fontSize: 14 },
    avatarTextGold: { color: ownerBright.gold },
    keyboardHost: { flex: 1 },
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(20,19,18,0.28)',
      justifyContent: 'flex-end',
    },
    backdropWeb: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    sheet: {
      backgroundColor: ownerBright.card,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingHorizontal: 18,
      paddingTop: 8,
    },
    sheetHeader: { marginBottom: 8 },
    sheetScroll: { flexGrow: 0 },
    sheetScrollContent: { paddingBottom: 12, minHeight: 80 },
    sheetFooter: { paddingTop: 8 },
    sheetHead: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    handle: {
      width: 42,
      height: 5,
      borderRadius: 3,
      backgroundColor: ownerBright.hairline,
    },
    sheetClose: { minHeight: ownerHit.min, paddingHorizontal: 8, justifyContent: 'center' },
    sheetCloseText: { fontFamily: fontFamilies.interBold, color: ownerBright.ink, fontSize: 15 },
    sheetTitle: { fontFamily: fontFamilies.interBold, fontSize: 20, color: ownerBright.ink, marginBottom: 12 },
    notice: {
      marginHorizontal: 16,
      marginBottom: 8,
      backgroundColor: ownerBright.champagne,
      borderRadius: 14,
      padding: 12,
    },
    noticeText: { fontFamily: fontFamilies.interMedium, color: ownerBright.ink, fontSize: 13, lineHeight: 18 },
    accountRows: {
      backgroundColor: ownerBright.canvas,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 4,
      marginBottom: 14,
    },
    accountRow: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ownerBright.hairline,
    },
    accountLabel: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 13,
      color: ownerBright.secondary,
    },
    accountValue: {
      flex: 1,
      textAlign: 'right',
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 14,
      color: ownerBright.ink,
    },
    accountError: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 13,
      color: ownerBright.danger,
      marginBottom: 10,
    },
    logoutButton: {
      minHeight: ownerHit.row,
      borderRadius: 18,
      backgroundColor: ownerBright.dangerBg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 16,
    },
    logoutButtonText: {
      fontFamily: fontFamilies.interBold,
      fontSize: 15,
      color: ownerBright.danger,
    },
  });
}
