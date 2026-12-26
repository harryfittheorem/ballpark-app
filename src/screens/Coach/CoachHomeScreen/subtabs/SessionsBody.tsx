/**
 * Sessions sub-tab — staff mobile check-in board.
 *
 * Today's bookings are grouped into "sessions" (same scheduled_start +
 * coach_id). Each session renders as a tappable card that expands to reveal
 * the full roster. Each roster row shows:
 *   • Kid name
 *   • Membership status badge
 *   • Pending assignment count
 *   • Check-in status: timestamp (primary) or Check-In / No-Show buttons
 *
 * A 5-minute Undo button appears below the timestamp when a check-in is
 * still reversible, so the timestamp is always the first thing shown.
 *
 * Supabase Realtime in useStaffSessions keeps the roster live so concurrent
 * portal check-ins appear within a few seconds.
 */

import { CheckCircle, ChevronDown, ChevronUp, MapPin, RotateCcw, Search, UserCircle, X, XCircle } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SkeletonCards } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { useCoach } from '@/hooks/useCoach';
import { useGymZones } from '@/hooks/useGymZones';
import { useStaffLocation } from '@/hooks/useStaffLocation';
import { isWithinUndoWindow, useStaffSessions, type StaffBookingWithPending } from '@/hooks/useStaffSessions';
import { colors, fontFamilies, fontSizes, radius, spacing } from '@/theme';
import { getCheckInInstructors, correctBookingInstructor, type CheckInInstructor } from '@/api/bookings';
import { useNavigation } from '@react-navigation/native';
import type { CoachInboxStackScreenProps } from '@/navigation/types';
import { gymWallDate } from '@/utils/gymTime';

// ─── Time formatting ──────────────────────────────────────────────────────────

function formatTime(iso: string, timeZone: string): string {
  const d = gymWallDate(iso, timeZone);
  const h = d.getHours();
  const min = d.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return min === 0
    ? `${h12}:00 ${ampm}`
    : `${h12}:${String(min).padStart(2, '0')} ${ampm}`;
}

function localDateValue(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function rosterDateLabel(day: string): string {
  const date = new Date(`${day}T12:00:00`);
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

// ─── Session grouping ─────────────────────────────────────────────────────────

type SessionGroup = {
  key: string; // `${scheduled_start}__${coach_id ?? 'none'}__${location_id}`
  scheduled_start: string;
  location_id: string;
  coach_first_name: string | null;
  coach_last_name: string | null;
  session_type_name: string | null;
  cage_number: string | null;
  bookings: StaffBookingWithPending[];
};

function groupIntoSessions(bookings: StaffBookingWithPending[]): SessionGroup[] {
  const map = new Map<string, SessionGroup>();

  for (const b of bookings) {
    const key = `${b.scheduled_start}__${b.coach_id ?? 'none'}__${b.location_id}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        scheduled_start: b.scheduled_start,
        location_id: b.location_id,
        coach_first_name: b.coach_first_name,
        coach_last_name: b.coach_last_name,
        session_type_name: b.session_type_name,
        cage_number: b.cage_number,
        bookings: [],
      });
    }
    map.get(key)!.bookings.push(b);
  }

  return Array.from(map.values()).sort(
    (a, b) => new Date(a.scheduled_start).getTime() - new Date(b.scheduled_start).getTime(),
  );
}

// ─── Membership badge ─────────────────────────────────────────────────────────

function MembershipBadge({ status }: { status: string | null }) {
  if (!status) return null;
  const map: Record<string, { color: string; bg: string; label: string }> = {
    active:   { color: '#34D399', bg: 'rgba(52,211,153,0.12)', label: 'Member' },
    paused:   { color: '#FBBF24', bg: 'rgba(251,191,36,0.12)', label: 'Paused' },
    cancelled: { color: '#F87171', bg: 'rgba(248,113,113,0.12)', label: 'Cancelled' },
  };
  const s = map[status] ?? { color: colors.textLight, bg: 'transparent', label: status };
  return (
    <View style={[badgeStyles.badge, { backgroundColor: s.bg, borderColor: s.color }]}>
      <Text style={[badgeStyles.text, { color: s.color }]}>{s.label}</Text>
    </View>
  );
}

const badgeStyles = StyleSheet.create({
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  text: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
});

// ─── Roster row ───────────────────────────────────────────────────────────────

type RosterRowProps = {
  booking: StaffBookingWithPending;
  onAction: (action: 'checkin' | 'noshow' | 'undo' | 'refresh', id: string, actualCoachId?: string) => void;
};

function RosterRow({ booking: b, onAction }: RosterRowProps) {
  const zoneOf = useGymZones();
  const navigation = useNavigation<CoachInboxStackScreenProps<'InboxHome'>['navigation']>();
  const [instructors, setInstructors] = useState<CheckInInstructor[]>([]);
  const [actualCoachId, setActualCoachId] = useState(b.actual_coach_id ?? b.coach_id ?? '');
  const [reason, setReason] = useState('');
  const [instructorError, setInstructorError] = useState('');
  const [correcting, setCorrecting] = useState(false);
  useEffect(() => {
    let active = true;
    getCheckInInstructors(b.location_id).then(rows => {
      if (!active) return;
      setInstructors(rows);
      setActualCoachId(prev => {
        if (prev && rows.some(r => r.id === prev)) return prev;
        const preferred = b.actual_coach_id ?? b.coach_id ?? '';
        return preferred && rows.some(r => r.id === preferred) ? preferred : '';
      });
    })
      .catch(error => { if (active) setInstructorError(error.message ?? 'Instructors unavailable.'); });
    return () => { active = false; };
  }, [b.location_id, b.actual_coach_id, b.coach_id]);
  const canUndo = isWithinUndoWindow(b);
  const isPending = !!b.pending || correcting;
  const isActionable = b.status === 'confirmed' || b.status === 'pending';
  const kidName = [b.kid_first_name, b.kid_last_name].filter(Boolean).join(' ') || 'Unknown';

  return (
    <View style={rosterStyles.row}>
      {/* Top: avatar + name + status */}
      <View style={rosterStyles.topRow}>
        <View style={rosterStyles.avatar}>
          <UserCircle size={18} color={colors.gold} strokeWidth={1.5} />
        </View>
        <View style={rosterStyles.info}>
          <View style={rosterStyles.nameRow}>
            <Text style={rosterStyles.name} numberOfLines={1}>{kidName}</Text>
            <MembershipBadge status={b.membership_status} />
          </View>
          {b.pending_assignment_count > 0 && (
            <Text style={rosterStyles.assignBadge}>
              {b.pending_assignment_count} pending drill{b.pending_assignment_count !== 1 ? 's' : ''}
            </Text>
          )}
        </View>

        {/* Inline status for completed / no-show */}
        {b.status === 'completed' && b.attended_at && (
          <View style={rosterStyles.arrivedRow}>
            <CheckCircle size={12} color="#34D399" />
            <Text style={rosterStyles.arrivedTime}>{formatTime(b.attended_at, zoneOf(b.location_id))}</Text>
          </View>
        )}
        {b.status === 'no_show' && (
          <Text style={rosterStyles.noShowLbl}>No show</Text>
        )}
      </View>

      <Text style={{ color: colors.textLight }}>
        Actual instructor: {[b.actual_coach_first_name,b.actual_coach_last_name].filter(Boolean).join(' ') || 'Not recorded'}
      </Text>
      {b.kid_id ? (
        <Pressable
          style={rosterStyles.recordButton}
          onPress={() => navigation.navigate('StaffCoachingRecord', {
            bookingId: b.id,
            kidId: b.kid_id!,
            kidName,
            locationId: b.location_id,
            bookingStart: b.scheduled_start,
          })}
          accessibilityRole="button"
          accessibilityLabel={`Record training measurement or private lesson note for ${kidName}`}
        >
          <Text style={rosterStyles.recordButtonText}>Training record · EV / private note</Text>
        </Pressable>
      ) : null}
      {b.type_category !== 'cage' && (isActionable || (b.status === 'completed' && b.can_correct_instructor)) && (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.textLight }}>Choose actual instructor</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {instructors.map(c => <Pressable key={c.id} disabled={isPending}
              accessibilityRole="radio" accessibilityState={{ checked: actualCoachId === c.id }}
              onPress={() => setActualCoachId(c.id)}
              style={{ padding: 10, borderWidth: 1, borderColor: actualCoachId === c.id ? colors.gold : colors.border, borderRadius: 6 }}>
              <Text style={{ color: colors.cream }}>{[c.first_name,c.last_name].filter(Boolean).join(' ')}</Text>
            </Pressable>)}
          </View>
          {instructors.length === 0 && <Text style={{ color: colors.textLight }}>No eligible instructors available.</Text>}
          {b.status === 'completed' && b.can_correct_instructor && <>
            <TextInput value={reason} onChangeText={setReason} placeholder="Reason for instructor correction" placeholderTextColor={colors.textLight}
              accessibilityLabel="Reason for instructor correction" style={{ color: colors.cream, padding: 10, borderColor: colors.border, borderWidth: 1 }} />
            <Pressable disabled={isPending || !actualCoachId || actualCoachId === b.actual_coach_id || !reason.trim()}
              onPress={async () => {
                setCorrecting(true); setInstructorError('');
                try { await correctBookingInstructor(b.id, actualCoachId, reason); setReason(''); onAction('refresh', b.id); }
                catch (error) { setInstructorError(error instanceof Error ? error.message : 'Correction failed.'); }
                finally { setCorrecting(false); }
              }}><Text style={{ color: colors.gold }}>{correcting ? 'Saving…' : 'Correct instructor'}</Text></Pressable>
          </>}
          {!!instructorError && <Text accessibilityRole="alert" style={{ color: '#F87171' }}>{instructorError}</Text>}
        </View>
      )}

      {/* Bottom: full-width action buttons */}
      {isActionable && (
        <View style={rosterStyles.actionRow}>
          <Pressable
            style={[rosterStyles.actionBtn, rosterStyles.btnGreen]}
            disabled={isPending || (b.type_category !== 'cage' && !actualCoachId)}
            onPress={() => onAction('checkin', b.id, actualCoachId)}
            accessibilityLabel={`Check in ${kidName}`}
            accessibilityRole="button"
          >
            {b.pending === 'checkin'
              ? <ActivityIndicator size="small" color="#34D399" />
              : <><CheckCircle size={13} color="#34D399" /><Text style={[rosterStyles.actionBtnTxt, rosterStyles.txtGreen]}>Check In</Text></>}
          </Pressable>
          <Pressable
            style={[rosterStyles.actionBtn, rosterStyles.btnRed]}
            disabled={isPending}
            onPress={() => onAction('noshow', b.id)}
            accessibilityLabel={`Mark ${kidName} no-show`}
            accessibilityRole="button"
          >
            {b.pending === 'noshow'
              ? <ActivityIndicator size="small" color="#F87171" />
              : <><XCircle size={13} color="#F87171" /><Text style={[rosterStyles.actionBtnTxt, rosterStyles.txtRed]}>No Show</Text></>}
          </Pressable>
        </View>
      )}

      {/* Undo row for completed bookings within 5-min window */}
      {b.status === 'completed' && canUndo && (
        <View style={rosterStyles.undoRow}>
          <Pressable
            style={[rosterStyles.actionBtn, rosterStyles.btnUndo]}
            disabled={isPending}
            onPress={() => onAction('undo', b.id)}
            accessibilityLabel={`Undo check-in for ${kidName}`}
            accessibilityRole="button"
          >
            {b.pending === 'undo'
              ? <ActivityIndicator size="small" color={colors.textLight} />
              : <><RotateCcw size={12} color={colors.textLight} /><Text style={[rosterStyles.actionBtnTxt, rosterStyles.txtUndo]}>Undo Check-In</Text></>}
          </Pressable>
        </View>
      )}
    </View>
  );
}

const rosterStyles = StyleSheet.create({
  row: {
    flexDirection: 'column',
    paddingVertical: spacing['2xl'],
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: spacing.lg,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  info: { flex: 1, minWidth: 0, gap: 3 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  name: {
    color: colors.cream,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
  },
  assignBadge: {
    color: colors.gold,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  undoRow: {
    flexDirection: 'row',
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  actionBtnTxt: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
  },
  btnGreen: { borderColor: '#065f46', backgroundColor: 'rgba(6,78,59,0.3)' },
  btnRed: { borderColor: '#7f1d1d', backgroundColor: 'rgba(127,29,29,0.2)' },
  btnUndo: { borderColor: colors.border, backgroundColor: colors.darkest },
  txtGreen: { color: '#34D399' },
  txtRed: { color: '#F87171' },
  txtUndo: { color: colors.textLight },
  arrivedRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
  arrivedTime: {
    color: '#34D399',
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
  },
  noShowLbl: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    fontStyle: 'italic',
    flexShrink: 0,
  },
  recordButton: {
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: radius.md,
    paddingVertical: 11,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    backgroundColor: colors.darkest,
  },
  recordButtonText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
  },
});

// ─── Session card ─────────────────────────────────────────────────────────────

type SessionCardProps = {
  session: SessionGroup;
  locationBadgeName?: string | null;
  onAction: (action: 'checkin' | 'noshow' | 'undo' | 'refresh', id: string, actualCoachId?: string) => void;
};

function SessionCard({ session, locationBadgeName, onAction }: SessionCardProps) {
  const [expanded, setExpanded] = useState(true);
  const zoneOf = useGymZones();
  // Everyone in a session is at the same gym.
  const startLabel = formatTime(session.scheduled_start, zoneOf(session.bookings[0]?.location_id));

  const checkedInCount = session.bookings.filter((b) => b.status === 'completed').length;
  const total = session.bookings.length;
  const allDone = checkedInCount === total;
  const coachName = [session.coach_first_name, session.coach_last_name].filter(Boolean).join(' ');

  return (
    <View style={cardStyles.card}>
      {/* Session header — tappable to expand/collapse */}
      <Pressable
        style={cardStyles.header}
        onPress={() => setExpanded((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={`${startLabel} session with ${coachName || 'coach'}, ${total} athlete${total !== 1 ? 's' : ''}`}
        accessibilityState={{ expanded }}
      >
        <View style={cardStyles.headerLeft}>
          <View style={cardStyles.timeRow}>
            <Text style={cardStyles.time}>{startLabel}</Text>
            {locationBadgeName ? (
              <View style={cardStyles.locationBadge}>
                <MapPin size={10} color={colors.gold} strokeWidth={2} />
                <Text style={cardStyles.locationBadgeText} numberOfLines={1}>
                  {locationBadgeName}
                </Text>
              </View>
            ) : null}
          </View>
          <View style={cardStyles.headerMeta}>
            {coachName ? <Text style={cardStyles.metaText}>{coachName}</Text> : null}
            {session.session_type_name ? (
              <Text style={cardStyles.metaText}>· {session.session_type_name}</Text>
            ) : null}
            {session.cage_number ? (
              <Text style={cardStyles.metaText}>· Cage {session.cage_number}</Text>
            ) : null}
          </View>
        </View>
        <View style={cardStyles.headerRight}>
          <View style={[cardStyles.countBadge, allDone && cardStyles.countBadgeDone]}>
            <Text style={[cardStyles.countText, allDone && cardStyles.countTextDone]}>
              {checkedInCount}/{total}
            </Text>
          </View>
          {expanded
            ? <ChevronUp size={16} color={colors.textLight} />
            : <ChevronDown size={16} color={colors.textLight} />}
        </View>
      </Pressable>

      {/* Roster */}
      {expanded && (
        <View style={cardStyles.roster}>
          {session.bookings.map((b) => (
            <RosterRow key={b.id} booking={b} onAction={onAction} />
          ))}
        </View>
      )}
    </View>
  );
}

const cardStyles = StyleSheet.create({
  card: {
    backgroundColor: colors.darker,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing['2xl'],
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing['2xl'],
    gap: spacing.lg,
  },
  headerLeft: { flex: 1, gap: 3 },
  timeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  time: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  locationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 55, 0.45)',
    backgroundColor: 'rgba(212, 175, 55, 0.12)',
    maxWidth: 160,
  },
  locationBadgeText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: 12,
  },
  headerMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  metaText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, flexShrink: 0 },
  countBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
  },
  countBadgeDone: { borderColor: '#065f46', backgroundColor: 'rgba(6,78,59,0.2)' },
  countText: {
    color: colors.textLight,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
  },
  countTextDone: { color: '#34D399' },
  roster: {
    paddingHorizontal: spacing['2xl'],
    paddingBottom: spacing.lg,
  },
});

// ─── Toast ────────────────────────────────────────────────────────────────────

type ToastState = { msg: string; ok: boolean } | null;

function Toast({ toast }: { toast: ToastState }) {
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!toast) {
      Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }).start();
      return;
    }
    Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.delay(2800),
      Animated.timing(opacity, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start();
  }, [toast, opacity]);

  if (!toast) return null;

  return (
    <Animated.View
      style={[
        toastStyles.toast,
        toast.ok ? toastStyles.ok : toastStyles.err,
        { opacity, pointerEvents: 'none' },
      ]}
    >
      {toast.ok
        ? <CheckCircle size={14} color="#34D399" />
        : <XCircle size={14} color="#F87171" />}
      <Text style={[toastStyles.msg, toast.ok ? toastStyles.msgOk : toastStyles.msgErr]}>
        {toast.msg}
      </Text>
    </Animated.View>
  );
}

const toastStyles = StyleSheet.create({
  toast: {
    position: 'absolute',
    bottom: spacing['4xl'],
    left: spacing['3xl'],
    right: spacing['3xl'],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing['2xl'],
    borderRadius: radius.lg,
    borderWidth: 1,
    zIndex: 100,
  },
  ok: { backgroundColor: 'rgba(6,78,59,0.9)', borderColor: '#065f46' },
  err: { backgroundColor: 'rgba(127,29,29,0.9)', borderColor: '#7f1d1d' },
  msg: { fontFamily: fontFamilies.interMedium, fontSize: fontSizes.sm, flex: 1 },
  msgOk: { color: '#6EE7B7' },
  msgErr: { color: '#FCA5A5' },
});

// ─── Main component ───────────────────────────────────────────────────────────

export default function SessionsBody() {
  const { appRole } = useAuth();
  const { coach, loading: coachLoading } = useCoach();
  const {
    selectedLocationId,
    selectedLocation,
    hasMultipleLocations,
    locationNameById,
  } = useStaffLocation();

  const coachPreset = (coach as { capabilities?: { preset?: string } | null } | null)?.capabilities?.preset;
  const isStaffPresetCoach = appRole === 'coach' && coachPreset === 'staff';
  const isInstructorCoach = appRole === 'coach' && !isStaffPresetCoach;
  const waitForCoachRole = appRole === 'coach' && coachLoading;
  const coachId = isInstructorCoach ? (coach?.id ?? undefined) : undefined;
  // "Today" is the gym's date, which can differ from the phone's.
  const zoneOf = useGymZones();
  const gymZone = zoneOf(selectedLocationId);
  const gymToday = localDateValue(gymWallDate(Date.now(), gymZone));
  const [pickedDay, setDay] = useState<string | null>(null);
  const day = pickedDay ?? gymToday;
  const [draft, setDateDraft] = useState<string | null>(null);
  const dateDraft = draft ?? day;
  const [dateError, setDateError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const { bookings, isPending, isError, error, refetch, mutate } = useStaffSessions(
    coachId,
    isInstructorCoach,
    day,
    waitForCoachRole,
    gymZone,
  );

  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);

  const showToast = useCallback((msg: string, ok: boolean) => {
    setToast({ msg, ok });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const handleAction = useCallback(
    async (action: 'checkin' | 'noshow' | 'undo' | 'refresh', bookingId: string, actualCoachId?: string) => {
      if (action === 'refresh') { await refetch(); return; }
      const result = await mutate(action, bookingId, actualCoachId);
      if (!result.ok) {
        showToast(result.message, false);
      } else {
        const labels: Record<string, string> = {
          checkin: 'Checked in!',
          noshow: 'Marked no-show.',
          undo: 'Check-in undone.',
        };
        showToast(labels[action] ?? 'Done.', true);
      }
    },
    [mutate, showToast, refetch],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await refetch(); } finally { setRefreshing(false); }
  }, [refetch]);

  const applyRosterDate = useCallback(() => {
    const candidate = dateDraft.trim();
    const date = new Date(`${candidate}T12:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate) || Number.isNaN(date.getTime()) || localDateValue(date) !== candidate) {
      setDateError('Enter a valid date in YYYY-MM-DD format.');
      return;
    }
    if (candidate > gymToday) {
      setDateError('Future rosters are not available. Choose today or an earlier date.');
      return;
    }
    setDateError('');
    setDay(candidate === gymToday ? null : candidate);
  }, [dateDraft, gymToday]);

  const filteredBookings = useMemo(() => {
    const byLocation = selectedLocationId
      ? bookings.filter((b) => b.location_id === selectedLocationId)
      : bookings;
    const term = searchQuery.trim().toLowerCase();
    if (!term) return byLocation;
    return byLocation.filter((b) => {
      const fullName = [b.kid_first_name, b.kid_last_name].filter(Boolean).join(' ').toLowerCase();
      return fullName.includes(term);
    });
  }, [bookings, selectedLocationId, searchQuery]);

  const sessions = useMemo(
    () => groupIntoSessions(filteredBookings),
    [filteredBookings],
  );
  const showLocationBadges = hasMultipleLocations && !selectedLocationId;
  const dateToolbar = (
    <View style={bodyStyles.datePanel}>
      <Text style={bodyStyles.dateLabel}>ROSTER DATE</Text>
      <View style={bodyStyles.dateRow}>
        <TextInput
          value={dateDraft}
          onChangeText={value => { setDateDraft(value); setDateError(''); }}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={colors.textMuted}
          style={bodyStyles.dateInput}
          accessibilityLabel="Roster date, YYYY-MM-DD"
          maxLength={10}
          returnKeyType="done"
          onSubmitEditing={applyRosterDate}
        />
        <Pressable onPress={applyRosterDate} style={bodyStyles.dateButton} accessibilityRole="button">
          <Text style={bodyStyles.dateButtonText}>View</Text>
        </Pressable>
        <Pressable
          onPress={() => { setDateDraft(null); setDay(null); setDateError(''); }}
          style={bodyStyles.todayButton}
          accessibilityRole="button"
          accessibilityLabel="Show today's roster"
        >
          <Text style={bodyStyles.todayButtonText}>Today</Text>
        </Pressable>
      </View>
      {!!dateError && <Text accessibilityRole="alert" style={bodyStyles.dateError}>{dateError}</Text>}
      <Text style={bodyStyles.selectedDate}>Showing {rosterDateLabel(day)}</Text>
      <View style={bodyStyles.searchRow}>
        <Search size={15} color={colors.textMuted} />
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search athletes by name..."
          placeholderTextColor={colors.textMuted}
          style={bodyStyles.searchInput}
          accessibilityLabel="Search athletes by name"
          returnKeyType="search"
          autoCorrect={false}
        />
        {searchQuery.length > 0 ? (
          <Pressable
            onPress={() => setSearchQuery('')}
            accessibilityRole="button"
            accessibilityLabel="Clear athlete search"
            hitSlop={8}
          >
            <X size={16} color={colors.textLight} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );

  if (isPending) {
    return (
      <View style={bodyStyles.stateRoot}>
        {dateToolbar}
        <View style={{ flex: 1, padding: 16 }}><SkeletonCards count={3} lines={3} /></View>
      </View>
    );
  }

  if (isError) {
    return (
      <View style={bodyStyles.stateRoot}>
        {dateToolbar}
        <View style={bodyStyles.center}><Text style={bodyStyles.errorText}>
          {error instanceof Error ? error.message : 'Failed to load sessions.'}
        </Text>
        <Pressable style={bodyStyles.retryBtn} onPress={() => void refetch()}>
          <Text style={bodyStyles.retryText}>Retry</Text>
        </Pressable></View>
      </View>
    );
  }

  if (sessions.length === 0) {
    const trimmedSearch = searchQuery.trim();
    return (
      <ScrollView
        contentContainerStyle={bodyStyles.emptyContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh}
            tintColor={colors.gold} colors={[colors.gold]} />
        }
      >
        {dateToolbar}
        <Text style={bodyStyles.emptyText}>
          {trimmedSearch
            ? `No athletes matching "${trimmedSearch}".`
            : selectedLocation
              ? `No sessions scheduled at ${selectedLocation.name} for ${rosterDateLabel(day)}.`
              : `No sessions scheduled for ${rosterDateLabel(day)}.`}
        </Text>
        {trimmedSearch ? (
          <Pressable
            style={[bodyStyles.retryBtn, { alignSelf: 'center', marginTop: spacing.lg }]}
            onPress={() => setSearchQuery('')}
            accessibilityRole="button"
          >
            <Text style={bodyStyles.retryText}>Clear search</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <View style={bodyStyles.root}>
      <FlatList
        data={sessions}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={dateToolbar}
        contentContainerStyle={bodyStyles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh}
            tintColor={colors.gold} colors={[colors.gold]} />
        }
        renderItem={({ item }) => (
          <SessionCard
            session={item}
            locationBadgeName={
              showLocationBadges ? (locationNameById[item.location_id] ?? null) : null
            }
            onAction={handleAction}
          />
        )}
      />
      <Toast toast={toast} />
    </View>
  );
}

const bodyStyles = StyleSheet.create({
  root: { flex: 1 },
  stateRoot: { flex: 1, paddingHorizontal: spacing['3xl'], paddingTop: spacing['2xl'] },
  list: {
    paddingHorizontal: spacing['3xl'],
    paddingTop: spacing['2xl'],
    paddingBottom: spacing['5xl'],
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing['2xl'],
    padding: spacing['3xl'],
  },
  errorText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    textAlign: 'center',
  },
  retryBtn: {
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing['2xl'],
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  retryText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
    textTransform: 'uppercase',
  },
  emptyContent: {
    flexGrow: 1,
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    paddingHorizontal: spacing['3xl'],
    paddingTop: spacing['2xl'],
    paddingBottom: spacing['5xl'],
  },
  emptyText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    textAlign: 'center',
    marginTop: spacing['5xl'],
  },
  datePanel: {
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing['2xl'],
    gap: spacing.sm,
  },
  dateLabel: { color: colors.gold, fontFamily: fontFamilies.oswaldBold, fontSize: fontSizes.xs, letterSpacing: 1 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dateInput: { flex: 1, minWidth: 0, color: colors.cream, backgroundColor: colors.darkest, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md, fontFamily: fontFamilies.interMedium, fontSize: fontSizes.md },
  dateButton: { minHeight: 44, minWidth: 54, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.gold, borderRadius: radius.md, paddingHorizontal: spacing.md },
  dateButtonText: { color: colors.dark, fontFamily: fontFamilies.interBold, fontSize: fontSizes.sm },
  todayButton: { minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: colors.gold, borderRadius: radius.md, paddingHorizontal: spacing.md },
  todayButtonText: { color: colors.gold, fontFamily: fontFamilies.interBold, fontSize: fontSizes.sm },
  selectedDate: { color: colors.textLight, fontFamily: fontFamilies.interRegular, fontSize: fontSizes.xs },
  dateError: { color: '#F87171', fontFamily: fontFamilies.interRegular, fontSize: fontSizes.xs },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.darkest,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    marginTop: spacing.xs,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: colors.cream,
    paddingVertical: spacing.md,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.md,
  },
});
