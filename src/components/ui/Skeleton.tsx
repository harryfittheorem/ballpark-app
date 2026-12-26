/**
 * Loading placeholders. Each preset mirrors the layout of the content that
 * replaces it, so screens do not jump when the data arrives.
 *
 * Dark tones are the default (parent and staff app); owner screens pass
 * `tone` from their palette.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Platform, StyleSheet, View, type DimensionValue } from 'react-native';

import { colors, radius, spacing } from '@/theme';

export type SkeletonTone = { bone: string; surface: string };

const DARK: SkeletonTone = { bone: colors.border, surface: colors.darker };

type Toned = { tone?: SkeletonTone };

/** Pulses its children and announces "Loading" once for screen readers. */
export function SkeletonGroup({ children, testID, padded = false }: { children: ReactNode; testID?: string; padded?: boolean }) {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const useNativeDriver = Platform.OS !== 'web';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver }),
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View
      testID={testID}
      accessible
      accessibilityLabel="Loading"
      accessibilityRole="progressbar"
      style={[styles.group, padded && styles.padded, { opacity }]}
    >
      {children}
    </Animated.View>
  );
}

export function Bone({ width = '100%', height = 14, round = radius.md, tone = DARK }: Toned & { width?: DimensionValue; height?: number; round?: number }) {
  return <View style={{ width, height, borderRadius: round, backgroundColor: tone.bone }} />;
}

/** Rows with an avatar and two lines of text: people, threads, orders. */
export function SkeletonList({ rows = 5, avatar = true, trailing = false, tone = DARK, testID }: Toned & { rows?: number; avatar?: boolean; trailing?: boolean; testID?: string }) {
  return (
    <SkeletonGroup testID={testID}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={[styles.row, { backgroundColor: tone.surface }]}>
          {avatar ? <Bone width={40} height={40} round={20} tone={tone} /> : null}
          <View style={styles.copy}>
            <Bone width={index % 2 ? '45%' : '60%'} height={14} tone={tone} />
            <Bone width={index % 2 ? '80%' : '70%'} height={11} tone={tone} />
          </View>
          {trailing ? <Bone width={44} height={20} round={10} tone={tone} /> : null}
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** Stacked cards, optionally with a media area on top: drills, sessions, camps. */
export function SkeletonCards({ count = 3, media = 0, lines = 2, tone = DARK, testID }: Toned & { count?: number; media?: number; lines?: number; testID?: string }) {
  return (
    <SkeletonGroup testID={testID}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={[styles.card, { backgroundColor: tone.surface }]}>
          {media ? <Bone height={media} round={radius.lg} tone={tone} /> : null}
          <Bone width="55%" height={16} tone={tone} />
          {Array.from({ length: lines }, (_, line) => (
            <Bone key={line} width={line % 2 ? '65%' : '90%'} height={11} tone={tone} />
          ))}
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** Two-column product tiles: rewards and store. */
export function SkeletonGrid({ count = 4, media = 110, tone = DARK }: Toned & { count?: number; media?: number }) {
  return (
    <SkeletonGroup>
      <View style={styles.wrap}>
        {Array.from({ length: count }, (_, index) => (
          <View key={index} style={[styles.tile, { backgroundColor: tone.surface }]}>
            <Bone height={media} tone={tone} />
            <Bone width="75%" tone={tone} />
            <Bone width="40%" height={11} tone={tone} />
          </View>
        ))}
      </View>
    </SkeletonGroup>
  );
}

/** A row of equal blocks: stat tiles, filter pills, dates, time slots. */
export function SkeletonTiles({ count = 3, height = 72, tone = DARK }: Toned & { count?: number; height?: number }) {
  return (
    <SkeletonGroup>
      <View style={styles.tiles}>
        {Array.from({ length: count }, (_, index) => (
          <View key={index} style={styles.flex}>
            <Bone height={height} round={radius.lg} tone={tone} />
          </View>
        ))}
      </View>
    </SkeletonGroup>
  );
}

/** Chat bubbles alternating sides. */
export function SkeletonBubbles({ count = 5, tone = DARK }: Toned & { count?: number }) {
  return (
    <SkeletonGroup>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={index % 2 ? styles.bubbleRight : styles.bubbleLeft}>
          <Bone width={index % 3 ? 180 : 230} height={index % 2 ? 40 : 56} round={radius.xl} tone={tone} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** A record page: title block, detail rows, then the main action. */
export function SkeletonDetail({ media = 0, rows = 4, action = true, tone = DARK }: Toned & { media?: number; rows?: number; action?: boolean }) {
  return (
    <SkeletonGroup padded>
      {media ? <Bone height={media} round={radius.xl} tone={tone} /> : null}
      <Bone width="65%" height={24} tone={tone} />
      <Bone width="40%" height={12} tone={tone} />
      <View style={[styles.card, { backgroundColor: tone.surface }]}>
        {Array.from({ length: rows }, (_, index) => (
          <View key={index} style={styles.between}>
            <Bone width="30%" height={12} tone={tone} />
            <Bone width="45%" height={12} tone={tone} />
          </View>
        ))}
      </View>
      {action ? <Bone height={48} round={radius.lg} tone={tone} /> : null}
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  group: { alignSelf: 'stretch', width: '100%', gap: spacing.md },
  padded: { padding: spacing['2xl'] },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, padding: spacing.lg, borderRadius: radius.xl },
  copy: { flex: 1, gap: spacing.md },
  card: { gap: spacing.lg, padding: spacing.xl, borderRadius: radius.xl },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.lg },
  tile: { width: '48%', gap: spacing.md, padding: spacing.lg, borderRadius: radius.xl },
  tiles: { flexDirection: 'row', gap: spacing.md },
  bubbleLeft: { alignItems: 'flex-start' },
  bubbleRight: { alignItems: 'flex-end' },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
});
