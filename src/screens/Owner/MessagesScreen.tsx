import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { Phone, Send } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerTabParamList } from '@/navigation/types';
import { newLeadThread, unrepliedThreads } from '@/owner/logic';
import { draftSuggestedReply } from '@/owner/suggestedReply';
import { useOwner } from '@/owner/workspace';
import { ownerBright, ownerHit } from '@/theme/ownerBright';
import { fontFamilies } from '@/theme';

import { CallSheet } from './CallSheet';
import { Avatar, Notice, OwnerPage, useOwnerFrame } from './chrome';

type Mode = 'unreplied' | 'all' | 'announce';

function bannerQuote(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const max = 16;
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max);
  const boundary = slice.lastIndexOf(' ');
  const word = (boundary > 8 ? slice.slice(0, boundary) : slice).trim();
  return `${word}…`;
}

const CHIPS = [
  { id: 'eval', label: 'Send Eval Link', text: 'Here’s the link to book a Saturday hitting eval. Reply with a time that works.' },
  { id: 'book', label: 'Book Session', text: 'I can book that session. What day and time works?' },
  { id: 'review', label: 'Ask for Review', text: 'Glad it landed. If you have a second, a Google review helps other families find us.' },
];

export default function MessagesScreen() {
  const owner = useOwner();
  const frame = useOwnerFrame();
  const route = useRoute<RouteProp<OwnerTabParamList, 'Messages'>>();
  const [mode, setMode] = useState<Mode>('unreplied');
  const [activeId, setActiveId] = useState(route.params?.threadId ?? owner.state.threads[0]?.id ?? '');
  const [draft, setDraft] = useState('');
  const [announceTitle, setAnnounceTitle] = useState('This week at the gym');
  const [announceBody, setAnnounceBody] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [callOpen, setCallOpen] = useState(false);
  const lead = newLeadThread(owner.state);
  const queue = mode === 'all' ? owner.state.threads : unrepliedThreads(owner.state);
  const active = owner.state.threads.find((thread) => thread.id === activeId) ?? queue[0] ?? null;
  const next = unrepliedThreads(owner.state).filter((thread) => thread.id !== active?.id);

  useEffect(() => {
    if (route.params?.threadId) setActiveId(route.params.threadId);
    if (route.params?.draft) setDraft(route.params.draft);
  }, [route.params?.threadId, route.params?.draft]);

  return (
    <OwnerPage testID="messages-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <Notice text={owner.notice} onDismiss={owner.clearNotice} />
          {lead ? (
            <View testID="lead-banner" style={styles.banner}>
              <View style={styles.bannerCopy}>
                <Text style={styles.bannerKicker}>New lead · 1m ago</Text>
                <Text style={styles.bannerTitle} numberOfLines={1} ellipsizeMode="tail">
                  {lead.name} — “{bannerQuote(lead.messages[0]?.text ?? '')}”
                </Text>
              </View>
              <Pressable testID="lead-open" accessibilityRole="button" onPress={() => { setMode('unreplied'); setActiveId(lead.id); }}>
                <Text style={styles.bannerOpen}>Open</Text>
              </Pressable>
            </View>
          ) : null}
          <Text style={styles.title}>Messages</Text>
          <View style={styles.switcher}>
            <Pressable testID="mode-unreplied" onPress={() => setMode('unreplied')} style={[styles.mode, mode === 'unreplied' && styles.modeOn]}>
              <Text style={[styles.modeText, mode === 'unreplied' && styles.modeTextOn]}>Unreplied ({unrepliedThreads(owner.state).length})</Text>
            </Pressable>
            <Pressable testID="mode-all" onPress={() => setMode('all')} style={[styles.mode, mode === 'all' && styles.modeOn]}>
              <Text style={[styles.modeText, mode === 'all' && styles.modeTextOn]}>All</Text>
            </Pressable>
            <Pressable testID="mode-announce" onPress={() => setMode('announce')} style={[styles.mode, mode === 'announce' && styles.modeOn]}>
              <Text style={[styles.modeText, mode === 'announce' && styles.modeTextOn]}>Announce</Text>
            </Pressable>
          </View>

          {mode === 'announce' ? (
            <View testID="announce-panel" style={styles.thread}>
              <Text style={styles.announceHelp}>Send a note to families at {owner.today?.locationName}. It shows on their home screen.</Text>
              <TextInput testID="announce-title" value={announceTitle} onChangeText={setAnnounceTitle} style={styles.input} />
              <TextInput
                testID="announce-body"
                value={announceBody}
                onChangeText={setAnnounceBody}
                placeholder="Write the announcement..."
                placeholderTextColor={ownerBright.muted}
                style={[styles.input, styles.announceInput]}
                multiline
              />
              <Pressable
                testID="announce-send"
                accessibilityRole="button"
                style={styles.send}
                onPress={() => {
                  if (!announceBody.trim()) return;
                  owner.announce(announceTitle.trim() || 'Announcement', announceBody.trim());
                  setAnnounceBody('');
                }}
              >
                <Text style={styles.sendText}>Send</Text>
              </Pressable>
              {owner.state.announcements.map((item) => (
                <View key={item.id} style={styles.bubbleThem}>
                  <Text style={styles.bubbleText}>{item.title}</Text>
                  <Text style={styles.bubbleMeta}>{item.body}</Text>
                </View>
              ))}
            </View>
          ) : active ? (
            <View testID="thread-card" style={styles.thread}>
              <View style={styles.threadHead}>
                <Avatar initials={active.initials} gold />
                <View style={styles.threadCopy}>
                  <Text style={styles.threadName}>{active.name}</Text>
                  <Text style={styles.threadMeta}>{active.phone} · {active.locationLabel}</Text>
                </View>
                <Text testID="stage-pill" style={styles.stage}>{active.stage}</Text>
              </View>
              {active.messages.map((message) => (
                <View key={message.id} style={message.from === 'us' ? styles.bubbleUs : styles.bubbleThem}>
                  <Text style={styles.bubbleText}>{message.text}</Text>
                  <Text style={styles.bubbleMeta}>
                    {message.failed ? 'Couldn’t send' : message.pending ? 'Sending…' : message.atLabel || active.channel}
                  </Text>
                  {message.failed ? (
                    <Pressable testID={`retry-${message.id}`} onPress={() => owner.retryMessage(active.id, message.id)}>
                      <Text style={styles.retry}>Retry</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                <Pressable
                  testID="suggest-reply"
                  style={styles.chip}
                  onPress={() => {
                    setSuggesting(true);
                    setSuggestError(null);
                    void draftSuggestedReply({ thread: active, preview: owner.preview, state: owner.state }).then((result) => {
                      setSuggesting(false);
                      if (!result.ok) {
                        setSuggestError(result.error);
                        return;
                      }
                      setDraft(result.text);
                    });
                  }}
                >
                  <Text style={styles.chipText}>{suggesting ? 'Drafting…' : 'Suggest reply'}</Text>
                </Pressable>
                {CHIPS.map((chip) => (
                  <Pressable key={chip.id} testID={`chip-${chip.id}`} style={styles.chip} onPress={() => setDraft(chip.text)}>
                    <Text style={styles.chipText}>{chip.label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              {suggestError ? <Text testID="suggest-reply-error" style={styles.retry}>{suggestError}</Text> : null}
              <Text testID="suggest-reply-note" style={styles.threadMeta}>Suggested replies stay in the box until you press Send.</Text>
              <View style={styles.composer}>
                <TextInput
                  testID="message-input"
                  value={draft}
                  onChangeText={setDraft}
                  placeholder="Write a reply..."
                  placeholderTextColor={ownerBright.muted}
                  style={styles.composerInput}
                />
                <Pressable testID="message-call" accessibilityRole="button" accessibilityLabel="Call" style={styles.round} onPress={() => setCallOpen(true)}>
                  <Phone color={ownerBright.success} size={18} strokeWidth={2.2} />
                </Pressable>
                <Pressable
                  testID="message-send"
                  accessibilityRole="button"
                  style={[styles.round, styles.roundOn]}
                  onPress={() => {
                    owner.sendMessage(active.id, draft);
                    setDraft('');
                  }}
                >
                  <Send color={ownerBright.onInk} size={16} strokeWidth={2.2} />
                </Pressable>
              </View>
            </View>
          ) : <Text style={styles.empty}>No messages waiting.</Text>}
          <CallSheet
            visible={callOpen}
            thread={active}
            name={active?.name ?? ''}
            phone={active?.phone ?? ''}
            onClose={() => setCallOpen(false)}
            onFollowUp={(text) => setDraft(text)}
          />

          {mode !== 'announce' ? (
            <View testID="next-unreplied">
              <Text style={styles.nextLabel}>Next unreplied</Text>
              <View style={styles.nextCard}>
                {next.map((thread) => (
                  <Pressable key={thread.id} testID={`next-${thread.id}`} style={styles.nextRow} onPress={() => setActiveId(thread.id)}>
                    <Avatar initials={thread.initials} />
                    <View style={styles.threadCopy}>
                      <Text style={styles.threadName}>{thread.name}</Text>
                      <Text style={styles.threadMeta} numberOfLines={1}>{thread.messages[thread.messages.length - 1]?.text}</Text>
                    </View>
                    <Text style={styles.threadMeta}>{thread.atLabel}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </OwnerPage>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 28 },
  banner: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: ownerBright.ink,
    borderRadius: 18,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bannerCopy: { flex: 1, minWidth: 0 },
  bannerKicker: { color: ownerBright.gold, fontFamily: fontFamilies.interSemiBold, fontSize: 12 },
  bannerTitle: { color: ownerBright.onInk, fontFamily: fontFamilies.interSemiBold, marginTop: 2 },
  bannerOpen: { color: ownerBright.onInk, fontFamily: fontFamilies.interBold },
  title: { paddingHorizontal: 20, marginTop: 16, fontFamily: fontFamilies.interBold, fontSize: 34, color: ownerBright.ink },
  switcher: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginTop: 12 },
  mode: { minHeight: ownerHit.min, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ownerBright.quiet, justifyContent: 'center' },
  modeOn: { backgroundColor: ownerBright.card },
  modeText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary },
  modeTextOn: { color: ownerBright.ink },
  thread: {
    margin: 16,
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    padding: 14,
    gap: 10,
    shadowColor: ownerBright.ink,
    shadowOpacity: 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  threadHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  threadCopy: { flex: 1 },
  threadName: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  threadMeta: { fontFamily: fontFamilies.interRegular, color: ownerBright.muted, fontSize: 13 },
  stage: { backgroundColor: ownerBright.champagne, color: ownerBright.warning, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, fontFamily: fontFamilies.interSemiBold, fontSize: 12 },
  bubbleThem: { backgroundColor: ownerBright.search, borderRadius: 16, padding: 12 },
  bubbleUs: { backgroundColor: ownerBright.champagne, borderRadius: 16, padding: 12 },
  bubbleText: { fontFamily: fontFamilies.interRegular, fontSize: 15, color: ownerBright.ink, lineHeight: 21 },
  bubbleMeta: { marginTop: 6, fontFamily: fontFamilies.interRegular, color: ownerBright.muted, fontSize: 12 },
  retry: { marginTop: 6, color: ownerBright.danger, fontFamily: fontFamilies.interBold },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: { flexShrink: 0, minHeight: 36, paddingHorizontal: 10, borderRadius: 999, backgroundColor: ownerBright.champagne, justifyContent: 'center' },
  chipText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 12 },

  composer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  composerInput: { flex: 1, minHeight: ownerHit.row, borderRadius: 999, backgroundColor: ownerBright.search, paddingHorizontal: 14, fontFamily: fontFamilies.interRegular, color: ownerBright.ink },
  round: { width: ownerHit.min, height: ownerHit.min, borderRadius: 22, backgroundColor: ownerBright.successBg, alignItems: 'center', justifyContent: 'center' },
  roundOn: { backgroundColor: ownerBright.ink },
  nextLabel: { marginHorizontal: 20, marginBottom: 8, fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary },
  nextCard: { marginHorizontal: 16, backgroundColor: ownerBright.card, borderRadius: 22, paddingHorizontal: 12 },
  nextRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 10 },
  empty: { margin: 20, color: ownerBright.muted, fontFamily: fontFamilies.interRegular },
  announceHelp: { fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, lineHeight: 20 },
  input: { minHeight: ownerHit.row, borderRadius: 14, backgroundColor: ownerBright.search, paddingHorizontal: 12, fontFamily: fontFamilies.interRegular, color: ownerBright.ink },
  announceInput: { minHeight: 90, paddingTop: 12 },
  send: { minHeight: ownerHit.primary, borderRadius: 14, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: ownerBright.onInk, fontFamily: fontFamilies.interBold },
});
