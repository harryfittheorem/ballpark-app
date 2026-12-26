import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { getTenantConfig } from '@/api/tenantConfig';
import type { AttendanceResult } from '@/owner/attendanceMessages';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Pill, Sheet } from './chrome';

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
 * `overlays` outside the scroll view, as the screen’s last block, so results and
 * the workspace notice sit just above the ask bar wherever staff are scrolled.
 * `noticeAction` is shown with the workspace notice.
 */
export function useAttendanceActions(noticeAction?: ReactNode) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [asking, setAsking] = useState<(Target & { reason: string }) | null>(null);
  const [instructors, setInstructors] = useState<Instructors>({ state: 'loading' });
  const [cancelling, setCancelling] = useState<{ bookingId: string; name: string; lead: boolean } | null>(null);
  const request = useRef(0);
  // The business sets its own member cut-off; the database applies it.
  const [cutoffHours, setCutoffHours] = useState<number | null>(null);
  const askingToCancel = !!cancelling && !cancelling.lead;
  useEffect(() => {
    if (!askingToCancel || owner.preview) return undefined;
    let active = true;
    void getTenantConfig()
      .then((config) => { if (active) setCutoffHours(config?.booking_cancel_window_hours ?? 24); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [askingToCancel, owner.preview]);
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

  const cancelSpot = (byGym: boolean) => {
    if (!cancelling) return;
    const { bookingId } = cancelling;
    setCancelling(null);
    setFeedback(null);
    void owner.cancelSpot(bookingId, true, byGym).then(show);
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
            : `Who is cancelling ${cancelling?.name ?? ''}’s booking? If the gym is, the session credit is returned. If the member asked, it is returned only ${cutoffHours === null ? 'before the cancellation cut-off' : `${cutoffHours} hours or more before the start`}.`}
        </Text>
        <View style={styles.confirm}>
          {cancelling?.lead ? (
            <Pill testID="cancel-confirm" label="Cancel booking" tone="danger" onPress={() => cancelSpot(false)} />
          ) : (
            <>
              <Pill testID="cancel-by-gym" label="Gym cancelled" tone="danger" onPress={() => cancelSpot(true)} />
              <Pill testID="cancel-confirm" label="Member asked" tone="danger" onPress={() => cancelSpot(false)} />
            </>
          )}
          <Pill testID="cancel-keep" label="Keep booking" tone="quiet" onPress={() => setCancelling(null)} />
        </View>
      </Sheet>

      {owner.notice || feedback ? (
        <View testID="owner-messages" pointerEvents="box-none" style={styles.dock}>
          {owner.notice ? (
            <View style={styles.message}>
              <Pressable
                testID="owner-notice"
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                onPress={owner.clearNotice}
                style={styles.messageRow}
              >
                <Text style={styles.feedbackText}>{owner.notice}</Text>
                <Text style={styles.dismiss}>Dismiss</Text>
              </Pressable>
              {noticeAction}
            </View>
          ) : null}
          {feedback ? (
            <View style={[styles.message, !feedback.ok && styles.messageFailed]}>
              <Pressable
                testID="attendance-feedback"
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                onPress={() => setFeedback(null)}
                style={styles.messageRow}
              >
                <Text style={styles.feedbackText}>{feedback.text}</Text>
                <Text style={styles.dismiss}>Dismiss</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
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
    undoNoShow: (bookingId: string) => {
      setFeedback(null);
      void owner.undoNoShow(bookingId).then(show);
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
    // Screens end at the top of the ask bar, so a small offset sits just above it.
    dock: { position: 'absolute', left: 0, right: 0, bottom: 8, paddingHorizontal: 16, alignItems: 'center', gap: 8 },
    message: {
      width: '100%',
      maxWidth: 728,
      backgroundColor: palette.champagne,
      borderRadius: 16,
      paddingHorizontal: 14,
      elevation: 6,
      shadowColor: palette.ink,
      shadowOpacity: 0.18,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
    },
    messageFailed: { backgroundColor: palette.dangerBg },
    messageRow: { minHeight: ownerHit.min, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    feedbackText: { flex: 1, fontFamily: fontFamilies.interMedium, fontSize: 14, lineHeight: 19, color: palette.ink },
    dismiss: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.ink },
  });
}
