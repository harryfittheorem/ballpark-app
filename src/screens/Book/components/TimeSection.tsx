import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { SkeletonTiles } from '@/components/ui/Skeleton';
import { useSlotAvailability } from '@/hooks/useSlotAvailability';
import { colors, fontFamilies, fontSizes, radius, spacing } from '@/theme';

import { useActiveLocation } from '../hooks/useActiveLocation';
import { useCoachAvailability } from '../hooks/useCoachAvailability';
import { useDayBookings } from '../hooks/useDayBookings';
import { computeSlotSpotStatus } from '../utils/bookingDisplay';
import {
  formatSlotTime,
  generateDaySlots,
  type Slot,
  type SlotBookingInput,
} from '../utils/slots';
import SectionCard from './SectionCard';

type Props = {
  locked: boolean;
  lockedHint?: string;
  title?: string;
  subtitle?: string;
  date: string | null;
  sessionTypeId?: string | null;
  sessionTypeCapacity?: number | null;
  durationMinutes: number | null;
  selectedSlotKey: string | null;
  familyWaitlistSlotKeys?: Set<string>;
  onSelectSlot: (slot: Slot, eligibleCoachIds: string[]) => void;
};

function slotKey(slot: Slot): string {
  return `${slot.coach_id}_${new Date(slot.start).toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
}

export default function TimeSection({
  locked,
  lockedHint,
  title = 'Available Times',
  subtitle,
  date,
  sessionTypeId = null,
  sessionTypeCapacity = 1,
  durationMinutes,
  selectedSlotKey,
  familyWaitlistSlotKeys,
  onSelectSlot,
}: Props) {
  const availability = useCoachAvailability();
  const location = useActiveLocation();
  const tz = location.data?.timezone ?? null;
  const bookings = useDayBookings(date, tz);

  // Slot availability for spot counts and waitlist counts
  const slotAvail = useSlotAvailability(date, sessionTypeId ?? null, null, tz);

  const slots = useMemo<Slot[] | null>(() => {
    if (!date || durationMinutes == null || !availability.data || !bookings.data) {
      return null;
    }
    return generateDaySlots({
      date,
      durationMinutes,
      timezone: tz,
      availability: availability.data,
      bookings: bookings.data as SlotBookingInput[],
    });
  }, [date, durationMinutes, availability.data, bookings.data, tz]);

  const locationLoading =
    location.fetchStatus !== 'idle' && location.isPending && !location.data;
  const isPending =
    availability.isPending ||
    (bookings.isPending && !!date) ||
    locationLoading;
  const isError = availability.isError || bookings.isError || location.isError;
  const isRefetching =
    availability.isRefetching || bookings.isRefetching || location.isRefetching;
  const retry = () => {
    if (availability.isError) void availability.refetch();
    if (bookings.isError) void bookings.refetch();
    if (location.isError) void location.refetch();
  };

  // Deduplicate slots by start time — one chip per time, first available coach wins
  const uniqueSlots = useMemo(() => {
    if (!slots) return [];
    const seen = new Set<string>();
    return slots.filter((s) => {
      if (seen.has(s.start)) return false;
      seen.add(s.start);
      return true;
    });
  }, [slots]);

  return (
    <SectionCard
      title={title}
      subtitle={subtitle}
      locked={locked}
      lockedHint={locked ? lockedHint : undefined}
    >
      {locked ? (
        <View style={styles.placeholder}>
          <Text style={styles.placeholderText}>Available time slots will appear here.</Text>
        </View>
      ) : isPending ? (
        <View style={{ gap: 8 }}><SkeletonTiles count={3} height={44} /><SkeletonTiles count={3} height={44} /></View>
      ) : isError ? (
        <View style={styles.state}>
          <Text style={styles.errorText}>Couldn&apos;t load times.</Text>
          <Text
            style={styles.retry}
            onPress={() => {
              if (!isRefetching) retry();
            }}
          >
            {isRefetching ? 'Retrying…' : 'Tap to retry'}
          </Text>
        </View>
      ) : !uniqueSlots || uniqueSlots.length === 0 ? (
        <View style={styles.state}>
          <Text style={styles.emptyText}>No times available — try another date.</Text>
        </View>
      ) : (
        <View style={styles.grid}>
          {uniqueSlots.map((slot) => {
            const key = `${slot.coach_id}|${slot.start}`;
            const wlKey = slotKey(slot);
            const selected = key === selectedSlotKey;
            const info = slotAvail.data?.get(wlKey);
            const spotStatus = computeSlotSpotStatus(info, sessionTypeCapacity);
            const alreadyWaitlisted = familyWaitlistSlotKeys?.has(wlKey) ?? false;
            const disabled = spotStatus.waitlistIsFull && !alreadyWaitlisted;

            const badgeText = alreadyWaitlisted
              ? 'On Waitlist'
              : spotStatus.waitlistLabel;

            const a11ySuffix = !spotStatus.isFull
              ? `, ${spotStatus.spotLabel} spots available`
              : alreadyWaitlisted
                ? `, ${spotStatus.spotLabel}, already on waitlist`
                : spotStatus.waitlistIsFull
                  ? `, ${spotStatus.spotLabel}, waitlist full`
                  : `, ${spotStatus.spotLabel}, ${spotStatus.waitlistLabel}`;

            return (
              <Pressable
                key={key}
                disabled={disabled}
                onPress={() => {
                  const eligible = (slots ?? [])
                    .filter((s) => s.start === slot.start)
                    .map((s) => s.coach_id);
                  onSelectSlot(slot, Array.from(new Set(eligible)));
                }}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled }}
                accessibilityLabel={`${formatSlotTime(slot.start, tz)}${a11ySuffix}`}
                style={({ pressed }) => [
                  styles.slot,
                  spotStatus.isFull && styles.slotFull,
                  disabled && styles.slotWaitlistFull,
                  selected && styles.slotSelected,
                  pressed && !selected && !disabled && styles.slotPressed,
                ]}
              >
                <Text
                  style={[
                    styles.slotTime,
                    spotStatus.isFull && styles.slotTimeFull,
                    selected && styles.slotTimeSelected,
                  ]}
                >
                  {formatSlotTime(slot.start, tz)}
                </Text>

                <View
                  style={[
                    styles.spotBadge,
                    spotStatus.isFull && styles.spotBadgeFull,
                    selected && styles.spotBadgeSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.slotCap,
                      spotStatus.isFull && styles.slotCapFull,
                      selected && styles.slotCapSelected,
                    ]}
                  >
                    {spotStatus.spotLabel}
                  </Text>
                </View>

                {badgeText ? (
                  <Text
                    style={[
                      styles.waitlistStatus,
                      alreadyWaitlisted && styles.waitlistStatusJoined,
                      disabled && styles.waitlistStatusFull,
                      selected && styles.waitlistStatusSelected,
                    ]}
                    numberOfLines={1}
                  >
                    {badgeText}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      )}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    minHeight: 80,
    justifyContent: 'center',
  },
  placeholderText: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.base,
    color: colors.textLight,
  },
  state: {
    minHeight: 80,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.base,
  },
  errorText: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.base,
    color: colors.textLight,
    textAlign: 'center',
  },
  retry: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.base,
    color: colors.gold,
  },
  emptyText: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.base,
    color: colors.textLight,
    textAlign: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.base,
  },
  slot: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.base,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.borderGold,
    backgroundColor: 'rgba(241, 229, 173, 0.06)',
    minWidth: 102,
    alignItems: 'center',
    gap: 3,
  },
  slotSelected: {
    backgroundColor: colors.gold,
    borderColor: colors.gold,
  },
  slotFull: {
    borderColor: colors.border,
    backgroundColor: 'rgba(155,149,144,0.08)',
  },
  slotWaitlistFull: {
    opacity: 0.5,
  },
  slotPressed: {
    backgroundColor: 'rgba(241, 229, 173, 0.18)',
  },
  slotTime: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.base,
    color: colors.gold,
  },
  slotTimeSelected: {
    color: colors.darkest,
    fontFamily: fontFamilies.interBold,
  },
  slotTimeFull: {
    color: colors.textOnDark,
  },
  spotBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 1,
    borderRadius: radius.full,
    backgroundColor: 'rgba(241, 229, 173, 0.12)',
  },
  spotBadgeFull: {
    backgroundColor: 'rgba(155,149,144,0.16)',
  },
  spotBadgeSelected: {
    backgroundColor: 'rgba(18,18,18,0.16)',
  },
  slotCap: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.xs,
    color: colors.textLight,
  },
  slotCapSelected: {
    color: colors.darkest,
  },
  slotCapFull: {
    color: colors.textMuted,
  },
  waitlistStatus: {
    fontFamily: fontFamilies.interMedium,
    fontSize: 12,
    color: colors.warning,
    marginTop: 1,
  },
  waitlistStatusJoined: {
    color: colors.success,
  },
  waitlistStatusFull: {
    color: colors.textMuted,
  },
  waitlistStatusSelected: {
    color: colors.darkest,
  },
});
