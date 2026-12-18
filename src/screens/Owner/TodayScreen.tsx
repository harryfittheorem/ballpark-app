import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { OwnerTabParamList, OwnerTodayStackParamList } from '@/navigation/types';
import { formatClock } from '@/owner/format';
import { needsOutcomeSessions, visibleSchedule } from '@/owner/logic';
import { useOwner } from '@/owner/workspace';
import { ownerBright, ownerHit } from '@/theme/ownerBright';
import { fontFamilies } from '@/theme';

import { Card, Notice, OwnerPage, Pill, Sheet, TopBar, useOwnerFrame, useScrollClearance } from './chrome';

export default function TodayScreen() {
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerTodayStackParamList, 'TodayHome'>>();
  const tabs = navigation.getParent<BottomTabNavigationProp<OwnerTabParamList>>();
  const [locationsOpen, setLocationsOpen] = useState(false);
  const [coachesOpen, setCoachesOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [outcomesOpen, setOutcomesOpen] = useState(false);
  const [retryId, setRetryId] = useState<string | null>(null);
  const today = owner.today;
  const schedule = useMemo(() => {
    const rows = visibleSchedule(today?.sessions ?? []);
    if (!owner.state.coachFilterId) return rows;
    return rows.filter((session) => session.coachId === owner.state.coachFilterId);
  }, [owner.state.coachFilterId, today?.sessions]);
  const coaches = useMemo(() => {
    const map = new Map<string, string>();
    for (const session of today?.sessions ?? []) {
      if (session.coachId) map.set(session.coachId, session.coachName);
    }
    return Array.from(map.entries());
  }, [today?.sessions]);
  const done = today?.checklist.filter((item) => item.done).length ?? 0;
  const total = today?.checklist.length ?? 0;
  const retry = today?.attention.find((item) => item.id === retryId) ?? null;
  const outcomes = needsOutcomeSessions(today?.sessions ?? []);
  const clearance = useScrollClearance();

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
          <Text style={styles.summary}>{owner.loading && !today ? 'Loading today’s floor…' : today?.summary}</Text>

          <View style={styles.sectionRow}>
            <Text style={styles.section}>Needs attention</Text>
            <Text style={styles.sectionMeta}>{today?.attention.length ?? 0} items</Text>
          </View>
          <View style={styles.inset}>
          <Card testID="attention-card">
            {(today?.attention ?? []).map((item, index) => (
              <View key={item.id} style={[styles.row, index > 0 && styles.rowLine]}>
                <View style={[styles.mark, item.tone === 'danger' ? styles.markDanger : item.tone === 'neutral' ? styles.markNeutral : styles.markGold]} />
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>{item.title}</Text>
                  <Text style={styles.rowSub}>{item.subtitle}</Text>
                </View>
                <Pill
                  testID={`attention-${item.action}`}
                  label={item.actionLabel}
                  tone={item.action === 'reply' ? 'ink' : item.action === 'retry' ? 'danger' : 'quiet'}
                  onPress={() => {
                    if (item.action === 'reply' && item.threadId) {
                      tabs?.navigate('Messages', { threadId: item.threadId });
                    } else if (item.action === 'retry') {
                      setRetryId(item.id);
                    } else if (item.action === 'promote' && item.sessionId) {
                      navigation.navigate('Attendance', { sessionId: item.sessionId });
                    } else if (item.action === 'mark-noshows') {
                      setOutcomesOpen(true);
                    }
                  }}
                />
              </View>
            ))}
            {!today?.attention.length ? <Text style={styles.empty}>Nothing needs you right now.</Text> : null}
          </Card>
          </View>

          <Pressable testID="checklist-open" accessibilityRole="button" onPress={() => setChecklistOpen(true)} style={styles.checklist}>
            <Text style={styles.checklistIcon}>☑</Text>
            <Text style={styles.checklistTitle}>GM Checklist</Text>
            <View style={styles.ticks}>
              {today?.checklist.map((item) => (
                <View key={item.id} style={[styles.tick, item.done ? styles.tickOn : styles.tickOff]} />
              ))}
            </View>
            <Text style={styles.checklistMeta}>{done} of {total} done</Text>
            <Text style={styles.checklistChevron}>›</Text>
          </Pressable>

          <View style={styles.sectionRow}>
            <Text style={styles.section}>Today’s schedule</Text>
            <Pressable testID="coach-filter" accessibilityRole="button" onPress={() => setCoachesOpen(true)}>
              <Text style={styles.sectionMeta}>
                {coaches.find(([id]) => id === owner.state.coachFilterId)?.[1] ?? 'All coaches'} ▾
              </Text>
            </Pressable>
          </View>

          {schedule.map((session) => {
            const here = session.roster.filter((person) => person.status === 'here').length;
            const booked = session.roster.filter((person) => person.status !== 'cancelled').length;
            const cap = session.capacity || booked;
            const live = session.phase === 'live';
            return (
              <View key={session.id} testID={`session-${session.id}`} style={[styles.session, live && styles.sessionLive]}>
                <View style={styles.sessionTop}>
                  {live ? (
                    <View style={styles.livePill}>
                      <View style={styles.dot} />
                      <Text style={styles.liveText}>Happening now · {formatClock(session.startIso, today?.timezone)}</Text>
                    </View>
                  ) : (
                    <Text style={styles.when}>
                      {formatClock(session.startIso, today?.timezone)} · {session.kind === 'private' ? 'Private' : 'Class'}
                    </Text>
                  )}
                  <Text style={styles.hereCount}>{live ? `${here} / ${cap} here` : session.waitlist.length ? `${session.waitlist.length} waitlist` : session.paidLabel ?? `${booked}/${cap}`}</Text>
                </View>
                <Text style={styles.sessionTitle}>{session.title}</Text>
                <Text style={styles.sessionMeta}>{session.coachName} · {session.place}{session.paidLabel && !live ? ` · ${session.paidLabel}` : ''}</Text>
                {live ? (
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${cap ? Math.min(100, (here / cap) * 100) : 0}%` }]} />
                  </View>
                ) : null}
                <View style={styles.sessionActions}>
                  {live ? (
                    <>
                      <Pill testID={`session-attendance-${session.id}`} label="Attendance" tone="ink" onPress={() => navigation.navigate('Attendance', { sessionId: session.id })} />
                      <Pill testID={`session-manage-${session.id}`} label="Manage" tone="quiet" onPress={() => navigation.navigate('ManageSession', { sessionId: session.id })} />
                    </>
                  ) : (
                    <>
                      <Pill testID={`session-checkin-${session.id}`} label="Check in" tone="quiet" onPress={() => navigation.navigate('Attendance', { sessionId: session.id })} />
                      {session.waitlist.length ? (
                        <Pill testID={`session-waitlist-${session.id}`} label={`${session.waitlist.length} waitlist`} tone="gold" onPress={() => navigation.navigate('Attendance', { sessionId: session.id })} />
                      ) : null}
                    </>
                  )}
                </View>
              </View>
            );
          })}
          <View testID="today-scroll-clearance" style={{ height: clearance }} />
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

      <Sheet testID="coach-sheet" visible={coachesOpen} title="Coaches" onClose={() => setCoachesOpen(false)}>
        <Pressable testID="coach-option-all" style={styles.sheetRow} onPress={() => { owner.setCoachFilter(null); setCoachesOpen(false); }}>
          <Text style={styles.rowTitle}>All coaches</Text>
        </Pressable>
        {coaches.map(([id, name]) => (
          <Pressable key={id} testID={`coach-option-${id}`} style={styles.sheetRow} onPress={() => { owner.setCoachFilter(id); setCoachesOpen(false); }}>
            <Text style={styles.rowTitle}>{name}</Text>
          </Pressable>
        ))}
      </Sheet>

      <Sheet testID="checklist-sheet" visible={checklistOpen} title="GM Checklist" onClose={() => setChecklistOpen(false)}>
        <Text style={styles.rowSub}>{done} of {total} done{today?.checklistShared ? '' : ' · saved on this phone if the shared list is offline'}</Text>
        {today?.checklist.map((item) => (
          <Pressable
            key={item.id}
            testID={`checklist-item-${item.id}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: item.done }}
            style={styles.sheetRow}
            onPress={() => owner.toggleChecklist(item.id)}
          >
            <View style={[styles.box, item.done && styles.boxOn]}>{item.done ? <Text style={styles.boxMark}>✓</Text> : null}</View>
            <Text style={styles.rowTitle}>{item.label}</Text>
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

const styles = StyleSheet.create({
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
  boxMark: { color: ownerBright.onInk, fontSize: 13 },
  sheetGap: { height: 16 },
});
