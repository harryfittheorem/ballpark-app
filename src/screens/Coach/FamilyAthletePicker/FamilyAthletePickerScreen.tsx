import { useNavigation } from '@react-navigation/native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SkeletonList } from '@/components/ui/Skeleton';
import { useStaffLocation } from '@/hooks/useStaffLocation';
import { useTenantKids } from '@/hooks/useTenantKids';
import type { CoachInboxStackScreenProps } from '@/navigation/types';
import { CoachBackBar } from '@/screens/Coach/CoachBackBar';
import { useDraftAssignmentStore } from '@/store/draftAssignment';
import { fontFamilies } from '@/theme';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';

type Nav = CoachInboxStackScreenProps<'FamilyAthletePicker'>['navigation'];

export default function FamilyAthletePickerScreen() {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const navigation = useNavigation<Nav>();
  const { selectedLocationId } = useStaffLocation();
  const { kids, loading } = useTenantKids(selectedLocationId);
  const setDraftPatch = useDraftAssignmentStore((s) => s.setDraft);
  const selectedKidId = useDraftAssignmentStore((s) => s.draft?.selectedKidId ?? null);
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const seen = new Set<string>();
    const unique = kids.filter((kid) => {
      if (seen.has(kid.kidId)) return false;
      seen.add(kid.kidId);
      return true;
    });
    const needle = query.trim().toLowerCase();
    return unique.filter((kid) => {
      if (!needle) return true;
      const hay = `${kid.firstName} ${kid.lastName ?? ''} ${kid.familyLastName} ${kid.parentFirstName} ${kid.parentLastName}`.toLowerCase();
      return hay.includes(needle);
    });
  }, [kids, query]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID="family-picker-screen">
      <CoachBackBar label="Back" title="Select athlete" onBack={() => navigation.goBack()} />
      <TextInput
        testID="family-picker-search"
        value={query}
        onChangeText={setQuery}
        placeholder="Search athlete or family"
        placeholderTextColor={palette.muted}
        style={styles.search}
        autoCorrect={false}
      />
      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {loading ? <SkeletonList rows={6} tone={{ bone: palette.hairline, surface: palette.card }} /> : null}
        {!loading && !rows.length ? <Text style={styles.muted}>No matching athletes.</Text> : null}
        {rows.map((kid) => {
          const active = kid.kidId === selectedKidId;
          return (
            <Pressable
              key={kid.kidId}
              testID={`family-pick-${kid.kidId}`}
              onPress={() => {
                setDraftPatch({ selectedKidId: kid.kidId });
                navigation.goBack();
              }}
              style={[styles.card, active && styles.cardOn]}
            >
              <Text style={styles.name}>{kid.firstName} {kid.lastName}</Text>
              <Text style={styles.meta}>{kid.familyLastName} Family · {kid.parentFirstName} {kid.parentLastName}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: palette.canvas },
    search: {
      marginHorizontal: 16,
      minHeight: 48,
      borderRadius: 16,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.hairline,
      paddingHorizontal: 14,
      fontFamily: fontFamilies.interRegular,
      fontSize: 16,
      color: palette.ink,
    },
    list: { padding: 16, gap: 10, paddingBottom: 40 },
    card: {
      backgroundColor: palette.card,
      borderRadius: 18,
      padding: 14,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    cardOn: { borderColor: palette.gold, backgroundColor: palette.champagne },
    name: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: palette.ink },
    meta: { marginTop: 4, fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.muted },
    muted: { fontFamily: fontFamilies.interRegular, color: palette.muted, padding: 12 },
  });
}
