import { Calendar, Check, ChevronDown, ChevronUp, Clock } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  listCoachAvailability,
  listCoaches,
  listDayBookings,
  listLocationCages,
  listSessionTypes,
  type Coach,
  type CoachAvailability,
  type LocationCage,
} from '@/api/bookings';
import {
  bookOwnerCalendarSlot,
  fetchAthleteAge,
  fetchOwnerBookingLocation,
  fetchOwnerCalendarDaySlots,
  fetchOwnerCalendarOpenDays,
  fetchOwnerCalendarSnapshot,
  fetchStaffFreeCages,
} from '@/api/ownerCalendars';
import {
  addCalendarDays,
  buildCalendarOptionsFromSnapshot,
  computeBookableDays,
  computeCalendarSlotsForDay,
  createPreviewBookingCalendars,
  EMPTY_GUEST,
  filterSlotsByServer,
  guestProblem,
  formatFullOrdinalDate,
  isCampOnlySessionType,
  needsCageForCalendar,
  toE164,
  type BookableDayOption,
  type BookableSlotOption,
  type BookingCalendarOption,
  type CalendarGuest,
  type DayBookingRow,
} from '@/owner/bookingAvailability';
import { SkeletonCards } from '@/components/ui/Skeleton';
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
import {
  SuccessConfirmationModal,
  type ConfirmationDetailRow,
} from './SuccessConfirmationModal';

export interface ConfirmedBookingSummary {
  bookingId: string | null;
  memberName: string;
  calendarId: string;
  calendarName: string;
  sessionTypeId: string;
  day: string;
  dayLabel: string;
  startIso: string;
  endIso: string;
  timeRangeLabel: string;
  coachId: string | null;
  coachName: string | null;
  cageNumber: string | null;
  wasEdited: boolean;
  /** Booked into a web calendar; changes are made on the web. */
  webCalendar?: boolean;
}

/** "Central Standard Time" for the note under the times. */
export function timeZoneLabel(timeZone: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'long' })
      .formatToParts(at)
      .find((item) => item.type === 'timeZoneName');
    return part?.value || timeZone;
  } catch {
    return timeZone;
  }
}

const GUEST_FIELDS: { key: keyof CalendarGuest; label: string; keyboard?: 'number-pad' | 'phone-pad' | 'email-address' }[] = [
  { key: 'adultName', label: 'Parent or adult name' },
  { key: 'athleteName', label: 'Athlete name' },
  { key: 'age', label: 'Athlete age', keyboard: 'number-pad' },
  { key: 'phone', label: 'Phone', keyboard: 'phone-pad' },
  { key: 'email', label: 'Email', keyboard: 'email-address' },
];

function cageLabel(value: string): string {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? `Cage ${trimmed}` : trimmed;
}

export function buildBookingConfirmationDetails(
  summary: ConfirmedBookingSummary,
): ConfirmationDetailRow[] {
  const rows: ConfirmationDetailRow[] = [
    { label: 'Member', value: summary.memberName, testID: 'confirm-detail-member' },
    { label: 'Calendar', value: summary.calendarName, testID: 'confirm-detail-calendar' },
    { label: 'Day', value: summary.dayLabel, testID: 'confirm-detail-day' },
    { label: 'Time', value: summary.timeRangeLabel, testID: 'confirm-detail-time' },
  ];
  if (summary.coachName) {
    rows.push({ label: 'Coach', value: summary.coachName, testID: 'confirm-detail-coach' });
  }
  if (summary.cageNumber) {
    rows.push({ label: 'Space', value: cageLabel(summary.cageNumber), testID: 'confirm-detail-cage' });
  }
  return rows;
}

export {
  computeBookableDays,
  computeCalendarSlotsForDay,
  formatFullOrdinalDate,
  isCampOnlySessionType,
};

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

function toMinutes(value: string): number {
  const [h, m] = value.split(':').map((part) => Number(part));
  return (h || 0) * 60 + (m || 0);
}

/** Kept for compatibility with pure unit tests checking past-slot pruning. */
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

export function shouldFetchLiveBookingOptions(preview: boolean, locationId: string | null | undefined): boolean {
  return !preview && isUuid(locationId);
}

/** One line under each calendar choice: where it comes from, then why or how long. */
export function calendarSummary(calendar: BookingCalendarOption): string {
  const source = calendar.source === 'calendar' ? 'Web calendar' : 'Built-in service';
  if (calendar.unbookableReason) return `${source} · ${calendar.unbookableReason}`;
  const kind = calendar.source === 'calendar' && calendar.kind ? ` · ${calendar.kind}` : '';
  return `${source} · ${calendar.durationMinutes} min${kind}`;
}

type OpenDropdown = 'calendar' | 'day' | 'time' | 'cage' | null;

export function BookSessionSheet({
  visible,
  member,
  newLead = false,
  onClose,
}: {
  visible: boolean;
  member: MemberProfile | null;
  /** Book someone who is not a member yet, into a web calendar. */
  newLead?: boolean;
  onClose: () => void;
}) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const timezone = owner.today?.timezone || 'America/Chicago';
  const locationId = owner.state.locationId;

  const [calendars, setCalendars] = useState<BookingCalendarOption[]>([]);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [coachAvailability, setCoachAvailability] = useState<CoachAvailability[]>([]);
  const [cages, setCages] = useState<LocationCage[]>([]);

  const [guest, setGuest] = useState<CalendarGuest>(EMPTY_GUEST);
  const [calendarId, setCalendarId] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [coachId, setCoachId] = useState<string | null>(null);
  const [cageNumber, setCageNumber] = useState<string | null>(null);
  const [startIso, setStartIso] = useState<string | null>(null);
  const [slots, setSlots] = useState<BookableSlotOption[]>([]);
  const [dayBookings, setDayBookings] = useState<DayBookingRow[]>([]);
  // Free cages for one exact time; `key` stops a stale list being used.
  const [freeCages, setFreeCages] = useState<{ key: string; cages: string[] } | null>(null);
  const [webCalendarsFailed, setWebCalendarsFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [locationTimezone, setLocationTimezone] = useState<string | null>(null);
  // Open days for one calendar/coach choice; `key` stops a stale list being used.
  const [openDays, setOpenDays] = useState<
    { key: string; days: BookableDayOption[]; confirmed: boolean; failed: boolean } | null
  >(null);
  const [openMenu, setOpenMenu] = useState<OpenDropdown>(null);

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [viewMode, setViewMode] = useState<'form' | 'confirmed'>('form');
  const [confirmedBooking, setConfirmedBooking] = useState<ConfirmedBookingSummary | null>(null);
  const [editingBooking, setEditingBooking] = useState<ConfirmedBookingSummary | null>(null);
  const wasOpenRef = useRef(false);
  const nowMsRef = useRef(owner.nowMs());
  nowMsRef.current = owner.nowMs();

  const selectedCalendar = useMemo(
    () => calendars.find((row) => row.id === calendarId) ?? null,
    [calendars, calendarId],
  );
  const selectedSlot = useMemo(
    () => slots.find((row) => row.startIso === startIso) ?? null,
    [slots, startIso],
  );
  // Web calendars are booked the way the web books them.
  const isWebBooking = !owner.preview && selectedCalendar?.source === 'calendar';
  const cageRequired = !isWebBooking && needsCageForCalendar(selectedCalendar);
  const cageUse = selectedCalendar?.typeCategory === 'cage' ? 'rental' : 'instruction';
  const editingBookingId = editingBooking?.bookingId ?? null;
  const cageKey = cageRequired && selectedCalendar && selectedSlot
    ? [selectedCalendar.id, selectedSlot.startIso, selectedSlot.endIso, editingBookingId].join('|')
    : null;
  const cageOptions = cageKey && freeCages?.key === cageKey ? freeCages.cages : null;
  const isPastDue = member?.status === 'payment_overdue';
  const guestIssue = isWebBooking ? guestProblem(guest) : null;
  const waitingForLocation = !owner.preview && !isUuid(locationId);

  const eligibleCoaches = useMemo(() => {
    if (!selectedCalendar) return [];
    // The server picks the free coach for a web calendar.
    if (selectedCalendar.mode === 'Calendar only' || isWebBooking) return [];
    if (selectedCalendar.source === 'calendar' && selectedCalendar.hosts.length > 0) {
      const hostSet = new Set(selectedCalendar.hosts);
      return coaches.filter((c) => hostSet.has(c.id));
    }
    return coaches;
  }, [selectedCalendar, coaches, isWebBooking]);

  const daysKey = selectedCalendar
    ? [selectedCalendar.id, coachId, editingBookingId].join('|')
    : null;
  const previewDays = useMemo(() => {
    if (!owner.preview || !selectedCalendar) return [];
    return computeBookableDays({
      calendar: selectedCalendar,
      coachAvailability,
      selectedCoachId: coachId,
      now: new Date(nowMsRef.current),
    });
  }, [owner.preview, selectedCalendar, coachAvailability, coachId]);
  const loadedDays = openDays && openDays.key === daysKey ? openDays : null;
  const availableDays = owner.preview ? previewDays : (loadedDays?.days ?? []);
  const loadingDays = !owner.preview && !!selectedCalendar && !loadedDays;

  useEffect(() => {
    if (!visible) {
      wasOpenRef.current = false;
      setViewMode('form');
      setConfirmedBooking(null);
      setEditingBooking(null);
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setError('');
      setCalendarId(null);
      setSelectedDay(null);
      setCoachId(null);
      setStartIso(null);
      setSlots([]);
      setCageNumber(null);
      setFreeCages(null);
      setOpenMenu(null);
      setViewMode('form');
      setConfirmedBooking(null);
      setEditingBooking(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    setError('');
  }, [visible, member?.id]);

  useEffect(() => {
    if (!visible) return;
    setGuest(member ? {
      adultName: member.parentName,
      athleteName: member.name,
      age: '',
      phone: member.phone ?? '',
      email: member.email ?? '',
    } : EMPTY_GUEST);
    if (!member || owner.preview || !isUuid(member.kidId)) return;
    let cancelled = false;
    void fetchAthleteAge(member.kidId)
      .then((age) => {
        if (!cancelled && age) setGuest((current) => ({ ...current, age: current.age || age }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [visible, member?.id, owner.preview]);

  useEffect(() => {
    if (!visible) return;
    if (owner.preview) {
      setLoadingOptions(false);
      setCalendars(createPreviewBookingCalendars(timezone));
      setCoaches([
        { id: 'marcus', first_name: 'Marcus', last_name: 'Rivera' } as Coach,
        { id: 'elena', first_name: 'Elena', last_name: 'Soto' } as Coach,
      ]);
      setCoachAvailability([]);
      setCages([
        { id: 'preview-cage-1', cage_number: '1', purpose: 'both' },
        { id: 'preview-cage-2', cage_number: '2', purpose: 'both' },
      ]);
      setWebCalendarsFailed(false);
      return;
    }
    if (!shouldFetchLiveBookingOptions(owner.preview, locationId)) {
      setLoadingOptions(true);
      return;
    }
    let cancelled = false;
    setLoadingOptions(true);
    setError('');
    setLoadFailed(false);
    setWebCalendarsFailed(false);
    // Never show the last opening's list while the current one is loading.
    setCalendars([]);
    void Promise.all([
      fetchOwnerCalendarSnapshot(locationId).catch(() => null),
      listSessionTypes(),
      listCoaches(locationId),
      // Without coach hours the sheet would offer times when nobody works.
      listCoachAvailability(locationId),
      fetchOwnerBookingLocation(locationId),
      listLocationCages(locationId, 'rental'),
    ])
      .then(([snapshot, sessionTypes, coachRows, availabilityRows, location, rentalCages]) => {
        if (cancelled) return;
        setCalendars(buildCalendarOptionsFromSnapshot({
          snapshot,
          sessionTypes,
          fallbackTimezone: timezone,
          locationTimezone: location.timezone,
          cageRental: { enabled: location.cageRentalEnabled, cageCount: rentalCages.length },
        }));
        setWebCalendarsFailed(!snapshot);
        setLocationTimezone(location.timezone);
        setCoaches(uniqueBy(coachRows, (row) => row.id));
        // Hours of a coach who is no longer active do not open any time.
        const activeCoaches = new Set(coachRows.map((row) => row.id));
        setCoachAvailability(availabilityRows.filter((row) => activeCoaches.has(row.coach_id)));
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadFailed(true);
        setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingOptions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, locationId, owner.preview, timezone, reloadKey]);

  useEffect(() => {
    setOpenDays(null);
    if (!visible || owner.preview || !selectedCalendar || !daysKey) return;
    if (!shouldFetchLiveBookingOptions(owner.preview, locationId)) return;
    let cancelled = false;
    const calTz = selectedCalendar.timezone || timezone;
    const now = new Date();
    const today = locationDayKey(now, calTz);
    const rangeStart = zonedWallTimeToUtc(addCalendarDays(today, -1), '00:00', calTz).toISOString();
    const rangeEnd = zonedWallTimeToUtc(
      addCalendarDays(today, selectedCalendar.horizonDays + 2), '00:00', calTz,
    ).toISOString();

    const loadDays = async () => {
      const rows = await listDayBookings(rangeStart, rangeEnd);
      const rules = {
        calendar: selectedCalendar,
        coachAvailability,
        coachTimezone: locationTimezone,
        dayBookings: editingBookingId ? rows.filter((b) => b.id !== editingBookingId) : rows,
        locationId,
        cageChoices: cages.map((cage) => cage.cage_number),
        selectedCoachId: coachId,
        now,
      };
      const local = computeBookableDays(rules);
      // Same server check as the time list.
      if (selectedCalendar.source !== 'calendar' || !selectedCalendar.slug || editingBookingId) {
        return { days: local, confirmed: true };
      }
      const server = await fetchOwnerCalendarOpenDays(
        locationId, selectedCalendar.slug, local.map((item) => item.day), () => cancelled,
      );
      return {
        days: computeBookableDays({ ...rules, serverSlots: server.slotsByDay }),
        confirmed: server.complete,
      };
    };

    void loadDays()
      .then((result) => {
        if (!cancelled) setOpenDays({ key: daysKey, failed: false, ...result });
      })
      .catch((err) => {
        if (cancelled) return;
        setOpenDays({ key: daysKey, days: [], confirmed: false, failed: true });
        setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [
    visible,
    selectedCalendar,
    daysKey,
    coachId,
    editingBookingId,
    coachAvailability,
    locationTimezone,
    cages,
    locationId,
    timezone,
    owner.preview,
  ]);

  // Rental cages are needed both to hide fully booked times and to choose one.
  useEffect(() => {
    if (!visible || owner.preview || !cageRequired || !isUuid(locationId)) return;
    let cancelled = false;
    void listLocationCages(locationId, cageUse)
      .then((rows) => {
        if (!cancelled) setCages(uniqueBy(rows, (row) => row.cage_number));
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [visible, owner.preview, cageRequired, cageUse, locationId]);

  useEffect(() => {
    if (!visible || !selectedCalendar || !selectedDay) {
      setSlots([]);
      setLoadingSlots(false);
      return;
    }
    const cageChoices = cages.map((cage) => cage.cage_number);
    if (owner.preview) {
      setLoadingSlots(false);
      setDayBookings([]);
      setSlots(computeCalendarSlotsForDay({
        calendar: selectedCalendar,
        day: selectedDay,
        coachAvailability: [],
        selectedCoachId: coachId,
        now: new Date(nowMsRef.current),
      }));
      return;
    }
    if (!shouldFetchLiveBookingOptions(owner.preview, locationId)) return;

    let cancelled = false;
    setLoadingSlots(true);
    setSlots([]);
    const calTz = selectedCalendar.timezone || timezone;
    const dayStart = zonedWallTimeToUtc(selectedDay, '00:00', calTz).toISOString();
    const dayEnd = zonedWallTimeToUtc(addCalendarDays(selectedDay, 1), '00:00', calTz).toISOString();

    const loadSlots = async () => {
      const rows = await listDayBookings(dayStart, dayEnd);
      // A booking being edited must not block its own time.
      const others = editingBookingId ? rows.filter((b) => b.id !== editingBookingId) : rows;
      const local = computeCalendarSlotsForDay({
        calendar: selectedCalendar,
        day: selectedDay,
        coachAvailability,
        coachTimezone: locationTimezone,
        dayBookings: others,
        selectedCoachId: coachId,
        locationId,
        cageChoices,
        now: new Date(),
      });
      // The server list cannot leave out the edited booking, so skip it then.
      if (selectedCalendar.source === 'calendar' && selectedCalendar.slug && !editingBookingId) {
        const server = await fetchOwnerCalendarDaySlots(locationId, selectedCalendar.slug, selectedDay);
        if (server.ok) return { others, next: filterSlotsByServer(local, server.slots) };
      }
      return { others, next: local };
    };

    void loadSlots()
      .then(({ others, next }) => {
        if (cancelled) return;
        setDayBookings(others);
        setSlots(next);
      })
      .catch((err) => {
        if (!cancelled) {
          setSlots([]);
          setError(errorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    visible,
    selectedCalendar,
    selectedDay,
    coachId,
    coachAvailability,
    locationTimezone,
    cages,
    locationId,
    timezone,
    owner.preview,
    editingBookingId,
  ]);

  useEffect(() => {
    if (!visible || !cageKey || !selectedCalendar || !selectedSlot) return;
    let cancelled = false;
    const startMs = Date.parse(selectedSlot.startIso);
    const endMs = Date.parse(selectedSlot.endIso);
    const fallback = () =>
      cages
        .map((cage) => cage.cage_number)
        .filter((number) => !dayBookings.some((booking) =>
          booking.cage_number === number &&
          (!booking.location_id || booking.location_id === locationId) &&
          Date.parse(booking.scheduled_start) < endMs &&
          Date.parse(booking.scheduled_end) > startMs));
    const load = owner.preview
      ? Promise.resolve(null)
      : fetchStaffFreeCages({
          locationId,
          sessionTypeId: selectedCalendar.sessionTypeId,
          startIso: selectedSlot.startIso,
          endIso: selectedSlot.endIso,
          excludeBookingId: editingBookingId,
        }).catch(() => null);
    void load.then((rows) => {
      if (cancelled) return;
      const next = rows ?? fallback();
      setFreeCages({ key: cageKey, cages: next });
      setCageNumber((current) => (current && next.includes(current) ? current : (next[0] ?? null)));
    });
    return () => {
      cancelled = true;
    };
  }, [visible, cageKey, selectedCalendar, selectedSlot, cages, dayBookings, locationId, owner.preview, editingBookingId]);

  const handleSelectCalendar = (cal: BookingCalendarOption) => {
    setCalendarId(cal.id);
    setSelectedDay(null);
    setStartIso(null);
    setSlots([]);
    setCoachId(cal.mode === 'Personal' ? (cal.hosts[0] ?? null) : null);
    setOpenMenu(null);
    setError('');
  };

  const handleSelectDay = (dayValue: string) => {
    setSelectedDay(dayValue);
    setStartIso(null);
    setOpenMenu(null);
    setError('');
  };

  const handleSelectSlot = (slot: BookableSlotOption) => {
    setStartIso(slot.startIso);
    setOpenMenu(null);
    setError('');
  };

  const handleEditBooking = () => {
    if (!confirmedBooking) return;
    setEditingBooking(confirmedBooking);
    setCalendarId(confirmedBooking.calendarId);
    setSelectedDay(confirmedBooking.day);
    setStartIso(confirmedBooking.startIso);
    setCoachId(confirmedBooking.coachId);
    setCageNumber(confirmedBooking.cageNumber);
    setFreeCages(null);
    setOpenMenu(null);
    setError('');
    setViewMode('form');
  };

  const handleCloseAll = () => {
    setViewMode('form');
    setConfirmedBooking(null);
    setEditingBooking(null);
    onClose();
  };

  // Closing an edit keeps the saved booking on screen instead of losing it.
  const handleSheetClose = () => {
    if (!editingBooking) {
      handleCloseAll();
      return;
    }
    setEditingBooking(null);
    setOpenMenu(null);
    setError('');
    setViewMode('confirmed');
  };

  const confirm = async () => {
    if (isPastDue) {
      setError('Cannot book: membership payment is past due.');
      return;
    }
    if ((!member && !newLead) || !selectedCalendar || !selectedDay || !selectedSlot) {
      setError('Pick a calendar, day, and time.');
      return;
    }
    if (guestIssue) {
      setError(guestIssue);
      return;
    }
    if (cageRequired && (!cageNumber || !cageOptions?.includes(cageNumber))) {
      setError('Pick an available cage before booking this rental.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const calTz = selectedCalendar.timezone || timezone;
      const timeRangeLabel = `${formatClock(selectedSlot.startIso, calTz)} – ${formatClock(selectedSlot.endIso, calTz)}`;
      if (isWebBooking) {
        const booked = await bookOwnerCalendarSlot({
          locationId,
          slug: selectedCalendar.slug ?? '',
          startIso: selectedSlot.startIso,
          guest: {
            adultName: guest.adultName.trim(),
            athleteName: guest.athleteName.trim(),
            age: Number(guest.age),
            phone: toE164(guest.phone) ?? '',
            email: guest.email.trim(),
          },
        });
        setConfirmedBooking({
          bookingId: null,
          memberName: guest.athleteName.trim(),
          calendarId: selectedCalendar.id,
          calendarName: selectedCalendar.name,
          sessionTypeId: selectedCalendar.sessionTypeId,
          day: selectedDay,
          dayLabel: formatFullOrdinalDate(selectedDay),
          startIso: selectedSlot.startIso,
          endIso: selectedSlot.endIso,
          timeRangeLabel,
          coachId: null,
          coachName: booked.host,
          cageNumber: null,
          wasEdited: false,
          webCalendar: true,
        });
        setViewMode('confirmed');
        void owner.refreshLive();
        return;
      }
      if (!member) return;
      const effectiveCoachId =
        selectedCalendar.mode === 'Calendar only'
          ? null
          : (coachId ?? selectedSlot.coachId ?? null);
      const effectiveCage = cageRequired ? cageNumber : (selectedCalendar.cage ?? null);
      const resolvedCoach = effectiveCoachId
        ? coaches.find((c) => c.id === effectiveCoachId) ?? null
        : null;
      const coachName = resolvedCoach
        ? [resolvedCoach.first_name, resolvedCoach.last_name].filter(Boolean).join(' ')
        : null;

      let bookingId: string | null = editingBooking?.bookingId ?? null;
      if (editingBooking) {
        if (!owner.preview && bookingId) {
          await owner.updateBookingSlot({
            bookingId,
            memberName: member.name,
            sessionTypeId: selectedCalendar.sessionTypeId,
            startIso: selectedSlot.startIso,
            endIso: selectedSlot.endIso,
            coachId: effectiveCoachId,
            cageNumber: effectiveCage,
          });
        }
      } else if (owner.preview) {
        const matchingSession = (owner.today?.sessions ?? []).find(
          (row) => row.sessionTypeId === selectedCalendar.sessionTypeId && !row.cancelled,
        );
        if (matchingSession) {
          owner.bookMember(matchingSession.id, member.id);
        }
        bookingId = `preview-booking-${selectedCalendar.id}`;
      } else {
        bookingId = await owner.bookSlot({
          memberId: member.id,
          kidId: member.kidId,
          memberName: member.name,
          sessionTypeId: selectedCalendar.sessionTypeId,
          startIso: selectedSlot.startIso,
          endIso: selectedSlot.endIso,
          coachId: effectiveCoachId,
          cageNumber: effectiveCage,
        });
      }

      const summary: ConfirmedBookingSummary = {
        bookingId,
        memberName: member.name,
        calendarId: selectedCalendar.id,
        calendarName: selectedCalendar.name,
        sessionTypeId: selectedCalendar.sessionTypeId,
        day: selectedDay,
        dayLabel: formatFullOrdinalDate(selectedDay),
        startIso: selectedSlot.startIso,
        endIso: selectedSlot.endIso,
        timeRangeLabel,
        coachId: effectiveCoachId,
        coachName,
        cageNumber: effectiveCage,
        wasEdited: Boolean(editingBooking),
      };
      setConfirmedBooking(summary);
      setEditingBooking(null);
      setViewMode('confirmed');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const showingLoading = waitingForLocation || (loadingOptions && calendars.length === 0);
  const canConfirm = !busy && !isPastDue && !showingLoading && !loadingSlots && !!selectedCalendar &&
    !!selectedDay && !!selectedSlot && !guestIssue && (!!member || isWebBooking) && (!cageRequired || (!!cageNumber && !!cageOptions?.includes(cageNumber)));
  const isEditing = Boolean(editingBooking);
  // A new lead has no membership, and a member session cannot move into a web calendar.
  const listedCalendars = calendars.filter((cal) =>
    newLead ? cal.source === 'calendar' : !(isEditing && cal.source === 'calendar' && !owner.preview));

  return (
    <>
    <Sheet
      testID="book-member-sheet"
      visible={visible && viewMode === 'form'}
      title={isEditing ? 'Edit booking' : 'Book a session'}
      onClose={handleSheetClose}
      footer={
        <Pill
          testID="book-confirm"
          label={busy ? (isEditing ? 'Saving…' : 'Booking…') : (isEditing ? 'Save changes' : 'Confirm booking')}
          tone="ink"
          disabled={!canConfirm}
          onPress={() => { void confirm(); }}
        />
      }
    >
      <View style={styles.memberCard}>
        <Text style={styles.memberName}>{member ? member.name : newLead ? 'New lead' : 'Pick a member first'}</Text>
        {member?.parentName ? (
          <Text style={styles.memberSub}>
            {[member.parentName, member.phone || member.email].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </View>

      {isPastDue ? (
        <View testID="book-past-due-warning" style={styles.warningBox}>
          <Text style={styles.warningTitle}>Membership payment is past due</Text>
          <Text style={styles.warningBody}>
            Booking is blocked until the overdue membership payment is resolved.
          </Text>
        </View>
      ) : null}

      {showingLoading ? (
        <SkeletonCards testID="book-loading" count={3} lines={1} tone={{ bone: palette.hairline, surface: palette.card }} />
      ) : (
        <>
          {webCalendarsFailed || loadFailed ? (
            <View testID="book-calendar-warning" style={styles.warningBox}>
              <Text style={styles.warningTitle}>
                {loadFailed ? 'Booking options could not load' : 'Web calendars could not load'}
              </Text>
              <Text style={styles.warningBody}>
                {loadFailed
                  ? 'Check the connection and try again.'
                  : 'This list is incomplete. Only built-in services are shown.'}
              </Text>
              <Pressable
                testID="book-calendar-retry"
                accessibilityRole="button"
                onPress={() => setReloadKey((key) => key + 1)}
                style={styles.retry}
              >
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : null}
          <Text style={styles.label}>Calendar</Text>
          <Pressable
            testID="book-calendar-select"
            accessibilityRole="button"
            onPress={() => setOpenMenu((cur) => (cur === 'calendar' ? null : 'calendar'))}
            style={[styles.dropdown, openMenu === 'calendar' && styles.dropdownOpen]}
          >
            <View style={styles.dropdownLeft}>
              <Calendar color={palette.secondary} size={17} strokeWidth={2.2} />
              <Text
                style={[styles.dropdownValue, !selectedCalendar && styles.dropdownPlaceholder]}
                numberOfLines={1}
              >
                {selectedCalendar ? selectedCalendar.name : 'Select a calendar'}
              </Text>
            </View>
            <View style={styles.dropdownRight}>
              {selectedCalendar ? (
                <Text style={styles.dropdownHint}>{selectedCalendar.durationMinutes} min</Text>
              ) : null}
              {openMenu === 'calendar' ? (
                <ChevronUp color={palette.secondary} size={18} strokeWidth={2.2} />
              ) : (
                <ChevronDown color={palette.secondary} size={18} strokeWidth={2.2} />
              )}
            </View>
          </Pressable>

          {openMenu === 'calendar' ? (
            <View testID="book-calendar-menu" style={styles.menu}>
              {!owner.preview && !webCalendarsFailed && !loadFailed &&
              !calendars.some((cal) => cal.source === 'calendar') ? (
                <Text testID="book-no-web-calendars" style={styles.menuEmpty}>
                  No web calendars are set up for this location.
                </Text>
              ) : null}
              {listedCalendars.length === 0 ? (
                <Text style={styles.menuEmpty}>No active calendars are set up for this location.</Text>
              ) : (
                listedCalendars.map((cal) => {
                  const isSelected = cal.id === selectedCalendar?.id;
                  return (
                    <Pressable
                      key={`cal-${cal.id}`}
                      testID={`book-calendar-option-${cal.id}`}
                      accessibilityRole="button"
                      disabled={!!cal.unbookableReason}
                      onPress={() => handleSelectCalendar(cal)}
                      style={[
                        styles.menuRow,
                        isSelected && styles.menuRowSelected,
                        !!cal.unbookableReason && styles.dropdownDisabled,
                      ]}
                    >
                      <View style={styles.menuCopy}>
                        <Text style={styles.menuTitle}>{cal.name}</Text>
                        <Text style={styles.menuSub}>
                          {calendarSummary(cal)}
                        </Text>
                      </View>
                      {isSelected ? <Check color={palette.ink} size={18} strokeWidth={2.4} /> : null}
                    </Pressable>
                  );
                })
              )}
            </View>
          ) : null}

          {selectedCalendar ? (
            <>
              <Text testID="book-hours-source" style={styles.sourceNote}>
                {selectedCalendar.source === 'calendar'
                  ? 'Web calendar. Saved on that calendar, with no session credit used.'
                  : 'Built-in service. Times come from coach hours saved for this location.'}
              </Text>
              <Text style={styles.label}>Day</Text>
              <Pressable
                testID="book-day-select"
                accessibilityRole="button"
                onPress={() => setOpenMenu((cur) => (cur === 'day' ? null : 'day'))}
                style={[styles.dropdown, openMenu === 'day' && styles.dropdownOpen]}
              >
                <View style={styles.dropdownLeft}>
                  <Calendar color={palette.secondary} size={17} strokeWidth={2.2} />
                  <Text
                    style={[styles.dropdownValue, !selectedDay && styles.dropdownPlaceholder]}
                    numberOfLines={2}
                  >
                    {selectedDay ? formatFullOrdinalDate(selectedDay) : 'Select a day'}
                  </Text>
                </View>
                <View style={styles.dropdownRight}>
                  <Text style={styles.dropdownHint}>
                    {loadingDays
                      ? 'Checking…'
                      : loadedDays?.failed
                        ? 'Not checked'
                        : availableDays.length
                          ? `${availableDays.length} open`
                          : 'None open'}
                  </Text>
                  {openMenu === 'day' ? (
                    <ChevronUp color={palette.secondary} size={18} strokeWidth={2.2} />
                  ) : (
                    <ChevronDown color={palette.secondary} size={18} strokeWidth={2.2} />
                  )}
                </View>
              </Pressable>

              {openMenu === 'day' ? (
                <View testID="book-day-menu" style={styles.menu}>
                  {loadingDays ? (
                    <Text style={styles.menuEmpty}>Checking open days…</Text>
                  ) : loadedDays?.failed ? (
                    <Pressable accessibilityRole="button" testID="book-day-retry" onPress={() => setReloadKey((key) => key + 1)}>
                      <Text style={styles.menuEmpty}>Open days could not be checked. Tap to retry.</Text>
                    </Pressable>
                  ) : availableDays.length === 0 ? (
                    <Text testID="book-day-empty" style={styles.menuEmpty}>
                      {selectedCalendar.source === 'session_type'
                        ? 'No open days. No coach hours at this location have an open time.'
                        : 'No open days available for this calendar.'}
                    </Text>
                  ) : (
                    availableDays.map((item) => {
                      const isSelected = item.day === selectedDay;
                      return (
                        <Pressable
                          key={`day-${item.day}`}
                          testID={`book-day-option-${item.day}`}
                          accessibilityRole="button"
                          onPress={() => handleSelectDay(item.day)}
                          style={[styles.menuRow, isSelected && styles.menuRowSelected]}
                        >
                          <Text style={styles.menuTitle}>{item.label}</Text>
                          {isSelected ? <Check color={palette.ink} size={18} strokeWidth={2.4} /> : null}
                        </Pressable>
                      );
                    })
                  )}
                </View>
              ) : null}

              {loadedDays && !loadedDays.confirmed && !loadedDays.failed ? (
                <Text testID="book-days-unconfirmed" style={styles.sourceNote}>
                  The website could not confirm open times. These come from saved hours and bookings.
                </Text>
              ) : null}

              <Text style={styles.label}>Time</Text>
              <Pressable
                testID="book-time-select"
                accessibilityRole="button"
                disabled={!selectedDay}
                onPress={() => setOpenMenu((cur) => (cur === 'time' ? null : 'time'))}
                style={[
                  styles.dropdown,
                  openMenu === 'time' && styles.dropdownOpen,
                  !selectedDay && styles.dropdownDisabled,
                ]}
              >
                <View style={styles.dropdownLeft}>
                  <Clock color={palette.secondary} size={17} strokeWidth={2.2} />
                  <Text
                    style={[styles.dropdownValue, !selectedSlot && styles.dropdownPlaceholder]}
                    numberOfLines={1}
                  >
                    {!selectedDay
                      ? 'Choose a day first'
                      : selectedSlot
                        ? selectedSlot.label
                        : 'Select a time'}
                  </Text>
                </View>
                <View style={styles.dropdownRight}>
                  {selectedDay ? (
                    <Text style={styles.dropdownHint}>
                      {loadingSlots
                        ? 'Loading…'
                        : slots.length
                          ? `${slots.length} open`
                          : 'None open'}
                    </Text>
                  ) : null}
                  {openMenu === 'time' ? (
                    <ChevronUp color={palette.secondary} size={18} strokeWidth={2.2} />
                  ) : (
                    <ChevronDown color={palette.secondary} size={18} strokeWidth={2.2} />
                  )}
                </View>
              </Pressable>

              {openMenu === 'time' && selectedDay ? (
                <View testID="book-time-menu" style={styles.menu}>
                  {loadingSlots ? (
                    <Text style={styles.menuEmpty}>Loading open times…</Text>
                  ) : slots.length === 0 ? (
                    <Text testID="book-time-empty" style={styles.menuEmpty}>
                      No open times left for that day.
                    </Text>
                  ) : (
                    slots.map((slot) => {
                      const isSelected = slot.startIso === startIso;
                      return (
                        <Pressable
                          key={`time-${slot.startIso}`}
                          testID={`book-slot-${slot.startIso}`}
                          accessibilityRole="button"
                          onPress={() => handleSelectSlot(slot)}
                          style={[styles.menuRow, isSelected && styles.menuRowSelected]}
                        >
                          <Text style={styles.menuTitle}>{slot.label}</Text>
                          {isSelected ? <Check color={palette.ink} size={18} strokeWidth={2.4} /> : null}
                        </Pressable>
                      );
                    })
                  )}
                </View>
              ) : null}

              {selectedDay ? (
                <Text testID="book-timezone" style={styles.sourceNote}>
                  Times are in {timeZoneLabel(selectedCalendar.timezone || timezone)}.
                </Text>
              ) : null}

              {isWebBooking && selectedSlot ? (
                <>
                  {GUEST_FIELDS.map((field) => (
                    <View key={field.key}>
                      <Text style={styles.label}>{field.label}</Text>
                      <TextInput
                        testID={`book-guest-${field.key}`}
                        accessibilityLabel={field.label}
                        value={guest[field.key]}
                        onChangeText={(text) => {
                          setGuest((current) => ({ ...current, [field.key]: text }));
                          setError('');
                        }}
                        keyboardType={field.keyboard ?? 'default'}
                        autoCapitalize={field.keyboard ? 'none' : 'words'}
                        autoCorrect={false}
                        style={styles.input}
                      />
                    </View>
                  ))}
                  {guestIssue ? <Text testID="book-guest-issue" style={styles.sourceNote}>{guestIssue}</Text> : null}
                </>
              ) : null}

              {cageRequired && selectedSlot ? (
                <>
                  <Text style={styles.label}>Cage</Text>
                  <Pressable
                    testID="book-cage-select"
                    accessibilityRole="button"
                    disabled={!cageOptions?.length}
                    onPress={() => setOpenMenu((cur) => (cur === 'cage' ? null : 'cage'))}
                    style={[styles.dropdown, openMenu === 'cage' && styles.dropdownOpen]}
                  >
                    <View style={styles.dropdownLeft}>
                      <Text
                        style={[styles.dropdownValue, !cageNumber && styles.dropdownPlaceholder]}
                        numberOfLines={1}
                      >
                        {!cageOptions
                          ? 'Checking cages…'
                          : !cageOptions.length
                            ? 'No free cage at this time'
                            : cageNumber
                              ? cageLabel(cageNumber)
                              : 'Select a cage'}
                      </Text>
                    </View>
                    <View style={styles.dropdownRight}>
                      {cageOptions?.length ? (
                        <Text style={styles.dropdownHint}>{cageOptions.length} free</Text>
                      ) : null}
                      {openMenu === 'cage' ? (
                        <ChevronUp color={palette.secondary} size={18} strokeWidth={2.2} />
                      ) : (
                        <ChevronDown color={palette.secondary} size={18} strokeWidth={2.2} />
                      )}
                    </View>
                  </Pressable>
                  {openMenu === 'cage' && cageOptions?.length ? (
                    <View testID="book-cage-menu" style={styles.menu}>
                      {cageOptions.map((number) => (
                        <Pressable
                          key={`cage-${number}`}
                          testID={`book-cage-option-${number}`}
                          accessibilityRole="button"
                          onPress={() => {
                            setCageNumber(number);
                            setOpenMenu(null);
                          }}
                          style={[styles.menuRow, cageNumber === number && styles.menuRowSelected]}
                        >
                          <Text style={styles.menuTitle}>{cageLabel(number)}</Text>
                          {cageNumber === number ? <Check color={palette.ink} size={18} strokeWidth={2.4} /> : null}
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </>
              ) : null}

              {eligibleCoaches.length > 1 ? (
                <>
                  <Text style={styles.label}>Coach (optional)</Text>
                  <View style={styles.wrap}>
                    <Pressable
                      key="coach-any"
                      testID="book-coach-any"
                      onPress={() => {
                        setCoachId(null);
                        setStartIso(null);
                      }}
                      style={[styles.chip, coachId === null && styles.chipOn]}
                    >
                      <Text style={[styles.chipText, coachId === null && styles.chipTextOn]}>
                        Any available
                      </Text>
                    </Pressable>
                    {eligibleCoaches.map((coach) => (
                      <Pressable
                        key={`coach-${coach.id}`}
                        testID={`book-coach-${coach.id}`}
                        onPress={() => {
                          setCoachId(coach.id);
                          setStartIso(null);
                        }}
                        style={[styles.chip, coachId === coach.id && styles.chipOn]}
                      >
                        <Text style={[styles.chipText, coachId === coach.id && styles.chipTextOn]}>
                          {coach.first_name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
            </>
          ) : null}
        </>
      )}

      {error ? <Text testID="book-error" style={styles.error}>{error}</Text> : null}
    </Sheet>

    <SuccessConfirmationModal
      testID="booking-confirmation-modal"
      visible={visible && viewMode === 'confirmed' && !!confirmedBooking}
      title={confirmedBooking?.wasEdited ? 'Booking updated' : 'Booking confirmed'}
      subtitle={
        confirmedBooking?.wasEdited
          ? 'Your updated session details are saved on the schedule.'
          : confirmedBooking?.webCalendar
            ? 'Saved on that calendar. Reschedule or cancel it from the web calendar.'
            : 'This session is booked and added to the schedule.'
      }
      details={confirmedBooking ? buildBookingConfirmationDetails(confirmedBooking) : []}
      primaryLabel="Done"
      onPrimary={handleCloseAll}
      secondaryLabel={confirmedBooking?.bookingId ? 'Edit booking' : undefined}
      onSecondary={confirmedBooking?.bookingId ? handleEditBooking : undefined}
    />
    </>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    memberCard: {
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 16,
      backgroundColor: palette.canvas,
      marginBottom: 8,
    },
    memberName: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 15,
      color: palette.ink,
    },
    memberSub: {
      marginTop: 2,
      fontFamily: fontFamilies.interRegular,
      fontSize: 13,
      color: palette.muted,
    },
    label: {
      marginTop: 12,
      marginBottom: 6,
      fontFamily: fontFamilies.interSemiBold,
      color: palette.secondary,
      fontSize: 13,
    },
    input: {
      minHeight: ownerHit.row,
      borderRadius: 16,
      backgroundColor: palette.quiet,
      paddingHorizontal: 14,
      fontFamily: fontFamilies.interMedium,
      fontSize: 15,
      color: palette.ink,
    },
    sourceNote: {
      marginTop: 6,
      fontFamily: fontFamilies.interRegular,
      color: palette.muted,
      fontSize: 12,
    },
    retry: {
      minHeight: ownerHit.min,
      justifyContent: 'center',
      alignSelf: 'flex-start',
    },
    retryText: {
      fontFamily: fontFamilies.interSemiBold,
      color: palette.danger,
      fontSize: 14,
      textDecorationLine: 'underline',
    },
    warningBox: {
      marginTop: 4,
      marginBottom: 8,
      padding: 12,
      borderRadius: 14,
      backgroundColor: palette.dangerBg,
    },
    warningTitle: {
      fontFamily: fontFamilies.interSemiBold,
      color: palette.danger,
      fontSize: 14,
    },
    warningBody: {
      marginTop: 2,
      fontFamily: fontFamilies.interRegular,
      color: palette.danger,
      fontSize: 13,
    },
    dropdown: {
      minHeight: ownerHit.row,
      borderRadius: 16,
      backgroundColor: palette.quiet,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    dropdownOpen: {
      borderColor: palette.ink,
      backgroundColor: palette.card,
    },
    dropdownDisabled: {
      opacity: 0.55,
    },
    dropdownLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    dropdownRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    dropdownValue: {
      flex: 1,
      fontFamily: fontFamilies.interSemiBold,
      color: palette.ink,
      fontSize: 15,
    },
    dropdownPlaceholder: {
      color: palette.muted,
      fontFamily: fontFamilies.interMedium,
    },
    dropdownHint: {
      fontFamily: fontFamilies.interMedium,
      color: palette.secondary,
      fontSize: 12,
    },
    menu: {
      marginTop: 6,
      borderRadius: 16,
      backgroundColor: palette.canvas,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.hairline,
      overflow: 'hidden',
    },
    menuRow: {
      minHeight: ownerHit.row,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.hairline,
    },
    menuRowSelected: {
      backgroundColor: palette.quiet,
    },
    menuCopy: { flex: 1 },
    menuTitle: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 14,
      color: palette.ink,
    },
    menuSub: {
      marginTop: 2,
      fontFamily: fontFamilies.interRegular,
      fontSize: 12,
      color: palette.muted,
    },
    menuEmpty: {
      padding: 14,
      fontFamily: fontFamilies.interRegular,
      fontSize: 13,
      color: palette.muted,
    },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      minHeight: ownerHit.min,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: palette.quiet,
      justifyContent: 'center',
    },
    chipOn: { backgroundColor: palette.ink },
    chipText: { fontFamily: fontFamilies.interSemiBold, color: palette.ink, fontSize: 14 },
    chipTextOn: { color: palette.onInk },
    error: {
      marginTop: 10,
      color: palette.danger,
      fontFamily: fontFamilies.interMedium,
      fontSize: 13,
    },
  });
}
