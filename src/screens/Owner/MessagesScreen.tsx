import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { Phone, Send, Star } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerTabParamList } from '@/navigation/types';
import { filterThreads, newLeadThread, unrepliedSections, unrepliedThreads, type MessageFilter, type MessageSort } from '@/owner/logic';
import type { MessageThread } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { ThemeToggle } from '@/theme/ownerTheme';

import { Avatar, Notice, OwnerPage, useOwnerFrame } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';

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

function ThreadRow({
  thread,
  starred,
  onOpen,
  onStar,
  onCall,
}: {
  thread: MessageThread;
  starred: boolean;
  onOpen: () => void;
  onStar: () => void;
  onCall: () => void;
}) {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  return (
    <View testID={`next-${thread.id}`} style={styles.nextRow}>
      <Pressable onPress={onOpen} style={styles.threadCopy} accessibilityRole="button">
        <Text style={styles.threadName}>{thread.name}</Text>
        <Text style={styles.threadMeta} numberOfLines={1}>{thread.messages[thread.messages.length - 1]?.text}</Text>
      </Pressable>
      <Pressable testID={`star-${thread.id}`} accessibilityRole="button" accessibilityLabel={starred ? 'Unstar' : 'Star'} onPress={onStar}>
        <Star color={starred ? ownerBright.gold : ownerBright.muted} size={16} fill={starred ? ownerBright.gold : 'transparent'} />
      </Pressable>
      <Pressable testID={`call-${thread.id}`} accessibilityRole="button" accessibilityLabel={`Call ${thread.name}`} onPress={onCall}>
        <Phone color={ownerBright.success} size={16} />
      </Pressable>
    </View>
  );
}

const CHIPS = [
  { id: 'eval', label: 'Send Eval Link', text: 'Here’s the link to book a Saturday hitting eval. Reply with a time that works.' },
  { id: 'book', label: 'Book Session', text: 'I can book that session. What day and time works?' },
  { id: 'review', label: 'Ask for Review', text: 'Glad it landed. If you have a second, a Google review helps other families find us.' },
];

export default function MessagesScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const route = useRoute<RouteProp<OwnerTabParamList, 'Messages'>>();
  const [mode, setMode] = useState<Mode>('unreplied');
  const [activeId, setActiveId] = useState(route.params?.threadId ?? owner.state.threads[0]?.id ?? '');
  const [draft, setDraft] = useState('');
  const [announceTitle, setAnnounceTitle] = useState('This week at the gym');
  const [announceBody, setAnnounceBody] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MessageFilter>('recent');
  const [sort, setSort] = useState<MessageSort>('recent');
  const [stars, setStars] = useState<Record<string, boolean>>({});
  const [callIntent, setCallIntent] = useState('');
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState('Thanks for coming in — see you at the cages.');
  const lead = newLeadThread(owner.state);
  const starredThreads = useMemo(
    () => owner.state.threads.map((thread) => ({ ...thread, starred: stars[thread.id] ?? thread.starred })),
    [owner.state.threads, stars],
  );
  const queue = filterThreads(
    mode === 'all' ? starredThreads : starredThreads.filter((thread) => thread.unreplied),
    query,
    filter === 'recent' ? 'all' : filter,
    sort,
  );
  const active = starredThreads.find((thread) => thread.id === activeId) ?? queue[0] ?? null;
  const sections = unrepliedSections(queue);
  const desk = owner.state.money;

  useEffect(() => {
    if (route.params?.threadId) setActiveId(route.params.threadId);
  }, [route.params?.threadId]);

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
          <View style={styles.titleRow}>
            <Text style={styles.title}>Messages</Text>
            <ThemeToggle />
          </View>
          <TextInput
            testID="messages-search"
            value={query}
            onChangeText={setQuery}
            placeholder="Search a person"
            placeholderTextColor={ownerBright.muted}
            style={styles.search}
            autoCorrect={false}
          />
          <View style={styles.switcher}>
            {([
              ['recent', 'Recent'],
              ['unread', 'Unread'],
              ['starred', 'Starred'],
            ] as const).map(([id, label]) => (
              <Pressable key={id} testID={`filter-${id}`} onPress={() => setFilter(id)} style={[styles.mode, filter === id && styles.modeOn]}>
                <Text style={[styles.modeText, filter === id && styles.modeTextOn]}>{label}</Text>
              </Pressable>
            ))}
            <Pressable testID="sort-name" onPress={() => setSort((value) => (value === 'name' ? 'recent' : 'name'))} style={[styles.mode, sort === 'name' && styles.modeOn]}>
              <Text style={[styles.modeText, sort === 'name' && styles.modeTextOn]}>Sort A–Z</Text>
            </Pressable>
          </View>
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
                {CHIPS.map((chip) => (
                  <Pressable key={chip.id} testID={`chip-${chip.id}`} style={styles.chip} onPress={() => setDraft(chip.text)}>
                    <Text style={styles.chipText}>{chip.label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              <View style={styles.composer}>
                <TextInput
                  testID="message-input"
                  value={draft}
                  onChangeText={setDraft}
                  placeholder="Write a reply..."
                  placeholderTextColor={ownerBright.muted}
                  style={styles.composerInput}
                />
                <Pressable
                  testID="message-call"
                  accessibilityRole="button"
                  accessibilityLabel="Call"
                  style={styles.round}
                  onPress={() => {
                    const digits = (active.phone || '').replace(/[^\d+]/g, '');
                    const url = digits ? `tel:${digits}` : '';
                    setCallIntent(url);
                    if (url) void Linking.openURL(url).catch(() => undefined);
                  }}
                >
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

          {mode !== 'announce' ? (
            <View testID="next-unreplied">
              <Text style={styles.nextLabel}>Unreplied · {unrepliedThreads(owner.state).length} total, none hidden</Text>
              {([
                ['priorities', 'Priorities', sections.priorities],
                ['callbacks', 'Callbacks', sections.callbacks],
                ['rest', 'Unreplied', sections.unreplied],
              ] as const).map(([id, label, rows]) => (
                <View key={id} testID={`unreplied-${id}`}>
                  <Text style={styles.sectionLabel}>{label} ({rows.length})</Text>
                  {rows.map((thread) => (
                    <ThreadRow
                      key={thread.id}
                      thread={thread}
                      starred={!!stars[thread.id]}
                      onOpen={() => setActiveId(thread.id)}
                      onStar={() => setStars((current) => ({ ...current, [thread.id]: !current[thread.id] }))}
                      onCall={() => {
                        const digits = thread.phone.replace(/[^\d+]/g, '');
                        const url = digits ? `tel:${digits}` : '';
                        setCallIntent(url);
                        if (url) void Linking.openURL(url).catch(() => undefined);
                      }}
                    />
                  ))}
                  {!rows.length ? <Text style={styles.empty}>None in {label.toLowerCase()}.</Text> : null}
                </View>
              ))}
            </View>
          ) : null}

          <View testID="reviews-card" style={styles.reviews}>
            <Text style={styles.threadName}>Google reviews</Text>
            <Text testID="reviews-average" style={styles.threadMeta}>
              {desk.reviews.average == null ? 'Not connected' : `${desk.reviews.average}★ avg`}
            </Text>
            <Text style={styles.threadMeta}>{desk.reviews.unrepliedCount} new reviews to answer</Text>
            {desk.reviews.requestsSent ? <Text testID="reviews-sent" style={styles.good}>Review requests ready.</Text> : null}
            {desk.reviews.replied ? <Text testID="reviews-replied" style={styles.good}>Replies saved.</Text> : null}
            <View style={styles.reviewActions}>
              <PrimaryButton testID="reviews-send" label={`Send ${desk.reviews.readyCount} ★`} onPress={() => owner.sendReviewRequests()} />
              <QuietButton testID="reviews-reply" label="Reply" onPress={() => setReplyOpen(true)} />
            </View>
            {replyOpen ? (
              <View>
                <TextInput testID="reply-body" value={reply} onChangeText={setReply} style={styles.search} />
                <PrimaryButton testID="reply-send" label="Save replies" onPress={() => { owner.replyReviews(); setReplyOpen(false); }} />
              </View>
            ) : null}
          </View>
          <View testID="messages-call-intent" accessibilityLabel={callIntent} />
        </View>
      </ScrollView>
    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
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
  titleRow: { paddingHorizontal: 20, marginTop: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: fontFamilies.interBold, fontSize: 34, color: ownerBright.ink },
  search: {
    marginHorizontal: 16,
    marginTop: 8,
    minHeight: ownerHit.row,
    borderRadius: 16,
    backgroundColor: ownerBright.card,
    paddingHorizontal: 14,
    fontFamily: fontFamilies.interRegular,
    fontSize: 16,
    color: ownerBright.ink,
  },
  sectionLabel: { marginTop: 10, marginHorizontal: 16, fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary, fontSize: 13 },
  reviews: { marginHorizontal: 16, marginTop: 16, padding: 14, borderRadius: 18, backgroundColor: ownerBright.card, gap: 6 },
  reviewActions: { gap: 8, marginTop: 8 },
  good: { fontFamily: fontFamilies.interMedium, color: ownerBright.success },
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
}
