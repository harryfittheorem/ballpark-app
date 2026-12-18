import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerPeopleStackParamList } from '@/navigation/types';
import { memberMatches } from '@/owner/logic';
import type { FollowUpChip } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerBright, ownerHit } from '@/theme/ownerBright';
import { fontFamilies } from '@/theme';

import { Avatar, OwnerPage, useOwnerFrame } from './chrome';

const CHIPS: { id: FollowUpChip; label: string }[] = [
  { id: 'at-risk', label: 'At Risk' },
  { id: 'cancellations', label: 'Cancellations' },
  { id: 'expiring-packs', label: 'Expiring Packs' },
  { id: 'low-credits', label: 'Low Credits' },
];

export default function PeopleScreen() {
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerPeopleStackParamList, 'PeopleHome'>>();
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<FollowUpChip | null>(null);
  const members = owner.state.members.filter((member) => member.locationId === owner.state.locationId && memberMatches(member, query, chip));

  return (
    <OwnerPage testID="people-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <Text style={styles.title}>People</Text>
          <TextInput
            testID="people-search"
            value={query}
            onChangeText={setQuery}
            placeholder="Search any member or lead..."
            placeholderTextColor={ownerBright.muted}
            style={styles.search}
            autoCorrect={false}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {CHIPS.map((item) => {
              const on = chip === item.id;
              return (
                <Pressable
                  key={item.id}
                  testID={`chip-${item.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setChip(on ? null : item.id)}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={styles.list}>
            {members.map((member) => (
              <Pressable
                key={`${member.id}-${member.kidId}`}
                testID={`person-${member.id}`}
                accessibilityRole="button"
                style={styles.row}
                onPress={() => navigation.navigate('MemberProfile', { memberId: member.id })}
              >
                <Avatar initials={member.initials} />
                <View style={styles.copy}>
                  <Text style={styles.name}>{member.name}</Text>
                  <Text style={styles.meta}>{member.parentName} · {member.packName}</Text>
                </View>
              </Pressable>
            ))}
            {!members.length ? <Text style={styles.empty}>No one matches that search.</Text> : null}
          </View>
        </View>
      </ScrollView>
    </OwnerPage>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 28 },
  title: { paddingHorizontal: 20, paddingTop: 8, fontFamily: fontFamilies.interBold, fontSize: 34, color: ownerBright.ink },
  search: {
    marginHorizontal: 16,
    marginTop: 12,
    minHeight: ownerHit.row,
    borderRadius: 16,
    backgroundColor: ownerBright.card,
    paddingHorizontal: 16,
    fontFamily: fontFamilies.interRegular,
    fontSize: 16,
    color: ownerBright.ink,
  },
  chips: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  chip: {
    minHeight: ownerHit.min,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: ownerBright.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: ownerBright.ink },
  chipText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 14 },
  chipTextOn: { color: ownerBright.onInk },
  list: { marginHorizontal: 16, backgroundColor: ownerBright.card, borderRadius: 22, paddingHorizontal: 12 },
  row: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1 },
  name: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
  meta: { marginTop: 2, fontFamily: fontFamilies.interRegular, color: ownerBright.muted, fontSize: 13 },
  empty: { paddingVertical: 20, fontFamily: fontFamilies.interRegular, color: ownerBright.muted },
});
