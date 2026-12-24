import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { OwnerTodayStackParamList } from '@/navigation/types';
import { formatClock, formatWeekdayDate } from '@/owner/format';
import { activeRoster } from '@/owner/logic';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { useAttendanceActions, useTodayRefresh } from './attendanceActions';
import { Avatar, BackHeader, Notice, OwnerPage, Pill, Sheet, useOwnerFrame } from './chrome';

export default function ManageSessionScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerTodayStackParamList, 'ManageSession'>>();
  const route = useRoute<RouteProp<OwnerTodayStackParamList, 'ManageSession'>>();
  const found = owner.session(route.params.sessionId);
  const [refund, setRefund] = useState(found?.refundCredits ?? true);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [assigning, setAssigning] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cancelledHere, setCancelledHere] = useState(false);
  const attendance = useAttendanceActions();
  const pull = useTodayRefresh(attendance.refreshFailed);
  const busy = !!assigning || cancelling;
  // Keeps the screen steady while a save reloads the day, and titled once the session is gone.
  const last = useRef(found);
  if (found) last.current = found;
  const session = found ?? (busy ? last.current : null);
  const shown = session ?? last.current;
  const timezone = owner.today?.timezone;
  const active = session ? activeRoster(session.roster) : [];
  const booked = active.length;
  const expected = active.filter((person) => person.status === 'expected').length;
  const closed = booked - expected;
  const cancellable = !!session && (owner.preview || expected > 0);
  const sms = !owner.preview
    ? `Cancels ${expected} ${expected === 1 ? 'booking' : 'bookings'}. A session credit is returned only when cancelled 24 hours or more before the start.`
    : refund
      ? `Sends an SMS to all ${booked} booked members and automatically returns session credits.`
      : `Cancels the session for ${booked} members. Credits stay on the visits they already used.`;

  const assign = async (coachId: string) => {
    if (!session || busy) return;
    setAssigning(coachId);
    attendance.clear();
    const { nextId, result } = await owner.assignCoach(session.id, coachId);
    // Keep showing this session under its new id.
    if (nextId) navigation.setParams({ sessionId: nextId });
    setAssigning(null);
    attendance.show(result);
  };

  const cancel = async () => {
    setConfirmOpen(false);
    if (!session || busy) return;
    setCancelling(true);
    attendance.clear();
    const result = await owner.cancelSession(session.id, refund);
    setCancelledHere(result.ok);
    setCancelling(false);
    attendance.show(result);
  };

  return (
    <OwnerPage testID="manage-screen">
      <View style={frame.page}>
        <BackHeader backLabel="Today" title="Manage Session" onBack={() => navigation.goBack()} />
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={ownerBright.gold} />}
        >
          <Notice text={owner.notice} onDismiss={owner.clearNotice} />
          <Text style={styles.title}>{shown?.title ?? 'Session'}</Text>
          {shown ? (
            <Text style={styles.sub}>
              {formatWeekdayDate(shown.startIso, timezone)} {formatClock(shown.startIso, timezone)} · {shown.place}{session ? ` · ${booked} booked` : ''}
            </Text>
          ) : null}
          {session?.cancelled ? <Text testID="session-cancelled" style={styles.cancelled}>Session cancelled{session.refundCredits ? ' · credits returned' : ''}.</Text> : null}
          {busy ? (
            <View testID="manage-saving" style={styles.saving}>
              <ActivityIndicator color={ownerBright.gold} />
              <Text style={styles.meta}>{cancelling ? 'Cancelling the session…' : 'Assigning the coach…'}</Text>
            </View>
          ) : null}

          {!session ? (
            <View testID="session-gone" style={styles.gone}>
              <Text style={styles.name}>{cancelledHere ? 'Session cancelled.' : 'This session has no active bookings.'}</Text>
              {cancelledHere ? null : <Text style={styles.meta}>It may have been cancelled or changed on the web or another phone.</Text>}
              <Pill testID="session-back" label="Back to Today" tone="ink" onPress={() => navigation.goBack()} />
            </View>
          ) : !booked && !session.cancelled ? (
            <Text testID="session-empty" style={styles.meta}>No one is booked, so there is nothing to assign or cancel.</Text>
          ) : (
            <>
              <View style={styles.head}>
                <Text style={styles.headTitle}>Coach availability · {formatClock(session.startIso, timezone)}</Text>
                {/* The only hours action writes a fixed 9–12, so it stays off for real data. */}
                {owner.preview ? (
                  <Pressable testID="edit-hours" accessibilityRole="button" onPress={() => setHoursOpen(true)}>
                    <Text style={styles.link}>Edit hours</Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.card}>
                {session.coaches.map((coach) => (
                  <View key={coach.id} testID={`coach-${coach.id}`} style={styles.row}>
                    <Avatar initials={coach.initials} gold={!coach.assigned} />
                    <View style={styles.copy}>
                      <Text style={styles.name}>{coach.name}</Text>
                      <Text style={styles.meta}>{coach.detail}</Text>
                    </View>
                    {coach.assigned ? (
                      <Text testID={`assigned-${coach.id}`} style={styles.assigned}>Assigned</Text>
                    ) : (
                      <Pill testID={`assign-${coach.id}`} label={assigning === coach.id ? 'Saving…' : 'Assign'} tone="success" loading={assigning === coach.id} disabled={busy} onPress={() => { void assign(coach.id); }} />
                    )}
                  </View>
                ))}
              </View>

              <View style={styles.cancelCard}>
                <View style={styles.head}>
                  <Text style={styles.cancelTitle}>Cancel session</Text>
                  <Text style={styles.count}>{booked} booked</Text>
                </View>
                {cancellable ? (
                  <Text testID="cancel-preview" style={styles.preview}>{sms} Texts go only to members who already have a message thread.</Text>
                ) : null}
                {!owner.preview && closed > 0 ? (
                  <Text testID="cancel-closed" style={styles.preview}>Already checked in or marked no-show: {closed}. Those stay as recorded.</Text>
                ) : null}
                {/* The database decides credits by the cancellation policy, so real data has no switch. */}
                {owner.preview ? (
                  <Pressable
                    testID="refund-toggle"
                    accessibilityRole="switch"
                    accessibilityState={{ checked: refund }}
                    onPress={() => setRefund((value) => !value)}
                    style={styles.toggleRow}
                  >
                    <Text style={styles.name}>Automatic credit refund</Text>
                    <View style={[styles.switch, refund && styles.switchOn]}>
                      <View style={[styles.knob, refund && styles.knobOn]} />
                    </View>
                  </Pressable>
                ) : null}
                {cancellable ? (
                  <Pill
                    testID="cancel-session"
                    label={cancelling ? 'Cancelling…' : owner.preview && refund ? 'Cancel Session & Auto-Refund Credits' : 'Cancel Session'}
                    tone="danger"
                    loading={cancelling}
                    disabled={session.cancelled || busy}
                    onPress={() => setConfirmOpen(true)}
                  />
                ) : null}
              </View>
            </>
          )}
        </ScrollView>
      </View>
      {attendance.overlays}
      <Sheet testID="cancel-session-sheet" visible={confirmOpen} title="Cancel this session?" onClose={() => setConfirmOpen(false)}>
        <Text style={styles.preview}>{sms}</Text>
        <View style={styles.confirm}>
          <Pill testID="cancel-session-confirm" label="Cancel session" tone="danger" onPress={() => { void cancel(); }} />
          <Pill testID="cancel-session-keep" label="Keep session" tone="quiet" onPress={() => setConfirmOpen(false)} />
        </View>
      </Sheet>
      <Sheet testID="hours-sheet" visible={hoursOpen} title="Coach hours" onClose={() => setHoursOpen(false)}>
        <Text style={styles.meta}>Save today’s weekday hours for the assigned coach. Other days stay as they are on the front desk.</Text>
        {session?.coaches.filter((coach) => coach.assigned).map((coach) => (
          <View key={coach.id} style={styles.hoursRow}>
            <Text style={styles.name}>{coach.name}</Text>
            <Text style={styles.meta}>{coach.detail}</Text>
            <Pill testID={`save-hours-${coach.id}`} label="Save 9–12" tone="ink" onPress={() => owner.saveCoachHours(coach.id, '09:00', '12:00')} />
          </View>
        ))}
      </Sheet>
    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingBottom: 40 },
  title: { fontFamily: fontFamilies.interBold, fontSize: 30, color: ownerBright.ink },
  sub: { marginTop: 4, marginBottom: 16, fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, fontSize: 15 },
  cancelled: { marginBottom: 12, fontFamily: fontFamilies.interSemiBold, color: ownerBright.danger },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  headTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
  link: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.gold, fontSize: 15 },
  card: {
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    paddingHorizontal: 12,
    marginBottom: 18,
    shadowColor: ownerBright.ink,
    shadowOpacity: 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  row: { minHeight: 74, flexDirection: 'row', alignItems: 'center', gap: 10 },
  copy: { flex: 1 },
  name: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
  meta: { marginTop: 2, fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.muted, lineHeight: 18 },
  assigned: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: ownerBright.quiet,
    color: ownerBright.secondary,
    fontFamily: fontFamilies.interSemiBold,
    textAlignVertical: 'center',
    overflow: 'hidden',
    lineHeight: 36,
  },
  cancelCard: {
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    padding: 16,
    shadowColor: ownerBright.ink,
    shadowOpacity: 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
    gap: 12,
  },
  cancelTitle: { fontFamily: fontFamilies.interBold, fontSize: 20, color: ownerBright.ink },
  count: { color: ownerBright.danger, backgroundColor: ownerBright.dangerBg, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, fontFamily: fontFamilies.interSemiBold },
  preview: { fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, fontSize: 15, lineHeight: 21 },
  toggleRow: { minHeight: ownerHit.row, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  switch: { width: 48, height: 28, borderRadius: 14, backgroundColor: ownerBright.hairline, justifyContent: 'center', paddingHorizontal: 3 },
  switchOn: { backgroundColor: ownerBright.ink },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: ownerBright.card },
  knobOn: { alignSelf: 'flex-end' },
  saving: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  gone: { gap: 12 },
  confirm: { gap: 8, marginTop: 12 },
  hoursRow: { minHeight: ownerHit.row, justifyContent: 'center' },
});
}
