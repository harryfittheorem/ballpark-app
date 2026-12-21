import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  listCoachAvailability,
  listCoaches,
  listLocationCages,
  listSessionTypes,
  type Coach,
  type LocationCage,
  type SessionType,
} from '@/api/bookings';
import { locationDayKey, zonedWallTimeToUtc } from '@/owner/dayBounds';
import { formatClock } from '@/owner/format';
import { isUuid } from '@/owner/ids';
import type { MemberProfile } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';
import { errorMessage } from '@/utils/error';

import { Pill, Sheet } from './chrome';

function addDays(day: string, count: number): string {
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + count);
  return next.toISOString().slice(0, 10);
}

function uniqueBy<T>(rows: T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  const next: T[] = [];
  for (const row of rows) {
    const id = key(row);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    next.push(row);
  }
  return next;
}

export function slotTimes(
  day: string,
  timeZone: string,
  durationMin: number,
  windows: { start_time: string; end_time: string }[],
  now: Date = new Date(),
): { startIso: string; endIso: string; label: string }[] {
  const nowMs = now.getTime();
  const slots: { startIso: string; endIso: string; label: string }[] = [];
  for (const window of windows) {
    const startMin = toMinutes(window.start_time);
    const endMin = toMinutes(window.end_time);
    for (let minute = startMin; minute + durationMin <= endMin; minute += 30) {
      const hh = String(Math.floor(minute / 60)).padStart(2, '0');
      const mm = String(minute % 60).padStart(2, '0');
      const start = zonedWallTimeToUtc(day, `${hh}:${mm}`, timeZone);
      if (start.getTime() <= nowMs) continue;
      const end = new Date(start.getTime() + durationMin * 60_000);
      slots.push({
        startIso: start.toISOString(),
        endIso: end.toISOString(),
        label: formatClock(start.toISOString(), timeZone),
      });
    }
  }
  return uniqueBy(slots, (slot) => slot.startIso);
}

function toMinutes(value: string): number {
  const [h, m] = value.split(':').map((part) => Number(part));
  return (h || 0) * 60 + (m || 0);
}

function needsCage(type: SessionType | null): boolean {
  if (!type) return false;
  return type.type_category === 'cage' || /cage/i.test(type.name);
}

export function isCampOnlySessionType(type: Pick<SessionType, 'type_category' | 'name'>): boolean {
  return type.type_category === 'group' && /\b(camp|clinic)\b/i.test(type.name);
}

export function shouldFetchLiveBookingOptions(preview: boolean, locationId: string | null | undefined): boolean {
  return !preview && isUuid(locationId);
}

export function BookSessionSheet({
  visible,
  member,
  onClose,
}: {
  visible: boolean;
  member: MemberProfile | null;
  onClose: () => void;
}) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const timezone = owner.today?.timezone || 'America/Chicago';
  const locationId = owner.state.locationId;
  const todayKey = locationDayKey(new Date(), timezone);
  const [types, setTypes] = useState<SessionType[]>([]);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [cages, setCages] = useState<LocationCage[]>([]);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [day, setDay] = useState(todayKey);
  const [coachId, setCoachId] = useState<string | null>(null);
  const [cageNumber, setCageNumber] = useState<string | null>(null);
  const [startIso, setStartIso] = useState<string | null>(null);
  const [slots, setSlots] = useState<{ startIso: string; endIso: string; label: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [pickingTime, setPickingTime] = useState(false);
  const wasOpenRef = useRef(false);
  const previewSessionsRef = useRef(owner.today?.sessions ?? []);
  previewSessionsRef.current = owner.today?.sessions ?? [];

  const selectedType = types.find((row) => row.id === typeId) ?? null;
  const selectedTypeId = selectedType?.id ?? null;
  const selectedDurationMin = selectedType?.duration_minutes || 60;
  const selectedSlot = slots.find((row) => row.startIso === startIso) ?? null;
  const cageRequired = needsCage(selectedType);
  const isPastDue = member?.status === 'payment_overdue';
  const waitingForLocation = !owner.preview && !isUuid(locationId);

  useEffect(() => {
    if (!visible) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setError('');
      setStartIso(null);
      setPickingTime(false);
      setDay(todayKey);
    }
  }, [visible, todayKey]);

  useEffect(() => {
    if (!visible) return;
    setError('');
  }, [visible, member?.id]);

  useEffect(() => {
    if (!visible) return;
    if (owner.preview) {
      setLoadingOptions(false);
      const seen = new Set<string>();
      const previewTypes = previewSessionsRef.current.flatMap((session) => {
        const id = session.sessionTypeId || session.id;
        if (seen.has(id)) return [];
        seen.add(id);
        return [{
          id,
          name: session.title,
          duration_minutes: 60,
          type_category: /cage/i.test(session.title) ? 'cage' : 'private',
        }];
      }) as SessionType[];
      const nextTypes = uniqueBy(previewTypes, (row) => row.id);
      setTypes(nextTypes);
      setTypeId((current) => (current && nextTypes.some((row) => row.id === current) ? current : (nextTypes[0]?.id ?? null)));
      setCages([
        { id: 'preview-cage-1', cage_number: '1', purpose: 'both' },
        { id: 'preview-cage-2', cage_number: '2', purpose: 'both' },
      ]);
      setCageNumber((current) => current ?? '1');
      return;
    }
    if (!shouldFetchLiveBookingOptions(owner.preview, locationId)) {
      setLoadingOptions(true);
      return;
    }
    let cancelled = false;
    setLoadingOptions(true);
    setError('');
    void Promise.all([
      listSessionTypes(),
      listCoaches(locationId),
      listLocationCages(locationId).catch(() => [] as LocationCage[]),
    ]).then(([sessionTypes, coachRows, cageRows]) => {
      if (cancelled) return;
      const nextTypes = uniqueBy(
        sessionTypes.filter((row) => !isCampOnlySessionType(row)),
        (row) => row.id,
      );
      const nextCoaches = uniqueBy(coachRows, (row) => row.id);
      const nextCages = uniqueBy(cageRows, (row) => row.cage_number);
      setTypes(nextTypes);
      setCoaches(nextCoaches);
      setCages(nextCages);
      setTypeId((current) => (current && nextTypes.some((row) => row.id === current) ? current : (nextTypes[0]?.id ?? null)));
      setCoachId((current) => (current && nextCoaches.some((row) => row.id === current) ? current : (nextCoaches[0]?.id ?? null)));
      setCageNumber((current) => (current && nextCages.some((row) => row.cage_number === current) ? current : (nextCages[0]?.cage_number ?? null)));
    }).catch((err) => {
      if (!cancelled) setError(errorMessage(err));
    }).finally(() => {
      if (!cancelled) setLoadingOptions(false);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, locationId, owner.preview]);

  useEffect(() => {
    if (!visible || !selectedTypeId) return;
    if (owner.preview) {
      setLoadingSlots(false);
      const previewSlots = uniqueBy(
        previewSessionsRef.current
          .filter((session) => !session.cancelled)
          .map((session) => ({
            startIso: session.startIso,
            endIso: session.endIso,
            label: `${formatClock(session.startIso, timezone)} · ${session.title}`,
          })),
        (slot) => slot.startIso,
      );
      setSlots(previewSlots);
      return;
    }
    if (!shouldFetchLiveBookingOptions(owner.preview, locationId)) return;
    let cancelled = false;
    setLoadingSlots(true);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    void listCoachAvailability(locationId).then((rows) => {
      if (cancelled) return;
      const windows = rows
        .filter((row) => row.day_of_week === weekday && (!coachId || row.coach_id === coachId))
        .map((row) => ({ start_time: String(row.start_time).slice(0, 5), end_time: String(row.end_time).slice(0, 5) }));
      const next = slotTimes(
        day,
        timezone,
        selectedDurationMin,
        windows.length ? windows : [{ start_time: '09:00', end_time: '17:00' }],
      );
      setSlots(next);
    }).catch((err) => {
      if (!cancelled) setError(errorMessage(err));
    }).finally(() => {
      if (!cancelled) setLoadingSlots(false);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, selectedTypeId, selectedDurationMin, day, coachId, locationId, timezone, owner.preview]);

  useEffect(() => {
    if (!cageRequired) return;
    if (cageNumber && cages.some((cage) => cage.cage_number === cageNumber)) return;
    setCageNumber(cages[0]?.cage_number ?? null);
  }, [cageRequired, cageNumber, cages]);

  const confirm = async () => {
    if (isPastDue) {
      setError('Cannot book: membership payment is past due.');
      return;
    }
    if (!member || !selectedType || !startIso) {
      setError('Pick a session type, day, and time.');
      return;
    }
    if (cageRequired && !cageNumber) {
      setError('Pick an available cage before booking this rental.');
      return;
    }
    const slot = slots.find((row) => row.startIso === startIso);
    if (!slot) return;
    setBusy(true);
    setError('');
    try {
      if (owner.preview) {
        const session = (owner.today?.sessions ?? []).find((row) => row.startIso === startIso);
        if (session) owner.bookMember(session.id, member.id);
      } else {
        await owner.bookSlot({
          memberId: member.id,
          sessionTypeId: selectedType.id,
          startIso: slot.startIso,
          endIso: slot.endIso,
          coachId,
          cageNumber: cageRequired ? cageNumber : null,
        });
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const days = Array.from({ length: 7 }, (_, index) => addDays(todayKey, index));
  const showingLoading = waitingForLocation || (loadingOptions && types.length === 0);

  return (
    <Sheet
      testID="book-member-sheet"
      visible={visible}
      title={pickingTime ? 'Pick a time' : 'Book a session'}
      onClose={onClose}
      footer={pickingTime ? (
        <Pill testID="book-time-back" label="Back to booking" tone="quiet" onPress={() => setPickingTime(false)} />
      ) : (
        <Pill
          testID="book-confirm"
          label={busy ? 'Booking…' : 'Confirm booking'}
          tone="ink"
          disabled={busy || isPastDue || showingLoading}
          onPress={() => { void confirm(); }}
        />
      )}
    >
      {pickingTime ? (
        <View testID="book-time-step">
          <Text style={styles.meta}>Choose one open time. Confirm stays on the booking screen.</Text>
          {slots.map((slot) => (
            <Pressable
              key={`time-${slot.startIso}`}
              testID={`book-slot-${slot.startIso}`}
              onPress={() => {
                setStartIso(slot.startIso);
                setPickingTime(false);
              }}
              style={[styles.slot, startIso === slot.startIso && styles.chipOn]}
            >
              <Text style={[styles.chipText, startIso === slot.startIso && styles.chipTextOn]}>{slot.label}</Text>
            </Pressable>
          ))}
          {!slots.length ? <Text style={styles.meta}>{loadingSlots ? 'Loading open times…' : 'No open times left for that day.'}</Text> : null}
        </View>
      ) : (
        <>
          <Text style={styles.meta}>{member ? member.name : 'Pick a member first'}</Text>
          {isPastDue ? (
            <View testID="book-past-due-warning" style={styles.warningBox}>
              <Text style={styles.warningTitle}>Membership payment is past due</Text>
              <Text style={styles.warningBody}>
                Booking is blocked until the overdue membership payment is resolved.
              </Text>
            </View>
          ) : null}
          {showingLoading ? (
            <Text testID="book-loading" style={styles.meta}>Loading session options…</Text>
          ) : (
            <>
              <Text style={styles.label}>Session type</Text>
              <View style={styles.wrap}>
                {types.map((row) => (
                  <Pressable
                    key={`type-${row.id}`}
                    testID={`book-type-${row.id}`}
                    onPress={() => {
                      setTypeId(row.id);
                      setStartIso(null);
                    }}
                    style={[styles.chip, typeId === row.id && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, typeId === row.id && styles.chipTextOn]}>{row.name}</Text>
                  </Pressable>
                ))}
                {!types.length ? <Text style={styles.meta}>No session types are available yet.</Text> : null}
              </View>
              <Text style={styles.label}>Day</Text>
              <View style={styles.wrap}>
                {days.map((value) => (
                  <Pressable key={`day-${value}`} testID={`book-day-${value}`} onPress={() => { setDay(value); setStartIso(null); }} style={[styles.chip, day === value && styles.chipOn]}>
                    <Text style={[styles.chipText, day === value && styles.chipTextOn]}>{value.slice(5)}</Text>
                  </Pressable>
                ))}
              </View>
              {coaches.length ? (
                <>
                  <Text style={styles.label}>Coach</Text>
                  <View style={styles.wrap}>
                    {coaches.map((coach) => (
                      <Pressable key={`coach-${coach.id}`} testID={`book-coach-${coach.id}`} onPress={() => { setCoachId(coach.id); setStartIso(null); }} style={[styles.chip, coachId === coach.id && styles.chipOn]}>
                        <Text style={[styles.chipText, coachId === coach.id && styles.chipTextOn]}>{coach.first_name}</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
              {cageRequired ? (
                <>
                  <Text style={styles.label}>Cage</Text>
                  <View testID="book-cage-picker" style={styles.wrap}>
                    {cages.map((cage) => (
                      <Pressable
                        key={`cage-${cage.cage_number}`}
                        testID={`book-cage-${cage.cage_number}`}
                        onPress={() => setCageNumber(cage.cage_number)}
                        style={[styles.chip, cageNumber === cage.cage_number && styles.chipOn]}
                      >
                        <Text style={[styles.chipText, cageNumber === cage.cage_number && styles.chipTextOn]}>Cage {cage.cage_number}</Text>
                      </Pressable>
                    ))}
                    {!cages.length ? <Text style={styles.meta}>No rental cages are set up for this location.</Text> : null}
                  </View>
                </>
              ) : null}
              <Text style={styles.label}>Time</Text>
              <Pressable testID="book-time-open" onPress={() => setPickingTime(true)} style={styles.timeRow}>
                <Text style={styles.timeValue}>{selectedSlot ? selectedSlot.label : 'Choose a time'}</Text>
                <Text style={styles.timeHint}>
                  {loadingSlots ? 'Loading…' : slots.length ? `${slots.length} open` : 'None open'}
                </Text>
              </Pressable>
            </>
          )}
          {error ? <Text testID="book-error" style={styles.error}>{error}</Text> : null}
        </>
      )}
    </Sheet>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    label: { marginTop: 12, marginBottom: 6, fontFamily: fontFamilies.interSemiBold, color: palette.secondary, fontSize: 13 },
    meta: { fontFamily: fontFamilies.interRegular, color: palette.muted, marginBottom: 6, fontSize: 13 },
    warningBox: {
      marginTop: 4,
      marginBottom: 8,
      padding: 12,
      borderRadius: 14,
      backgroundColor: palette.dangerBg,
    },
    warningTitle: { fontFamily: fontFamilies.interSemiBold, color: palette.danger, fontSize: 14 },
    warningBody: { marginTop: 2, fontFamily: fontFamilies.interRegular, color: palette.danger, fontSize: 13 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { minHeight: ownerHit.min, paddingHorizontal: 12, borderRadius: 999, backgroundColor: palette.quiet, justifyContent: 'center' },
    chipOn: { backgroundColor: palette.ink },
    chipText: { fontFamily: fontFamilies.interSemiBold, color: palette.ink, fontSize: 14 },
    chipTextOn: { color: palette.onInk },
    slot: { minHeight: ownerHit.row, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.hairline },
    timeRow: {
      minHeight: ownerHit.row,
      borderRadius: 16,
      backgroundColor: palette.quiet,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    timeValue: { fontFamily: fontFamilies.interSemiBold, color: palette.ink, fontSize: 15 },
    timeHint: { fontFamily: fontFamilies.interMedium, color: palette.secondary, fontSize: 13 },
    error: { marginTop: 8, color: palette.danger, fontFamily: fontFamilies.interMedium, fontSize: 13 },
  });
}
