import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  CalendarPlus,
  ClipboardCheck,
  CreditCard,
  MessageCircle,
  Phone,
  QrCode,
  UserPlus,
  Dumbbell,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SkeletonCards, SkeletonList, SkeletonTiles } from '@/components/ui/Skeleton';
import type { OwnerTabParamList, OwnerTodayStackParamList } from '@/navigation/types';
import type { CallDueItem } from '@/owner/comms';
import { countLabel, formatClock } from '@/owner/format';
import { awaitingStart, isNoShowUndoAvailable, todayArrivals, todayFloorSchedule, unrepliedThreads } from '@/owner/logic';
import { isWaitlistNotice } from '@/owner/waitlistCopy';
import type { MemberProfile } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { useAttendanceActions, useTodayRefresh } from './attendanceActions';
import { BookContactSearchSheet } from './BookContactSearchSheet';
import { BookSessionSheet } from './BookSessionSheet';
import { CallSheet } from './CallSheet';
import { OwnerPage, Pill, Sheet, TopBar, useOwnerFrame, useScrollClearance } from './chrome';

const ACTIONS = [
  { id: 'new-member', label: 'New Member', icon: UserPlus },
  { id: 'quick-sale', label: 'Quick Sale', icon: CreditCard },
  { id: 'book-session', label: 'Book Session', icon: CalendarPlus },
  { id: 'scan-qr', label: 'Scan QR', icon: QrCode },
  { id: 'make-call', label: 'Make a Call', icon: Phone },
  { id: 'new-message', label: 'New Message', icon: MessageCircle },
  { id: 'assign-drill', label: 'Assign Drill', icon: Dumbbell },
  { id: 'review-drills', label: 'Review Drills', icon: ClipboardCheck },
] as const;

export default function TodayScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerTodayStackParamList, 'TodayHome'>>();
  const tabs = navigation.getParent<BottomTabNavigationProp<OwnerTabParamList>>();
  const [locationsOpen, setLocationsOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(true);
  const [callsOpen, setCallsOpen] = useState(false);
  const [bookPickOpen, setBookPickOpen] = useState(false);
  const [bookMember, setBookMember] = useState<MemberProfile | null>(null);
  const [bookLead, setBookLead] = useState(false);
  const [callItem, setCallItem] = useState<CallDueItem | null>(null);
  const [doneCalls, setDoneCalls] = useState<Record<string, boolean>>({});
  const today = owner.today;
  const schedule = useMemo(() => todayFloorSchedule(today?.sessions ?? []), [today?.sessions]);
  const arrivals = useMemo(() => todayArrivals(today?.sessions ?? []), [today?.sessions]);
  const done = today?.checklist.filter((item) => item.done).length ?? 0;
  const total = today?.checklist.length ?? 0;
  const unread = unrepliedThreads(owner.state).length;
  const callsDue = useMemo(() => buildCallsDue(owner.state.threads, arrivals, today?.checklist ?? [], doneCalls), [owner.state.threads, arrivals, today?.checklist, doneCalls]);
  const clearance = useScrollClearance();
  const waitingForLive = !owner.preview && !today;
  const attendance = useAttendanceActions(isWaitlistNotice(owner.notice) ? (
    <Pressable testID="waitlist-retry" accessibilityRole="button" onPress={() => owner.refreshLive()} style={styles.retryWaitlist}>
      <Text style={styles.retryWaitlistText}>Retry waitlist</Text>
    </Pressable>
  ) : null);
  const pull = useTodayRefresh(attendance.refreshFailed);

  const runAction = (id: (typeof ACTIONS)[number]['id']) => {
    if (id === 'new-member') tabs?.navigate('Money', { screen: 'NewMember' });
    if (id === 'quick-sale') tabs?.navigate('Money', { screen: 'TakePayment' });
    if (id === 'book-session') setBookPickOpen(true);
    if (id === 'scan-qr') navigation.navigate('FranchiseTools', { screen: 'ScanRedemption' });
    if (id === 'make-call') setCallsOpen(true);
    if (id === 'new-message') tabs?.navigate('Messages');
    if (id === 'assign-drill') navigation.navigate('FranchiseTools', { screen: 'CreateAssignment' });
    if (id === 'review-drills') navigation.navigate('FranchiseTools', { screen: 'ReviewQueue' });
  };

  return (
    <OwnerPage testID="today-screen">
      <View testID="today-hydration" accessibilityLabel={owner.hydration} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={ownerBright.gold} />}
      >
        <View style={frame.page}>
          <TopBar
            locationName={today?.locationName ?? 'Location'}
            onLocation={() => setLocationsOpen(true)}
            onSearch={() => tabs?.navigate('People', { screen: 'PeopleHome' })}
          />
          <Text style={styles.greeting}>{today?.greeting ?? 'Good morning'}</Text>
          <Text style={styles.summary}>{waitingForLive ? 'Loading today’s floor…' : today?.summary}</Text>
          {waitingForLive ? (
            <View testID="today-loading" style={{ gap: 12, paddingHorizontal: 16, marginTop: 12 }}>
              <SkeletonTiles count={2} height={88} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
              <SkeletonCards count={1} media={150} lines={0} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
              <SkeletonList rows={1} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
              <SkeletonList rows={3} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
            </View>
          ) : (
          <>
          <View style={styles.statRow}>
            <Pressable
              testID="stat-unread"
              accessibilityRole="button"
              style={styles.statCard}
              onPress={() => tabs?.navigate('Messages', { filter: 'unread' })}
            >
              <Text style={styles.statValue}>{unread}</Text>
              <Text style={styles.statLabel}>Unread Messages</Text>
            </Pressable>
            <Pressable
              testID="stat-calls"
              accessibilityRole="button"
              style={styles.statCard}
              onPress={() => setCallsOpen(true)}
            >
              <Text style={styles.statValue}>{callsDue.length}</Text>
              <Text style={styles.statLabel}>Calls Due</Text>
            </Pressable>
          </View>

          <View testID="quick-actions" style={styles.quickCard}>
            <Text style={styles.quickTitle}>Quick Actions</Text>
            <View style={styles.quickGrid}>
              {ACTIONS.map((action) => {
                const Icon = action.icon;
                return (
                  <Pressable
                    key={action.id}
                    testID={`quick-${action.id}`}
                    accessibilityRole="button"
                    style={styles.quickItem}
                    onPress={() => runAction(action.id)}
                  >
                    <View style={styles.quickIcon}>
                      <Icon color={ownerBright.ink} size={20} strokeWidth={2.2} />
                    </View>
                    <Text style={styles.quickLabel}>{action.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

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

          <View style={styles.sectionRow}>
            <Text style={styles.section}>Who’s coming</Text>
            <Text testID="whos-coming-count" style={styles.sectionMeta}>{countLabel(arrivals.length, 'person', 'people')}</Text>
          </View>

          {schedule.map((session) => {
            const people = arrivals.filter((row) => row.sessionId === session.id);
            return (
              <View key={session.id} testID={`session-${session.id}`} style={styles.session}>
                <Text style={styles.when}>{formatClock(session.startIso, today?.timezone)} · {session.title}</Text>
                <Text style={styles.rowSub}>{session.coachName}</Text>
                {people.map((person) => {
                  const verb = owner.savingBookings[person.bookingId];
                  const saving = !!verb;
                  const booked = session.roster.find((row) => row.bookingId === person.bookingId);
                  const early = !!booked && awaitingStart(booked, session, owner.nowMs());
                  return (
                    <View key={person.bookingId} testID={`arrival-${person.bookingId}`} style={styles.arrival}>
                      <View style={styles.rowCopy}>
                        <Text style={styles.rowTitle}>{person.name}</Text>
                        <Text style={styles.rowSub}>{person.personKind === 'lead' ? 'Lead' : 'Member'} · {person.calendarName} · {saving ? 'Saving…' : person.status === 'here' ? 'Checked in' : person.status === 'no-show' ? 'No-show' : 'Expected'}</Text>
                        {person.parentName ? <Text style={styles.rowSub}>Parent: {person.parentName}</Text> : null}
                        {person.status === 'expected' && early ? <Text style={styles.rowSub}>Check In and No-show open when it starts.</Text> : null}
                      </View>
                      {person.status === 'expected' ? (
                        <View style={styles.arrivalActions}>
                          {early ? null : (
                            <>
                              <Pill testID={`arrival-checkin-${person.bookingId}`} label={verb === 'checkin' ? 'Checking in…' : 'Check In'} tone="ink" loading={verb === 'checkin'} disabled={saving} onPress={() => attendance.checkIn({ bookingId: person.bookingId, name: person.name, locationId: session.locationId })} />
                              <Pill testID={`arrival-noshow-${person.bookingId}`} label={verb === 'noshow' ? 'Saving…' : 'No-show'} tone="quiet" loading={verb === 'noshow'} disabled={saving} onPress={() => attendance.noShow(person.bookingId)} />
                            </>
                          )}
                          <Pill testID={`arrival-cancel-${person.bookingId}`} label={verb === 'cancel' ? 'Cancelling…' : 'Cancel'} tone="danger" loading={verb === 'cancel'} disabled={saving} onPress={() => attendance.askCancel(person.bookingId, person.name, person.personKind === 'lead')} />
                        </View>
                      ) : null}
                      {person.status === 'no-show' && person.personKind !== 'lead' && !booked?.leadAppointmentId && isNoShowUndoAvailable(session.startIso, today?.timezone, owner.nowMs()) ? (
                        <View style={styles.arrivalActions}>
                          <Pill testID={`arrival-undo-noshow-${person.bookingId}`} label={verb === 'undo_noshow' ? 'Saving…' : 'Undo no-show'} tone="quiet" loading={verb === 'undo_noshow'} disabled={saving} onPress={() => attendance.undoNoShow(person.bookingId)} />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
                <View style={styles.sessionActions}>
                  <Pill testID={`session-attendance-${session.id}`} label="Full list" tone="quiet" onPress={() => navigation.navigate('Attendance', { sessionId: session.id })} />
                  <Pill testID={`session-manage-${session.id}`} label="Manage" tone="quiet" onPress={() => navigation.navigate('ManageSession', { sessionId: session.id })} />
                </View>
              </View>
            );
          })}
          {!schedule.length ? <Text style={styles.emptyPad}>No one is on today’s calendar.</Text> : null}
          <View testID="today-scroll-clearance" style={{ height: clearance }} />
          </>
          )}
        </View>
      </ScrollView>
      {attendance.overlays}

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

      <Sheet testID="calls-due-sheet" visible={callsOpen} title="Calls Due" onClose={() => setCallsOpen(false)}>
        {callsDue.map((item) => (
          <View key={item.id} testID={`call-due-${item.id}`} style={styles.callRow}>
            <View style={styles.rowCopy}>
              <Text style={styles.rowTitle}>{item.name}</Text>
              <Text style={styles.rowSub}>{item.reason}</Text>
            </View>
            <Pill
              testID={`call-due-call-${item.id}`}
              label="Call"
              tone="ink"
              onPress={() => {
                setCallsOpen(false);
                setCallItem(item);
              }}
            />
            <Pill
              testID={`call-due-done-${item.id}`}
              label="Done"
              tone="quiet"
              onPress={() => setDoneCalls((current) => ({ ...current, [item.id]: true }))}
            />
          </View>
        ))}
        {!callsDue.length ? <Text style={styles.empty}>No calls due right now.</Text> : null}
      </Sheet>

      <BookContactSearchSheet
        visible={bookPickOpen}
        onClose={() => setBookPickOpen(false)}
        onSelect={(member) => {
          setBookPickOpen(false);
          setBookMember(member);
        }}
        onNewLead={() => {
          setBookPickOpen(false);
          setBookLead(true);
        }}
      />

      <BookSessionSheet
        visible={!!bookMember || bookLead}
        member={bookMember}
        newLead={bookLead}
        onClose={() => {
          setBookMember(null);
          setBookLead(false);
        }}
      />
      <CallSheet
        visible={!!callItem}
        thread={owner.state.threads.find((thread) => thread.id === callItem?.threadId) ?? null}
        name={callItem?.name ?? ''}
        phone={callItem?.phone ?? ''}
        onClose={() => setCallItem(null)}
      />
    </OwnerPage>
  );
}

function buildCallsDue(
  threads: { id: string; name: string; phone: string; isNewLead: boolean; familyId: string | null }[],
  arrivals: { bookingId: string; name: string; memberId: string; status: string }[],
  checklist: { id: string; label: string; done: boolean }[],
  doneCalls: Record<string, boolean>,
): CallDueItem[] {
  const rows: CallDueItem[] = [];
  for (const thread of threads.filter((item) => item.isNewLead)) {
    const id = `lead-${thread.id}`;
    if (doneCalls[id]) continue;
    rows.push({ id, name: thread.name, phone: thread.phone, reason: 'New opt-in today · not called yet', threadId: thread.id, familyId: thread.familyId });
  }
  for (const person of arrivals.filter((item) => item.status === 'expected')) {
    const id = `confirm-${person.bookingId}`;
    if (doneCalls[id]) continue;
    const thread = threads.find((item) => item.familyId === person.memberId) ?? null;
    rows.push({
      id,
      name: person.name,
      phone: thread?.phone ?? '',
      reason: 'Confirmation call for today’s schedule',
      threadId: thread?.id ?? null,
      familyId: person.memberId,
    });
  }
  for (const item of checklist.filter((row) => !row.done && /call/i.test(row.label))) {
    const id = `check-${item.id}`;
    if (doneCalls[id]) continue;
    rows.push({ id, name: item.label, phone: '', reason: 'GM checklist call', threadId: null, familyId: null });
  }
  return rows;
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
    statRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginBottom: 12 },
    statCard: {
      flex: 1,
      backgroundColor: ownerBright.card,
      borderRadius: 22,
      padding: 16,
      minHeight: 92,
    },
    statValue: { fontFamily: fontFamilies.interBold, fontSize: 28, color: ownerBright.ink },
    statLabel: { marginTop: 4, fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: ownerBright.secondary },
    quickCard: {
      marginHorizontal: 16,
      backgroundColor: ownerBright.card,
      borderRadius: 22,
      padding: 14,
    },
    quickTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink, marginBottom: 10 },
    quickGrid: { flexDirection: 'row', flexWrap: 'wrap' },
    quickItem: { width: '25%', alignItems: 'center', marginBottom: 12, minHeight: ownerHit.row },
    quickIcon: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: ownerBright.quiet,
      alignItems: 'center',
      justifyContent: 'center',
    },
    quickLabel: { marginTop: 6, fontFamily: fontFamilies.interMedium, fontSize: 12, color: ownerBright.ink, textAlign: 'center' },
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
    rowCopy: { flex: 1 },
    rowTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
    rowSub: { marginTop: 2, fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.muted },
    empty: { paddingVertical: 16, fontFamily: fontFamilies.interRegular, color: ownerBright.muted },
    emptyPad: { paddingHorizontal: 20, paddingVertical: 16, fontFamily: fontFamilies.interRegular, color: ownerBright.muted },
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
    },
    checklistIcon: { color: ownerBright.gold, fontSize: 16 },
    checklistTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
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
    arrival: { paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ownerBright.hairline },
    arrivalActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
    session: {
      marginHorizontal: 16,
      backgroundColor: ownerBright.card,
      borderRadius: 22,
      padding: 16,
      marginBottom: 12,
    },
    sessionActions: { marginTop: 14, flexDirection: 'row', gap: 10 },
    sheetRow: { minHeight: ownerHit.row, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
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
    callRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 8 },
    when: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary, fontSize: 14 },
    retryWaitlist: { minHeight: 44, justifyContent: 'center' },
    retryWaitlistText: { fontFamily: fontFamilies.interBold, color: ownerBright.gold, fontSize: 14 },
  });
}
