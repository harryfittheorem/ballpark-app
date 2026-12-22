import { useNavigation, useRoute } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { OwnerPeopleStackParamList, OwnerTabParamList } from '@/navigation/types';
import { summarizePerson } from '@/owner/askAssistant';
import { findThreadForMember } from '@/owner/comms';
import { money } from '@/owner/format';
import { portalSend } from '@/owner/moneyLive';
import { previewSummary, timelineFromProfile } from '@/owner/profileTimeline';
import { sellNavigation } from '@/owner/sellPath';
import type { TimelineEvent } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { BookSessionSheet } from './BookSessionSheet';
import { CallSheet } from './CallSheet';
import { Avatar, BackHeader, Notice, OwnerPage, Pill, useOwnerFrame } from './chrome';

export default function MemberProfileScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerPeopleStackParamList, 'MemberProfile'>>();
  const tabs = navigation.getParent<BottomTabNavigationProp<OwnerTabParamList>>();
  const route = useRoute<RouteProp<OwnerPeopleStackParamList, 'MemberProfile'>>();
  const member = owner.member(route.params.memberId);
  const thread = member
    ? (findThreadForMember(owner.state.threads, member)
      ?? owner.state.threads.find((item) => item.id === member.threadId || item.kidId === member.kidId || item.familyId === member.familyId)
      ?? null)
    : null;
  const [draft, setDraft] = useState<number | null>(member?.credits ?? null);
  const [bookOpen, setBookOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [openingText, setOpeningText] = useState(false);
  const [link, setLink] = useState('');
  const [remoteTimeline, setRemoteTimeline] = useState<TimelineEvent[] | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const credits = draft ?? member?.credits ?? null;
  const delta = member && member.credits != null && credits != null ? credits - member.credits : 0;
  const timeline = remoteTimeline
    ? timelineFromProfile({ ...(member as NonNullable<typeof member>), timeline: remoteTimeline }, thread, owner.state.callRecaps)
    : (member ? timelineFromProfile(member, thread, owner.state.callRecaps) : []);
  const lead = member?.contactKind === 'lead';

  useEffect(() => {
    if (!member) return;
    setSummary(owner.preview ? previewSummary(member) : null);
    if (owner.preview) {
      setRemoteTimeline(null);
      return;
    }
    void portalSend('GET', `/api/owner/people/profile?location_id=${encodeURIComponent(owner.state.locationId)}&id=${encodeURIComponent(member.id)}`)
      .then((result) => {
        const rows = result.json?.profile && typeof result.json.profile === 'object'
          ? (result.json.profile as { timeline?: TimelineEvent[] }).timeline
          : null;
        if (Array.isArray(rows)) setRemoteTimeline(rows);
      });
    void summarizePerson({
      name: member.name,
      preview: false,
      state: owner.state,
      fallback: previewSummary(member),
    }).then((text) => setSummary(text));
    // Reload when the person or location changes. owner.state is read for the summary fallback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member?.id, owner.preview, owner.state.locationId]);

  return (
    <OwnerPage testID="profile-screen">
      <View testID="link-intent" accessibilityLabel={link} />
      <ScrollView contentContainerStyle={{ paddingBottom: 120 + insets.bottom }} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <BackHeader
            backLabel="People"
            title={lead ? 'Lead' : 'Member'}
            onBack={() => navigation.goBack()}
            right={member ? (
              <Text
                testID="profile-status-badge"
                style={[styles.active, !lead && member.status === 'payment_overdue' && styles.pastDue]}
              >
                {lead
                  ? 'Lead'
                  : member.status === 'payment_overdue'
                    ? 'Past due'
                    : member.status === 'pending'
                      ? 'Payment pending'
                      : member.status === 'active'
                      ? 'Active'
                      : member.status === 'paused'
                        ? 'Paused'
                        : 'Cancelled'}
              </Text>
            ) : null}
          />
          <Notice text={owner.notice} onDismiss={owner.clearNotice} />

          {member ? (
            <>
              <View style={styles.identity}>
                <Avatar initials={member.initials} gold />
                <View style={styles.identityCopy}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name}>{member.name}</Text>
                    {!lead && member.waiverSigned ? <Text testID="waiver-badge" style={styles.waiver}>Waiver Signed ✓</Text> : !lead ? <Text testID="waiver-badge" style={styles.waiverOff}>Waiver needed</Text> : null}
                  </View>
                  <Text style={styles.meta}>Parent: {member.parentName}{member.phone ? ` · ${formatPhone(member.phone)}` : ''}</Text>
                  {!lead ? <Text testID="points" style={styles.points}>★ {member.points} pts</Text> : null}
                </View>
              </View>

              {summary ? (
                <View testID="profile-summary" style={styles.summary}>
                  <Text style={styles.section}>Summary</Text>
                  <Text style={styles.meta}>{summary}</Text>
                </View>
              ) : null}

              {!lead ? (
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
              ) : null}

              <View style={styles.sectionHead}>
                <Text style={styles.section}>Timeline</Text>
              </View>
              <View testID="profile-timeline">
                {timeline.length ? timeline.map((item) => (
                  <View key={item.id} testID={`timeline-${item.kind}-${item.id}`} style={styles.visit}>
                    <View style={styles.identityCopy}>
                      <Text style={styles.visitTitle}>{item.title}</Text>
                      <Text style={styles.meta}>{item.detail}</Text>
                      <Text style={styles.meta}>{item.atLabel}</Text>
                    </View>
                    <Text style={styles.kind}>{item.kind}</Text>
                  </View>
                )) : <Text style={styles.metaPad}>No messages, visits, payments, drills, notes, or videos are on file yet.</Text>}
              </View>

              {!lead ? (
                <>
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
                        <Text style={styles.meta}>{purchase.reference ? `${purchase.when} · ${purchase.reference}` : purchase.when}</Text>
                      </View>
                      <Text style={styles.amount}>{purchase.amount}</Text>
                    </View>
                  ))}
                </>
              ) : null}
            </>
          ) : <Text testID="profile-missing" style={styles.metaPad}>That person is not on this location’s list.</Text>}
        </View>
      </ScrollView>

      <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <DockButton testID="action-call" label="Call" onPress={() => { setLink('in-app-call'); setCallOpen(true); }} />
        <DockButton
          testID="action-text"
          label={openingText ? 'Opening…' : 'Text'}
          onPress={() => {
            setLink('in-app-text');
            if (thread) {
              tabs?.navigate('Messages', { threadId: thread.id });
              return;
            }
            if (!member || openingText) return;
            setOpeningText(true);
            void owner.startConversation(member).then((result) => {
              setOpeningText(false);
              if (result.ok) {
                tabs?.navigate('Messages', { threadId: result.threadId });
              }
            });
          }}
        />
        <DockButton testID="action-book" label="Book" gold onPress={() => setBookOpen(true)} />
        <DockButton
          testID="action-sell"
          label="Sell"
          dark
          onPress={() => {
            if (!member || lead) return;
            const next = sellNavigation(member.id);
            tabs?.navigate('Money', next);
          }}
        />
      </View>

      <CallSheet
        visible={callOpen}
        thread={thread}
        name={member?.parentName || member?.name || 'Member'}
        phone={member?.phone ?? ''}
        onClose={() => setCallOpen(false)}
        onFollowUp={(text) => {
          if (thread) {
            tabs?.navigate('Messages', { threadId: thread.id, draft: text });
            return;
          }
          if (!member) return;
          void owner.startConversation(member).then((result) => {
            if (result.ok) {
              tabs?.navigate('Messages', { threadId: result.threadId, draft: text });
            }
          });
        }}
      />
      <BookSessionSheet visible={bookOpen} member={member ?? null} onClose={() => setBookOpen(false)} />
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
    identity: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, marginTop: 6 },
    identityCopy: { flex: 1 },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    name: { fontFamily: fontFamilies.interBold, fontSize: 26, color: ownerBright.ink },
    waiver: { color: ownerBright.success, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
    waiverOff: { color: ownerBright.warning, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
    meta: { marginTop: 2, color: ownerBright.secondary, fontFamily: fontFamilies.interRegular, fontSize: 14 },
    metaPad: { marginHorizontal: 16, marginTop: 8, color: ownerBright.secondary, fontFamily: fontFamilies.interRegular, fontSize: 14 },
    points: { marginTop: 4, color: ownerBright.gold, fontFamily: fontFamilies.interSemiBold },
    summary: { margin: 16, backgroundColor: ownerBright.card, borderRadius: 18, padding: 14 },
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
    kind: { color: ownerBright.muted, fontFamily: fontFamilies.interSemiBold, fontSize: 12, textTransform: 'capitalize' },
    amount: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
    active: { color: ownerBright.success, backgroundColor: ownerBright.successBg, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, fontFamily: fontFamilies.interSemiBold },
    pastDue: { color: ownerBright.danger, backgroundColor: ownerBright.dangerBg },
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
  });
}
