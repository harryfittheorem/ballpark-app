import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { SkeletonList } from '@/components/ui/Skeleton';
import type { OwnerPeopleStackParamList, OwnerTabParamList } from '@/navigation/types';
import { membershipStateLabel } from '@/owner/logic';
import { portalSend } from '@/owner/moneyLive';
import { filterPeople, peopleDirectory } from '@/owner/people';
import type { MemberProfile, PeopleFilter } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { ThemeToggle } from '@/theme/ownerTheme';

import { AccountButton, Avatar, Notice, OwnerPage, Sheet, useOwnerFrame } from './chrome';
import { PrimaryButton } from './moneyUi';

const FILTERS: { id: PeopleFilter; label: string }[] = [
  { id: 'leads', label: 'Leads' },
  { id: 'members', label: 'Members' },
  { id: 'at-risk', label: 'At Risk' },
  { id: 'cancellations', label: 'Cancellations' },
  { id: 'expiring-packs', label: 'Expiring Packs' },
  { id: 'low-credits', label: 'Low Credits' },
  { id: 'recently-active', label: 'Recently active' },
];

export default function PeopleScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerPeopleStackParamList, 'PeopleHome'>>();
  const tabs = navigation.getParent<BottomTabNavigationProp<OwnerTabParamList>>();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PeopleFilter | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadError, setLeadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [remote, setRemote] = useState<{ key: string; people: MemberProfile[] } | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const localPeople = useMemo(() => peopleDirectory(owner.state), [owner.state]);
  const searching = query.trim().length > 0 || filter != null;
  const seqRef = useRef(0);
  // Server results only count for the location and query that produced them.
  const remoteKey = `${owner.state.locationId}|${query.trim()}`;
  const groups = filterPeople(remote?.key === remoteKey ? remote.people : localPeople, query, filter);

  const runRemoteSearch = (value: string) => {
    setQuery(value);
    setSearchError(null);
    const requestId = ++seqRef.current;
    if (owner.preview || !value.trim()) {
      setRemote(null);
      return;
    }
    void portalSend('GET', `/api/owner/people?location_id=${encodeURIComponent(owner.state.locationId)}&q=${encodeURIComponent(value.trim())}`)
      .then((result) => {
        if (seqRef.current !== requestId) return;
        if (!result.ok) {
          setSearchError(result.message);
          setRemote(null);
          return;
        }
        const members = Array.isArray(result.json?.members) ? result.json?.members as Record<string, unknown>[] : [];
        const leads = Array.isArray(result.json?.leads) ? result.json?.leads as Record<string, unknown>[] : [];
        const mapped: MemberProfile[] = [
          ...members.map((row) => {
            const existing = localPeople.find((person) => person.id === row.id || person.kidId === row.kid_id);
            return {
              ...(existing ?? emptyPerson(owner.state.locationId)),
              id: String(row.id ?? ''),
              kidId: String(row.kid_id ?? row.id ?? ''),
              familyId: typeof row.family_id === 'string' ? row.family_id : null,
              name: String(row.name ?? ''),
              initials: String(row.name ?? '•').split(' ').map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase(),
              parentName: String(row.parent_name ?? ''),
              phone: typeof row.phone === 'string' ? row.phone : null,
              email: typeof row.email === 'string' ? row.email : null,
              contactKind: 'member' as const,
              locationId: owner.state.locationId,
            };
          }),
          ...leads.map((row) => ({
            ...emptyPerson(owner.state.locationId),
            id: String(row.id ?? ''),
            kidId: String(row.thread_id ?? row.id ?? ''),
            name: String(row.name ?? 'Lead'),
            parentName: String(row.parent_name ?? row.name ?? 'Lead'),
            phone: typeof row.phone === 'string' ? row.phone : null,
            email: typeof row.email === 'string' ? row.email : null,
            contactKind: 'lead' as const,
            threadId: typeof row.thread_id === 'string' ? row.thread_id : null,
            packName: 'Lead',
          })),
        ];
        setRemote({ key: `${owner.state.locationId}|${value.trim()}`, people: mapped });
        setSearchError(null);
      })
      .catch(() => {
        if (seqRef.current !== requestId) return;
        setSearchError('People search could not reach the front desk.');
      });
  };

  const saveLead = () => {
    setSaving(true);
    setLeadError(null);
    void owner.addPerson({ name: leadName, phone: leadPhone, email: leadEmail }).then((result) => {
      setSaving(false);
      if (!result.ok) {
        setLeadError(result.error);
        return;
      }
      setLeadName('');
      setLeadPhone('');
      setLeadEmail('');
      setAddOpen(false);
    });
  };

  return (
    <OwnerPage testID="people-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>People</Text>
            <View style={styles.titleActions}>
              <ThemeToggle />
              <AccountButton />
              <Pressable testID="people-add" accessibilityRole="button" onPress={() => setAddOpen(true)} style={styles.add}>
                <Text style={styles.addText}>Add</Text>
              </Pressable>
            </View>
          </View>
          <Notice text={owner.notice} onDismiss={owner.clearNotice} />
          {searchError ? <Text testID="people-search-error" style={styles.error}>{searchError}</Text> : null}
          <TextInput
            testID="people-search"
            value={query}
            onChangeText={runRemoteSearch}
            placeholder="Search name, phone, email, or athlete"
            placeholderTextColor={ownerBright.muted}
            style={styles.search}
            autoCorrect={false}
          />
          <View style={styles.chips}>
            {FILTERS.map((item) => {
              const on = filter === item.id;
              return (
                <Pressable
                  key={item.id}
                  testID={`chip-${item.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setFilter(on ? null : item.id)}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {!searching ? (
            <Text testID="people-idle" style={styles.idle}>Search the whole location, or pick Leads, Members, or a follow-up list.</Text>
          ) : owner.loading && !owner.preview && !groups.members.length && !groups.leads.length ? (
            <View testID="people-loading" style={{ paddingHorizontal: 16 }}>
              <SkeletonList rows={6} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
            </View>
          ) : (
            <View testID="people-results">
              <ResultGroup title="Members" people={groups.members} onOpen={(id) => navigation.navigate('MemberProfile', { memberId: id })} />
              <ResultGroup title="Leads / contacts" people={groups.leads} onOpen={(id) => navigation.navigate('MemberProfile', { memberId: id })} />
              {!groups.members.length && !groups.leads.length ? <Text style={styles.empty}>No one matches that search.</Text> : null}
            </View>
          )}
        </View>
      </ScrollView>
      <Sheet testID="add-person-sheet" visible={addOpen} title="Add a person" onClose={() => setAddOpen(false)}>
        <Text style={styles.meta}>A walk-in lead or a new member. Sign-up uses the same steps as the front desk.</Text>
        <TextInput testID="lead-name" value={leadName} onChangeText={setLeadName} placeholder="Name" placeholderTextColor={ownerBright.muted} style={styles.search} />
        <TextInput testID="lead-phone" value={leadPhone} onChangeText={setLeadPhone} placeholder="Phone" placeholderTextColor={ownerBright.muted} style={styles.search} />
        <TextInput testID="lead-email" value={leadEmail} onChangeText={setLeadEmail} placeholder="Email" placeholderTextColor={ownerBright.muted} autoCapitalize="none" style={styles.search} />
        {leadError ? <Text testID="lead-error" style={styles.error}>{leadError}</Text> : null}
        <PrimaryButton testID="lead-save" label={saving ? 'Saving…' : 'Save lead'} onPress={saveLead} />
        <Pressable
          testID="add-member"
          accessibilityRole="button"
          style={styles.memberBtn}
          onPress={() => {
            owner.resetSignup({ customerMode: 'new' });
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

function ResultGroup({ title, people, onOpen }: { title: string; people: MemberProfile[]; onOpen: (id: string) => void }) {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  if (!people.length) return null;
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>{title}</Text>
      <View style={styles.list}>
        {people.map((person) => (
          <Pressable
            key={person.id}
            testID={`person-${person.id}`}
            accessibilityRole="button"
            style={styles.row}
            onPress={() => onOpen(person.id)}
          >
            <Avatar initials={person.initials} />
            <View style={styles.copy}>
              <Text style={styles.name}>{person.name}</Text>
              <Text style={styles.meta}>{person.parentName} · {person.email ?? person.phone ?? 'No email'} · {person.packName}</Text>
              {membershipStateLabel(person) ? <Text testID={`person-state-${person.id}`} style={styles.state}>{membershipStateLabel(person)}</Text> : null}
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function emptyPerson(locationId: string): MemberProfile {
  return {
    id: '',
    kidId: '',
    name: '',
    initials: '•',
    status: 'active',
    waiverSigned: false,
    parentName: '',
    phone: null,
    email: null,
    points: 0,
    packName: '',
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
    locationId,
  };
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
    scroll: { paddingBottom: 28 },
    titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 16 },
    titleActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    title: { paddingHorizontal: 20, paddingTop: 8, fontFamily: fontFamilies.interBold, fontSize: 34, color: ownerBright.ink },
    add: { minHeight: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
    addText: { fontFamily: fontFamilies.interBold, color: ownerBright.onInk, fontSize: 14 },
    search: {
      marginHorizontal: 16,
      marginTop: 12,
      minHeight: 56,
      borderRadius: 18,
      backgroundColor: ownerBright.card,
      paddingHorizontal: 16,
      fontFamily: fontFamilies.interRegular,
      fontSize: 18,
      color: ownerBright.ink,
    },
    chips: { paddingHorizontal: 16, paddingVertical: 12, gap: 8, flexDirection: 'row', flexWrap: 'wrap' },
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
    idle: { marginHorizontal: 20, marginTop: 8, fontFamily: fontFamilies.interRegular, color: ownerBright.muted, fontSize: 15, lineHeight: 22 },
    group: { marginTop: 8 },
    groupTitle: { marginHorizontal: 20, marginBottom: 8, fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 16 },
    list: { marginHorizontal: 16, backgroundColor: ownerBright.card, borderRadius: 22, paddingHorizontal: 12 },
    row: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 12 },
    copy: { flex: 1 },
    name: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink },
    meta: { marginTop: 2, fontFamily: fontFamilies.interRegular, color: ownerBright.muted, fontSize: 13 },
    state: { marginTop: 4, fontFamily: fontFamilies.interBold, fontSize: 12, color: ownerBright.gold },
    empty: { paddingVertical: 20, paddingHorizontal: 20, fontFamily: fontFamilies.interRegular, color: ownerBright.muted },
    error: { marginHorizontal: 20, marginTop: 8, fontFamily: fontFamilies.interMedium, color: ownerBright.danger },
    memberBtn: { marginTop: 12, minHeight: 48, borderRadius: 16, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
  });
}
