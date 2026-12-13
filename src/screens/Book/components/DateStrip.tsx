import { useEffect, useMemo, useRef } from 'react';
import { Calendar as CalendarIcon, ChevronUp } from 'lucide-react-native';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { ScrollView as ScrollViewType } from 'react-native';

import {
  colors,
  fontFamilies,
  fontSizes,
  radius,
  spacing,
  tracking,
} from '@/theme';

import { useActiveLocation } from '../hooks/useActiveLocation';
import { useCoachAvailability } from '../hooks/useCoachAvailability';
import {
  buildDateRange,
  computeAvailableDates,
  todayInTimezone,
} from '../utils/availability';

type Props = {
  durationMinutes: number | null;
  selectedDate: string | null;
  calendarOpen: boolean;
  onSelectDate: (ymd: string) => void;
  onToggleCalendar: () => void;
};

const WEEKDAY_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const PILL_WIDTH = 56;
const PILL_GAP = spacing.base;

function parseYmdParts(ymd: string): { year: number; month: number; day: number; dow: number } {
  const [year, month, day] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day, 12));
  return { year, month, day, dow: dt.getUTCDay() };
}

export default function DateStrip({
  durationMinutes,
  selectedDate,
  calendarOpen,
  onSelectDate,
  onToggleCalendar,
}: Props) {
  const scrollRef = useRef<ScrollViewType>(null);
  const availability = useCoachAvailability();
  const location = useActiveLocation();
  const timezone = location.data?.timezone ?? null;

  const computed = useMemo(() => {
    if (availability.data && durationMinutes != null) {
      return computeAvailableDates({
        durationMinutes,
        rows: availability.data,
        timezone,
        daysAhead: 30,
      });
    }
    const today = todayInTimezone(timezone);
    return {
      today,
      range: buildDateRange(today, 30),
      availableDates: new Set<string>(),
    };
  }, [availability.data, durationMinutes, timezone]);

  const activeYmd = selectedDate ?? computed.today;
  const activeParts = useMemo(() => parseYmdParts(activeYmd), [activeYmd]);
  const monthHeading = `${MONTH_LONG[activeParts.month - 1] ?? ''} ${activeParts.year}`.toUpperCase();

  // Keep the selected date visible when chosen from the top full calendar
  useEffect(() => {
    if (!selectedDate) return;
    const idx = computed.range.indexOf(selectedDate);
    if (idx < 0) return;
    const offset = Math.max(0, idx * (PILL_WIDTH + PILL_GAP) - PILL_WIDTH);
    scrollRef.current?.scrollTo({ x: offset, animated: true });
  }, [selectedDate, computed.range]);

  const isLoading = availability.isPending && !availability.data;

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.monthLabel}>{monthHeading}</Text>
        <Pressable
          onPress={onToggleCalendar}
          style={({ pressed }) => [
            styles.calendarTrigger,
            calendarOpen && styles.calendarTriggerActive,
            pressed && { opacity: 0.8 },
          ]}
          accessibilityRole="button"
          accessibilityLabel={calendarOpen ? 'Hide full calendar' : 'Open full calendar'}
          accessibilityState={{ expanded: calendarOpen }}
        >
          {calendarOpen ? (
            <ChevronUp size={15} color={colors.darkest} />
          ) : (
            <CalendarIcon size={15} color={colors.gold} />
          )}
          <Text
            style={[
              styles.calendarTriggerText,
              calendarOpen && styles.calendarTriggerTextActive,
            ]}
          >
            {calendarOpen ? 'Hide Calendar' : 'Calendar'}
          </Text>
        </Pressable>
      </View>

      {isLoading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={colors.gold} />
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.stripContent}
        >
          {computed.range.map((ymd) => {
            const parts = parseYmdParts(ymd);
            const isSelected = ymd === activeYmd;
            const isToday = ymd === computed.today;
            const hasAvailability = computed.availableDates.has(ymd);

            return (
              <Pressable
                key={ymd}
                onPress={() => onSelectDate(ymd)}
                style={({ pressed }) => [
                  styles.dayPill,
                  isToday && !isSelected && styles.dayPillToday,
                  isSelected && styles.dayPillSelected,
                  !hasAvailability && !isSelected && styles.dayPillMuted,
                  pressed && !isSelected && styles.dayPillPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`${WEEKDAY_SHORT[parts.dow]} ${parts.day}${isToday ? ', today' : ''}${hasAvailability ? ', available' : ''}`}
              >
                <Text
                  style={[
                    styles.dayWeekday,
                    isSelected && styles.dayWeekdaySelected,
                  ]}
                >
                  {isToday ? 'TOD' : WEEKDAY_SHORT[parts.dow]}
                </Text>
                <Text
                  style={[
                    styles.dayNumber,
                    isSelected && styles.dayNumberSelected,
                    !hasAvailability && !isSelected && styles.dayNumberMuted,
                  ]}
                >
                  {parts.day}
                </Text>
                <View
                  style={[
                    styles.availDot,
                    hasAvailability
                      ? isSelected
                        ? styles.availDotSelected
                        : styles.availDotActive
                      : styles.availDotHidden,
                  ]}
                />
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.base,
  },
  monthLabel: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wider,
  },
  calendarTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.borderGold,
    backgroundColor: 'rgba(241, 229, 173, 0.08)',
  },
  calendarTriggerActive: {
    backgroundColor: colors.gold,
    borderColor: colors.gold,
  },
  calendarTriggerText: {
    color: colors.gold,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.xs,
  },
  calendarTriggerTextActive: {
    color: colors.darkest,
  },
  loadingRow: {
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripContent: {
    gap: PILL_GAP,
    paddingRight: spacing.lg,
  },
  dayPill: {
    width: PILL_WIDTH,
    paddingVertical: spacing.base,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.dark,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  dayPillToday: {
    borderColor: colors.borderGold,
  },
  dayPillSelected: {
    backgroundColor: colors.gold,
    borderColor: colors.gold,
  },
  dayPillMuted: {
    opacity: 0.6,
  },
  dayPillPressed: {
    backgroundColor: 'rgba(241, 229, 173, 0.14)',
  },
  dayWeekday: {
    color: colors.textLight,
    fontFamily: fontFamilies.oswaldSemiBold,
    fontSize: fontSizes.xs,
    letterSpacing: tracking.wide,
  },
  dayWeekdaySelected: {
    color: colors.darkest,
  },
  dayNumber: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    lineHeight: 22,
  },
  dayNumberSelected: {
    color: colors.darkest,
  },
  dayNumberMuted: {
    color: colors.textMuted,
  },
  availDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    marginTop: 1,
  },
  availDotActive: {
    backgroundColor: colors.gold,
  },
  availDotSelected: {
    backgroundColor: colors.darkest,
  },
  availDotHidden: {
    backgroundColor: 'transparent',
  },
});
