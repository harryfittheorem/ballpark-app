import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import type { AttendanceResult } from '@/owner/attendanceMessages';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Pill, Sheet, useScrollClearance } from './chrome';

interface Target {
  bookingId: string;
  name: string;
  locationId: string;
}

type Instructors = { state: 'loading' | 'failed' } | { state: 'ready'; rows: { id: string; name: string }[] };

/** Reloads today’s board when the screen or the app comes back, and on pull to refresh. */
export function useTodayRefresh(onFailed: () => void) {
  const { refreshToday } = useOwner();
  const [refreshing, setRefreshing] = useState(false);
  useFocusEffect(useCallback(() => {
    void refreshToday();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refreshToday();
    });
    return () => subscription.remove();
  }, [refreshToday]));
  const onRefresh = () => {
    setRefreshing(true);
    void refreshToday()
      .then((ok) => { if (!ok) onFailed(); })
      .finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
}

/**
 * Check in, No-show, Cancel and Undo with the questions they need. Render
 * `overlays` outside the scroll view so results are visible wherever staff are.
 */
export function useAttendanceActions() {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const clearance = useScrollClearance();
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [asking, setAsking] = useState<(Target & { reason: string }) | null>(null);
  const [instructors, setInstructors] = useState<Instructors>({ state: 'loading' });
  const [cancelling, setCancelling] = useState<{ bookingId: string; name: string; lead: boolean } | null>(null);
  const request = useRef(0);
  // Re-renders so time-based buttons (Undo, lead start) stay current.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!feedback?.ok) return undefined;
    const timer = setTimeout(() => setFeedback(null), 6000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const show = (result: AttendanceResult) => {
    if (result.ok) setFeedback({ text: result.message, ok: true });
    else if (result.message) setFeedback({ text: result.message, ok: false });
  };

  const loadInstructors = (locationId: string) => {
    const id = ++request.current;
    setInstructors({ state: 'loading' });
    void owner.loadInstructors(locationId)
      .then((rows) => { if (id === request.current) setInstructors({ state: 'ready', rows }); })
      .catch(() => { if (id === request.current) setInstructors({ state: 'failed' }); });
  };

  const checkIn = (target: Target, instructorId?: string) => {
    setFeedback(null);
    void owner.checkIn(target.bookingId, instructorId).then((result) => {
      if (!result.ok && result.needsInstructor) {
        setAsking({ ...target, reason: result.message ?? '' });
        loadInstructors(target.locationId);
        return;
      }
      show(result);
    });
  };

  const overlays = (
    <>
      <Sheet testID="instructor-sheet" visible={!!asking} title="Who taught this lesson?" onClose={() => setAsking(null)}>
        <Text style={styles.help}>{asking ? `${asking.name} is not checked in yet. ${asking.reason}` : ''}</Text>
        {instructors.state === 'loading' ? <Text style={styles.help}>Loading instructors…</Text> : null}
        {instructors.state === 'failed' && asking ? (
          <>
            <Text style={styles.help}>Instructors could not be loaded.</Text>
            <Pill testID="instructor-retry" label="Try again" tone="quiet" onPress={() => loadInstructors(asking.locationId)} />
          </>
        ) : null}
        {instructors.state === 'ready' ? instructors.rows.map((coach) => (
          <Pressable
            key={coach.id}
            testID={`instructor-${coach.id}`}
            accessibilityRole="button"
            style={styles.option}
            onPress={() => {
              if (!asking) return;
              setAsking(null);
              checkIn(asking, coach.id);
            }}
          >
            <Text style={styles.optionText}>{coach.name}</Text>
          </Pressable>
        )) : null}
        {instructors.state === 'ready' && !instructors.rows.length ? (
          <Text style={styles.help}>No instructors are set up at this location.</Text>
        ) : null}
      </Sheet>

      <Sheet testID="cancel-confirm-sheet" visible={!!cancelling} title="Cancel this booking?" onClose={() => setCancelling(null)}>
        <Text style={styles.help}>
          {cancelling?.lead
            ? `${cancelling.name}’s appointment will be cancelled.`
            : `${cancelling?.name ?? ''}’s booking will be cancelled. A session credit is returned only if the cancellation policy allows it.`}
        </Text>
        <View style={styles.confirm}>
          <Pill
            testID="cancel-confirm"
            label="Cancel booking"
            tone="danger"
            onPress={() => {
              if (!cancelling) return;
              const { bookingId } = cancelling;
              setCancelling(null);
              setFeedback(null);
              void owner.cancelSpot(bookingId, true).then(show);
            }}
          />
          <Pill testID="cancel-keep" label="Keep booking" tone="quiet" onPress={() => setCancelling(null)} />
        </View>
      </Sheet>

      {feedback ? (
        <Pressable
          testID="attendance-feedback"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          onPress={() => setFeedback(null)}
          style={[styles.feedback, { bottom: clearance }, !feedback.ok && styles.feedbackFailed]}
        >
          <Text style={styles.feedbackText}>{feedback.text}</Text>
          <Text style={styles.dismiss}>Dismiss</Text>
        </Pressable>
      ) : null}
    </>
  );

  return {
    overlays,
    show,
    clear: () => setFeedback(null),
    checkIn,
    noShow: (bookingId: string) => {
      setFeedback(null);
      void owner.markNoShow(bookingId).then(show);
    },
    askCancel: (bookingId: string, name: string, lead: boolean) => setCancelling({ bookingId, name, lead }),
    undo: (bookingId: string) => {
      setFeedback(null);
      void owner.undoCheckIn(bookingId).then(show);
    },
    refreshFailed: () => setFeedback({ text: 'Couldn’t refresh. This is the last saved list.', ok: false }),
  };
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    help: { fontFamily: fontFamilies.interRegular, fontSize: 14, lineHeight: 20, color: palette.secondary, marginBottom: 10 },
    option: { minHeight: ownerHit.row, justifyContent: 'center' },
    optionText: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: palette.ink },
    confirm: { gap: 8 },
    feedback: {
      position: 'absolute',
      left: 16,
      right: 16,
      maxWidth: 728,
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: palette.champagne,
      borderRadius: 16,
      padding: 14,
      elevation: 6,
      shadowColor: palette.ink,
      shadowOpacity: 0.18,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
    },
    feedbackFailed: { backgroundColor: palette.dangerBg },
    feedbackText: { flex: 1, fontFamily: fontFamilies.interMedium, fontSize: 14, lineHeight: 19, color: palette.ink },
    dismiss: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.ink },
  });
}
