/**
 * ReviewQueueScreen — coach-side list of drills awaiting review.
 */

import { useNavigation } from '@react-navigation/native';
import { ClipboardCheck } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SkeletonList } from '@/components/ui/Skeleton';
import { useCoachAssignments } from '@/hooks/useCoachAssignments';
import type { CoachInboxStackScreenProps } from '@/navigation/types';
import { CoachBackBar } from '@/screens/Coach/CoachBackBar';
import { fontFamilies, fontSizes, radius, spacing } from '@/theme';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { errorMessage } from '@/utils/error';

type Nav = CoachInboxStackScreenProps<'ReviewQueue'>['navigation'];

function relative(ts: string | null): string {
  if (!ts) return '';
  const ms = Date.now() - new Date(ts).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export default function ReviewQueueScreen() {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const navigation = useNavigation<Nav>();
  const { data, isLoading, isError, error, refetch, isRefetching } =
    useCoachAssignments('submitted');
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setManualRefreshing(true);
    try {
      await refetch();
    } finally {
      setManualRefreshing(false);
    }
  }, [refetch]);

  const refreshControl = (
    <RefreshControl
      refreshing={manualRefreshing || isRefetching}
      onRefresh={onRefresh}
      tintColor={palette.gold}
      colors={[palette.gold]}
    />
  );

  if (isLoading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <CoachBackBar label="Back" title="Review drills" />
        <View style={{ flex: 1, padding: 16 }}><SkeletonList rows={5} tone={{ bone: palette.hairline, surface: palette.card }} /></View>
      </SafeAreaView>
    );
  }

  if (isError) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <CoachBackBar label="Back" title="Review drills" />
        <View style={styles.centered}>
          <Text style={styles.errorTitle}>Couldn&apos;t load reviews</Text>
          <Text style={styles.muted}>{errorMessage(error)}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const rows = data ?? [];

  if (rows.length === 0) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID="review-queue-screen">
        <CoachBackBar label="Back" title="Review drills" />
        <FlatList
          data={[]}
          keyExtractor={() => 'noop'}
          renderItem={() => null}
          refreshControl={refreshControl}
          contentContainerStyle={styles.centered}
          ListEmptyComponent={
            <View style={styles.centered}>
              <View style={styles.emptyIconWrap}>
                <ClipboardCheck size={32} color={palette.gold} />
              </View>
              <Text style={styles.emptyTitle}>All caught up</Text>
              <Text style={styles.muted}>No drills are waiting on your review.</Text>
            </View>
          }
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID="review-queue-screen">
      <CoachBackBar label="Back" title="Review drills" />
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={refreshControl}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.row}
            onPress={() =>
              navigation.navigate('ReviewAssignment', { assignmentId: item.id })
            }
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
              <Text style={styles.rowMeta}>
                {item.kid ? `${item.kid.first_name} ${item.kid.last_name}` : 'Kid'} ·
                {' '}submitted {relative(item.submitted_at)}
              </Text>
            </View>
            <Text style={styles.rowAction}>Review</Text>
          </TouchableOpacity>
        )}
      />
    </SafeAreaView>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: palette.canvas },
    list: { padding: spacing['3xl'], gap: spacing.lg },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing['4xl'],
    },
    emptyIconWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing['2xl'],
    },
    emptyTitle: {
      fontFamily: fontFamilies.interBold,
      fontSize: fontSizes.xl,
      color: palette.ink,
      marginBottom: spacing.sm,
    },
    muted: {
      fontFamily: fontFamilies.interRegular,
      fontSize: fontSizes.md,
      color: palette.muted,
      textAlign: 'center',
    },
    errorTitle: {
      fontFamily: fontFamilies.interBold,
      fontSize: fontSizes.xl,
      color: palette.danger,
      marginBottom: spacing.lg,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
      backgroundColor: palette.card,
      borderColor: palette.hairline,
      borderWidth: 1,
      borderRadius: radius['2xl'],
      paddingVertical: spacing.lg,
      paddingHorizontal: spacing.xl,
    },
    rowTitle: {
      fontFamily: fontFamilies.interBold,
      fontSize: fontSizes.lg,
      color: palette.ink,
    },
    rowMeta: {
      fontFamily: fontFamilies.interRegular,
      fontSize: fontSizes.sm,
      color: palette.muted,
      marginTop: spacing.xs,
    },
    rowAction: {
      fontFamily: fontFamilies.interBold,
      fontSize: fontSizes.sm,
      color: palette.gold,
      textTransform: 'uppercase',
    },
  });
}
