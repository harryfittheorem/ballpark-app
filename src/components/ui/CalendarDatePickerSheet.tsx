import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontFamilies } from '@/theme';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import {
  addDaysIso,
  buildMonthGrid,
  MONTH_NAMES,
  parseIsoDate,
  todayIsoDate,
  WEEKDAY_LABELS,
} from '@/utils/calendarDate';

export function CalendarDatePickerSheet({
  visible,
  value,
  title = 'Pick due date',
  onSelect,
  onClose,
}: {
  visible: boolean;
  value: string;
  title?: string;
  onSelect: (isoDate: string) => void;
  onClose: () => void;
}) {
  const palette = useOwnerPalette();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const todayIso = todayIsoDate();

  const initialParsed = parseIsoDate(value) ?? parseIsoDate(todayIso)!;
  const [viewYear, setViewYear] = useState(initialParsed.year);
  const [viewMonth, setViewMonth] = useState(initialParsed.monthIndex);

  useEffect(() => {
    if (!visible) return;
    const parsed = parseIsoDate(value) ?? parseIsoDate(todayIsoDate())!;
    setViewYear(parsed.year);
    setViewMonth(parsed.monthIndex);
  }, [visible, value]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(dt.getUTCFullYear());
    setViewMonth(dt.getUTCMonth());
  };

  const pick = (iso: string) => {
    onSelect(iso);
    onClose();
  };

  const quickOptions = [
    { id: 'today', label: 'Today', iso: todayIso },
    { id: 'tomorrow', label: 'Tomorrow', iso: addDaysIso(todayIso, 1) },
    { id: '3days', label: '+3 days', iso: addDaysIso(todayIso, 3) },
    { id: '1week', label: '+1 week', iso: addDaysIso(todayIso, 7) },
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          testID="calendar-date-picker-sheet"
          style={[styles.sheet, { paddingBottom: Math.max(20, insets.bottom + 12) }]}
        >
          <View style={styles.sheetHead}>
            <View style={styles.handle} />
            <Pressable testID="calendar-close" accessibilityRole="button" onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>
          <Text style={styles.title}>{title}</Text>

          <View style={styles.quickRow}>
            {quickOptions.map((opt) => {
              const active = value === opt.iso;
              return (
                <Pressable
                  key={opt.id}
                  testID={`calendar-quick-${opt.id}`}
                  accessibilityRole="button"
                  onPress={() => pick(opt.iso)}
                  style={[styles.quickChip, active && styles.quickChipOn]}
                >
                  <Text style={[styles.quickText, active && styles.quickTextOn]}>{opt.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.monthRow}>
            <Pressable
              testID="calendar-prev-month"
              accessibilityRole="button"
              accessibilityLabel="Previous month"
              onPress={() => shiftMonth(-1)}
              style={styles.monthBtn}
            >
              <ChevronLeft color={palette.ink} size={20} strokeWidth={2.2} />
            </Pressable>
            <Text testID="calendar-month-label" style={styles.monthLabel}>
              {MONTH_NAMES[viewMonth]} {viewYear}
            </Text>
            <Pressable
              testID="calendar-next-month"
              accessibilityRole="button"
              accessibilityLabel="Next month"
              onPress={() => shiftMonth(1)}
              style={styles.monthBtn}
            >
              <ChevronRight color={palette.ink} size={20} strokeWidth={2.2} />
            </Pressable>
          </View>

          <View style={styles.weekdaysRow}>
            {WEEKDAY_LABELS.map((label) => (
              <Text key={label} style={styles.weekday}>
                {label}
              </Text>
            ))}
          </View>

          <View style={styles.grid}>
            {cells.map((cell, index) => {
              if (!cell.iso || cell.day == null) {
                return <View key={`blank-${index}`} style={styles.dayCell} />;
              }
              const selected = value === cell.iso;
              const isToday = todayIso === cell.iso;
              return (
                <Pressable
                  key={cell.iso}
                  testID={`calendar-day-${cell.iso}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => pick(cell.iso!)}
                  style={styles.dayCell}
                >
                  <View
                    style={[
                      styles.dayCircle,
                      isToday && !selected && styles.dayToday,
                      selected && styles.daySelected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        isToday && !selected && styles.dayTodayText,
                        selected && styles.daySelectedText,
                      ]}
                    >
                      {cell.day}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.footer}>
            <Pressable
              testID="calendar-clear"
              accessibilityRole="button"
              onPress={() => {
                onSelect('');
                onClose();
              }}
              style={styles.clearBtn}
            >
              <Text style={styles.clearText}>Clear date</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(20,19,18,0.32)',
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: palette.card,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingHorizontal: 18,
      paddingTop: 8,
    },
    sheetHead: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    handle: {
      width: 42,
      height: 5,
      borderRadius: 3,
      backgroundColor: palette.hairline,
    },
    closeBtn: {
      minHeight: ownerHit.min,
      paddingHorizontal: 8,
      justifyContent: 'center',
    },
    closeText: {
      fontFamily: fontFamilies.interBold,
      fontSize: 15,
      color: palette.ink,
    },
    title: {
      fontFamily: fontFamilies.interBold,
      fontSize: 20,
      color: palette.ink,
      marginBottom: 12,
    },
    quickRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 14,
    },
    quickChip: {
      minHeight: 36,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: palette.quiet,
      justifyContent: 'center',
    },
    quickChipOn: {
      backgroundColor: palette.ink,
    },
    quickText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 13,
      color: palette.ink,
    },
    quickTextOn: {
      color: palette.onInk,
    },
    monthRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    monthBtn: {
      width: ownerHit.min,
      height: ownerHit.min,
      borderRadius: 22,
      backgroundColor: palette.quiet,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monthLabel: {
      fontFamily: fontFamilies.interBold,
      fontSize: 16,
      color: palette.ink,
    },
    weekdaysRow: {
      flexDirection: 'row',
      marginBottom: 6,
    },
    weekday: {
      width: '14.2857%',
      textAlign: 'center',
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 12,
      color: palette.muted,
    },
    grid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
    },
    dayCell: {
      width: '14.2857%',
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dayCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dayToday: {
      borderWidth: 1.5,
      borderColor: palette.gold,
    },
    daySelected: {
      backgroundColor: palette.ink,
    },
    dayText: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 15,
      color: palette.ink,
    },
    dayTodayText: {
      fontFamily: fontFamilies.interBold,
      color: palette.gold,
    },
    daySelectedText: {
      fontFamily: fontFamilies.interBold,
      color: palette.onInk,
    },
    footer: {
      marginTop: 12,
      flexDirection: 'row',
      justifyContent: 'flex-end',
    },
    clearBtn: {
      minHeight: ownerHit.min,
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: palette.quiet,
      justifyContent: 'center',
    },
    clearText: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 14,
      color: palette.secondary,
    },
  });
}
