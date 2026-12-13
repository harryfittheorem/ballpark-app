import { Flame, Trophy, X, Zap } from 'lucide-react-native';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';

export type MetricKey = 'streak' | 'rank' | 'exit_velo';

type Props = {
  metric: MetricKey | null;
  currentStreakDays: number;
  rank: number | null;
  exitVeloMph: number | null;
  onClose: () => void;
};

const METRIC_INFO: Record<
  MetricKey,
  {
    eyebrow: string;
    title: string;
    whatItMeans: string;
    howCalculated: string;
  }
> = {
  streak: {
    eyebrow: 'TRAINING CONSISTENCY',
    title: 'Active Streak',
    whatItMeans:
      'Your athlete’s consecutive run of active training days. Staying consistent builds habits and unlocks bonus points.',
    howCalculated:
      'Calculated from completed cage sessions, lessons, and check-ins. Each qualifying activity extends the streak; missing the active window resets it to 0.',
  },
  rank: {
    eyebrow: 'LEADERBOARD STANDING',
    title: 'Clubhouse Rank',
    whatItMeans:
      'Where your athlete currently stands on the Clubhouse leaderboard compared with peers.',
    howCalculated:
      'Ranked by total Clubhouse points earned from attendance, completed drills, homework, and personal bests. Ties are broken by most recent activity.',
  },
  exit_velo: {
    eyebrow: 'BATTED-BALL POWER',
    title: 'Peak Exit Velocity (MPH)',
    whatItMeans:
      'The fastest speed the baseball or softball has come off your athlete’s bat in miles per hour.',
    howCalculated:
      'Taken from your athlete’s highest recorded Exit Velocity personal best synced from HitTrax cage sessions or logged by a coach.',
  },
};

export default function MetricExplanationSheet({
  metric,
  currentStreakDays,
  rank,
  exitVeloMph,
  onClose,
}: Props) {
  if (!metric) return null;

  const info = METRIC_INFO[metric];
  const currentValue =
    metric === 'streak'
      ? `${currentStreakDays} ${currentStreakDays === 1 ? 'day' : 'days'}`
      : metric === 'rank'
        ? rank != null
          ? `#${rank}`
          : 'Not ranked yet'
        : exitVeloMph != null
          ? `${exitVeloMph.toFixed(1)} MPH`
          : 'No data yet';

  const Icon = metric === 'streak' ? Flame : metric === 'rank' ? Trophy : Zap;

  return (
    <Modal visible={!!metric} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.iconWrap}>
                <Icon size={18} color={colors.gold} />
              </View>
              <View>
                <Text style={styles.eyebrow}>{info.eyebrow}</Text>
                <Text style={styles.title}>{info.title}</Text>
              </View>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <X size={20} color={colors.textLight} />
            </Pressable>
          </View>

          <View style={styles.content}>
            <View style={styles.valueBanner}>
              <Text style={styles.valueLabel}>CURRENT</Text>
              <Text style={styles.valueText}>{currentValue}</Text>
            </View>

            <View style={styles.block}>
              <Text style={styles.blockHeading}>What it means</Text>
              <Text style={styles.blockBody}>{info.whatItMeans}</Text>
            </View>

            <View style={styles.block}>
              <Text style={styles.blockHeading}>How it’s calculated</Text>
              <Text style={styles.blockBody}>{info.howCalculated}</Text>
            </View>

            <Button label="Got it" onPress={onClose} fullWidth />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheet: {
    backgroundColor: colors.darker,
    borderTopLeftRadius: radius['3xl'],
    borderTopRightRadius: radius['3xl'],
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.borderGold,
    paddingBottom: spacing['5xl'],
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing['2xl'],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    flex: 1,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: radius.xl,
    backgroundColor: 'rgba(232,167,71,0.12)',
    borderWidth: 1,
    borderColor: colors.borderGold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: tracking.wider,
  },
  title: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.textOnDark,
    marginTop: 2,
  },
  closeBtn: {
    padding: spacing.xs,
  },
  content: {
    padding: spacing['3xl'],
    gap: spacing['2xl'],
  },
  valueBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.dark,
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.lg,
  },
  valueLabel: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    letterSpacing: tracking.wide,
  },
  valueText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['2xl'],
    color: colors.gold,
  },
  block: {
    gap: spacing.xs,
  },
  blockHeading: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
    color: colors.textOnDark,
  },
  blockBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    color: colors.textLight,
    lineHeight: 21,
  },
});
