import { Award, ChevronRight, Star } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { PersonalBest } from '@/api/swings';
import { usePersonalBestsForKid } from '@/hooks/useSwings';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';

const ALLOWED_METRICS = ['exit_velocity_mph', 'distance_ft'] as const;
type AllowedMetric = (typeof ALLOWED_METRICS)[number];

const METRIC_META: Record<AllowedMetric, { label: string; unit: string }> = {
  exit_velocity_mph: { label: 'EXIT VELOCITY', unit: 'MPH' },
  distance_ft: { label: 'DISTANCE', unit: 'FT' },
};

function formatMetricValue(metric: AllowedMetric, value: number): string {
  if (metric === 'distance_ft') return Math.round(value).toString();
  return Number(value).toFixed(1);
}

function formatTimeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days < 1) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

type Props = {
  kidId: string | null | undefined;
  onOpenSwing?: (swingId: string) => void;
};

/**
 * Personal Best section inside the Data tab.
 * Shows Exit Velocity and Distance only (explicitly excluding Launch Angle
 * and Contact Rate) with navigation to Swing Detail when a swing_id exists.
 */
export default function DataPersonalBestSection({ kidId, onOpenSwing }: Props) {
  const { data: prs } = usePersonalBestsForKid(kidId);

  const byMetric: Partial<Record<AllowedMetric, PersonalBest>> = {};
  for (const pr of prs ?? []) {
    if (pr.metric === 'exit_velocity_mph' || pr.metric === 'distance_ft') {
      const existing = byMetric[pr.metric];
      if (!existing || Number(pr.value) > Number(existing.value)) {
        byMetric[pr.metric] = pr;
      }
    }
  }

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeaderRow}>
        <Award size={15} color={colors.gold} />
        <Text style={styles.sectionTitle}>PERSONAL BESTS</Text>
      </View>

      <View style={styles.grid}>
        {ALLOWED_METRICS.map((metric) => {
          const pr = byMetric[metric] ?? null;
          const meta = METRIC_META[metric];
          const canNavigate = !!pr?.swing_id && !!onOpenSwing;

          const cardInner = (
            <>
              <View style={styles.tileTopRow}>
                <Text style={styles.tileLabel}>{meta.label}</Text>
                {pr ? (
                  <View style={styles.prPill}>
                    <Star size={9} color={colors.dark} fill={colors.dark} />
                    <Text style={styles.prPillText}>PR</Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.valueRow}>
                <Text style={styles.value}>
                  {pr ? formatMetricValue(metric, Number(pr.value)) : '—'}
                </Text>
                <Text style={styles.unit}>{meta.unit}</Text>
              </View>

              <View style={styles.tileFooter}>
                <Text style={styles.dateText} numberOfLines={1}>
                  {pr ? formatTimeAgo(pr.achieved_at) : 'No HitTrax PR yet'}
                </Text>
                {canNavigate ? <ChevronRight size={14} color={colors.gold} /> : null}
              </View>
            </>
          );

          return canNavigate ? (
            <Pressable
              key={metric}
              onPress={() => onOpenSwing(pr.swing_id as string)}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`${meta.label} personal best ${formatMetricValue(metric, Number(pr.value))} ${meta.unit}`}
            >
              {cardInner}
            </Pressable>
          ) : (
            <View key={metric} style={styles.tile}>
              {cardInner}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: spacing.lg,
    marginBottom: spacing.lg,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.base,
  },
  sectionTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
    letterSpacing: tracking.wider,
  },
  grid: {
    flexDirection: 'row',
    gap: spacing.base,
  },
  tile: {
    flex: 1,
    backgroundColor: colors.darker,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
  },
  pressed: { opacity: 0.85 },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  tileLabel: {
    color: colors.textMuted,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    letterSpacing: tracking.wide,
  },
  prPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: radius.full,
    backgroundColor: colors.gold,
  },
  prPillText: {
    color: colors.dark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 10,
    letterSpacing: tracking.wide,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
  value: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['3xl'],
    lineHeight: fontSizes['3xl'] + 4,
  },
  unit: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wide,
  },
  tileFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  dateText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    flex: 1,
  },
});
