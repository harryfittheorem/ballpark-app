import { useQuery } from '@tanstack/react-query';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { listReEvaluationsForKid } from '@/api/reEvaluations';
import type { MeStackScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing } from '@/theme';

type Props = MeStackScreenProps<'ReEvalHistory'>;

function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function ReEvalHistoryScreen({ route }: Props) {
  const { kidId } = route.params;

  const { data: evals, isPending, isError, refetch, isFetching } = useQuery({
    queryKey: ['re-evaluations', kidId],
    queryFn: () => listReEvaluationsForKid(kidId),
    enabled: !!kidId,
  });

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        {isPending ? (
          <View style={styles.skeletonStack}>
            <View style={styles.skeleton} />
            <View style={styles.skeleton} />
            <View style={styles.skeleton} />
          </View>
        ) : isError ? (
          <Pressable
            onPress={() => void refetch()}
            disabled={isFetching}
            style={styles.retry}
          >
            <Text style={styles.retryText}>Could not load re-evaluations · Retry</Text>
          </Pressable>
        ) : evals && evals.length > 0 ? (
          <>
            <Text style={styles.count}>{evals.length} RE-EVALUATION{evals.length !== 1 ? 'S' : ''}</Text>
            {evals.map((e, i) => (
              <View key={e.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{formatDate(e.evaluated_on)}</Text>
                  {i === 0 && (
                    <View style={styles.latestBadge}>
                      <Text style={styles.latestBadgeText}>LATEST</Text>
                    </View>
                  )}
                </View>
                {(e.avg_exit_velocity != null || e.peak_exit_velocity != null) && (
                  <View style={styles.evRow}>
                    {e.avg_exit_velocity != null && (
                      <View style={styles.evBlock}>
                        <Text style={styles.evLabel}>AVG EV</Text>
                        <Text style={styles.evValue}>{e.avg_exit_velocity}</Text>
                        <Text style={styles.evUnit}>mph</Text>
                      </View>
                    )}
                    {e.peak_exit_velocity != null && (
                      <View style={styles.evBlock}>
                        <Text style={styles.evLabel}>PEAK EV</Text>
                        <Text style={styles.evValue}>{e.peak_exit_velocity}</Text>
                        <Text style={styles.evUnit}>mph</Text>
                      </View>
                    )}
                  </View>
                )}
                {e.notes ? <Text style={styles.notes}>{e.notes}</Text> : null}
                {e.next_evaluation_date ? (
                  <View style={styles.nextBadge}>
                    <Text style={styles.nextBadgeText}>
                      NEXT EVAL: {formatDate(e.next_evaluation_date)}
                    </Text>
                  </View>
                ) : null}
              </View>
            ))}
          </>
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No Re-Evaluations Yet</Text>
            <Text style={styles.emptyBody}>
              Your coach will record your first re-evaluation during an upcoming session.
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  content: { padding: spacing['3xl'], gap: spacing.md, paddingBottom: spacing['5xl'] },
  count: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: 0.6,
    marginBottom: spacing.sm,
  },
  card: {
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.darker,
    gap: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  cardTitle: {
    color: colors.cream,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
  },
  latestBadge: {
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: radius.full,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  latestBadgeText: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 12,
    letterSpacing: 0.5,
  },
  evRow: {
    flexDirection: 'row',
    gap: spacing['2xl'],
  },
  evBlock: {
    gap: 2,
  },
  evLabel: {
    color: colors.textMuted,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 12,
    letterSpacing: 0.7,
  },
  evValue: {
    color: colors.cream,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
  },
  evUnit: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
  },
  notes: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    lineHeight: 20,
  },
  nextBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  nextBadgeText: {
    color: colors.textLight,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 12,
    letterSpacing: 0.5,
  },
  empty: {
    marginTop: spacing['5xl'],
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing['2xl'],
  },
  emptyTitle: {
    color: colors.cream,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    textAlign: 'center',
  },
  emptyBody: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    textAlign: 'center',
    lineHeight: 22,
  },
  skeletonStack: { gap: spacing.md },
  skeleton: {
    height: 90,
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  retry: { padding: spacing.md, alignItems: 'center' },
  retryText: { color: colors.gold, fontFamily: fontFamilies.interBold },
});
