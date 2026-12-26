import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { Phone, Search, Send, SquarePen, Star, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { SkeletonCards, SkeletonList } from '@/components/ui/Skeleton';
import type { OwnerTabParamList } from '@/navigation/types';
import { filterThreads, newLeadThread, unrepliedSections, unrepliedThreads, type MessageFilter, type MessageSort } from '@/owner/logic';
import { resolveThreadChannel } from '@/owner/snapshot';
import { draftSuggestedReply } from '@/owner/suggestedReply';
import type { MessageThread } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { ThemeToggle } from '@/theme/ownerTheme';

import { CallSheet } from './CallSheet';
import { AccountButton, Avatar, Notice, OwnerPage, useOwnerFrame } from './chrome';
import { NewMessageSheet } from './NewMessageSheet';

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
  selected,
  starred,
  onOpen,
  onStar,
  onCall,
}: {
  thread: MessageThread;
  selected?: boolean;
  starred: boolean;
  onOpen: () => void;
  onStar: () => void;
  onCall: () => void;
}) {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const isApp = resolveThreadChannel(thread) === 'app';
  const lastText = thread.messages[thread.messages.length - 1]?.text || 'No messages yet';
  return (
    <View testID={`next-${thread.id}`} style={[styles.nextRow, selected && styles.nextRowActive]}>
      <Pressable onPress={onOpen} style={styles.threadCopy} accessibilityRole="button">
        <View style={styles.rowTitleLine}>
          {thread.unreplied ? <View style={styles.unreadDot} /> : null}
          <Text style={styles.threadName} numberOfLines={1}>{thread.name}</Text>
          <Text
            testID={`channel-${thread.id}`}
            style={[styles.channelPill, isApp ? styles.channelApp : styles.channelSms]}
          >
            {isApp ? 'App' : 'SMS'}
          </Text>
        </View>
        <Text style={styles.threadMeta} numberOfLines={1}>{lastText}</Text>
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
  const [mode, setMode] = useState<Mode>('all');
  const [activeId, setActiveId] = useState(route.params?.threadId ?? owner.state.threads[0]?.id ?? '');
  const [draft, setDraft] = useState('');
  const [announceTitle, setAnnounceTitle] = useState('This week at the gym');
  const [announceBody, setAnnounceBody] = useState('');
  const [filter, setFilter] = useState<MessageFilter>(route.params?.filter === 'unread' ? 'unread' : 'recent');
  const [sort, setSort] = useState<MessageSort>('recent');
  const [stars, setStars] = useState<Record<string, boolean>>({});
  const [callIntent, setCallIntent] = useState('');
  const [callThread, setCallThread] = useState<MessageThread | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const lead = newLeadThread(owner.state);
  const starredThreads = useMemo(
    () => owner.state.threads.map((thread) => ({ ...thread, starred: stars[thread.id] ?? thread.starred })),
    [owner.state.threads, stars],
  );
  const queue = filterThreads(
    mode === 'all' ? starredThreads : starredThreads.filter((thread) => thread.unreplied),
    '',
    filter === 'recent' ? 'all' : filter,
    sort,
  );
  const searching = search.trim().length > 0;
  // A search looks at every conversation, whatever tab or filter is selected.
  const matches = searching ? filterThreads(starredThreads, search, 'all', sort) : [];
  const active = starredThreads.find((thread) => thread.id === activeId) ?? queue[0] ?? null;
  const activeIsApp = active ? resolveThreadChannel(active) === 'app' : false;
  const sections = unrepliedSections(queue);
  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void Promise.resolve(owner.refreshLive()).finally(() => setRefreshing(false));
  }, [owner]);
  useEffect(() => {
    if (route.params?.threadId) {
      setActiveId(route.params.threadId);
      setMode((current) => (current === 'announce' ? 'all' : current));
    }
    if (route.params?.filter === 'unread') {
      setFilter('unread');
      setMode('all');
    }
    if (route.params?.draft) setDraft(route.params.draft);
  }, [route.params?.threadId, route.params?.filter, route.params?.draft]);

  return (
    <OwnerPage testID="messages-screen">
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={ownerBright.gold}
          />
        }
      >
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
            <View style={styles.titleActions}>
              <Pressable
                testID="messages-new"
                accessibilityRole="button"
                accessibilityLabel="New Message"
                onPress={() => setNewOpen(true)}
                style={styles.newBtn}
              >
                <SquarePen color={ownerBright.onInk} size={15} strokeWidth={2.2} />
                <Text style={styles.newBtnText}>New Message</Text>
              </Pressable>
              <ThemeToggle />
              <AccountButton />
            </View>
          </View>
          <View style={styles.searchBar}>
            <Search color={ownerBright.muted} size={18} strokeWidth={2.2} />
            <TextInput
              testID="messages-search"
              accessibilityLabel="Search conversations"
              value={search}
              onChangeText={setSearch}
              placeholder="Search name, phone, or message"
              placeholderTextColor={ownerBright.muted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {search ? (
              <Pressable testID="messages-search-clear" accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setSearch('')} style={styles.searchClear}>
                <X color={ownerBright.secondary} size={16} strokeWidth={2.4} />
              </Pressable>
            ) : null}
          </View>
          {searching ? (
            <View testID="messages-search-results">
              <Text style={styles.nextLabel}>Results · {matches.length}</Text>
              {matches.length ? (
                <View style={styles.nextCard}>
                  {matches.map((thread) => (
                    <ThreadRow
                      key={thread.id}
                      thread={thread}
                      starred={!!stars[thread.id]}
                      onOpen={() => { setActiveId(thread.id); setMode('all'); setSearch(''); }}
                      onStar={() => setStars((current) => ({ ...current, [thread.id]: !current[thread.id] }))}
                      onCall={() => { setCallIntent('in-app-call'); setCallThread(thread); }}
                    />
                  ))}
                </View>
              ) : (
                <Text testID="messages-search-empty" style={styles.empty}>No conversations match “{search.trim()}”.</Text>
              )}
            </View>
          ) : (
          <>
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

          {owner.loading && !owner.preview && !owner.state.threads.length ? (
            <View testID="messages-loading" style={{ gap: 12, paddingHorizontal: 16 }}>
              <SkeletonCards count={1} media={120} lines={1} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
              <SkeletonList rows={5} trailing tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
            </View>
          ) : mode === 'announce' ? (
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
                  <Text style={styles.threadMeta}>{[active.phone, active.locationLabel].filter(Boolean).join(' · ')}</Text>
                </View>
                <View style={styles.headBadges}>
                  <Text
                    testID="active-channel-pill"
                    style={[styles.channelPill, activeIsApp ? styles.channelApp : styles.channelSms]}
                  >
                    {activeIsApp ? 'App' : 'SMS'}
                  </Text>
                  <Text testID="stage-pill" style={styles.stage}>{active.stage}</Text>
                </View>
              </View>
              {active.messages.length === 0 ? (
                <Text style={styles.emptyThread}>No messages yet. Send the first message below.</Text>
              ) : null}
              {active.messages.map((message) => (
                <View key={message.id} style={message.from === 'us' ? styles.bubbleUs : styles.bubbleThem}>
                  <Text style={styles.bubbleText}>{message.text}</Text>
                  {message.failed ? (
                    <View style={styles.failedRow}>
                      <Text testID={`error-${message.id}`} style={styles.failedText}>
                        Couldn’t send{message.error ? ` · ${message.error}` : ''}
                      </Text>
                      <Pressable testID={`retry-${message.id}`} onPress={() => owner.retryMessage(active.id, message.id)}>
                        <Text style={styles.retry}>Retry</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Text style={styles.bubbleMeta}>
                      {message.pending ? 'Sending…' : message.atLabel || active.channel}
                    </Text>
                  )}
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
                <Pressable
                  testID="message-call"
                  accessibilityRole="button"
                  accessibilityLabel="Call"
                  style={styles.round}
                  onPress={() => {
                    setCallIntent('in-app-call');
                    setCallThread(active);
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
          ) : (
            <View testID="messages-empty" style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No messages waiting.</Text>
              <Text style={styles.emptySubtitle}>Start a conversation with any member, family, or lead at this location.</Text>
              <Pressable
                testID="messages-empty-new"
                accessibilityRole="button"
                onPress={() => setNewOpen(true)}
                style={styles.emptyCta}
              >
                <Text style={styles.sendText}>New Message</Text>
              </Pressable>
            </View>
          )}

          {mode === 'all' ? (
            <View testID="all-threads">
              <Text style={styles.nextLabel}>All conversations · {queue.length}</Text>
              {queue.length ? (
                <View style={styles.nextCard}>
                  {queue.map((thread) => (
                    <ThreadRow
                      key={thread.id}
                      thread={thread}
                      selected={active?.id === thread.id}
                      starred={!!stars[thread.id]}
                      onOpen={() => setActiveId(thread.id)}
                      onStar={() => setStars((current) => ({ ...current, [thread.id]: !current[thread.id] }))}
                      onCall={() => {
                        setCallIntent('in-app-call');
                        setCallThread(thread);
                      }}
                    />
                  ))}
                </View>
              ) : (
                <Text style={styles.empty}>No conversations match this filter.</Text>
              )}
            </View>
          ) : mode === 'unreplied' ? (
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
                      selected={active?.id === thread.id}
                      starred={!!stars[thread.id]}
                      onOpen={() => setActiveId(thread.id)}
                      onStar={() => setStars((current) => ({ ...current, [thread.id]: !current[thread.id] }))}
                      onCall={() => {
                        setCallIntent('in-app-call');
                        setCallThread(thread);
                      }}
                    />
                  ))}
                  {!rows.length ? <Text style={styles.empty}>None in {label.toLowerCase()}.</Text> : null}
                </View>
              ))}
            </View>
          ) : null}

          </>
          )}

          <NewMessageSheet
            visible={newOpen}
            onClose={() => setNewOpen(false)}
            onOpened={(threadId) => {
              setMode('all');
              setActiveId(threadId);
            }}
          />
          <CallSheet
            visible={!!callThread}
            thread={callThread}
            name={callThread?.name ?? ''}
            phone={callThread?.phone ?? ''}
            onClose={() => setCallThread(null)}
            onFollowUp={(text) => setDraft(text)}
          />
          <View testID="messages-call-intent" accessibilityLabel={callIntent} />
        </View>
      </ScrollView>
    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingBottom: 28 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 10, marginBottom: 6, paddingHorizontal: 14, minHeight: ownerHit.row, borderRadius: 18, backgroundColor: ownerBright.card },
  searchInput: { flex: 1, minHeight: ownerHit.min, fontFamily: fontFamilies.interRegular, fontSize: 15, color: ownerBright.ink },
  searchClear: { width: ownerHit.min, height: ownerHit.min, alignItems: 'center', justifyContent: 'center' },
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
  titleRow: { paddingHorizontal: 20, marginTop: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  titleActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  newBtn: {
    minHeight: ownerHit.min,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: ownerBright.ink,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  newBtnText: { color: ownerBright.onInk, fontFamily: fontFamilies.interSemiBold, fontSize: 13 },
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
  headBadges: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: ownerBright.gold },
  channelPill: {
    overflow: 'hidden',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontFamily: fontFamilies.interSemiBold,
    fontSize: 11,
  },
  channelSms: { backgroundColor: ownerBright.champagne, color: ownerBright.ink },
  channelApp: { backgroundColor: ownerBright.successBg, color: ownerBright.success },
  threadCopy: { flex: 1, minWidth: 0 },
  threadName: { flexShrink: 1, fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  threadMeta: { fontFamily: fontFamilies.interRegular, color: ownerBright.muted, fontSize: 13 },
  stage: { backgroundColor: ownerBright.champagne, color: ownerBright.warning, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, fontFamily: fontFamilies.interSemiBold, fontSize: 12 },
  emptyThread: { fontFamily: fontFamilies.interRegular, fontSize: 14, color: ownerBright.muted, paddingVertical: 8 },
  bubbleThem: { backgroundColor: ownerBright.search, borderRadius: 16, padding: 12 },
  bubbleUs: { backgroundColor: ownerBright.champagne, borderRadius: 16, padding: 12 },
  bubbleText: { fontFamily: fontFamilies.interRegular, fontSize: 15, color: ownerBright.ink, lineHeight: 21 },
  bubbleMeta: { marginTop: 6, fontFamily: fontFamilies.interRegular, color: ownerBright.muted, fontSize: 12 },
  failedRow: { marginTop: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  failedText: { flex: 1, minWidth: 0, fontFamily: fontFamilies.interMedium, color: ownerBright.danger, fontSize: 12 },
  retry: { color: ownerBright.danger, fontFamily: fontFamilies.interBold, fontSize: 13 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: { flexShrink: 0, minHeight: 36, paddingHorizontal: 10, borderRadius: 999, backgroundColor: ownerBright.champagne, justifyContent: 'center' },
  chipText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 12 },

  composer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  composerInput: { flex: 1, minHeight: ownerHit.row, borderRadius: 999, backgroundColor: ownerBright.search, paddingHorizontal: 14, fontFamily: fontFamilies.interRegular, color: ownerBright.ink },
  round: { width: ownerHit.min, height: ownerHit.min, borderRadius: 22, backgroundColor: ownerBright.successBg, alignItems: 'center', justifyContent: 'center' },
  roundOn: { backgroundColor: ownerBright.ink },
  nextLabel: { marginHorizontal: 20, marginBottom: 8, fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary },
  nextCard: { marginHorizontal: 16, backgroundColor: ownerBright.card, borderRadius: 22, paddingHorizontal: 12, paddingVertical: 4 },
  nextRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 6, borderRadius: 14 },
  nextRowActive: { backgroundColor: ownerBright.search },
  emptyCard: {
    margin: 16,
    padding: 20,
    borderRadius: 22,
    backgroundColor: ownerBright.card,
    gap: 8,
  },
  emptyTitle: { fontFamily: fontFamilies.interBold, fontSize: 18, color: ownerBright.ink },
  emptySubtitle: { fontFamily: fontFamilies.interRegular, fontSize: 14, color: ownerBright.secondary, lineHeight: 20 },
  emptyCta: { marginTop: 6, minHeight: ownerHit.primary, borderRadius: 14, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
  empty: { margin: 20, color: ownerBright.muted, fontFamily: fontFamilies.interRegular },
  announceHelp: { fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, lineHeight: 20 },
  input: { minHeight: ownerHit.row, borderRadius: 14, backgroundColor: ownerBright.search, paddingHorizontal: 12, fontFamily: fontFamilies.interRegular, color: ownerBright.ink },
  announceInput: { minHeight: 90, paddingTop: 12 },
  send: { minHeight: ownerHit.primary, borderRadius: 14, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: ownerBright.onInk, fontFamily: fontFamilies.interBold },
});
}
