import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerMoneyStackParamList, OwnerTabParamList } from '@/navigation/types';
import { money } from '@/owner/format';
import { locationBook, pipelineTotal, sumWeekCents, weekBooks } from '@/owner/money';
import { REVIEWS_NOT_CONNECTED } from '@/owner/reviewsCopy';
import { readOwnerShot } from '@/owner/qa';
import { useOwner } from '@/owner/workspace';
import { ownerBright, ownerHit } from '@/theme/ownerBright';
import { fontFamilies } from '@/theme';

import { Card, Notice, OwnerPage, Pill, Sheet, TopBar, useOwnerFrame, useScrollClearance } from './chrome';
import { PrimaryButton, QuietButton, SectionHead, Segmented } from './moneyUi';

type MoneyView = 'today' | 'week';

export default function MoneyScreen() {
  const owner = useOwner();
  const frame = useOwnerFrame();
  const clearance = useScrollClearance();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerMoneyStackParamList, 'MoneyHome'>>();
  const shot = readOwnerShot();
  const [view, setView] = useState<MoneyView>(shot === 'weekly' ? 'week' : 'today');
  const [scope, setScope] = useState<string | 'all'>(shot === 'weekly' ? 'all' : owner.state.locationId);
  const [locationsOpen, setLocationsOpen] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [reply, setReply] = useState('Thanks for coming in — see you at the cages.');
  const desk = owner.state.money;
  const todayBook = locationBook(desk.books, owner.state.locationId);
  const weeks = weekBooks(desk.books, scope);
  const weekCents = sumWeekCents(weeks);
  const weekCompare = scope === 'all' && desk.source === 'preview'
    ? 12
    : (weeks.find((book) => book.comparePercent != null)?.comparePercent ?? null);
  const scopeName = scope === 'all'
    ? `All Locations (${owner.state.locations.length})`
    : owner.state.locations.find((location) => location.id === scope)?.name ?? 'Location';
  const locationName = view === 'week' ? scopeName : (owner.today?.locationName ?? 'Location');
  const failed = todayBook?.failed ?? [];
  const openFailed = failed.filter((charge) => charge.state === 'open' || charge.state === 'failed');
  const ledger = [...(todayBook?.disputes ?? []), ...(todayBook?.refunds ?? [])];

  return (
    <OwnerPage testID="money-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <TopBar
            locationName={locationName}
            onLocation={() => setLocationsOpen(true)}
            trailing={(
              <Pressable
                testID="money-take-payment"
                accessibilityRole="button"
                accessibilityLabel="Take Payment"
                onPress={() => navigation.navigate('TakePayment')}
                style={styles.take}
              >
                <Text style={styles.takeText}>+ Take Payment</Text>
              </Pressable>
            )}
          />
          <Notice text={owner.notice} onDismiss={owner.clearNotice} />
          <Segmented
            value={view}
            onChange={(id) => {
              const next = id === 'week' ? 'week' : 'today';
              setView(next);
              if (next === 'week') setScope('all');
            }}
            options={[
              { id: 'today', label: 'Today', testID: 'money-view-today' },
              { id: 'week', label: 'Weekly Report', testID: 'money-view-week' },
            ]}
          />

          {view === 'today' ? (
            <>
              <Card testID="revenue-card">
                <View style={styles.heroTop}>
                  <Text style={styles.kicker}>Today’s revenue</Text>
                  {todayBook?.comparePercent != null ? (
                    <View testID="money-compare" style={styles.compare}>
                      <Text style={styles.compareText}>▲ {todayBook.comparePercent}% {todayBook.compareLabel}</Text>
                    </View>
                  ) : null}
                </View>
                <Text testID="money-revenue" style={styles.hero}>{money(todayBook?.todayCents ?? 0)}</Text>
                <View style={styles.heroRule} />
                <View style={styles.counts}>
                  <Text testID="money-paid-count" style={styles.countMuted}>{todayBook?.paidCount ?? 0} paid</Text>
                  <Text testID="money-failed-count" style={styles.countDanger}>
                    {money(failed.reduce((sum, charge) => sum + charge.amountCents, 0))} failed ({failed.length})
                  </Text>
                  <Text testID="money-dispute-count" style={styles.countWarn}>{(todayBook?.disputes.length ?? 0)} dispute</Text>
                </View>
              </Card>

              {desk.gapNote ? <Text testID="money-gap" style={styles.gap}>{desk.gapNote}</Text> : null}

              <SectionHead title="Failed payments" meta={openFailed.length ? `${openFailed.length} need action` : 'None open'} />
              <Card testID="failed-card">
                {failed.length === 0 ? <Text style={styles.empty}>No failed charges on file for this location.</Text> : null}
                {failed.map((charge) => (
                  <View key={charge.id} testID={`failed-charge-${charge.id}`} style={styles.failed}>
                    <View style={styles.failedTop}>
                      <View style={styles.flex}>
                        <Text style={styles.name}>{charge.name}</Text>
                        <Text style={styles.sub}>{charge.detail}</Text>
                      </View>
                      <Text style={styles.amountDanger}>{money(charge.amountCents)}</Text>
                    </View>
                    {charge.error ? <Text testID={`failed-error-${charge.id}`} style={styles.error}>{charge.error}</Text> : null}
                    {charge.state === 'retried' ? <Text style={styles.good}>Retry sent. Nothing else was charged.</Text> : null}
                    {charge.state === 'link-sent' ? <Text style={styles.good}>Card link sent. Nothing was charged yet.</Text> : null}
                    {charge.state === 'open' || charge.state === 'failed' ? (
                      <View style={styles.actionRow}>
                        <View style={styles.actionGrow}>
                          <PrimaryButton testID={`retry-charge-${charge.id}`} label="Retry Charge" onPress={() => owner.retryFailedCharge(charge.id)} />
                        </View>
                        <View style={styles.actionGrow}>
                          <QuietButton testID={`send-link-${charge.id}`} label="Send Card Link" onPress={() => owner.sendFailedLink(charge.id)} />
                        </View>
                      </View>
                    ) : null}
                  </View>
                ))}
              </Card>

              <SectionHead title="Refunds & disputes" />
              <Card testID="ledger-card">
                {ledger.length === 0 ? <Text style={styles.empty}>No refunds or disputes on file.</Text> : null}
                {ledger.map((row) => (
                  <View key={row.id} testID={`ledger-${row.id}`} style={styles.ledger}>
                    <View style={styles.flex}>
                      <Text style={[styles.name, row.kind === 'dispute' && styles.warnText]}>{row.title}</Text>
                      <Text style={[styles.sub, row.kind === 'dispute' && styles.warnText]}>{row.detail}</Text>
                    </View>
                    {row.actionLabel ? (
                      <Pill testID={`review-${row.id}`} label={row.actionLabel} tone="gold" onPress={() => owner.clearNotice()} />
                    ) : (
                      <Text style={styles.refundAmount}>−{money(row.amountCents)}</Text>
                    )}
                  </View>
                ))}
              </Card>
            </>
          ) : (
            <>
              <Card testID="week-card">
                <View style={styles.heroTop}>
                  <Text style={styles.kicker}>Weekly revenue · {weeks.length} location{weeks.length === 1 ? '' : 's'}</Text>
                  {weekCompare != null ? (
                    <View testID="week-compare" style={styles.compare}>
                      <Text style={styles.compareText}>▲ {weekCompare}% WoW</Text>
                    </View>
                  ) : null}
                </View>
                <Text testID="week-revenue" style={styles.hero}>{money(weekCents)}</Text>
                <Text testID="week-range" style={styles.range}>{desk.weekLabel}</Text>
                <View style={styles.locGrid}>
                  {weeks.map((book) => {
                    const name = owner.state.locations.find((location) => location.id === book.locationId)?.name ?? 'Location';
                    return (
                      <View key={book.locationId} testID={`week-location-${book.locationId}`} style={styles.locCell}>
                        <Text style={styles.sub}>{name}</Text>
                        <Text style={styles.locAmount}>{money(book.weekCents)}</Text>
                        <Text style={styles.attend}>
                          {book.attendancePercent == null ? 'Attendance not on file' : `${book.attendancePercent}% attend`}
                          {' · '}
                          +{book.newMembers} new
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </Card>
              {desk.source === 'live' && weekCompare == null ? (
                <Text testID="week-compare-gap" style={styles.gap}>No prior week of paid charges to compare.</Text>
              ) : null}

              <View style={styles.sectionAction}>
                <Text style={styles.sectionTitle}>Sales pipeline · {pipelineTotal(desk.pipeline)} leads</Text>
                <Pressable testID="pipeline-open" accessibilityRole="button" onPress={() => setBoardOpen(true)} style={styles.linkHit}>
                  <Text style={styles.openBoardText}>Open board</Text>
                </Pressable>
              </View>
              {desk.pipelineNote ? <Text testID="pipeline-note" style={styles.gap}>{desk.pipelineNote}</Text> : null}
              <View style={styles.stages}>
                {desk.pipeline.map((stage) => (
                  <View key={stage.id} testID={`pipeline-${stage.id}`} style={[styles.stage, stage.id === 'trial' && styles.stageTrial, stage.id === 'won' && styles.stageWon]}>
                    <Text style={[styles.stageCount, stage.id === 'won' && styles.good, stage.id === 'trial' && styles.warnText]}>{stage.count}</Text>
                    <Text style={styles.stageLabel}>{stage.label}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.sectionAction}>
                <Text style={styles.sectionTitle}>Today’s tasks</Text>
                <Pressable testID="task-add" accessibilityRole="button" onPress={() => setTaskOpen(true)} style={styles.linkHit}>
                  <Text style={styles.openBoardText}>+ Add task</Text>
                </Pressable>
              </View>
              <Card>
                {desk.tasks.length === 0 ? <Text style={styles.empty}>Nothing is due right now.</Text> : null}
                {desk.tasks.map((task) => (
                  <View key={task.id} testID={`task-${task.id}`} style={styles.task}>
                    <Pressable
                      testID={`task-check-${task.id}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: task.done }}
                      onPress={() => owner.completeTask(task.id)}
                      style={[styles.box, task.done && styles.boxOn]}
                    >
                      {task.done ? <Text style={styles.boxMark}>✓</Text> : null}
                    </Pressable>
                    <View style={styles.flex}>
                      <Text style={[styles.name, task.done && styles.doneText]}>{task.title}</Text>
                      <Text style={styles.sub}>{task.detail}</Text>
                    </View>
                    <QuietButton
                      testID={`task-action-${task.id}`}
                      label={task.action === 'text' ? 'Text' : 'Sell'}
                      onPress={() => {
                        owner.completeTask(task.id);
                        if (task.action === 'text' && task.threadId) {
                          navigation.getParent()?.navigate('Messages' as keyof OwnerTabParamList, { threadId: task.threadId });
                          return;
                        }
                        navigation.navigate('TakePayment', { memberId: task.memberId });
                      }}
                    />
                  </View>
                ))}
              </Card>

              <Card testID="reviews-card">
                <View style={styles.heroTop}>
                  <Text style={styles.sectionInline}>Google Reviews</Text>
                  <Text testID="reviews-average" style={styles.avg}>
                    {desk.reviews.average == null ? 'Not connected' : `${desk.reviews.average}★ avg`}
                  </Text>
                </View>
                <View style={styles.reviewMeta}>
                  <Text style={styles.sub}>{desk.reviews.readyCount} happy sessions ready</Text>
                  <Text style={styles.sub}>{desk.reviews.unrepliedCount} new reviews to answer</Text>
                </View>
                {!desk.reviews.connected ? <Text testID="reviews-gap" style={styles.gap}>{REVIEWS_NOT_CONNECTED}</Text> : null}
                {desk.reviews.requestsSent ? <Text testID="reviews-sent" style={styles.good}>Review requests ready.</Text> : null}
                {desk.reviews.replied ? <Text testID="reviews-replied" style={styles.good}>Replies saved.</Text> : null}
                <View style={styles.actionRow}>
                  <View style={styles.actionGrow}>
                    <PrimaryButton
                      testID="reviews-send"
                      label={`Send ${desk.reviews.readyCount} ★`}
                      onPress={() => owner.sendReviewRequests()}
                    />
                  </View>
                  <View style={styles.actionGrow}>
                    <QuietButton testID="reviews-reply" label={`Reply (${desk.reviews.unrepliedCount} new)`} onPress={() => setReplyOpen(true)} />
                  </View>
                </View>
              </Card>
            </>
          )}
          <View testID="money-scroll-clearance" style={{ height: clearance }} />
        </View>
      </ScrollView>

      <Sheet testID="money-locations" visible={locationsOpen} title="Location" onClose={() => setLocationsOpen(false)}>
        {view === 'week' ? (
          <Pressable testID="location-option-all" style={styles.sheetRow} onPress={() => { setScope('all'); setLocationsOpen(false); }}>
            <Text style={styles.name}>All Locations ({owner.state.locations.length})</Text>
          </Pressable>
        ) : null}
        {owner.state.locations.map((location) => (
          <Pressable
            key={location.id}
            testID={`location-option-${location.id}`}
            style={styles.sheetRow}
            onPress={() => {
              if (view === 'week') setScope(location.id);
              else owner.setLocation(location.id);
              setLocationsOpen(false);
            }}
          >
            <Text style={styles.name}>{location.name}</Text>
          </Pressable>
        ))}
      </Sheet>

      <Sheet testID="pipeline-sheet" visible={boardOpen} title="Sales pipeline" onClose={() => setBoardOpen(false)}>
        {desk.pipeline.map((stage) => (
          <Text key={stage.id} style={styles.sheetLine}>{stage.count} {stage.label}</Text>
        ))}
        <Text style={styles.sub}>Leads on this phone stay in Messages. The full board is on the front desk.</Text>
      </Sheet>

      <Sheet testID="task-sheet" visible={taskOpen} title="Add a task" onClose={() => setTaskOpen(false)}>
        <TextInput
          testID="task-title"
          value={taskTitle}
          onChangeText={setTaskTitle}
          placeholder="What needs doing?"
          placeholderTextColor={ownerBright.muted}
          style={styles.input}
        />
        <PrimaryButton
          testID="task-save"
          label="Save task"
          onPress={() => {
            owner.addTask(taskTitle);
            setTaskTitle('');
            setTaskOpen(false);
          }}
        />
      </Sheet>

      <Sheet testID="reply-sheet" visible={replyOpen} title="Reply to reviews" onClose={() => setReplyOpen(false)}>
        <Text style={styles.sub}>{desk.reviews.unrepliedCount} new reviews</Text>
        <TextInput testID="reply-body" value={reply} onChangeText={setReply} multiline style={[styles.input, styles.replyInput]} />
        <PrimaryButton
          testID="reply-send"
          label="Save replies"
          onPress={() => {
            owner.replyReviews();
            setReplyOpen(false);
          }}
        />
      </Sheet>
    </OwnerPage>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 8 },
  take: {
    minHeight: ownerHit.min,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: ownerBright.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  takeText: { fontFamily: fontFamilies.interBold, fontSize: 14, color: ownerBright.onInk },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 10 },
  kicker: { fontFamily: fontFamilies.interMedium, fontSize: 14, color: ownerBright.secondary, flex: 1 },
  compare: { backgroundColor: ownerBright.successBg, borderRadius: 999, paddingHorizontal: 10, minHeight: 28, justifyContent: 'center' },
  compareText: { fontFamily: fontFamilies.interSemiBold, fontSize: 12, color: ownerBright.success },
  hero: { fontFamily: fontFamilies.interBold, fontSize: 42, color: ownerBright.ink, letterSpacing: -1, paddingVertical: 6 },
  heroRule: { height: 1, backgroundColor: ownerBright.hairline, marginVertical: 8 },
  counts: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingBottom: 10 },
  countMuted: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.secondary },
  countDanger: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.danger },
  countWarn: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.warning },
  gap: { marginHorizontal: 20, marginTop: 8, fontFamily: fontFamilies.interRegular, fontSize: 13, lineHeight: 18, color: ownerBright.secondary },
  failed: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: ownerBright.hairline },
  failedTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  flex: { flex: 1 },
  name: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  sub: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.secondary, marginTop: 2 },
  amountDanger: { fontFamily: fontFamilies.interBold, fontSize: 18, color: ownerBright.danger },
  error: { fontFamily: fontFamilies.interMedium, color: ownerBright.danger, marginTop: 6 },
  good: { fontFamily: fontFamilies.interMedium, color: ownerBright.success, marginTop: 6 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionGrow: { flex: 1 },
  empty: { fontFamily: fontFamilies.interRegular, color: ownerBright.secondary, paddingVertical: 14 },
  ledger: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: ownerBright.hairline },
  warnText: { color: ownerBright.warning },
  refundAmount: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  range: { fontFamily: fontFamilies.interMedium, color: ownerBright.muted, marginBottom: 8 },
  locGrid: { flexDirection: 'row', gap: 10, paddingBottom: 12 },
  locCell: { flex: 1, backgroundColor: ownerBright.canvas, borderRadius: 16, padding: 12 },
  locAmount: { fontFamily: fontFamilies.interBold, fontSize: 22, color: ownerBright.ink, marginTop: 4 },
  attend: { fontFamily: fontFamilies.interMedium, fontSize: 12, color: ownerBright.success, marginTop: 4 },
  sectionAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginTop: 8 },
  sectionTitle: { fontFamily: fontFamilies.interBold, fontSize: 20, color: ownerBright.ink, flex: 1 },
  linkHit: { minHeight: ownerHit.min, justifyContent: 'center', paddingLeft: 12 },
  openBoardText: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.gold },
  stages: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 12 },
  stage: { flex: 1, backgroundColor: ownerBright.card, borderRadius: 16, minHeight: 78, alignItems: 'center', justifyContent: 'center' },
  stageTrial: { backgroundColor: ownerBright.champagne },
  stageWon: { backgroundColor: ownerBright.successBg },
  stageCount: { fontFamily: fontFamilies.interBold, fontSize: 22, color: ownerBright.ink },
  stageLabel: { fontFamily: fontFamilies.interMedium, fontSize: 12, color: ownerBright.secondary, marginTop: 2 },
  task: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: ownerBright.hairline },
  box: { width: 28, height: 28, borderRadius: 8, borderWidth: 1.5, borderColor: ownerBright.hairline, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: ownerBright.ink, borderColor: ownerBright.ink },
  boxMark: { color: ownerBright.onInk, fontFamily: fontFamilies.interBold },
  doneText: { textDecorationLine: 'line-through', color: ownerBright.muted },
  sectionInline: { fontFamily: fontFamilies.interBold, fontSize: 18, color: ownerBright.ink },
  avg: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.warning },
  reviewMeta: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 8 },
  sheetRow: { minHeight: ownerHit.row, justifyContent: 'center' },
  sheetLine: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink, paddingVertical: 6 },
  input: {
    minHeight: ownerHit.row,
    borderRadius: 14,
    backgroundColor: ownerBright.canvas,
    paddingHorizontal: 12,
    fontFamily: fontFamilies.interMedium,
    fontSize: 16,
    color: ownerBright.ink,
    marginBottom: 12,
  },
  replyInput: { minHeight: 88, paddingTop: 12 },
});
