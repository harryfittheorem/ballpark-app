import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { OwnerPeopleStackParamList } from '@/navigation/types';
import { formatClock, money } from '@/owner/format';
import { memberMatches } from '@/owner/logic';
import type { FollowUpChip } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Avatar, BackHeader, OwnerPage, Pill, Sheet, useOwnerFrame } from './chrome';

const CHIPS: { id: FollowUpChip; label: string }[] = [
  { id: 'at-risk', label: 'At Risk' },
  { id: 'cancellations', label: 'Cancellations' },
  { id: 'expiring-packs', label: 'Expiring Packs' },
  { id: 'low-credits', label: 'Low Credits' },
];

function openExternal(url: string, remember: (url: string) => void) {
  remember(url);
  if (process.env.EXPO_PUBLIC_OWNER_V2_QA === '1') return;
  void Linking.openURL(url);
}

export default function MemberProfileScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerPeopleStackParamList, 'MemberProfile'>>();
  const route = useRoute<RouteProp<OwnerPeopleStackParamList, 'MemberProfile'>>();
  const member = owner.member(route.params.memberId);
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<FollowUpChip | null>(null);
  const [draft, setDraft] = useState<number | null>(member?.credits ?? null);
  const [bookOpen, setBookOpen] = useState(false);
  const [sellOpen, setSellOpen] = useState(false);
  const [link, setLink] = useState('');
  const matches = owner.state.members.filter((item) => memberMatches(item, query, chip));
  const credits = draft ?? member?.credits ?? null;
  const delta = member && member.credits != null && credits != null ? credits - member.credits : 0;

  return (
    <OwnerPage testID="profile-screen">
      <View testID="link-intent" accessibilityLabel={link} />
      <ScrollView contentContainerStyle={{ paddingBottom: 120 + insets.bottom }} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <BackHeader
            backLabel="People"
            title="Member"
            onBack={() => navigation.goBack()}
            right={member ? <Text style={styles.active}>{member.status === 'active' ? 'Active' : member.status === 'paused' ? 'Paused' : 'Cancelled'}</Text> : null}
          />
          <TextInput
            testID="profile-search"
            value={query}
            onChangeText={setQuery}
            placeholder="Search any member or lead..."
            placeholderTextColor={ownerBright.muted}
            style={styles.search}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {CHIPS.map((item) => {
              const on = chip === item.id;
              return (
                <Pressable key={item.id} testID={`profile-chip-${item.id}`} onPress={() => setChip(on ? null : item.id)} style={[styles.chip, on && styles.chipOn]}>
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {query.trim() || chip ? (
            <View style={styles.results}>
              {matches.map((item) => (
                <Pressable key={item.kidId} testID={`profile-result-${item.id}`} onPress={() => navigation.setParams({ memberId: item.id })} style={styles.result}>
                  <Text style={styles.resultText}>{item.name}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {member ? (
            <>
              <View style={styles.identity}>
                <Avatar initials={member.initials} gold />
                <View style={styles.identityCopy}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name}>{member.name}</Text>
                    {member.waiverSigned ? <Text testID="waiver-badge" style={styles.waiver}>Waiver Signed ✓</Text> : <Text testID="waiver-badge" style={styles.waiverOff}>Waiver needed</Text>}
                  </View>
                  <Text style={styles.meta}>Parent: {member.parentName}{member.phone ? ` · ${formatPhone(member.phone)}` : ''}</Text>
                  <Text testID="points" style={styles.points}>★ {member.points} pts</Text>
                </View>
              </View>

              <View style={styles.pack}>
                <Text style={styles.packName}>{member.packName}</Text>
                <Text testID="profile-credits" style={styles.credits}>{member.credits == null ? 'Unlimited' : `${member.credits} credit${member.credits === 1 ? '' : 's'} left`}</Text>
                <Text style={styles.meta}>{member.autoRenews ? 'Auto-renews when depleted' : 'Does not auto-renew'}</Text>
                <View style={styles.packActions}>
                  <Pressable testID="profile-pause" accessibilityRole="button" onPress={() => owner.pauseMember(member.id)} style={styles.pause}>
                    <Text style={styles.pauseText}>{member.status === 'paused' ? '▶ Resume' : '⏸ Pause'}</Text>
                  </Pressable>
                  {member.credits != null ? (
                    <View style={styles.stepper}>
                      <Pressable testID="profile-credit-minus" style={styles.step} onPress={() => setDraft(Math.max(0, (draft ?? member.credits ?? 0) - 1))}><Text>−</Text></Pressable>
                      <Text style={styles.stepValue}>{credits}</Text>
                      <Pressable testID="profile-credit-plus" style={[styles.step, styles.stepOn]} onPress={() => setDraft((draft ?? member.credits ?? 0) + 1)}><Text style={styles.stepOnText}>+</Text></Pressable>
                    </View>
                  ) : null}
                </View>
                {member.credits != null ? (
                  <Pill
                    testID="profile-save-credit"
                    label={delta > 0 ? `Save +${delta} Credit` : delta < 0 ? `Save ${delta} Credit` : 'Save Credit'}
                    tone="ink"
                    onPress={() => owner.saveCredits(member.id, credits)}
                  />
                ) : null}
              </View>

              <View style={styles.sectionHead}>
                <Text style={styles.section}>Recent visits ({member.visits.length})</Text>
              </View>
              {member.visits.map((visit) => (
                <View key={visit.id} testID={`visit-${visit.id}`} style={styles.visit}>
                  <View style={styles.identityCopy}>
                    <Text style={styles.visitTitle}>{visit.title}</Text>
                    <Text style={styles.meta}>{visit.when}</Text>
                  </View>
                  <Text style={styles.checked}>{visit.state}</Text>
                </View>
              ))}

              <View style={styles.sectionHead}>
                <Text style={styles.section}>Purchases · {money(member.lifetimeCents)} lifetime</Text>
                <Text style={styles.meta}>{member.cardLabel ?? 'No card on file'}</Text>
              </View>
              {member.purchases.map((purchase) => (
                <View key={purchase.id} testID={`purchase-${purchase.id}`} style={styles.visit}>
                  <View style={styles.identityCopy}>
                    <Text style={styles.visitTitle}>{purchase.title}</Text>
                    <Text style={styles.meta}>{purchase.when}</Text>
                  </View>
                  <Text style={styles.amount}>{purchase.amount}</Text>
                </View>
              ))}
            </>
          ) : <Text style={styles.meta}>That member is not on this location’s list.</Text>}
        </View>
      </ScrollView>

      <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <DockButton testID="action-call" label="Call" onPress={() => member?.phone && openExternal(`tel:${member.phone}`, setLink)} />
        <DockButton testID="action-text" label="Text" onPress={() => member?.phone && openExternal(`sms:${member.phone}`, setLink)} />
        <DockButton testID="action-book" label="Book" gold onPress={() => setBookOpen(true)} />
        <DockButton testID="action-sell" label="Sell" dark onPress={() => setSellOpen(true)} />
      </View>

      <Sheet testID="book-member-sheet" visible={bookOpen} title="Book a session" onClose={() => setBookOpen(false)}>
        {(owner.today?.sessions ?? []).filter((session) => !session.cancelled && session.phase !== 'done').map((session) => (
          <Pressable
            key={session.id}
            testID={`profile-book-${session.id}`}
            style={styles.bookRow}
            onPress={() => {
              if (member) owner.bookMember(session.id, member.id);
              setBookOpen(false);
            }}
          >
            <Text style={styles.visitTitle}>{session.title}</Text>
            <Text style={styles.meta}>{formatClock(session.startIso, owner.today?.timezone)}</Text>
          </Pressable>
        ))}
      </Sheet>
      <Sheet testID="sell-sheet" visible={sellOpen} title="Take Payment" onClose={() => setSellOpen(false)}>
        <Text style={styles.visitTitle}>{member?.name}</Text>
        <Text style={styles.meta}>{member?.packName}</Text>
        <Text style={styles.meta}>{member?.cardLabel ?? 'No card on file'}</Text>
        <Text style={styles.sellNote}>Charging a card on this phone arrives with Take Payment. Nothing was charged.</Text>
      </Sheet>
    </OwnerPage>
  );
}

function DockButton({ testID, label, onPress, gold, dark }: { testID: string; label: string; onPress: () => void; gold?: boolean; dark?: boolean }) {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={[styles.dockBtn, gold && styles.dockGold, dark && styles.dockDark]}>
      <Text style={[styles.dockText, gold && styles.dockTextGold, dark && styles.dockTextLight]}>{label}</Text>
    </Pressable>
  );
}

function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length !== 10) return phone;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  search: {
    marginHorizontal: 16,
    minHeight: ownerHit.row,
    borderRadius: 16,
    backgroundColor: ownerBright.card,
    paddingHorizontal: 16,
    fontFamily: fontFamilies.interRegular,
    fontSize: 16,
    color: ownerBright.ink,
  },
  chips: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 8, paddingVertical: 12 },
  chip: { flexShrink: 0, minHeight: 40, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ownerBright.card, justifyContent: 'center' },
  chipOn: { backgroundColor: ownerBright.ink },
  chipText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink },
  chipTextOn: { color: ownerBright.onInk },
  results: { marginHorizontal: 16, marginBottom: 8 },
  result: { minHeight: 40, justifyContent: 'center' },
  resultText: { fontFamily: fontFamilies.interMedium, color: ownerBright.ink },
  identity: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, marginTop: 6 },
  identityCopy: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: fontFamilies.interBold, fontSize: 26, color: ownerBright.ink },
  waiver: { color: ownerBright.success, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
  waiverOff: { color: ownerBright.warning, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
  meta: { marginTop: 2, color: ownerBright.secondary, fontFamily: fontFamilies.interRegular, fontSize: 14 },
  points: { marginTop: 4, color: ownerBright.gold, fontFamily: fontFamilies.interSemiBold },
  pack: {
    margin: 16,
    backgroundColor: ownerBright.champagne,
    borderRadius: 22,
    padding: 16,
    gap: 4,
  },
  packName: { color: ownerBright.gold, fontFamily: fontFamilies.interSemiBold },
  credits: { fontFamily: fontFamilies.interBold, fontSize: 26, color: ownerBright.ink },
  packActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  pause: { minHeight: ownerHit.min, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ownerBright.card, justifyContent: 'center' },
  pauseText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  step: { width: 44, height: 44, borderRadius: 22, backgroundColor: ownerBright.card, alignItems: 'center', justifyContent: 'center' },
  stepOn: { backgroundColor: ownerBright.ink },
  stepOnText: { color: ownerBright.onInk },
  stepValue: { fontFamily: fontFamilies.interBold, fontSize: 22, color: ownerBright.ink },
  sectionHead: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, flexDirection: 'row', justifyContent: 'space-between' },
  section: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
  visit: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: ownerBright.card,
    borderRadius: 18,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  visitTitle: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
  checked: { color: ownerBright.success, backgroundColor: ownerBright.successBg, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
  amount: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  active: { color: ownerBright.success, backgroundColor: ownerBright.successBg, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, fontFamily: fontFamilies.interSemiBold },
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: ownerBright.canvas,
  },
  dockBtn: { flex: 1, minHeight: ownerHit.primary, borderRadius: 16, backgroundColor: ownerBright.quiet, alignItems: 'center', justifyContent: 'center' },
  dockGold: { backgroundColor: ownerBright.champagne },
  dockDark: { backgroundColor: ownerBright.ink },
  dockText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink },
  dockTextGold: { color: ownerBright.gold },
  dockTextLight: { color: ownerBright.onInk },
  bookRow: { minHeight: ownerHit.row, justifyContent: 'center' },
  sellNote: { marginTop: 10, fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, lineHeight: 20 },
});
}
