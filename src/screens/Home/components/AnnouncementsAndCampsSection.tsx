import { Calendar, CheckCircle2, ChevronRight, Megaphone, Pin, Sparkles, Users } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { gymWallDate } from '@/utils/gymTime';
import { useGymZones } from '@/hooks/useGymZones';
import type {
  AnnouncementCategory,
  FamilyAnnouncement,
  FamilyUpcomingCamp,
} from '@/api/homeFeed';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';

type Props = {
  announcements: FamilyAnnouncement[];
  camps: FamilyUpcomingCamp[];
  onSelectCamp: (camp: FamilyUpcomingCamp) => void;
};

const CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  announcement: 'ANNOUNCEMENT',
  location_update: 'LOCATION UPDATE',
  news: 'NEWS',
  camp: 'FEATURED CAMP',
};

function formatRelativeDate(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diffHours = Math.floor((Date.now() - then) / (1000 * 60 * 60));
  if (diffHours < 1) return 'Just now';
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatCampDateRange(camp: FamilyUpcomingCamp, timeZone: string): string {
  if (!camp.days.length) return 'Dates TBA';
  const first = gymWallDate(camp.days[0].starts_at, timeZone);
  const last = gymWallDate(camp.days[camp.days.length - 1].starts_at, timeZone);
  const firstStr = first.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  if (camp.days.length === 1 || first.toDateString() === last.toDateString()) {
    return firstStr;
  }
  const lastStr = last.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${firstStr} – ${lastStr}`;
}

export default function AnnouncementsAndCampsSection({
  announcements,
  camps,
  onSelectCamp,
}: Props) {
  const zoneOf = useGymZones();
  const campsById = new Map(camps.map((c) => [c.id, c]));
  const hasContent = announcements.length > 0 || camps.length > 0;

  return (
    <View style={styles.container}>
      <View style={styles.sectionHeader}>
        <Megaphone size={15} color={colors.gold} />
        <Text style={styles.sectionTitle}>ANNOUNCEMENTS &amp; UPCOMING CAMPS</Text>
      </View>

      {!hasContent ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>You’re all caught up</Text>
          <Text style={styles.emptyBody}>
            Facility announcements, location updates, and upcoming camps will appear here as soon as your staff publishes them.
          </Text>
        </View>
      ) : null}

      {camps.length > 0 ? (
        <View style={styles.group}>
          {camps.map((camp) => {
            const soldOut = camp.remaining_spots <= 0;
            const priceText = `$${(camp.price_cents / 100).toFixed(2)}`;
            return (
              <Pressable
                key={camp.id}
                onPress={() => onSelectCamp(camp)}
                style={({ pressed }) => [styles.campCard, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`${camp.name}, ${priceText}. Tap to view details and register.`}
              >
                <View style={styles.campTopRow}>
                  <View style={styles.campBadge}>
                    <Sparkles size={11} color={colors.dark} />
                    <Text style={styles.campBadgeText}>
                      UPCOMING {camp.offering_category.toUpperCase()}
                    </Text>
                  </View>
                  <Text style={styles.campPrice}>{priceText}</Text>
                </View>

                <Text style={styles.campTitle}>{camp.name}</Text>

                {camp.description ? (
                  <Text style={styles.campDesc} numberOfLines={2}>
                    {camp.description}
                  </Text>
                ) : null}

                <View style={styles.campMetaRow}>
                  <View style={styles.metaChip}>
                    <Calendar size={12} color={colors.gold} />
                    <Text style={styles.metaChipText}>
                      {formatCampDateRange(camp, zoneOf(camp.location_id))} · {camp.days.length}{' '}
                      {camp.days.length === 1 ? 'day' : 'days'}
                    </Text>
                  </View>
                  <View style={styles.metaChip}>
                    <Users size={12} color={soldOut ? colors.danger : colors.gold} />
                    <Text style={[styles.metaChipText, soldOut && styles.soldOutText]}>
                      {soldOut ? 'Sold out' : `${camp.remaining_spots} spots left`}
                    </Text>
                  </View>
                </View>

                <View style={styles.campFooter}>
                  {camp.already_enrolled ? (
                    <View style={styles.enrolledPill}>
                      <CheckCircle2 size={14} color={colors.gold} />
                      <Text style={styles.enrolledText}>Enrolled</Text>
                    </View>
                  ) : (
                    <View style={styles.ctaRow}>
                      <Text style={styles.ctaText}>
                        {soldOut ? 'View Details' : 'Register & Pay'}
                      </Text>
                      <ChevronRight size={15} color={colors.gold} />
                    </View>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {announcements.length > 0 ? (
        <View style={styles.group}>
          {announcements.map((item) => {
            const linkedCamp = item.camp_event_id ? campsById.get(item.camp_event_id) ?? null : null;
            return (
              <View key={item.id} style={styles.newsCard}>
                <View style={styles.newsTopRow}>
                  <View style={styles.newsBadgeRow}>
                    <View style={styles.categoryPill}>
                      <Text style={styles.categoryText}>{CATEGORY_LABELS[item.category]}</Text>
                    </View>
                    {item.is_pinned ? (
                      <View style={styles.pinBadge}>
                        <Pin size={10} color={colors.gold} />
                        <Text style={styles.pinText}>PINNED</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.dateText}>{formatRelativeDate(item.published_at)}</Text>
                </View>

                <Text style={styles.newsTitle}>{item.title}</Text>
                <Text style={styles.newsBody}>{item.body}</Text>

                {linkedCamp ? (
                  <Pressable
                    onPress={() => onSelectCamp(linkedCamp)}
                    style={({ pressed }) => [styles.linkedCampBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.linkedCampText}>
                      View {linkedCamp.name} · ${(linkedCamp.price_cents / 100).toFixed(2)}
                    </Text>
                    <ChevronRight size={14} color={colors.gold} />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.lg,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  sectionTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
    letterSpacing: tracking.wider,
  },
  group: {
    gap: spacing.md,
  },
  emptyCard: {
    backgroundColor: colors.darker,
    borderRadius: radius['3xl'],
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing['2xl'],
  },
  emptyTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    color: colors.textOnDark,
  },
  emptyBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    marginTop: spacing.xs,
    lineHeight: 20,
  },
  campCard: {
    backgroundColor: colors.darker,
    borderRadius: radius['3xl'],
    borderWidth: 1,
    borderColor: colors.borderGold,
    padding: spacing['2xl'],
    gap: spacing.md,
  },
  pressed: {
    opacity: 0.85,
  },
  campTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  campBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xxs + 1,
    borderRadius: radius.full,
  },
  campBadgeText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.dark,
    letterSpacing: tracking.wide,
  },
  campPrice: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.gold,
  },
  campTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.textOnDark,
  },
  campDesc: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    lineHeight: 19,
  },
  campMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaChipText: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    color: colors.textLight,
  },
  soldOutText: {
    color: colors.danger,
  },
  campFooter: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  enrolledPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  enrolledText: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  ctaText: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
  },
  newsCard: {
    backgroundColor: colors.darker,
    borderRadius: radius['3xl'],
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing['2xl'],
    gap: spacing.sm,
  },
  newsTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  newsBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  categoryPill: {
    backgroundColor: 'rgba(232,167,71,0.12)',
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xxs,
  },
  categoryText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: tracking.wide,
  },
  pinBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  pinText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    color: colors.gold,
    letterSpacing: tracking.wide,
  },
  dateText: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
  },
  newsTitle: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.md,
    color: colors.textOnDark,
  },
  newsBody: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    lineHeight: 20,
  },
  linkedCampBtn: {
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.dark,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderGold,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  linkedCampText: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
    flex: 1,
  },
});
