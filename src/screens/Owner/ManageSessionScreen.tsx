import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { OwnerTodayStackParamList } from '@/navigation/types';
import { formatClock, formatWeekdayDate } from '@/owner/format';
import { activeRoster } from '@/owner/logic';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Avatar, BackHeader, Notice, OwnerPage, Pill, Sheet, useOwnerFrame } from './chrome';

export default function ManageSessionScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerTodayStackParamList, 'ManageSession'>>();
  const route = useRoute<RouteProp<OwnerTodayStackParamList, 'ManageSession'>>();
  const session = owner.session(route.params.sessionId);
  const [refund, setRefund] = useState(session?.refundCredits ?? true);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [assigning, setAssigning] = useState<string | null>(null);
  const timezone = owner.today?.timezone;
  const booked = session ? activeRoster(session.roster).length : 0;
  const sms = session
    ? refund
      ? `Sends an SMS to all ${booked} booked members and automatically returns session credits.`
      : `Cancels the session for ${booked} members. Credits stay on the visits they already used.`
    : '';

  const assign = async (coachId: string) => {
    if (!session || assigning) return;
    setAssigning(coachId);
    const nextId = await owner.assignCoach(session.id, coachId);
    setAssigning(null);
    // Keep showing this session under its new id.
    if (nextId) navigation.setParams({ sessionId: nextId });
  };

  return (
    <OwnerPage testID="manage-screen">
      <View style={frame.page}>
        <BackHeader backLabel="Today" title="Manage Session" onBack={() => navigation.goBack()} />
        <ScrollView contentContainerStyle={styles.scroll}>
          <Notice text={owner.notice} onDismiss={owner.clearNotice} />
          <Text style={styles.title}>{session?.title ?? 'Session'}</Text>
          <Text style={styles.sub}>
            {session ? `${formatWeekdayDate(session.startIso, timezone)} ${formatClock(session.startIso, timezone)} · ${session.place} · ${booked} booked` : 'Session not found.'}
          </Text>
          {session?.cancelled ? <Text testID="session-cancelled" style={styles.cancelled}>Session cancelled{session.refundCredits ? ' · credits returned' : ''}.</Text> : null}

          <View style={styles.head}>
            <Text style={styles.headTitle}>Coach availability · {session ? formatClock(session.startIso, timezone) : ''}</Text>
            {/* The only hours action writes a fixed 9–12, so it stays off for real data. */}
            {owner.preview ? (
              <Pressable testID="edit-hours" accessibilityRole="button" onPress={() => setHoursOpen(true)}>
                <Text style={styles.link}>Edit hours</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.card}>
            {session?.coaches.map((coach) => (
              <View key={coach.id} testID={`coach-${coach.id}`} style={styles.row}>
                <Avatar initials={coach.initials} gold={!coach.assigned} />
                <View style={styles.copy}>
                  <Text style={styles.name}>{coach.name}</Text>
                  <Text style={styles.meta}>{coach.detail}</Text>
                </View>
                {coach.assigned ? (
                  <Text testID={`assigned-${coach.id}`} style={styles.assigned}>Assigned</Text>
                ) : (
                  <Pill testID={`assign-${coach.id}`} label={assigning === coach.id ? 'Saving…' : 'Assign'} tone="success" disabled={!!assigning} onPress={() => { void assign(coach.id); }} />
                )}
              </View>
            ))}
          </View>

          <View style={styles.cancelCard}>
            <View style={styles.head}>
              <Text style={styles.cancelTitle}>Cancel session</Text>
              <Text style={styles.count}>{booked} members</Text>
            </View>
            <Text testID="cancel-preview" style={styles.preview}>{sms} Texts go only to members who already have a message thread.</Text>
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
            <Pill
              testID="cancel-session"
              label={refund ? 'Cancel Session & Auto-Refund Credits' : 'Cancel Session'}
              tone="danger"
              disabled={!session || session.cancelled}
              onPress={() => session && owner.cancelSession(session.id, refund)}
            />
          </View>
        </ScrollView>
      </View>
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
  hoursRow: { minHeight: ownerHit.row, justifyContent: 'center' },
});
}
