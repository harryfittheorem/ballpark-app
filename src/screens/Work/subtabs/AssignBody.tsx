import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Dumbbell } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { SkeletonCards, SkeletonList } from '@/components/ui/Skeleton';
import type { AssignmentWithRefs } from '@/api/assignments';
import { useAssignments } from '@/hooks/useAssignments';
import { homeworkKeys, useSyncSessionHomework } from '@/hooks/useHomework';
import { useSelectedKid } from '@/hooks/useSelectedKid';
import { personalBestsKeys } from '@/hooks/useSwings';
import type { WorkStackScreenProps } from '@/navigation/types';
import AssignmentRow from '@/screens/Work/components/AssignmentRow';
import DataPersonalBestSection from '@/screens/Work/components/DataPersonalBestSection';
import HomeworkSelfCheckCard from '@/screens/Work/components/HomeworkSelfCheckCard';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { todayLocalIso } from '@/utils/date';
import { errorMessage } from '@/utils/error';

type Nav = WorkStackScreenProps<'WorkHome'>['navigation'];
type Section = { title: string; data: AssignmentWithRefs[] };

export default function AssignBody() {
  const navigation = useNavigation<Nav>();
  const qc = useQueryClient();
  const { kid, loading: familyLoading } = useSelectedKid();
  const { data, isPending, isError, error, refetch } = useAssignments(kid?.id);
  const { data: sessionSync, refetch: refetchSessionSync } = useSyncSessionHomework(kid?.id);
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const sections = useMemo<Section[]>(() => {
    const all = data ?? [];
    const todayIso = todayLocalIso();
    const dueNow = all.filter(
      (a) => a.status === 'pending' && (!a.due_date || a.due_date <= todayIso),
    );
    const upcoming = all.filter(
      (a) => a.status === 'pending' && !!a.due_date && a.due_date > todayIso,
    );
    const submitted = all.filter((a) => a.status === 'submitted');
    const done = all.filter((a) => a.status === 'reviewed');
    return [
      { title: 'Due now', data: dueNow },
      { title: 'Upcoming', data: upcoming },
      { title: 'Submitted', data: submitted },
      { title: 'Done', data: done },
    ].filter((s) => s.data.length > 0);
  }, [data]);

  const onRefresh = useCallback(async () => {
    setManualRefreshing(true);
    try {
      await Promise.all([
        refetch(),
        refetchSessionSync(),
        kid?.id
          ? qc.invalidateQueries({ queryKey: personalBestsKeys.byKid(kid.id) })
          : Promise.resolve(),
        qc.invalidateQueries({ queryKey: homeworkKeys.promptOptions }),
      ]);
    } finally {
      setManualRefreshing(false);
    }
  }, [refetch, refetchSessionSync, qc, kid?.id]);

  const refreshControl = (
    <RefreshControl
      refreshing={manualRefreshing}
      onRefresh={onRefresh}
      tintColor={colors.gold}
      colors={[colors.gold]}
    />
  );

  if (!kid && !familyLoading) {
    return (
      <Empty
        title="No athlete selected"
        body="Add your kid on the Home tab to view personal bests and automated homework."
      />
    );
  }
  if (familyLoading) {
    return (
      <View style={{ flex: 1, padding: 16 }}><View style={{ gap: 12 }}><SkeletonCards count={1} media={90} /><SkeletonList rows={4} /></View></View>
    );
  }

  const listHeader = kid ? (
    <View>
      <DataPersonalBestSection
        kidId={kid.id}
        onOpenSwing={(swingId) => navigation.navigate('SwingDetail', { swingId })}
      />

      {sessionSync ? (
        <View style={styles.sessionBanner}>
          <View style={styles.sessionIconWrap}>
            <CalendarCheck size={16} color={colors.gold} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.sessionTitle}>
              {sessionSync.completedSessions === 0
                ? 'No completed sessions yet'
                : `Completed Sessions: ${sessionSync.completedSessions}`}
            </Text>
            <Text style={styles.sessionSub}>
              {sessionSync.newlyAssignedCount > 0
                ? `${sessionSync.newlyAssignedCount} new session-milestone ${sessionSync.newlyAssignedCount === 1 ? 'drill' : 'drills'} assigned!`
                : sessionSync.nextMilestoneSession
                  ? `Next automatic drill unlocks at Session #${sessionSync.nextMilestoneSession}`
                  : 'All current session-milestone drills unlocked'}
            </Text>
          </View>
        </View>
      ) : null}

      <HomeworkSelfCheckCard
        kidId={kid.id}
        onOpenAssignment={(assignmentId) =>
          navigation.navigate('AssignmentDetail', { assignmentId })
        }
      />

      {isPending ? (
        <SkeletonList rows={3} />
      ) : null}

      {isError ? (
        <View style={styles.inlineError}>
          <Text style={styles.errorTitle}>Couldn&apos;t load homework</Text>
          <Text style={styles.emptyBody}>{errorMessage(error)}</Text>
        </View>
      ) : null}
    </View>
  ) : null;

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item.id}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.listContent}
      refreshControl={refreshControl}
      ListHeaderComponent={listHeader}
      ListEmptyComponent={
        !isPending && !isError ? (
          <View style={styles.emptyInline}>
            <View style={styles.emptyIconWrap}>
              <Dumbbell size={26} color={colors.gold} />
            </View>
            <Text style={styles.emptyTitle}>No homework assigned yet</Text>
            <Text style={styles.emptyBody}>
              Choose what you worked on or what you&apos;re struggling with above to unlock tailored drills right away, or pull down to refresh.
            </Text>
          </View>
        ) : null
      }
      renderSectionHeader={({ section }) => (
        <Text style={styles.sectionHeader}>{section.title}</Text>
      )}
      renderItem={({ item }) => (
        <View style={styles.rowWrap}>
          <AssignmentRow
            assignment={item}
            onPress={() =>
              navigation.navigate('AssignmentDetail', { assignmentId: item.id })
            }
          />
          {item.status === 'reviewed' && item.feedback ? (
            <View style={styles.feedbackQuote}>
              <Text style={styles.feedbackText} numberOfLines={2}>
                &ldquo;{item.feedback}&rdquo;
              </Text>
            </View>
          ) : null}
        </View>
      )}
    />
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.centered}>
      <View style={styles.emptyIconWrap}>
        <Dumbbell size={32} color={colors.gold} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  listContent: { paddingHorizontal: spacing['3xl'], paddingBottom: spacing['6xl'] },
  sessionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.base,
    backgroundColor: colors.darker,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    marginBottom: spacing.lg,
  },
  sessionIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.darkest,
    borderWidth: 1,
    borderColor: colors.borderGold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.md,
    color: colors.textOnDark,
    letterSpacing: tracking.wide,
  },
  sessionSub: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    color: colors.textLight,
    marginTop: 2,
  },
  sectionHeader: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
    textTransform: 'uppercase',
    letterSpacing: tracking.wider,
    marginTop: spacing.lg,
    marginBottom: spacing.base,
  },
  rowWrap: { marginBottom: spacing.lg },
  feedbackQuote: {
    marginTop: spacing.xs,
    marginLeft: spacing['3xl'],
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.base,
    borderLeftWidth: 2,
    borderLeftColor: colors.gold,
  },
  feedbackText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    fontStyle: 'italic',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['4xl'],
  },
  inlineLoading: {
    paddingVertical: spacing['2xl'],
    alignItems: 'center',
  },
  inlineError: {
    paddingVertical: spacing['2xl'],
    alignItems: 'center',
  },
  emptyInline: {
    alignItems: 'center',
    paddingVertical: spacing['3xl'],
    paddingHorizontal: spacing.xl,
  },
  emptyIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.borderGold,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  emptyTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.gold,
    marginBottom: spacing.xs,
  },
  emptyBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    color: colors.danger,
    marginBottom: spacing.xs,
  },
});
