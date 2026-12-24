import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { OwnerTodayStackParamList } from '@/navigation/types';
import { creditDetail, formatClock } from '@/owner/format';
import { activeRoster, awaitingStart, isNoShowUndoAvailable, isUndoAvailable } from '@/owner/logic';
import { useOwner } from '@/owner/workspace';
import type { RosterPerson } from '@/owner/types';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { useAttendanceActions, useTodayRefresh } from './attendanceActions';
import { BookContactSearchSheet } from './BookContactSearchSheet';
import { Avatar, BackHeader, OwnerPage, Pill, Sheet, useOwnerFrame } from './chrome';

export default function AttendanceScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerTodayStackParamList, 'Attendance'>>();
  const route = useRoute<RouteProp<OwnerTodayStackParamList, 'Attendance'>>();
  const session = owner.session(route.params.sessionId);
  // Picked by booking: siblings share a member id.
  const [bookingId, setBookingId] = useState<string | null>(
    () => session?.roster.find((row) => row.memberId === route.params.openMemberId)?.bookingId ?? null,
  );
  const [draft, setDraft] = useState<number | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [bookOpen, setBookOpen] = useState(false);
  const person = session?.roster.find((row) => row.bookingId === bookingId && row.status !== 'cancelled') ?? null;
  const credits = person ? (draft ?? person.credits) : null;
  const delta = person && person.credits != null && credits != null ? credits - person.credits : 0;
  const timezone = owner.today?.timezone;
  const attendance = useAttendanceActions();
  const pull = useTodayRefresh(attendance.refreshFailed);
  const open = person?.status === 'expected';
  const early = !!person && !!session && awaitingStart(person, session, owner.nowMs());
  const saving = !!person && !!owner.savingBookings[person.bookingId];

  const move = async (bookingId: string, toSessionId: string) => {
    // A session disappears with its last athlete, so follow the athlete then.
    const emptiesSession = session?.roster.length === 1;
    if ((await owner.moveBooking(bookingId, toSessionId)) && emptiesSession) {
      navigation.setParams({ sessionId: toSessionId, openMemberId: undefined });
    }
  };

  const openPerson = (row: RosterPerson) => {
    setBookingId(row.bookingId);
    setDraft(row.credits);
  };

  return (
    <OwnerPage testID="attendance-screen">
      <View style={frame.page}>
        <BackHeader
          backLabel="Today"
          title="Who's Here"
          onBack={() => navigation.goBack()}
          right={(
            <Pressable testID="attendance-book" accessibilityRole="button" onPress={() => setBookOpen(true)} style={styles.book}>
              <Text style={styles.bookText}>+ Book</Text>
            </Pressable>
          )}
        />
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={ownerBright.gold} />}
        >
          <Text style={styles.title}>{session?.title ?? 'Session'}</Text>
          <Text style={styles.sub}>
            {session ? `${formatClock(session.startIso, timezone)} · ${session.coachName} · ${activeRoster(session.roster).filter((row) => row.status === 'here').length} of ${activeRoster(session.roster).length} checked in` : 'This session is not on today’s board.'}
          </Text>
          <View style={styles.card}>
            {session ? activeRoster(session.roster).map((row) => {
              const undo = !row.leadAppointmentId && isUndoAvailable(row.checkedInAt, owner.nowMs(), row.status);
              const rowSaving = !!owner.savingBookings[row.bookingId];
              const here = row.status === 'here';
              return (
                <View
                  key={row.bookingId}
                  style={[styles.row, bookingId === row.bookingId && styles.rowOn]}
                >
                  <Pressable testID={`roster-${row.memberId}`} accessibilityRole="button" onPress={() => openPerson(row)} style={styles.identity}>
                  <Avatar initials={row.initials} gold={bookingId === row.bookingId} />
                  <View style={styles.copy}>
                    <Text style={styles.name}>{row.name}</Text>
                    <Text style={styles.meta}>
                      {here && row.checkedInAt ? `Checked in ${formatClock(row.checkedInAt, timezone)}` : row.status === 'no-show' ? 'No-show' : creditDetail(row.packName, row.credits)}
                    </Text>
                  </View>
                </Pressable>
                {undo ? (
                  <Pill testID={`undo-${row.memberId}`} label="Undo" tone="quiet" loading={owner.savingBookings[row.bookingId] === 'undo'} disabled={rowSaving} onPress={() => attendance.undo(row.bookingId)} />
                ) : null}
                {row.status === 'no-show' && !row.leadAppointmentId && isNoShowUndoAvailable(session.startIso, timezone, owner.nowMs()) ? (
                  <Pill testID={`undo-noshow-${row.memberId}`} label="Undo" tone="quiet" loading={owner.savingBookings[row.bookingId] === 'undo_noshow'} disabled={rowSaving} onPress={() => attendance.undoNoShow(row.bookingId)} />
                ) : null}
                {here ? (
                  <Text style={styles.here}>✓ Here</Text>
                ) : row.status === 'no-show' ? (
                  <Text style={styles.noshow}>No-show</Text>
                ) : awaitingStart(row, session, owner.nowMs()) ? (
                  <Text style={styles.meta}>Opens at start</Text>
                ) : (
                  <Pill testID={`checkin-${row.memberId}`} label={rowSaving ? 'Saving…' : 'Check In'} tone="ink" loading={rowSaving} onPress={() => attendance.checkIn({ bookingId: row.bookingId, name: row.name, locationId: session.locationId })} />
                )}
              </View>
              );
            }) : null}
          </View>

          <View style={styles.waitHead}>
            <Text style={styles.waitTitle}>Waitlist ({session?.waitlist.length ?? 0})</Text>
            {session && activeRoster(session.roster).length < (session.capacity || 99) ? (
              <Text style={styles.openSpot}>1 spot open</Text>
            ) : null}
          </View>
          <View style={styles.card}>
            {session?.waitlist.map((row) => (
              <View key={row.id} testID={`wait-${row.id}`} style={styles.row}>
                <Avatar initials={`#${row.position}`} gold />
                <View style={styles.copy}>
                  <Text style={styles.name}>{row.name}</Text>
                  <Text style={styles.meta}>{row.credits == null ? 'Membership' : `${row.credits} credits`} · {row.joinedLabel}</Text>
                </View>
                <Pill testID={`promote-${row.id}`} label="Promote" tone="gold" onPress={() => owner.promote(row.id)} />
              </View>
            ))}
            {!session?.waitlist.length ? <Text style={styles.empty}>No one is waiting.</Text> : null}
          </View>
        </ScrollView>
      </View>
      {attendance.overlays}

      <Sheet testID="member-sheet" visible={!!person} title={person?.name ?? 'Member'} onClose={() => setBookingId(null)}>
        {person ? (
          <>
            <Text style={styles.meta}>{person.credits == null ? person.packName : `${person.packName} balance`}</Text>
            {person.credits != null ? (
              <View style={styles.stepper}>
                <Pressable testID="credit-minus" accessibilityRole="button" style={styles.step} onPress={() => setDraft(Math.max(0, (draft ?? person.credits ?? 0) - 1))}>
                  <Text style={styles.stepText}>−</Text>
                </Pressable>
                <Text testID="credit-value" style={styles.stepValue}>{credits}</Text>
                <Pressable testID="credit-plus" accessibilityRole="button" style={[styles.step, styles.stepOn]} onPress={() => setDraft((draft ?? person.credits ?? 0) + 1)}>
                  <Text style={styles.stepTextOn}>+</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={styles.actions}>
              {person.credits != null ? (
                <Pill
                  testID="save-credit"
                  label={delta > 0 ? `Save +${delta} Credit` : delta < 0 ? `Save ${delta} Credit` : 'Save Credit'}
                  tone="ink"
                  onPress={() => {
                    owner.saveCredits(person.memberId, credits);
                    setDraft(credits);
                  }}
                />
              ) : null}
              <Pill testID="move-session" label="Move Session" tone="quiet" onPress={() => setMoveOpen(true)} />
              {open && !early ? (
                <Pill testID="mark-noshow" label="Mark No-Show" tone="quiet" disabled={saving} onPress={() => { attendance.noShow(person.bookingId); setBookingId(null); }} />
              ) : null}
              {open ? (
                <Pill testID="cancel-spot" label="Cancel Spot" tone="danger" disabled={saving} onPress={() => { setBookingId(null); attendance.askCancel(person.bookingId, person.name, person.personKind === 'lead'); }} />
              ) : null}
            </View>
          </>
        ) : null}
      </Sheet>

      <Sheet testID="move-sheet" visible={moveOpen} title="Move session" onClose={() => setMoveOpen(false)}>
        {(owner.today?.sessions ?? []).filter((item) => item.id !== session?.id && !item.cancelled && item.phase !== 'done').map((item) => (
          <Pressable
            key={item.id}
            testID={`move-to-${item.id}`}
            style={styles.moveRow}
            onPress={() => {
              if (person) void move(person.bookingId, item.id);
              setMoveOpen(false);
              setBookingId(null);
            }}
          >
            <Text style={styles.name}>{item.title}</Text>
            <Text style={styles.meta}>{formatClock(item.startIso, timezone)}</Text>
          </Pressable>
        ))}
      </Sheet>

      <BookContactSearchSheet
        testID="book-sheet"
        title="Add to this session"
        visible={bookOpen}
        locationId={session?.locationId}
        // By athlete: live roster rows carry the family id, which siblings share.
        excludeKidIds={session ? activeRoster(session.roster).map((row) => row.kidId) : []}
        onClose={() => setBookOpen(false)}
        onSelect={(member) => {
          if (session) owner.bookMember(session.id, member.id, member);
          setBookOpen(false);
        }}
      />
    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingBottom: 32 },
  title: { fontFamily: fontFamilies.interBold, fontSize: 28, color: ownerBright.ink, marginTop: 4 },
  sub: { marginTop: 4, marginBottom: 14, fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, fontSize: 14 },
  card: {
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 4,
    shadowColor: ownerBright.ink,
    shadowOpacity: 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 10 },
  identity: { flex: 1, minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowOn: { backgroundColor: ownerBright.champagne, marginHorizontal: -12, paddingHorizontal: 12, borderRadius: 16 },
  copy: { flex: 1 },
  name: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
  meta: { marginTop: 2, fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.muted },
  here: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.success, fontSize: 15 },
  noshow: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.danger, fontSize: 14 },
  waitHead: { marginTop: 22, marginBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  waitTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.secondary },
  openSpot: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.warning, backgroundColor: ownerBright.warningBg, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  empty: { paddingVertical: 14, color: ownerBright.muted, fontFamily: fontFamilies.interRegular },
  book: { minHeight: ownerHit.min, justifyContent: 'center', paddingHorizontal: 8 },
  bookText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 16 },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12, marginBottom: 14 },
  step: { width: ownerHit.primary, height: ownerHit.primary, borderRadius: 26, backgroundColor: ownerBright.quiet, alignItems: 'center', justifyContent: 'center' },
  stepOn: { backgroundColor: ownerBright.ink },
  stepText: { fontSize: 24, color: ownerBright.ink },
  stepTextOn: { fontSize: 24, color: ownerBright.onInk },
  stepValue: { fontFamily: fontFamilies.interBold, fontSize: 28, color: ownerBright.ink, minWidth: 24, textAlign: 'center' },
  actions: { gap: 8 },
  moveRow: { minHeight: ownerHit.row, justifyContent: 'center' },
});
}
