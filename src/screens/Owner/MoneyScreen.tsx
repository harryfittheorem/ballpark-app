import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerMoneyStackParamList, OwnerTabParamList } from '@/navigation/types';
import type { CatalogCategory } from '@/owner/types';
import { money } from '@/owner/format';
import { locationBook, pipelineTotal, sumWeekCents, weekBooks } from '@/owner/money';
import { readOwnerShot } from '@/owner/qa';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { ThemeToggle } from '@/theme/ownerTheme';

import { Card, Notice, OwnerPage, Pill, Sheet, useOwnerFrame, useScrollClearance } from './chrome';
import { PrimaryButton, QuietButton, SectionHead, Segmented } from './moneyUi';

type MoneyView = 'today' | 'week';

export default function MoneyScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const clearance = useScrollClearance();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerMoneyStackParamList, 'MoneyHome'>>();
  const shot = readOwnerShot();
  const [view, setView] = useState<MoneyView>(shot === 'weekly' ? 'week' : 'today');
  const scope = owner.state.locationId;
  const [reportsOpen, setReportsOpen] = useState(shot === 'weekly');
  useFocusEffect(useCallback(() => {
    if (shot !== 'weekly') setReportsOpen(false);
  }, [shot]));
  const [boardOpen, setBoardOpen] = useState(false);
  const [posQuery, setPosQuery] = useState('');
  const [posCategory, setPosCategory] = useState<'all' | CatalogCategory>('all');
  const [cart, setCart] = useState<{ id: string; qty: number }[]>([]);
  const [customerId, setCustomerId] = useState<string | 'walk-in' | ''>('');
  const [familyQuery, setFamilyQuery] = useState('');
  const [posError, setPosError] = useState('');
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const desk = owner.state.money;
  const todayBook = locationBook(desk.books, owner.state.locationId);
  const weeks = weekBooks(desk.books, scope);
  const weekCents = sumWeekCents(weeks);
  const weekCompare = scope === 'all' && desk.source === 'preview'
    ? 12
    : (weeks.find((book) => book.comparePercent != null)?.comparePercent ?? null);
  const products = desk.catalog.filter((item) => {
    if (posCategory !== 'all' && item.category !== posCategory) return false;
    const needle = posQuery.trim().toLowerCase();
    if (!needle) return true;
    return `${item.name} ${item.detail}`.toLowerCase().includes(needle);
  });
  const cartRows = cart.map((line) => {
    const item = desk.catalog.find((row) => row.id === line.id);
    return item ? { ...line, item } : null;
  }).filter((row): row is { id: string; qty: number; item: (typeof desk.catalog)[number] } => row !== null);
  const cartCents = cartRows.reduce((sum, line) => sum + line.item.priceCents * line.qty, 0);
  const families = owner.state.members.filter((member) => member.locationId === owner.state.locationId);
  const customer = customerId === 'walk-in' || !customerId ? null : families.find((member) => member.id === customerId) ?? null;
  const visibleFamilies = families.filter((member) => {
    const needle = familyQuery.trim().toLowerCase();
    if (!needle) return true;
    return `${member.name} ${member.parentName} ${member.email ?? ''}`.toLowerCase().includes(needle);
  });
  const addProduct = (id: string) => {
    setCart((rows) => {
      const found = rows.find((row) => row.id === id);
      if (found) return rows.map((row) => row.id === id ? { ...row, qty: row.qty + 1 } : row);
      return [...rows, { id, qty: 1 }];
    });
    setPosError('');
  };
  const failed = todayBook?.failed ?? [];
  const openFailed = failed.filter((charge) => charge.state === 'open' || charge.state === 'failed');
  const ledger = [...(todayBook?.disputes ?? []), ...(todayBook?.refunds ?? [])];

  return (
    <OwnerPage testID="money-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          {!reportsOpen ? (
            <>
              <View style={styles.posHead}>
                <Text testID="pos-title" style={styles.posTitle}>Front-Desk Quick Sale (POS)</Text>
                <ThemeToggle />
              </View>
              <Text style={styles.posHelp}>Ring up retail merchandise, drop-ins, and non-membership sales.</Text>
              <Notice text={owner.notice} onDismiss={owner.clearNotice} />
              <TextInput
                testID="pos-search"
                value={posQuery}
                onChangeText={setPosQuery}
                placeholder="Search items by name or SKU"
                placeholderTextColor={ownerBright.muted}
                style={styles.input}
              />
              <View style={styles.catRow}>
                {([
                  ['all', 'All'],
                  ['membership', 'Memberships'],
                  ['pack', 'Packs'],
                  ['retail', 'Gear'],
                ] as const).map(([id, label]) => (
                  <Pressable key={id} testID={`pos-cat-${id}`} onPress={() => setPosCategory(id)} style={[styles.cat, posCategory === id && styles.catOn]}>
                    <Text style={[styles.catText, posCategory === id && styles.catTextOn]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              <View testID="pos-products" style={styles.productGrid}>
                {products.map((item) => (
                  <Pressable key={item.id} testID={`pos-product-${item.id}`} accessibilityRole="button" onPress={() => addProduct(item.id)} style={styles.product}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.sub}>{item.detail}</Text>
                    <Text style={styles.locAmount}>{money(item.priceCents)}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.sectionTitle}>Current Sale</Text>
              <Card testID="pos-cart">
                {cartRows.length === 0 ? <Text style={styles.empty}>Tap a product to start a sale.</Text> : null}
                {cartRows.map((line) => (
                  <View key={line.id} style={styles.failedTop}>
                    <View style={styles.flex}>
                      <Text style={styles.name}>{line.item.name}</Text>
                      <Text style={styles.sub}>{money(line.item.priceCents)} each · {line.qty}</Text>
                    </View>
                    <Pressable testID={`pos-qty-${line.id}`} accessibilityRole="button" onPress={() => setCart((rows) => rows.flatMap((row) => row.id === line.id ? (row.qty > 1 ? [{ ...row, qty: row.qty - 1 }] : []) : [row]))}>
                      <Text style={styles.openBoardText}>{line.qty}</Text>
                    </Pressable>
                  </View>
                ))}
                <Text testID="pos-total" style={styles.hero}>{money(cartCents)}</Text>
              </Card>
              <Text style={styles.sectionTitle}>Customer</Text>
              <View style={styles.catRow}>
                <Pressable testID="pos-family" accessibilityRole="button" onPress={() => { setCustomerId(''); setPosError(''); }} style={[styles.cat, customerId !== 'walk-in' && styles.catOn]}>
                  <Text style={[styles.catText, customerId !== 'walk-in' && styles.catTextOn]}>Existing Family</Text>
                </Pressable>
                <Pressable testID="pos-walk-in" accessibilityRole="button" onPress={() => { setCustomerId('walk-in'); setPosError(''); }} style={[styles.cat, customerId === 'walk-in' && styles.catOn]}>
                  <Text style={[styles.catText, customerId === 'walk-in' && styles.catTextOn]}>Walk-in Customer</Text>
                </Pressable>
              </View>
              {customerId !== 'walk-in' ? (
                <>
                  <TextInput testID="pos-family-search" value={familyQuery} onChangeText={setFamilyQuery} placeholder="Search family or athlete name" placeholderTextColor={ownerBright.muted} style={styles.input} />
                  <View style={styles.familyList}>
                    {visibleFamilies.map((member) => (
                      <Pressable key={member.id} testID={`pos-member-${member.id}`} accessibilityRole="button" onPress={() => { setCustomerId(member.id); setPosError(''); }} style={[styles.familyRow, customerId === member.id && styles.familyRowOn]}>
                        <Text style={styles.name}>{member.name}{customerId === member.id ? ' · selected' : ''}</Text>
                        <Text style={styles.sub}>{member.cardLabel ?? 'No saved card'}</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : <Text style={styles.posHelp}>Walk-in has no saved card. Enter the card or send a link.</Text>}
              {posError ? <Text testID="pos-error" style={styles.error}>{posError}</Text> : null}
              <View style={styles.payRow}>
                <PrimaryButton
                  testID="pos-charge"
                  label={customer?.cardLabel ? `Charge Saved Card · ${money(cartCents)}` : `Enter Card · ${money(cartCents)}`}
                  onPress={() => {
                    if (!cartRows.length) { setPosError('Add a product before selling. Nothing was charged.'); return; }
                    if (!customerId) { setPosError('Select a customer before selling. Nothing was charged.'); return; }
                    const first = cartRows[0];
                    owner.patchCheckout({
                      memberId: customerId,
                      itemId: first.item.id,
                      category: first.item.category,
                      method: customer?.cardLabel ? 'saved-card' : 'card',
                      splitOn: false,
                    });
                    if (customer?.cardLabel) {
                      owner.chargeCheckout({ method: 'saved-card' });
                      return;
                    }
                    navigation.navigate('TakePayment', { memberId: customerId === 'walk-in' ? undefined : customerId });
                  }}
                />
                <QuietButton
                  testID="pos-send-link"
                  label="Send card link"
                  onPress={() => {
                    if (!customerId || customerId === 'walk-in') { setPosError('Choose a family before sending a card link. Nothing was charged.'); return; }
                    const first = cartRows[0];
                    if (!first) { setPosError('Add a product before sending a link. Nothing was charged.'); return; }
                    owner.patchCheckout({ memberId: customerId, itemId: first.item.id, category: first.item.category, method: 'link', splitOn: false });
                    owner.chargeCheckout({ method: 'link' });
                    setPosError('');
                  }}
                />
              </View>
            </>
          ) : null}
          <Pressable testID="pos-reports" accessibilityRole="button" onPress={() => setReportsOpen((open) => !open)} style={styles.reportLink}>
            <Text style={styles.openBoardText}>{reportsOpen ? 'Back to Quick Sale' : 'Reporting comes later'}</Text>
          </Pressable>
          {reportsOpen ? <Notice text={owner.notice} onDismiss={owner.clearNotice} /> : null}
          {reportsOpen ? (
            <>
          <Segmented
            value={view}
            onChange={(id) => setView(id === 'week' ? 'week' : 'today')}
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

            </>
          )}
          <View testID="money-scroll-clearance" style={{ height: clearance }} />
            </>
          ) : (
            <View testID="money-scroll-clearance" style={{ height: clearance }} />
          )}
        </View>
      </ScrollView>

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

    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingBottom: 8 },
  posHead: { paddingHorizontal: 20, paddingTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  posTitle: { flex: 1, fontFamily: fontFamilies.interBold, fontSize: 28, color: ownerBright.ink },
  posHelp: { paddingHorizontal: 20, marginBottom: 8, fontFamily: fontFamilies.interRegular, fontSize: 14, color: ownerBright.secondary },
  catRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, marginBottom: 8 },
  cat: { minHeight: 36, paddingHorizontal: 12, borderRadius: 999, backgroundColor: ownerBright.card, alignItems: 'center', justifyContent: 'center' },
  catOn: { backgroundColor: ownerBright.ink },
  catText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 13 },
  catTextOn: { color: ownerBright.onInk },
  productGrid: { paddingHorizontal: 16, gap: 8 },
  product: { backgroundColor: ownerBright.card, borderRadius: 16, padding: 12 },
  payRow: { paddingHorizontal: 16, gap: 8, marginTop: 8 },
  reportLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 20 },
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
    marginHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: ownerBright.hairline,
    backgroundColor: ownerBright.card,
    paddingHorizontal: 16,
    fontFamily: fontFamilies.interMedium,
    fontSize: 16,
    color: ownerBright.ink,
    marginBottom: 12,
  },
  familyList: { marginHorizontal: 16, marginBottom: 8, backgroundColor: ownerBright.card, borderRadius: 18, overflow: 'hidden' },
  familyRow: { minHeight: ownerHit.row, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ownerBright.hairline },
  familyRowOn: { backgroundColor: ownerBright.champagne },
  replyInput: { minHeight: 88, paddingTop: 12 },
});
}
