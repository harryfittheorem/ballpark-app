import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerPeopleStackParamList, OwnerTabParamList } from '@/navigation/types';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { memberMatches, membershipStateLabel } from '@/owner/logic';
import type { FollowUpChip, MemberProfile } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { ThemeToggle } from '@/theme/ownerTheme';

import { Avatar, OwnerPage, Sheet, useOwnerFrame } from './chrome';
import { PrimaryButton } from './moneyUi';

const CHIPS: { id: FollowUpChip; label: string }[] = [
  { id: 'at-risk', label: 'At Risk' },
  { id: 'cancellations', label: 'Cancellations' },
  { id: 'expiring-packs', label: 'Expiring Packs' },
  { id: 'low-credits', label: 'Low Credits' },
];

export default function PeopleScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerPeopleStackParamList, 'PeopleHome'>>();
  const tabs = navigation.getParent<BottomTabNavigationProp<OwnerTabParamList>>();
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<FollowUpChip | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const leads: MemberProfile[] = owner.state.threads
    .filter((thread) => !owner.state.members.some((member) => member.name === thread.name))
    .map((thread) => ({
      id: `thread-${thread.id}`,
      kidId: thread.kidId ?? thread.id,
      name: thread.name,
      initials: thread.initials,
      status: 'active' as const,
      waiverSigned: false,
      parentName: thread.name,
      phone: thread.phone,
      email: null,
      points: 0,
      packName: thread.stage,
      credits: null,
      autoRenews: false,
      membershipId: null,
      atRisk: false,
      cancelling: false,
      expiringPack: false,
      lowCredits: false,
      visits: [],
      purchases: [],
      lifetimeCents: 0,
      cardLabel: null,
      locationId: owner.state.locationId,
      contactKind: 'lead' as const,
    }));
  const members = [...owner.state.members, ...leads].filter((member) => member.locationId === owner.state.locationId && memberMatches(member, query, chip));

  return (
    <OwnerPage testID="people-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>People</Text>
            <View style={styles.titleActions}>
              <ThemeToggle />
              <Pressable testID="people-add" accessibilityRole="button" onPress={() => setAddOpen(true)} style={styles.add}>
                <Text style={styles.addText}>Add</Text>
              </Pressable>
            </View>
          </View>
          <TextInput
            testID="people-search"
            value={query}
            onChangeText={setQuery}
            placeholder="Search name, last name, email, or phone"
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
                  <Text style={styles.meta}>{member.parentName} · {member.email ?? member.phone ?? 'No email'} · {member.packName}</Text>
                  {membershipStateLabel(member) ? <Text testID={`person-state-${member.id}`} style={styles.state}>{membershipStateLabel(member)}</Text> : null}
                </View>
              </Pressable>
            ))}
            {!members.length ? <Text style={styles.empty}>No one matches that search.</Text> : null}
          </View>
        </View>
      </ScrollView>
      <Sheet testID="add-person-sheet" visible={addOpen} title="Add a person" onClose={() => setAddOpen(false)}>
        <Text style={styles.meta}>A walk-in lead or a new member. Sign-up uses the same steps as the front desk.</Text>
        <TextInput testID="lead-name" value={leadName} onChangeText={setLeadName} placeholder="Name" placeholderTextColor={ownerBright.muted} style={styles.search} />
        <TextInput testID="lead-phone" value={leadPhone} onChangeText={setLeadPhone} placeholder="Phone" placeholderTextColor={ownerBright.muted} style={styles.search} />
        <TextInput testID="lead-email" value={leadEmail} onChangeText={setLeadEmail} placeholder="Email" placeholderTextColor={ownerBright.muted} autoCapitalize="none" style={styles.search} />
        <PrimaryButton
          testID="lead-save"
          label="Save lead"
          onPress={() => {
            owner.addPerson({ name: leadName, phone: leadPhone, email: leadEmail });
            setLeadName('');
            setLeadPhone('');
            setLeadEmail('');
            setAddOpen(false);
          }}
        />
        <Pressable
          testID="add-member"
          accessibilityRole="button"
          style={styles.memberBtn}
          onPress={() => {
            if (leadName || leadPhone || leadEmail) owner.patchSignup({ name: leadName, phone: leadPhone, email: leadEmail });
            setAddOpen(false);
            tabs?.navigate('Money', { screen: 'NewMember' });
          }}
        >
          <Text style={styles.addText}>Sign up as a member</Text>
        </Pressable>
      </Sheet>
    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingBottom: 28 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 16 },
  titleActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { paddingHorizontal: 20, paddingTop: 8, fontFamily: fontFamilies.interBold, fontSize: 34, color: ownerBright.ink },
  add: { minHeight: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
  addText: { fontFamily: fontFamilies.interBold, color: ownerBright.onInk, fontSize: 14 },
  state: { marginTop: 4, fontFamily: fontFamilies.interBold, fontSize: 12, color: ownerBright.gold },
  memberBtn: { marginTop: 12, minHeight: 48, borderRadius: 16, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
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
}
