import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { gymWallDate } from '@/utils/gymTime';
import { SkeletonCards, SkeletonTiles } from '@/components/ui/Skeleton';
import { getFamilyCoachingRecords } from '@/api/coaching';
import type { FamilyUpcomingCamp } from '@/api/homeFeed';
import KidSwitcherSheet from '@/components/ui/KidSwitcherSheet';
import { useAssignments } from '@/hooks/useAssignments';
import { useAuth } from '@/hooks/useAuth';
import {
  homeFeedKeys,
  useFamilyAnnouncements,
  useFamilyUpcomingCamps,
} from '@/hooks/useHomeFeed';
import { useLeaderboard } from '@/hooks/useLeaderboard';
import { useMembership } from '@/hooks/useMembership';
import { useProducts } from '@/hooks/useProducts';
import { useSelectedKid } from '@/hooks/useSelectedKid';
import { personalBestsKeys, useLatestPersonalBest } from '@/hooks/useSwings';
import { upcomingSessionKey, useUpcomingSession } from '@/hooks/useUpcomingSession';
import type { HomeStackScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing } from '@/theme';

import AnnouncementsAndCampsSection from './components/AnnouncementsAndCampsSection';
import CampCheckoutSheet from './components/CampCheckoutSheet';
import CoachMessageToast from './components/CoachMessageToast';
import EmptyHomeCard from './components/EmptyHomeCard';
import FailedPaymentCard from './components/FailedPaymentCard';
import HeroCard from './components/HeroCard';
import HomeAssignmentsCard from './components/HomeAssignmentsCard';
import HomeHeader from './components/HomeHeader';
import MetricExplanationSheet, { type MetricKey } from './components/MetricExplanationSheet';
import StatTilesRow from './components/StatTilesRow';
import UpcomingSessionCard from './components/UpcomingSessionCard';
import { styles } from './styles';

type Nav = HomeStackScreenProps<'HomeMain'>['navigation'];

export default function HomeScreen() {
  const tabBarHeight = useBottomTabBarHeight();
  const navigation = useNavigation<Nav>();
  const [refreshing, setRefreshing] = useState(false);
  const [switcherVisible, setSwitcherVisible] = useState(false);
  const [paymentAlertDismissed, setPaymentAlertDismissed] = useState(false);
  const [activeMetric, setActiveMetric] = useState<MetricKey | null>(null);
  const [selectedCamp, setSelectedCamp] = useState<FamilyUpcomingCamp | null>(null);
  const qc = useQueryClient();
  const { user } = useAuth();

  const { kid, kids, loading: familyLoading, selectedKidId, setSelectedKid } = useSelectedKid();
  const { membership, refresh: refreshMembership } = useMembership();

  // Re-fetch membership on focus so the payment_failed_at banner clears
  // immediately after returning from PaymentMethodScreen.
  useFocusEffect(
    useCallback(() => {
      void refreshMembership();
    }, [refreshMembership]),
  );

  const showEmpty = !kid && !familyLoading;
  const { session: upcoming, loading: upcomingLoading } = useUpcomingSession(kid?.id);
  const { data: assignments } = useAssignments(kid?.id, ['pending']);
  const { data: latestPr } = useLatestPersonalBest(kid?.id);
  const { data: products } = useProducts();
  const { data: leaderboard } = useLeaderboard();
  const { data: announcements } = useFamilyAnnouncements(!!user?.id);
  const { data: upcomingCamps } = useFamilyUpcomingCamps(kid?.id);
  const { data: coachingRecords } = useQuery({
    queryKey: ['family-coaching-records', user?.id, kid?.id],
    queryFn: () => getFamilyCoachingRecords(kid!.id),
    enabled: !!user?.id && !!kid?.id,
    staleTime: 45_000,
  });
  const unratedLessons = coachingRecords?.lessons.filter((l) => !l.rating) ?? [];

  const { nextReward, claimableCount } = useMemo(() => {
    if (!products || !kid) return { nextReward: null, claimableCount: 0 };
    const balance = kid.points_balance ?? 0;
    const redeemable = products.filter(
      (p) =>
        p.is_redeemable &&
        p.points_cost != null &&
        (p.inventory_count === null || p.inventory_count > 0),
    );
    const claimable = redeemable.filter((p) => (p.points_cost ?? 0) <= balance);
    const upcoming = redeemable
      .filter((p) => (p.points_cost ?? 0) > balance)
      .sort((a, b) => (a.points_cost ?? 0) - (b.points_cost ?? 0));
    const highest = [...redeemable].sort(
      (a, b) => (b.points_cost ?? 0) - (a.points_cost ?? 0),
    );
    return {
      nextReward: upcoming[0] ?? highest[0] ?? null,
      claimableCount: claimable.length,
    };
  }, [products, kid]);

  const rank = useMemo(() => {
    if (!leaderboard || !kid) return null;
    const row = leaderboard.find((r) => r.kidId === kid.id);
    return row?.rank ?? null;
  }, [leaderboard, kid]);

  const exitVeloMph =
    latestPr && latestPr.metric === 'exit_velocity_mph' ? Number(latestPr.value) : null;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        user ? qc.invalidateQueries({ queryKey: ['family', user.id] }) : Promise.resolve(),
        kid ? qc.invalidateQueries({ queryKey: upcomingSessionKey(kid.id) }) : Promise.resolve(),
        kid ? qc.invalidateQueries({ queryKey: ['assignments', kid.id] }) : Promise.resolve(),
        kid
          ? qc.invalidateQueries({ queryKey: personalBestsKeys.latestByKid(kid.id) })
          : Promise.resolve(),
        qc.invalidateQueries({ queryKey: ['products'] }),
        qc.invalidateQueries({ queryKey: ['leaderboard'] }),
        qc.invalidateQueries({ queryKey: homeFeedKeys.announcements }),
        kid ? qc.invalidateQueries({ queryKey: homeFeedKeys.upcomingCamps(kid.id) }) : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [qc, user, kid]);

  const handleCampEnrolled = useCallback(() => {
    if (!kid) return;
    void Promise.all([
      qc.invalidateQueries({ queryKey: homeFeedKeys.upcomingCamps(kid.id) }),
      qc.invalidateQueries({ queryKey: upcomingSessionKey(kid.id) }),
      qc.invalidateQueries({ queryKey: ['bookings'] }),
    ]);
  }, [qc, kid]);

  const handleUpcomingSessionPress = useCallback(() => {
    if (upcoming) {
      navigation.navigate('Me', {
        screen: 'BookingDetail',
        params: { bookingId: upcoming.id },
      });
    } else {
      navigation.navigate('Book');
    }
  }, [navigation, upcoming]);

  const handleAddAthlete = () => {
    navigation.navigate('AddKid', { fromMe: false });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <HomeHeader
        kidFirstName={kid?.first_name ?? 'CHAMP'}
        multipleKids={kids.length > 1}
        onSwitchPress={() => setSwitcherVisible(true)}
      />
      <CoachMessageToast />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: tabBarHeight + spacing['4xl'] },
        ]}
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
        {kid ? (
          <>
            {membership &&
            membership.status !== 'cancelled' &&
            membership.status !== 'pending_enrollment' &&
            (membership.status === 'payment_overdue' || !!membership.payment_failed_at) &&
            !paymentAlertDismissed ? (
              <View style={styles.section}>
                <FailedPaymentCard
                  onPress={() =>
                    navigation.navigate('Me', {
                      screen: 'PaymentMethod',
                    })
                  }
                  onDismiss={() => setPaymentAlertDismissed(true)}
                />
              </View>
            ) : null}

            {/* Upcoming Sessions — front and center near the top of Home */}
            <View style={styles.section}>
              {upcomingLoading ? (
                <SkeletonCards count={1} lines={1} />
              ) : (
              <UpcomingSessionCard
                date={upcoming ? gymWallDate(upcoming.scheduledStart, upcoming.timeZone) : undefined}
                durationMinutes={upcoming?.durationMinutes}
                coachName={upcoming?.coachName}
                location={upcoming?.locationName}
                onPress={handleUpcomingSessionPress}
              />
              )}
            </View>

            <View style={styles.section}>
              <HeroCard
                pointsBalance={kid.points_balance}
                nextRewardName={nextReward?.name ?? null}
                nextRewardCost={nextReward?.points_cost ?? null}
                claimableCount={claimableCount}
                onPress={() => navigation.navigate('Earn', { screen: 'EarnHome' })}
              />
            </View>

            <View style={styles.section}>
              <StatTilesRow
                currentStreakDays={kid.current_streak_days}
                rank={rank}
                exitVeloMph={exitVeloMph}
                onMetricPress={setActiveMetric}
              />
            </View>

            {unratedLessons.length > 0 ? (
              <View style={styles.section}>
                <Pressable
                  onPress={() => navigation.navigate('Me', { screen: 'FamilyCoaching' })}
                  style={({ pressed }) => [ratingCardStyles.card, pressed && ratingCardStyles.pressed]}
                >
                  <View style={ratingCardStyles.iconWrap}>
                    <Text style={ratingCardStyles.star}>★</Text>
                  </View>
                  <View style={ratingCardStyles.body}>
                    <Text style={ratingCardStyles.eyebrow}>RATE YOUR LESSON</Text>
                    <Text style={ratingCardStyles.title} numberOfLines={1}>
                      {unratedLessons[0].type_name} with {unratedLessons[0].instructor}
                    </Text>
                    <Text style={ratingCardStyles.subtitle}>Tap to leave a rating</Text>
                  </View>
                </Pressable>
              </View>
            ) : null}

            {assignments && assignments.some((a) => a.status === 'pending') ? (
              <View style={styles.section}>
                <HomeAssignmentsCard
                  assignments={assignments}
                  onPress={() =>
                    navigation.navigate('Work', {
                      screen: 'WorkHome',
                      params: { initialSubTab: 'assign' },
                    })
                  }
                />
              </View>
            ) : null}

            <View style={styles.section}>
              <AnnouncementsAndCampsSection
                announcements={announcements ?? []}
                camps={upcomingCamps ?? []}
                onSelectCamp={setSelectedCamp}
              />
            </View>
          </>
        ) : showEmpty ? (
          <View style={styles.section}>
            <EmptyHomeCard onAddKid={() => navigation.navigate('AddKid')} />
          </View>
        ) : (
          <View style={[styles.section, { gap: spacing.xl }]}>
            <SkeletonCards count={1} lines={1} />
            <SkeletonCards count={1} lines={3} />
            <SkeletonTiles count={3} height={88} />
            <SkeletonCards count={2} />
          </View>
        )}
      </ScrollView>

      <KidSwitcherSheet
        visible={switcherVisible}
        kids={kids}
        selectedKidId={selectedKidId}
        onSelect={setSelectedKid}
        onAddAthlete={handleAddAthlete}
        onClose={() => setSwitcherVisible(false)}
      />

      {kid ? (
        <>
          <MetricExplanationSheet
            metric={activeMetric}
            currentStreakDays={kid.current_streak_days}
            rank={rank}
            exitVeloMph={exitVeloMph}
            onClose={() => setActiveMetric(null)}
          />
          <CampCheckoutSheet
            camp={selectedCamp}
            kidId={kid.id}
            kidFirstName={kid.first_name}
            onClose={() => setSelectedCamp(null)}
            onEnrolled={handleCampEnrolled}
          />
        </>
      ) : null}
    </SafeAreaView>
  );
}

const ratingCardStyles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: spacing.lg,
    padding: spacing.xl,
    borderRadius: radius['3xl'],
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.borderGold,
    alignItems: 'center',
  },
  pressed: { opacity: 0.85 },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: radius.lg,
    backgroundColor: colors.dark,
    borderWidth: 1,
    borderColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  star: {
    fontSize: 22,
    color: colors.gold,
  },
  body: { flex: 1 },
  eyebrow: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: 1.2,
  },
  title: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.md,
    color: colors.textOnDark,
    marginTop: spacing.xs,
  },
  subtitle: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    marginTop: spacing.xs,
  },
});
