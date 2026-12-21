/**
 * Modal picker for assigning a coach (`coach_locations`) or an admin user
 * (`staff_locations`) to a specific location.
 */

import { Plus, Search, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '@/hooks/useKeyboardHeight';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { computeSheetKeyboardLayout } from '@/utils/sheetKeyboard';

export type AssignablePerson = {
  id: string;
  label: string;
  subtitle?: string | null;
};

type Props = {
  visible: boolean;
  title: string;
  subtitle: string;
  emptyText: string;
  candidates: AssignablePerson[];
  busyId: string | null;
  onSelect: (personId: string) => void;
  onClose: () => void;
};

export default function AssignmentPickerModal({
  visible,
  title,
  subtitle,
  emptyText,
  candidates,
  busyId,
  onSelect,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight(visible);
  const layout = computeSheetKeyboardLayout({
    windowHeight: height,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
    maxHeightRatio: 0.75,
    baseBottomPadding: spacing['5xl'],
    keyboardBottomPadding: spacing['2xl'],
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        (c.subtitle?.toLowerCase().includes(q) ?? false),
    );
  }, [candidates, query]);

  const handleClose = () => {
    Keyboard.dismiss();
    setQuery('');
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <Pressable
        style={[styles.backdrop, { paddingBottom: layout.backdropPaddingBottom }]}
        onPress={handleClose}
      >
        <Pressable
          style={[
            styles.sheet,
            { maxHeight: layout.sheetMaxHeight, paddingBottom: layout.sheetPaddingBottom },
          ]}
          onPress={() => {}}
        >
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title}>{title}</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            </View>
            <Pressable
              onPress={handleClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close assignment picker"
            >
              <X size={18} color={colors.textLight} />
            </Pressable>
          </View>

          {candidates.length > 4 ? (
            <View style={styles.searchRow}>
              <Search size={15} color={colors.textMuted} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search…"
                placeholderTextColor={colors.textMuted}
                style={styles.searchInput}
                autoCorrect={false}
              />
            </View>
          ) : null}

          <ScrollView
            style={styles.list}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {filtered.length === 0 ? (
              <Text style={styles.emptyText}>
                {query ? 'No matches found.' : emptyText}
              </Text>
            ) : (
              filtered.map((person) => {
                const isBusy = busyId === person.id;
                return (
                  <Pressable
                    key={person.id}
                    disabled={!!busyId}
                    onPress={() => onSelect(person.id)}
                    style={({ pressed }) => [
                      styles.row,
                      pressed && styles.rowPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Assign ${person.label}`}
                  >
                    <View style={styles.rowText}>
                      <Text style={styles.rowName} numberOfLines={1}>
                        {person.label}
                      </Text>
                      {person.subtitle ? (
                        <Text style={styles.rowSub} numberOfLines={1}>
                          {person.subtitle}
                        </Text>
                      ) : null}
                    </View>
                    {isBusy ? (
                      <ActivityIndicator size="small" color={colors.gold} />
                    ) : (
                      <View style={styles.addBadge}>
                        <Plus size={14} color={colors.gold} strokeWidth={2.2} />
                        <Text style={styles.addBadgeText}>Assign</Text>
                      </View>
                    )}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.76)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.darker,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing['3xl'],
    paddingTop: spacing['2xl'],
    paddingBottom: spacing['5xl'],
    maxHeight: '75%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  headerText: { flex: 1 },
  title: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    letterSpacing: tracking.wide,
    textTransform: 'uppercase',
  },
  subtitle: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  closeBtn: { padding: spacing.xs },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.darkest,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    height: 40,
    marginBottom: spacing.lg,
  },
  searchInput: {
    flex: 1,
    color: colors.textOnDark,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
  },
  list: { flexGrow: 0 },
  emptyText: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    textAlign: 'center',
    paddingVertical: spacing['3xl'],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    backgroundColor: colors.darkest,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    marginBottom: spacing.sm,
  },
  rowPressed: { opacity: 0.75 },
  rowText: { flex: 1, minWidth: 0 },
  rowName: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.base,
  },
  rowSub: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  addBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: 'rgba(212, 175, 55, 0.12)',
  },
  addBadgeText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
  },
});
