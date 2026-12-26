import * as ImagePicker from 'expo-image-picker';
import {
  Award,
  BookOpen,
  CalendarCheck,
  Camera,
  ChevronRight,
  CreditCard,
  Gauge,
  Gift,
  type LucideIcon,
  LogOut,
  type LucideProps,
  MapPin,
  Ruler,
  Sparkles,
  Star,
  Target,
  Trophy,
  Crown,
  Flame,
  Video,
  GraduationCap,
  BookCheck,
  Activity,
  UserPlus,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SkeletonDetail, SkeletonList } from '@/components/ui/Skeleton';
import { deleteAccount } from '@/api/account';
import { signOut } from '@/api/auth';
import { getFamilyCoachingRecords } from '@/api/coaching';
import { useActiveMembership } from '@/hooks/useActiveMembership';
import { useAuth } from '@/hooks/useAuth';
import { useDeleteKid } from '@/hooks/useFamily';
import {
  useAchievementsCatalog,
  useEarnedAchievements,
} from '@/hooks/useAchievements';
import { useKidAvatarUrls, useUploadKidAvatar } from '@/hooks/useKidAvatars';
import { usePersonalBestsForKid } from '@/hooks/useSwings';
import { useSelectedKid } from '@/hooks/useSelectedKid';
import type { MeStackScreenProps } from '@/navigation/types';
import { usePrimaryLocation } from '@/screens/Book/hooks/usePrimaryLocation';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { errorMessage } from '@/utils/error';
import type { Tables } from '@/types/database';

type Props = MeStackScreenProps<'MeHome'>;
type Kid = Tables<'kids'>;

const ICONS: Record<string, LucideIcon> = {
  Award,
  Sparkles,
  Target,
  Trophy,
  Crown,
  Flame,
  CalendarCheck,
  BookCheck,
  GraduationCap,
  Star,
  Gift,
  Video,
  Activity,
};

type PbMetric =
  | 'exit_velocity_mph'
  | 'distance_ft';

const PB_TILES: Array<{
  metric: PbMetric;
  label: string;
  unit: string;
  icon: LucideIcon;
  digits: number;
}> = [
  { metric: 'exit_velocity_mph', label: 'EXIT VELO', unit: 'MPH', icon: Gauge, digits: 1 },
  { metric: 'distance_ft',       label: 'DISTANCE',  unit: 'FT',  icon: Ruler, digits: 0 },
];

function fmtPb(v: number, digits: number): string {
  if (digits === 0) return Math.round(v).toString();
  return Number(v).toFixed(digits);
}

export default function ProfileScreen({ navigation }: Props) {
  const { user } = useAuth();
  const { family, kid, kids, setSelectedKid, loading: familyLoading } = useSelectedKid();
  const { data: coachingRecords } = useQuery({
    queryKey: ['family-coaching-records', user?.id, kid?.id],
    queryFn: () => getFamilyCoachingRecords(kid!.id),
    enabled: !!user?.id && !!kid?.id,
  });
  const pendingLessonRatings = coachingRecords?.lessons.filter(lesson => !lesson.rating).length ?? 0;
  const deleteKid = useDeleteKid();
  const { data: resolvedAvatarUrls } = useKidAvatarUrls(kids);
  const uploadAvatar = useUploadKidAvatar();
  const [localAvatarUris, setLocalAvatarUris] = useState<Record<string, string>>({});
  const [failedHeaderUri, setFailedHeaderUri] = useState<string | null>(null);

  const { data: primaryLocation } = usePrimaryLocation();

  const { data: activeMembership } = useActiveMembership();

  const { data: prs } = usePersonalBestsForKid(kid?.id);
  const { data: catalog } = useAchievementsCatalog();
  const { data: earned } = useEarnedAchievements(kid?.id);

  const avatarUrls = useMemo(
    () => ({ ...(resolvedAvatarUrls ?? {}), ...localAvatarUris }),
    [resolvedAvatarUrls, localAvatarUris],
  );
  const activeAvatarUri = kid ? (avatarUrls[kid.id] ?? null) : null;
  const showHeaderAvatar = Boolean(activeAvatarUri) && failedHeaderUri !== activeAvatarUri;

  useEffect(() => {
    setFailedHeaderUri(null);
  }, [activeAvatarUri]);

  const pickAndUploadAvatar = useCallback(
    async (source: 'camera' | 'library') => {
      if (!kid || !family || uploadAvatar.isPending) return;
      try {
        if (source === 'camera') {
          const perm = await ImagePicker.requestCameraPermissionsAsync();
          if (!perm.granted) {
            Alert.alert(
              'Camera access needed',
              'Please allow camera access in Settings to take a profile photo.',
            );
            return;
          }
        } else {
          const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!perm.granted) {
            Alert.alert(
              'Photo library access needed',
              'Please allow photo library access in Settings to choose a profile photo.',
            );
            return;
          }
        }

        const pickerOptions: ImagePicker.ImagePickerOptions = {
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.7,
        };
        const picked =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync(pickerOptions)
            : await ImagePicker.launchImageLibraryAsync(pickerOptions);

        if (picked.canceled || !picked.assets?.[0]) return;
        const asset = picked.assets[0];

        const result = await uploadAvatar.mutateAsync({
          familyId: family.id,
          kidId: kid.id,
          uri: asset.uri,
          mimeType: asset.mimeType,
          fileSize: asset.fileSize,
          previousAvatarPath: kid.avatar_url,
        });

        const nextUri = result.signedUrl ?? asset.uri;
        setLocalAvatarUris((prev) => ({ ...prev, [kid.id]: nextUri }));
      } catch (err) {
        Alert.alert('Could not update photo', errorMessage(err));
      }
    },
    [family, kid, uploadAvatar],
  );

  const handleAvatarPress = useCallback(() => {
    if (!kid || !family || uploadAvatar.isPending) return;
    if (Platform.OS === 'web') {
      void pickAndUploadAvatar('library');
      return;
    }
    Alert.alert(
      'Update profile photo',
      `Choose a photo for ${kid.first_name}`,
      [
        { text: 'Take Photo', onPress: () => void pickAndUploadAvatar('camera') },
        { text: 'Choose from Library', onPress: () => void pickAndUploadAvatar('library') },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }, [family, kid, pickAndUploadAvatar, uploadAvatar.isPending]);

  const earnedSet = useMemo(
    () => new Set((earned ?? []).map((e) => e.achievement_id)),
    [earned],
  );

  const prsByMetric = useMemo(() => {
    const map = new Map<string, number>();
    (prs ?? []).forEach((p) => map.set(p.metric, Number(p.value)));
    return map;
  }, [prs]);

  const initial = (kid?.first_name?.[0] ?? user?.email?.[0] ?? '?').toUpperCase();
  const fullName = kid
    ? `${kid.first_name} ${kid.last_name ?? ''}`.trim()
    : (family
        ? `${family.parent_first_name ?? ''} ${family.parent_last_name ?? ''}`.trim()
        : (user?.email ?? 'Profile'));
  const subtitle = kid
    ? [
        kid.age_group ?? null,
        kid.primary_position ?? null,
        kid.jersey_number ? `#${kid.jersey_number}` : null,
      ]
        .filter(Boolean)
        .join(' · ') || 'Athlete'
    : (user?.email ?? '');

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch (err) {
      Alert.alert('Sign-out failed', errorMessage(err));
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete account?',
      "This permanently deletes your family, your kid's stats, bookings, " +
        'orders, and performance history. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteAccount();
              await signOut().catch(() => undefined);
            } catch (err) {
              Alert.alert('Could not delete account', errorMessage(err));
            }
          },
        },
      ],
    );
  };

  if (familyLoading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <SkeletonDetail rows={3} action={false} />
        <View style={{ paddingHorizontal: 16 }}>
          <SkeletonList rows={4} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {/* Header --------------------------------------------------------- */}
        <View style={styles.header}>
          {kid ? (
            <TouchableOpacity
              onPress={handleAvatarPress}
              disabled={uploadAvatar.isPending}
              activeOpacity={0.8}
              style={styles.avatarButton}
              accessibilityRole="button"
              accessibilityLabel={`Change profile photo for ${kid.first_name}`}
              testID="profile-avatar-button"
            >
              <View style={styles.avatarTile}>
                {showHeaderAvatar && activeAvatarUri ? (
                  <Image
                    source={{ uri: activeAvatarUri }}
                    style={styles.avatarImage}
                    resizeMode="cover"
                    onError={() => setFailedHeaderUri(activeAvatarUri)}
                  />
                ) : (
                  <Text style={styles.avatarInitial}>{initial}</Text>
                )}
                {uploadAvatar.isPending ? (
                  <View style={styles.avatarLoadingOverlay}>
                    <ActivityIndicator size="small" color={colors.gold} />
                  </View>
                ) : null}
              </View>
              <View style={styles.avatarEditBadge}>
                <Camera size={14} color={colors.dark} strokeWidth={2.4} />
              </View>
            </TouchableOpacity>
          ) : (
            <View style={[styles.avatarTile, styles.avatarStandalone]}>
              <Text style={styles.avatarInitial}>{initial}</Text>
            </View>
          )}
          <Text style={styles.name}>{fullName}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
          {kid ? (
            <View style={styles.pointsRow}>
              <Trophy size={14} color={colors.gold} />
              <Text style={styles.pointsText}>
                {(kid.points_balance ?? 0).toLocaleString()} pts
              </Text>
            </View>
          ) : null}
        </View>

        {/* Athletes section ------------------------------------------------ */}
        {kids.length > 0 ? (
          <>
            <View style={styles.sectionRow}>
              <Text style={styles.sectionLabel}>ATHLETES</Text>
            </View>
            {kids.map((k) => (
              <KidCard
                key={k.id}
                kid={k}
                avatarUri={avatarUrls[k.id] ?? null}
                isSelected={k.id === kid?.id}
                onSwitch={() => setSelectedKid(k.id)}
                onEdit={() => navigation.navigate('EditKid', { kidId: k.id })}
                onDelete={async () => {
                  if (kids.length === 1) {
                    Alert.alert(
                      'Cannot delete',
                      'You need at least one athlete on your account.',
                    );
                    return;
                  }
                  Alert.alert(
                    `Delete ${k.first_name}?`,
                    'This will permanently remove all of this athlete\u2019s data including stats and bookings. This cannot be undone.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Delete athlete',
                        style: 'destructive',
                        onPress: async () => {
                          try {
                            if (k.id === kid?.id) {
                              const next = kids.find((o) => o.id !== k.id);
                              if (next) setSelectedKid(next.id);
                            }
                            await deleteKid(k.id);
                          } catch (err) {
                            Alert.alert('Could not delete athlete', String(err));
                          }
                        },
                      },
                    ],
                  );
                }}
              />
            ))}
            <TouchableOpacity
              style={styles.addAthleteBtn}
              onPress={() => navigation.navigate('AddKid', { fromMe: true })}
              accessibilityRole="button"
            >
              <View style={styles.addAthleteIcon}>
                <UserPlus size={18} color={colors.gold} />
              </View>
              <Text style={styles.addAthleteText}>Add Another Athlete</Text>
              <ChevronRight size={18} color={colors.gold} />
            </TouchableOpacity>
          </>
        ) : null}

        {/* Personal Bests ------------------------------------------------- */}
        <Text style={styles.sectionLabel}>PERSONAL BESTS</Text>
        <View style={styles.pbGrid}>
          {PB_TILES.map((tile) => {
            const v = prsByMetric.get(tile.metric);
            const Icon = tile.icon;
            return (
              <View key={tile.metric} style={styles.pbTile}>
                <View style={styles.pbHeader}>
                  <Icon size={14} color={colors.gold} />
                  <Text style={styles.pbLabel}>{tile.label}</Text>
                </View>
                <View style={styles.pbValueRow}>
                  <Text style={styles.pbValue}>
                    {v == null ? '—' : fmtPb(v, tile.digits)}
                  </Text>
                  <Text style={styles.pbUnit}>{tile.unit}</Text>
                </View>
              </View>
            );
          })}
        </View>

        {/* Achievements --------------------------------------------------- */}
        <View style={styles.sectionRow}>
          <Text style={styles.sectionLabel}>ACHIEVEMENTS</Text>
          <Text style={styles.sectionCount}>
            {earnedSet.size}/{(catalog ?? []).length}
          </Text>
        </View>
        <View style={styles.badgeGrid}>
          {(catalog ?? []).map((a) => {
            const Icon = ICONS[a.icon] ?? Sparkles;
            const isEarned = earnedSet.has(a.id);
            return (
              <TouchableOpacity
                key={a.id}
                style={[styles.badge, isEarned ? styles.badgeEarned : styles.badgeLocked]}
                onPress={() =>
                  Alert.alert(
                    isEarned ? a.name : 'Achievement locked',
                    isEarned
                      ? `${a.description}\n\n+${a.points_bonus} pts`
                      : `${a.name}: ${a.description}`,
                  )
                }
              >
                <Icon
                  size={26}
                  color={isEarned ? colors.dark : colors.textMuted}
                  strokeWidth={2.2}
                />
                <Text
                  numberOfLines={2}
                  style={[
                    styles.badgeName,
                    isEarned ? styles.badgeNameEarned : styles.badgeNameLocked,
                  ]}
                >
                  {a.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Settings list -------------------------------------------------- */}
        <Text style={styles.sectionLabel}>SETTINGS</Text>
        <Row
          icon={CalendarCheck}
          label="Book a session"
          onPress={() => navigation.navigate('Book')}
        />
        <Row
          icon={BookOpen}
          label="Bookings"
          onPress={() => navigation.navigate('BookingsList')}
        />
        <Row
          icon={Star}
          label="Game stats & lesson ratings"
          subtitle={pendingLessonRatings > 0
            ? `${pendingLessonRatings} completed lesson${pendingLessonRatings !== 1 ? 's' : ''} to rate`
            : 'Add game stats and review lessons'}
          subtitleTone="gold"
          onPress={() => navigation.navigate('FamilyCoaching')}
        />
        <Row
          icon={Camera}
          label="HitTrax sign-in & kiosk QR"
          subtitle="Connect the athlete and scan the cage QR"
          subtitleTone="muted"
          onPress={() => navigation.navigate('ConnectHitTrax')}
        />
        {!!kid?.id && (
          <Row
            icon={Activity}
            label="Re-Evaluations"
            subtitle="View your progress over time"
            subtitleTone="muted"
            onPress={() => navigation.navigate('ReEvalHistory', { kidId: kid.id })}
          />
        )}
        <Row
          icon={Gift}
          label="Orders"
          onPress={() => navigation.navigate('Orders')}
        />
        <Row
          icon={Gift}
          label="My rewards"
          onPress={() => navigation.navigate('Earn', { screen: 'EarnHome', params: { initialSubTab: 'rewards' } })}
        />
        <Row
          icon={Star}
          label="Membership"
          subtitle="Plan details"
          subtitleTone="muted"
          onPress={() => navigation.navigate('MembershipDetails')}
        />
        <Row
          icon={CreditCard}
          label="Payment Method"
          subtitle={
            activeMembership?.plan_type === 'otc' &&
            activeMembership.sessions_remaining !== null &&
            activeMembership.sessions_total !== null
              ? `${activeMembership.sessions_remaining} of ${activeMembership.sessions_total} sessions remaining`
              : family?.card_last4 && family?.card_brand
                ? `${family.card_brand} ···· ${family.card_last4}  exp ${String(family.card_exp_month ?? 0).padStart(2, '0')}/${String(family.card_exp_year ?? 0).slice(-2)}`
                : 'No card saved — tap to add'
          }
          subtitleTone={
            activeMembership?.plan_type === 'otc' &&
            activeMembership.sessions_remaining !== null
              ? 'gold' as const
              : 'muted' as const
          }
          onPress={() => navigation.navigate('PaymentMethod')}
        />
        <Row
          icon={MapPin}
          label="My Location"
          subtitle={primaryLocation?.name ?? '—'}
          subtitleTone="muted"
        />
        <TouchableOpacity onPress={handleSignOut} style={styles.signOutBtn}>
          <LogOut size={16} color={colors.gold} />
          <Text style={styles.signOutText}>Sign out</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={handleDeleteAccount} style={styles.deleteBtn}>
          <Text style={styles.deleteText}>Delete account</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function KidCard({
  kid,
  avatarUri,
  isSelected,
  onSwitch,
  onEdit,
  onDelete,
}: {
  kid: Kid;
  avatarUri: string | null;
  isSelected: boolean;
  onSwitch: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showAvatar = Boolean(avatarUri) && failedUri !== avatarUri;
  const initial = (kid.first_name?.[0] ?? '?').toUpperCase();
  const fullName = `${kid.first_name} ${kid.last_name ?? ''}`.trim();
  const meta = [kid.age_group, kid.primary_position].filter(Boolean).join(' · ');
  return (
    <View style={[styles.kidCard, isSelected && styles.kidCardSelected]}>
      <View style={[styles.kidAvatar, isSelected && styles.kidAvatarSelected]}>
        {showAvatar && avatarUri ? (
          <Image
            source={{ uri: avatarUri }}
            style={styles.kidAvatarImage}
            resizeMode="cover"
            onError={() => setFailedUri(avatarUri)}
          />
        ) : (
          <Text style={[styles.kidAvatarText, isSelected && styles.kidAvatarTextSelected]}>
            {initial}
          </Text>
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.kidName, isSelected && styles.kidNameSelected]}>{fullName}</Text>
        {meta ? <Text style={styles.kidMeta}>{meta}</Text> : null}
        <Text style={styles.kidPoints}>{(kid.points_balance ?? 0).toLocaleString()} pts</Text>
        <View style={styles.kidActions}>
          <TouchableOpacity onPress={onEdit} style={styles.kidActionBtn} accessibilityRole="button">
            <Text style={styles.kidActionText}>Edit</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onDelete} style={[styles.kidActionBtn, styles.kidActionDelete]} accessibilityRole="button">
            <Text style={[styles.kidActionText, styles.kidActionDeleteText]}>Delete</Text>
          </TouchableOpacity>
        </View>
      </View>
      {!isSelected ? (
        <TouchableOpacity onPress={onSwitch} style={styles.switchBtn} accessibilityRole="button">
          <Text style={styles.switchBtnText}>Switch</Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.activeTag}>
          <Text style={styles.activeTagText}>Active</Text>
        </View>
      )}
    </View>
  );
}

function Row({
  icon: Icon,
  label,
  subtitle,
  subtitleTone = 'muted',
  onPress,
}: {
  icon: (p: LucideProps) => React.ReactNode;
  label: string;
  subtitle?: string;
  subtitleTone?: 'success' | 'gold' | 'light' | 'muted';
  onPress?: () => void;
}) {
  const inner = (
    <>
      <View style={styles.rowIcon}>
        <Icon size={18} color={colors.gold} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowLabel}>{label}</Text>
        {subtitle ? (
          <Text
            style={[
              styles.rowSubtitle,
              subtitleTone === 'success'
                ? { color: colors.success }
                : subtitleTone === 'gold'
                  ? { color: colors.gold }
                  : subtitleTone === 'light'
                    ? { color: colors.textLight }
                    : { color: colors.textMuted },
            ]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {onPress ? <ChevronRight size={18} color={colors.gold} /> : null}
    </>
  );
  if (onPress) {
    return (
      <TouchableOpacity onPress={onPress} style={styles.row}>
        {inner}
      </TouchableOpacity>
    );
  }
  return <View style={styles.row}>{inner}</View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  scroll: { padding: spacing['3xl'], paddingBottom: spacing['7xl'] },

  header: {
    alignItems: 'center',
    paddingVertical: spacing['3xl'],
  },
  avatarButton: {
    position: 'relative',
    marginBottom: spacing['2xl'],
  },
  avatarStandalone: {
    marginBottom: spacing['2xl'],
  },
  avatarTile: {
    width: 92,
    height: 92,
    borderRadius: radius['3xl'],
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15,14,14,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarEditBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 28,
    height: 28,
    borderRadius: radius.full,
    backgroundColor: colors.gold,
    borderWidth: 2,
    borderColor: colors.darkest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 48,
    color: colors.dark,
  },
  name: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['3xl'],
    color: colors.gold,
  },
  subtitle: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.md,
    color: colors.textLight,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  pointsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.lg,
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.borderGold,
    backgroundColor: colors.darker,
  },
  pointsText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.md,
    color: colors.gold,
    letterSpacing: tracking.wide,
  },

  sectionLabel: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
    letterSpacing: tracking.wider,
    textTransform: 'uppercase',
    marginTop: spacing['4xl'],
    marginBottom: spacing.lg,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: spacing['4xl'],
    marginBottom: spacing.lg,
  },
  sectionCount: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.md,
    color: colors.textLight,
  },

  kidCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing['2xl'],
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.dark,
    marginBottom: spacing.lg,
  },
  kidCardSelected: {
    borderColor: colors.borderGold,
    backgroundColor: 'rgba(232,167,71,0.05)',
  },
  kidAvatar: {
    width: 44,
    height: 44,
    borderRadius: radius.xl,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  kidAvatarImage: {
    width: '100%',
    height: '100%',
  },
  kidAvatarSelected: { backgroundColor: colors.gold },
  kidAvatarText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    color: colors.textLight,
  },
  kidAvatarTextSelected: { color: colors.dark },
  kidName: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    color: colors.textOnDark,
  },
  kidNameSelected: { color: colors.gold },
  kidMeta: {
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    marginTop: 2,
  },
  kidPoints: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textLight,
    marginTop: 2,
  },
  kidActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  kidActionBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
  },
  kidActionDelete: {
    borderColor: 'rgba(220,38,38,0.4)',
  },
  kidActionText: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
  },
  kidActionDeleteText: {
    color: 'rgba(220,38,38,0.8)',
  },

  switchBtn: {
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  switchBtnText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
    letterSpacing: tracking.wide,
  },
  activeTag: {
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: 'rgba(232,167,71,0.12)',
  },
  activeTagText: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.sm,
    color: colors.gold,
  },

  addAthleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing['2xl'],
    borderRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    marginBottom: spacing.lg,
  },
  addAthleteIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.xl,
    backgroundColor: 'rgba(232,167,71,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  addAthleteText: {
    flex: 1,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    color: colors.gold,
    letterSpacing: tracking.wide,
  },

  pbGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.lg,
  },
  pbTile: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: colors.darker,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius['2xl'],
    padding: spacing['2xl'],
  },
  pbHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  pbLabel: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    letterSpacing: tracking.wide,
  },
  pbValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
  pbValue: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['4xl'],
    color: colors.gold,
  },
  pbUnit: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },

  badgeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.lg,
  },
  badge: {
    flexBasis: '22%',
    flexGrow: 0,
    aspectRatio: 1,
    borderRadius: radius['2xl'],
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.sm,
  },
  badgeEarned: {
    backgroundColor: colors.gold,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  badgeLocked: {
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.border,
    opacity: 0.7,
  },
  badgeName: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.xs,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  badgeNameEarned: { color: colors.dark },
  badgeNameLocked: { color: colors.textLight },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    backgroundColor: colors.darker,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius['2xl'],
    paddingVertical: spacing['2xl'],
    paddingHorizontal: spacing['2xl'],
    marginBottom: spacing.lg,
  },
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.full,
    backgroundColor: colors.darkest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: fontSizes.lg,
    color: colors.textOnDark,
  },
  rowSubtitle: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    marginTop: 2,
    letterSpacing: tracking.wide,
    textTransform: 'uppercase',
  },

  pausedCard: {
    backgroundColor: colors.darker,
    borderWidth: 1,
    borderColor: colors.borderGold,
    borderRadius: radius['2xl'],
    padding: spacing['2xl'],
    marginBottom: spacing.lg,
  },
  pausedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  pausedTitle: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    color: colors.gold,
  },
  pausedSubtitle: {
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    lineHeight: 20,
    marginBottom: spacing.lg,
  },
  resumeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.gold,
    borderRadius: radius.xl,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing['2xl'],
    alignSelf: 'flex-start',
  },
  resumeBtnText: {
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
    color: colors.dark,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },

  signOutBtn: {
    marginTop: spacing['3xl'],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius['2xl'],
    paddingVertical: spacing['2xl'],
  },
  signOutText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.lg,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  deleteBtn: {
    marginTop: spacing.lg,
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  deleteText: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
    textDecorationLine: 'underline',
  },
});
