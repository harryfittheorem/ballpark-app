import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { OwnerTabParamList, OwnerTodayStackParamList } from '@/navigation/types';
import { countLabel, formatClock } from '@/owner/format';
import { needsOutcomeSessions, todayArrivals, visibleSchedule } from '@/owner/logic';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Notice, OwnerPage, Pill, Sheet, TopBar, useOwnerFrame, useScrollClearance } from './chrome';

export default function TodayScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerTodayStackParamList, 'TodayHome'>>();
  const tabs = navigation.getParent<BottomTabNavigationProp<OwnerTabParamList>>();
  const [locationsOpen, setLocationsOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(true);
  const [outcomesOpen, setOutcomesOpen] = useState(false);
  const [retryId, setRetryId] = useState<string | null>(null);
  const today = owner.today;
  const schedule = useMemo(() => visibleSchedule(today?.sessions ?? []), [today?.sessions]);
  const arrivals = useMemo(() => todayArrivals(today?.sessions ?? []), [today?.sessions]);
  const done = today?.checklist.filter((item) => item.done).length ?? 0;
  const total = today?.checklist.length ?? 0;
  const retry = today?.attention.find((item) => item.id === retryId) ?? null;
  const outcomes = needsOutcomeSessions(today?.sessions ?? []);
  const clearance = useScrollClearance();
  const waitingForLive = !owner.preview && !today;

  return (
    <OwnerPage testID="today-screen">
      <View testID="today-hydration" accessibilityLabel={owner.hydration} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={frame.page}>
          <TopBar
            locationName={today?.locationName ?? 'Location'}
            onLocation={() => setLocationsOpen(true)}
            onSearch={() => tabs?.navigate('People', { screen: 'PeopleHome' })}
          />
          <Notice text={owner.notice} onDismiss={owner.clearNotice} />
          <Text style={styles.greeting}>{today?.greeting ?? 'Good morning'}</Text>
          <Text style={styles.summary}>{waitingForLive ? 'Loading today’s floor…' : today?.summary}</Text>
          {waitingForLive ? (
            <View testID="today-loading" style={styles.checklistBody}>
              <Text style={styles.empty}>Loading today’s floor…</Text>
            </View>
          ) : (
          <>

          <Pressable testID="checklist-open" accessibilityRole="button" onPress={() => setChecklistOpen(true)} style={styles.checklist}>
            <Text style={styles.checklistIcon}>☑</Text>
            <View style={styles.rowCopy}>
              <Text style={styles.checklistTitle}>GM Checklist</Text>
              <Text style={styles.checklistMeta}>{done} of {total} done</Text>
            </View>
            <Text style={styles.checklistChevron}>▾</Text>
          </Pressable>
          {checklistOpen ? (
            <View testID="checklist-sheet" style={styles.checklistBody}>
              <Text style={styles.checklistHelp}>
                {today?.checklistShared
                  ? 'Everything the agent saved for today, including calls and reminders.'
                  : 'Ask the agent to remind you of today’s calls and tasks. Failed payments are not added here on their own.'}
              </Text>
              {(today?.checklist ?? []).map((item) => (
                <Pressable
                  key={item.id}
                  testID={`checklist-item-${item.id}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: item.done }}
                  aria-checked={item.done}
                  accessibilityLabel={item.done ? `${item.label}, done` : item.label}
                  style={styles.checkRow}
                  onPress={() => owner.toggleChecklist(item.id)}
                >
                  <View style={[styles.box, item.done && styles.boxOn]}>
                    <Text style={styles.boxMark}>{item.done ? '✓' : ''}</Text>
                  </View>
                  <Text style={styles.rowTitle}>{item.label}</Text>
                </Pressable>
              ))}
              {!total ? <Text style={styles.empty}>No reminders yet.</Text> : null}
            </View>
          ) : null}

          <View style={styles.franchiseRow}>
            <Pressable testID="franchise-drills" accessibilityRole="button" style={styles.franchiseBtn} onPress={() => navigation.navigate('FranchiseTools', { screen: 'CreateAssignment' })}>
              <Text style={styles.franchiseText}>Assign drill</Text>
            </Pressable>
            <Pressable testID="franchise-review" accessibilityRole="button" style={styles.franchiseBtn} onPress={() => navigation.navigate('FranchiseTools', { screen: 'ReviewQueue' })}>
              <Text style={styles.franchiseText}>Review drills</Text>
            </Pressable>
            <Pressable testID="franchise-scan" accessibilityRole="button" style={styles.franchiseBtn} onPress={() => navigation.navigate('FranchiseTools', { screen: 'ScanRedemption' })}>
              <Text style={styles.franchiseText}>Scan QR</Text>
            </Pressable>
          </View>

          <View style={styles.sectionRow}>
            <Text style={styles.section}>Who’s coming</Text>
            <Text style={styles.sectionMeta}>{countLabel(arrivals.length, 'person', 'people')}</Text>
          </View>

          {schedule.map((session) => {
            const people = arrivals.filter((row) => row.sessionId === session.id);
            return (
              <View key={session.id} testID={`session-${session.id}`} style={styles.session}>
                <Text style={styles.when}>{formatClock(session.startIso, today?.timezone)} · {session.title}</Text>
                <Text style={styles.rowSub}>{session.coachName}</Text>
                {people.map((person) => (
                  <View key={person.bookingId} testID={`arrival-${person.bookingId}`} style={styles.arrival}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{person.name}</Text>
                      <Text style={styles.rowSub}>{person.calendarName} · {person.status === 'here' ? 'Checked in' : person.status === 'no-show' ? 'No-show' : 'Expected'}</Text>
                    </View>
                    <View style={styles.arrivalActions}>
                      <Pill testID={`arrival-checkin-${person.bookingId}`} label="Check in" tone="ink" disabled={person.status === 'here'} onPress={() => owner.checkIn(person.bookingId)} />
                      <Pill testID={`arrival-noshow-${person.bookingId}`} label="No-show" tone="quiet" onPress={() => owner.markNoShow(person.bookingId)} />
                      <Pill testID={`arrival-cancel-${person.bookingId}`} label="Cancel" tone="danger" onPress={() => owner.cancelSpot(person.bookingId, true)} />
                    </View>
                  </View>
                ))}
                <View style={styles.sessionActions}>
                  <Pill testID={`session-attendance-${session.id}`} label="Full list" tone="quiet" onPress={() => navigation.navigate('Attendance', { sessionId: session.id })} />
                  <Pill testID={`session-manage-${session.id}`} label="Manage" tone="quiet" onPress={() => navigation.navigate('ManageSession', { sessionId: session.id })} />
                </View>
              </View>
            );
          })}
          <View testID="today-scroll-clearance" style={{ height: clearance }} />
          </>
          )}
        </View>
      </ScrollView>

      <Sheet testID="location-sheet" visible={locationsOpen} title="Location" onClose={() => setLocationsOpen(false)}>
        {owner.state.locations.map((location) => (
          <Pressable
            key={location.id}
            testID={`location-option-${location.id}`}
            accessibilityRole="button"
            style={styles.sheetRow}
            onPress={() => {
              owner.setLocation(location.id);
              setLocationsOpen(false);
            }}
          >
            <Text style={styles.rowTitle}>{location.name}</Text>
            {location.id === owner.state.locationId ? <Text style={styles.gold}>Current</Text> : null}
          </Pressable>
        ))}
      </Sheet>

      <Sheet testID="retry-sheet" visible={!!retry} title="Retry card" onClose={() => setRetryId(null)}>
        <Text style={styles.rowTitle}>{retry?.title}</Text>
        <Text style={styles.rowSub}>{retry?.subtitle}</Text>
        <View style={styles.sheetGap} />
        <Pill
          testID="retry-confirm"
          label="Retry charge"
          tone="ink"
          onPress={() => {
            if (retry) owner.retryPayment(retry.id, retry.membershipId);
            setRetryId(null);
          }}
        />
      </Sheet>

      <Sheet testID="noshow-sheet" visible={outcomesOpen} title="Mark no-shows" onClose={() => setOutcomesOpen(false)}>
        <Text style={styles.rowSub}>Ended sessions still have people who were not checked in.</Text>
        {outcomes.map((session) => (
          <Text key={session.id} style={styles.sheetRowText}>{session.title} · {session.roster.filter((person) => person.status === 'expected').length} open</Text>
        ))}
        <View style={styles.sheetGap} />
        <Pill
          testID="noshow-confirm"
          label="Mark no-shows"
          tone="ink"
          onPress={() => {
            owner.markOpenNoShows();
            setOutcomesOpen(false);
          }}
        />
      </Sheet>
    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingBottom: 24 },
  greeting: {
    paddingHorizontal: 20,
    fontFamily: fontFamilies.interBold,
    fontSize: 34,
    color: ownerBright.ink,
    letterSpacing: -0.6,
  },
  summary: {
    paddingHorizontal: 20,
    marginTop: 4,
    marginBottom: 18,
    fontFamily: fontFamilies.interRegular,
    fontSize: 15,
    color: ownerBright.secondary,
  },
  sectionRow: {
    paddingHorizontal: 20,
    marginTop: 18,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  section: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
  sectionMeta: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.gold },
  row: { minHeight: ownerHit.row, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ownerBright.hairline },
  mark: { width: 8, height: 8, borderRadius: 4 },
  markGold: { backgroundColor: ownerBright.gold },
  markDanger: { backgroundColor: ownerBright.danger },
  markNeutral: { backgroundColor: ownerBright.muted },
  rowCopy: { flex: 1 },
  rowTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
  rowSub: { marginTop: 2, fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.muted },
  empty: { paddingVertical: 16, fontFamily: fontFamilies.interRegular, color: ownerBright.muted },
  inset: { marginHorizontal: 16 },
  checklist: {
    marginTop: 12,
    marginHorizontal: 16,
    minHeight: 58,
    borderRadius: 22,
    backgroundColor: ownerBright.card,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
    shadowColor: ownerBright.ink,
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  checklistIcon: { color: ownerBright.gold, fontSize: 16 },
  checklistTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
  ticks: { flex: 1, flexDirection: 'row', gap: 4, justifyContent: 'flex-end' },
  tick: { width: 16, height: 5, borderRadius: 3 },
  tickOn: { backgroundColor: ownerBright.gold },
  tickOff: { backgroundColor: ownerBright.hairline },
  checklistMeta: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.secondary },
  checklistChevron: { color: ownerBright.muted, fontSize: 20 },
  checklistBody: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  checklistHelp: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.secondary, marginBottom: 8 },
  checkRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 },
  failedTag: { fontFamily: fontFamilies.interBold, fontSize: 12, color: ownerBright.danger, textTransform: 'uppercase', letterSpacing: 0.4 },
  doneText: { textDecorationLine: 'line-through', color: ownerBright.muted },
  franchiseRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginTop: 12 },
  franchiseBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: ownerBright.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  franchiseText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: ownerBright.ink, textAlign: 'center' },
  arrival: { paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ownerBright.hairline },
  arrivalActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  session: {
    marginHorizontal: 16,
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    padding: 16,
    marginBottom: 12,
    shadowColor: ownerBright.ink,
    shadowOpacity: 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  sessionLive: { backgroundColor: ownerBright.card },
  sessionTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: ownerBright.live,
    borderRadius: 999,
    paddingHorizontal: 10,
    minHeight: 28,
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: ownerBright.success },
  liveText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.success, fontSize: 13 },
  hereCount: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary, fontSize: 14 },
  when: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary, fontSize: 14 },
  sessionTitle: { marginTop: 10, fontFamily: fontFamilies.interBold, fontSize: 22, color: ownerBright.ink },
  sessionMeta: { marginTop: 2, fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, fontSize: 14 },
  barTrack: { marginTop: 14, height: 6, borderRadius: 3, backgroundColor: ownerBright.hairline, overflow: 'hidden' },
  barFill: { height: 6, backgroundColor: ownerBright.ink, borderRadius: 3 },
  sessionActions: { marginTop: 14, flexDirection: 'row', gap: 10 },
  sheetRow: { minHeight: ownerHit.row, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetRowText: { minHeight: 36, fontFamily: fontFamilies.interMedium, color: ownerBright.ink, fontSize: 15 },
  gold: { color: ownerBright.gold, fontFamily: fontFamilies.interSemiBold },
  box: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: ownerBright.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  boxOn: { backgroundColor: ownerBright.ink, borderColor: ownerBright.ink },
  boxFailed: { borderColor: ownerBright.danger, backgroundColor: '#fff' },
  boxFailedOn: { backgroundColor: ownerBright.danger, borderColor: ownerBright.danger },
  boxMark: { color: ownerBright.onInk, fontSize: 13 },
  sheetGap: { height: 16 },
});
}
