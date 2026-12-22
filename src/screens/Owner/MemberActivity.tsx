import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { evPerformance } from '@/owner/memberDetail';
import {
  ACTIVITY_FILTERS,
  ACTIVITY_MORE,
  ACTIVITY_PAGE,
  activityView,
  type ActivityFilter,
} from '@/owner/profileTimeline';
import type { ActivityTimelineItem, MemberDetailData } from '@/owner/types';
import { fontFamilies } from '@/theme';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';

import { Pill } from './chrome';

const BOOKING_STATUS: Record<string, string> = {
  completed: 'Completed',
  confirmed: 'Scheduled',
  pending: 'Scheduled',
  no_show: 'No-show',
  cancelled: 'Cancelled',
};

export function MemberEvPerformance({ detail }: { detail: MemberDetailData }) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const ev = evPerformance(detail);
  if (!ev) return null;
  return (
    <View testID="profile-ev-performance">
      <Text style={[styles.section, styles.head]}>EV Performance</Text>
      <View style={[styles.card, styles.stats]}>
        {[
          { label: 'Avg Exit Velo', value: ev.averageEv, note: 'Most recent session' },
          { label: 'Best Peak EV', value: ev.bestPeakEv, note: 'All-time best' },
          { label: 'Sessions', value: String(ev.sessions), note: 'Re-evals recorded' },
        ].map((stat) => (
          <View key={stat.label} style={styles.stat}>
            <Text style={styles.label}>{stat.label}</Text>
            <Text style={styles.value}>{stat.value}</Text>
            <Text style={styles.meta}>{stat.note}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function MemberActivityTimeline({ items }: { items: ActivityTimelineItem[] }) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [limit, setLimit] = useState(ACTIVITY_PAGE);
  const { visible, remaining, counts } = activityView(items, filter, limit);
  const filterLabel = ACTIVITY_FILTERS.find((option) => option.key === filter)?.label.toLowerCase();

  return (
    <View testID="profile-timeline">
      <Text style={[styles.section, styles.head]}>Activity Timeline</Text>
      <View style={styles.filters}>
        {ACTIVITY_FILTERS.map((option) => (
          <Pressable
            key={option.key}
            testID={`activity-filter-${option.key}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === option.key }}
            onPress={() => { setFilter(option.key); setLimit(ACTIVITY_PAGE); }}
            style={[styles.filter, filter === option.key && styles.filterOn]}
          >
            <Text style={[styles.filterText, filter === option.key && styles.filterTextOn]}>
              {option.label} {counts[option.key]}
            </Text>
          </Pressable>
        ))}
      </View>
      {visible.length === 0 ? (
        <Text style={[styles.meta, styles.empty]}>
          {filter === 'all' ? 'No activity on record yet.' : `No ${filterLabel} activity on record.`}
        </Text>
      ) : visible.map((item) => {
        const status = item.kind === 'booking' ? BOOKING_STATUS[item.status] : undefined;
        return (
          <View key={item.id} testID={`activity-${item.id}`} style={[styles.card, styles.row]}>
            <View style={styles.flex1}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.tag}>{item.categoryLabel}{status ? ` · ${status}` : ''}</Text>
              <Text style={styles.meta}>{item.subtitle}</Text>
            </View>
            <Text style={styles.meta}>{item.dateLabel}</Text>
          </View>
        );
      })}
      {remaining > 0 ? (
        <View style={styles.more}>
          <Pill
            testID="activity-show-more"
            label={`Show more (${remaining} remaining)`}
            tone="quiet"
            onPress={() => setLimit((current) => current + ACTIVITY_MORE)}
          />
        </View>
      ) : null}
    </View>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    head: { marginHorizontal: 16, marginTop: 18, marginBottom: 8 },
    section: { fontFamily: fontFamilies.interBold, fontSize: 17, color: palette.ink },
    card: { marginHorizontal: 16, marginBottom: 8, backgroundColor: palette.card, borderRadius: 16, padding: 12 },
    stats: { flexDirection: 'row', gap: 10 },
    stat: { flex: 1 },
    label: { fontFamily: fontFamilies.interBold, fontSize: 11, textTransform: 'uppercase', color: palette.muted },
    value: { fontFamily: fontFamilies.interBold, fontSize: 20, color: palette.ink, marginVertical: 2 },
    filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginHorizontal: 16, marginBottom: 8 },
    filter: { minHeight: ownerHit.min, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 999, backgroundColor: palette.quiet },
    filterOn: { backgroundColor: palette.champagne },
    filterText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.secondary },
    filterTextOn: { color: palette.gold },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    flex1: { flex: 1 },
    title: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: palette.ink },
    tag: { fontFamily: fontFamilies.interSemiBold, fontSize: 12, color: palette.gold, marginTop: 2 },
    meta: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.secondary, marginTop: 2 },
    empty: { marginHorizontal: 16 },
    more: { alignItems: 'center', marginTop: 4 },
  });
}
