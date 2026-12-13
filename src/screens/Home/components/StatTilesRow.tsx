import { Flame, Trophy, Zap } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { colors, spacing } from '@/theme';

import type { MetricKey } from './MetricExplanationSheet';
import StatTile from './StatTile';

type Props = {
  currentStreakDays: number;
  rank: number | null;
  exitVeloMph: number | null;
  onMetricPress?: (metric: MetricKey) => void;
};

export default function StatTilesRow({
  currentStreakDays,
  rank,
  exitVeloMph,
  onMetricPress,
}: Props) {
  return (
    <View style={styles.row}>
      <StatTile
        label="STREAK"
        value={currentStreakDays}
        accent="gold"
        icon={<Flame size={12} color={colors.gold} />}
        onPress={onMetricPress ? () => onMetricPress('streak') : undefined}
      />
      <StatTile
        label="RANK"
        value={rank != null ? `#${rank}` : '—'}
        accent="gold"
        icon={<Trophy size={12} color={colors.gold} />}
        onPress={onMetricPress ? () => onMetricPress('rank') : undefined}
      />
      <StatTile
        label="EXIT VELO"
        value={exitVeloMph != null ? `${Math.round(exitVeloMph)}` : '—'}
        accent="gold"
        icon={<Zap size={12} color={colors.gold} />}
        onPress={onMetricPress ? () => onMetricPress('exit_velo') : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.base,
  },
});
