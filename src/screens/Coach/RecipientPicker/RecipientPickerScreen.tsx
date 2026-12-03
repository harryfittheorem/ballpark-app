import { useNavigation, useRoute } from '@react-navigation/native';
import { Search } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTenantKids } from '@/hooks/useTenantKids';
import type { CoachInboxStackScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';

type Nav = CoachInboxStackScreenProps<'RecipientPicker'>['navigation'];
type Route = CoachInboxStackScreenProps<'RecipientPicker'>['route'];

export default function RecipientPickerScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { videoId } = route.params;

  const { kids, loading, error } = useTenantKids();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return kids;
    return kids.filter((k) => {
      const kidName = `${k.firstName} ${k.lastName ?? ''}`.toLowerCase();
      const parentName = `${k.parentFirstName} ${k.parentLastName}`.toLowerCase();
      return kidName.includes(q) || parentName.includes(q);
    });
  }, [kids, query]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Text style={styles.title}>SELECT RECIPIENT</Text>
        <Text style={styles.subtitle}>Choose the athlete to send your video to</Text>
      </View>

      <View style={styles.searchRow}>
        <Search size={16} color={colors.textMuted} style={styles.searchIcon} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search athlete or parent…"
          placeholderTextColor={colors.textMuted}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.gold} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>Could not load recipients.</Text>
          <Text style={styles.errorDetail}>{error.message}</Text>
        </View>
      ) : filtered.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>
            {query ? 'No matches found.' : 'No athletes at your location.'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(k) => k.kidId}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() =>
                navigation.navigate('SendConfirmation', {
                  videoId,
                  recipientFamilyId: item.familyId,
                  recipientKidId: item.kidId,
                })
              }
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {item.firstName.charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={styles.rowText}>
                <Text style={styles.kidName}>
                  {item.firstName} {item.lastName ?? ''}
                </Text>
                <Text style={styles.parentName}>
                  Parent: {item.parentFirstName} {item.parentLastName}
                </Text>
              </View>
            </Pressable>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  header: { paddingHorizontal: spacing['3xl'], paddingTop: spacing['2xl'], paddingBottom: spacing.lg },
  title: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    letterSpacing: tracking.wide,
  },
  subtitle: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    marginTop: spacing.sm,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing['3xl'],
    marginBottom: spacing.lg,
    backgroundColor: colors.dark,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing['2xl'],
    height: 44,
  },
  searchIcon: { marginRight: spacing.base },
  searchInput: {
    flex: 1,
    color: colors.textOnDark,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.base,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing['3xl'] },
  errorText: {
    color: colors.danger,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.md,
    textAlign: 'center',
  },
  errorDetail: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    textAlign: 'center',
    marginTop: spacing.base,
  },
  emptyText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    textAlign: 'center',
  },
  list: { paddingHorizontal: spacing['3xl'], paddingBottom: spacing['3xl'], gap: spacing.base },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.dark,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing['2xl'],
    gap: spacing['2xl'],
  },
  rowPressed: { opacity: 0.75 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.goldDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: colors.darkest,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
  },
  rowText: { flex: 1 },
  kidName: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
  },
  parentName: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    marginTop: 2,
  },
});
