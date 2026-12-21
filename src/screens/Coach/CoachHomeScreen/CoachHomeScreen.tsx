/**
 * Coach / admin landing screen — home base for staff when they open the app.
 *
 * Greets by first name and organises content into two pill sub-tabs:
 *   • Home     — action cards (send video, review drills, etc.)
 *   • Sessions — today's check-in board with real-time Supabase updates
 *
 * Coaches see only their own bookings in Sessions. Admins (app_role = 'admin')
 * see the full tenant board.
 */

import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Dumbbell, Inbox, MapPin, QrCode, Send, UserPlus, Video } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { signOut } from '@/api/auth';
import { hasStaffEnrollmentRole, refreshStaffEnrollmentAccess } from '@/api/staffEnrollment';
import { useAuth } from '@/hooks/useAuth';
import { coachKey, useCoach } from '@/hooks/useCoach';
import type { CoachInboxStackScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { errorMessage } from '@/utils/error';

import BookingsStatRow from './components/BookingsStatRow';
import CoachActionCard from './components/CoachActionCard';
import CoachGreetingHeader from './components/CoachGreetingHeader';
import SessionsBody from './subtabs/SessionsBody';

type Nav = CoachInboxStackScreenProps<'InboxHome'>['navigation'];
type TabKey = 'home' | 'sessions';

// Placeholder count — wired to a real Supabase query in a later step.
const PLACEHOLDER_UPCOMING_BOOKINGS = 3;

export default function CoachHomeScreen() {
  const navigation = useNavigation<Nav>();
  const embeddedInOwner = navigation.getParent()?.getState()?.routeNames?.includes('FranchiseTools') ?? false;
  const { user, appRole, rawAppRole, session } = useAuth();
  const { firstName } = useCoach();
  const qc = useQueryClient();

  const canManageLocations =
    rawAppRole === 'admin' ||
    rawAppRole === 'owner' ||
    rawAppRole === 'super_admin';

  const locationsCardSubtitle =
    rawAppRole === 'super_admin'
      ? 'Provision locations, manage staff & cross-location settings.'
      : rawAppRole === 'owner'
        ? 'Manage staff assignments & cross-location booking.'
        : 'View your locations & manage coach assignments.';

  const [tab, setTab] = useState<TabKey>('home');
  const [refreshing, setRefreshing] = useState(false);
  const [checkingEnrollment, setCheckingEnrollment] = useState(false);
  const enrollmentCheck = useRef(false);
  const checkedUser = useRef<string | null>(null);

  // A role can change while a secure on-device session is still valid. Refresh
  // once on Home without logging the owner out or exposing their access token.
  useEffect(() => {
    if (appRole !== 'admin' || !user || checkedUser.current === user.id) return;
    checkedUser.current = user.id;
    void refreshStaffEnrollmentAccess().catch(() => {
      // A manual refresh/open below surfaces errors without interrupting Home.
    });
  }, [appRole, user]);

  const openEnrollment = useCallback(async () => {
    if (enrollmentCheck.current) return;
    enrollmentCheck.current = true;
    setCheckingEnrollment(true);
    try {
      await refreshStaffEnrollmentAccess();
      navigation.navigate('StaffEnrollment');
    } catch (err) {
      Alert.alert('Enrollment access', errorMessage(err));
    } finally {
      enrollmentCheck.current = false;
      setCheckingEnrollment(false);
    }
  }, [navigation]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (user) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: coachKey(user.id) }),
          qc.invalidateQueries({ queryKey: ['staff-locations'] }),
          ...(appRole === 'admin' ? [refreshStaffEnrollmentAccess()] : []),
        ]);
      }
    } catch (err) {
      Alert.alert('Refresh failed', errorMessage(err));
    } finally {
      setRefreshing(false);
    }
  }, [appRole, qc, user]);

  const handleSignOut = useCallback(() => {
    Alert.alert('Sign out?', 'You will need to sign in again to use Clubhouse.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          try {
            await signOut();
          } catch (err) {
            Alert.alert('Sign-out failed', errorMessage(err));
          }
        },
      },
    ]);
  }, []);

  const tabs: { key: TabKey; label: string }[] = useMemo(
    () => [
      { key: 'home', label: 'Home' },
      { key: 'sessions', label: 'Sessions' },
    ],
    [],
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {embeddedInOwner ? (
        <TouchableOpacity
          testID="franchise-back"
          accessibilityRole="button"
          onPress={() => navigation.getParent()?.goBack()}
          style={styles.signOutBtn}
        >
          <Text style={styles.signOutText}>Back to Today</Text>
        </TouchableOpacity>
      ) : null}
      <CoachGreetingHeader firstName={firstName} appRole={appRole} />

      {/* Sub-tab pill bar */}
      <View style={styles.tabBarWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabBar}
        >
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setTab(t.key)}
                style={[styles.pill, active && styles.pillActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={t.label}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Tab body */}
      {tab === 'sessions' ? (
        <SessionsBody />
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.gold}
              colors={[colors.gold]}
            />
          }
        >
          {appRole !== 'parent' && (
            <View style={styles.section}>
              <BookingsStatRow upcomingCount={PLACEHOLDER_UPCOMING_BOOKINGS} />
            </View>
          )}
          <View style={[styles.section, styles.cards]}>
            <CoachActionCard
              title="Send video to family"
              subtitle="Record a video or choose from your library to send."
              icon={Video}
              onPress={() => navigation.navigate('RecordVideo')}
            />
            <CoachActionCard
              title="My Videos"
              subtitle="See videos you've already sent."
              icon={Send}
              onPress={() => navigation.navigate('SentVideos')}
            />
            {appRole !== 'parent' && (
              <>
                {hasStaffEnrollmentRole(session?.access_token) && (
                  <CoachActionCard
                    title="New Family Enrollment"
                    subtitle={checkingEnrollment ? 'Checking your staff access…' : 'Enroll a parent and athlete at the front desk.'}
                    icon={UserPlus}
                    onPress={() => void openEnrollment()}
                  />
                )}
                {canManageLocations && (
                  <CoachActionCard
                    title="Locations"
                    subtitle={locationsCardSubtitle}
                    icon={MapPin}
                    onPress={() => navigation.navigate('LocationsManagement')}
                  />
                )}
                <CoachActionCard
                  title="Assign Drill"
                  subtitle="Send a kid a drill to practice this week."
                  icon={Dumbbell}
                  onPress={() => navigation.navigate('CreateAssignment')}
                />
                <CoachActionCard
                  title="Review Drills"
                  subtitle="Rate and respond to submitted drills."
                  icon={ClipboardCheck}
                  onPress={() => navigation.navigate('ReviewQueue')}
                />
                <CoachActionCard
                  title="Training Checklists"
                  subtitle="Open assigned published lesson checklists on your phone."
                  icon={ClipboardCheck}
                  onPress={() => navigation.navigate('PhoneChecklists')}
                />
              </>
            )}
            <CoachActionCard
              title="Inbox"
              subtitle="Read messages and video clips from families."
              icon={Inbox}
              onPress={() => navigation.navigate('CoachInboxHome')}
            />
            <CoachActionCard
              title="Scan Redemption"
              subtitle="Scan a family's QR code to mark their reward as picked up."
              icon={QrCode}
              onPress={() => navigation.navigate('ScanRedemption')}
            />
          </View>
          <TouchableOpacity onPress={handleSignOut} style={styles.signOutBtn}>
            <Text style={styles.signOutText}>Sign out</Text>
          </TouchableOpacity>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  scroll: { flex: 1 },
  scrollContent: {
    paddingHorizontal: spacing['3xl'],
    paddingBottom: spacing['5xl'],
  },
  section: { marginBottom: spacing['2xl'] },
  cards: { gap: spacing['2xl'] },
  signOutBtn: {
    marginTop: spacing['4xl'],
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing['3xl'],
    alignItems: 'center',
  },
  signOutText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.lg,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  tabBarWrapper: { flexShrink: 0 },
  tabBar: {
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing.base,
    gap: spacing.base,
    alignItems: 'flex-start',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.base,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darker,
  },
  pillActive: { backgroundColor: colors.gold, borderColor: colors.gold },
  pillText: {
    color: colors.textLight,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wide,
    textTransform: 'uppercase',
  },
  pillTextActive: { color: colors.dark },
});
