import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Banknote, Check, CreditCard, Crown, Link2, Minus, Plus, Search, Shirt, Ticket, UserRound, Users } from 'lucide-react-native';

import { SkeletonGrid, SkeletonList } from '@/components/ui/Skeleton';
import type { OwnerMoneyStackParamList, OwnerTabParamList } from '@/navigation/types';
import type { CatalogCategory } from '@/owner/types';
import { money } from '@/owner/format';
import { locationBook, moneyExact, pipelineTotal, quoteCheckout, sumWeekCents, taxPercentLabel, weekBooks } from '@/owner/money';
import { readOwnerShot } from '@/owner/qa';
import { useOwner } from '@/owner/workspace';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { ThemeToggle } from '@/theme/ownerTheme';

import { CardFields } from './CardFields';
import { PosPaymentSheet } from './PosPaymentSheet';
import { AccountButton, Avatar, Card, Notice, OwnerPage, Pill, Sheet, useOwnerFrame, useScrollClearance } from './chrome';
import { PrimaryButton, QuietButton, SectionHead, Segmented, SwitchToggle } from './moneyUi';

type MoneyView = 'today' | 'week';

const FAMILY_ROWS = 5;
const CATEGORY_ICON = { membership: Crown, pack: Ticket, retail: Shirt } as const;

function StepTitle({ step, title, styles }: { step: string; title: string; styles: MoneyStyles }) {
  return (
    <View style={styles.stepHead}>
      <Text style={styles.stepBadge}>{step}</Text>
      <Text style={styles.stepTitle}>{title}</Text>
    </View>
  );
}

function PayTile({ testID, label, icon: Icon, color, disabled, onPress, styles }: {
  testID: string;
  label: string;
  icon: typeof CreditCard;
  color: string;
  disabled: boolean;
  onPress: () => void;
  styles: MoneyStyles;
}) {
  return (
    <Pressable testID={testID} accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <Icon color={color} size={22} strokeWidth={2} />
      <Text style={styles.tileText}>{label}</Text>
    </Pressable>
  );
}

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
  const [customerMode, setCustomerMode] = useState<'family' | 'walk-in'>('family');
  const [customerId, setCustomerId] = useState<string | 'walk-in' | ''>('');
  const [familyQuery, setFamilyQuery] = useState('');
  const [familyPickerOpen, setFamilyPickerOpen] = useState(true);
  const [posError, setPosError] = useState('');
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [redeemRewards, setRedeemRewards] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  // Take Payment shares the card intent, so only open it for a sale started here.
  const [cardHere, setCardHere] = useState(false);
  const [pan, setPan] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const desk = owner.state.money;
  const awaitingData = owner.loading && !owner.preview;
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
  const families = owner.state.members.filter((member) => member.locationId === owner.state.locationId);
  const customer = customerId === 'walk-in' || !customerId ? null : families.find((member) => member.id === customerId) ?? null;
  const visibleFamilies = families.filter((member) => {
    const needle = familyQuery.trim().toLowerCase();
    if (!needle) return true;
    return `${member.name} ${member.parentName} ${member.email ?? ''}`.toLowerCase().includes(needle);
  });
  const posDesk = {
    ...desk,
    checkout: {
      ...desk.checkout,
      memberId: customerId || '',
      itemId: cart[0]?.id ?? '',
      cart,
      promoCode: desk.checkout.promoCode,
      redeemRewards: Boolean(customer) && redeemRewards,
    },
  };
  const quote = quoteCheckout(posDesk, customer?.points ?? 0);
  const familyReady = Boolean(customer);
  const canSavedCard = familyReady && Boolean(customer?.cardLabel);
  const canSendLink = familyReady;
  const qtyFor = (id: string) => cart.find((row) => row.id === id)?.qty ?? 0;
  const addProduct = (id: string) => {
    setCart((rows) => {
      const found = rows.find((row) => row.id === id);
      if (found) return rows.map((row) => row.id === id ? { ...row, qty: row.qty + 1 } : row);
      return [...rows, { id, qty: 1 }];
    });
    setPosError('');
  };
  const setQty = (id: string, qty: number) => {
    setCart((rows) => {
      if (qty <= 0) return rows.filter((row) => row.id !== id);
      return rows.map((row) => row.id === id ? { ...row, qty } : row);
    });
    setPosError('');
  };
  const syncCheckout = (method: 'saved-card' | 'card' | 'cash' | 'link') => {
    owner.patchCheckout({
      memberId: customerId,
      itemId: cart[0]?.id ?? '',
      cart,
      category: cartRows[0]?.item.category ?? desk.checkout.category,
      method,
      redeemRewards: Boolean(customer) && redeemRewards,
      splitOn: false,
      error: null,
    });
  };
  const requireSale = (): boolean => {
    if (!cartRows.length) { setPosError('Add a product before selling. Nothing was charged.'); return false; }
    if (!customerId) { setPosError('Select a customer before selling. Nothing was charged.'); return false; }
    return true;
  };
  const saleLocked = owner.posBusy || Boolean(owner.posPayment);
  // Empty the cart once it is paid so the same items cannot be charged again.
  useEffect(() => {
    if (desk.checkout.status !== 'paid') return;
    setCart([]);
    setRedeemRewards(false);
  }, [desk.checkout.status]);
  // Done on the success pop-up also forgets who bought and any typed card.
  useEffect(() => {
    if (!owner.clearedSales) return;
    setCart([]);
    setCustomerId('');
    setCustomerMode('family');
    setFamilyQuery('');
    setFamilyPickerOpen(true);
    setRedeemRewards(false);
    setPromoCode('');
    setPan('');
    setExp('');
    setCvc('');
    setCardHere(false);
    setPosError('');
  }, [owner.clearedSales]);
  // A split with a card link still has money to collect.
  const partPaid = desk.checkout.status === 'paid' && /payment link sent|card link/i.test(desk.checkout.receipt ?? '');
  const failed = todayBook?.failed ?? [];
  const openFailed = failed.filter((charge) => charge.state === 'open' || charge.state === 'failed');
  const ledger = [...(todayBook?.disputes ?? []), ...(todayBook?.refunds ?? [])];
  const membershipInCart = cartRows.some((line) => line.item.category === 'membership');
  useEffect(() => {
    if (!cardOpen) return;
    if (desk.checkout.status === 'paid' || desk.checkout.status === 'link-sent') setCardOpen(false);
  }, [cardOpen, desk.checkout.status]);

  return (
    <OwnerPage testID="money-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          {!reportsOpen ? (
            <>
              <View style={styles.posHead}>
                <View style={styles.flex}>
                  <Text style={styles.eyebrow}>FRONT DESK</Text>
                  <Text testID="pos-title" style={styles.posTitle}>Front-Desk Quick Sale (POS)</Text>
                </View>
                <View style={styles.posActions}>
                  <ThemeToggle />
                  <AccountButton />
                </View>
              </View>
              <Text style={styles.posHelp}>Ring up gear, drop-ins and other non-membership sales.</Text>
              <Notice text={owner.notice} onDismiss={owner.clearNotice} />

              {desk.checkout.receipt ? (
                <View style={styles.success}>
                  <View style={styles.successIcon}>
                    <Check color={ownerBright.card} size={20} strokeWidth={3} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.successTitle}>{desk.checkout.status === 'link-sent' ? 'Link ready' : partPaid ? 'Part paid · link pending' : 'Sale complete'}</Text>
                    <Text testID="pos-receipt" style={styles.successText}>{desk.checkout.receipt}</Text>
                    {owner.posPaymentLinkUrl ? (
                      <Pressable
                        testID="pos-share-link"
                        accessibilityRole="button"
                        style={styles.changeHit}
                        onPress={() => { void Share.share({ message: `Complete your payment: ${owner.posPaymentLinkUrl}` }); }}
                      >
                        <Text style={styles.openBoardText}>Share payment link</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}

              <StepTitle step="1" title="Customer" styles={styles} />
              <View style={styles.toggle}>
                <Pressable
                  testID="pos-family"
                  accessibilityRole="button"
                  accessibilityState={{ selected: customerMode === 'family' }}
                  onPress={() => {
                    setCustomerMode('family');
                    if (customerId === 'walk-in') setCustomerId('');
                    setFamilyPickerOpen(customerId === 'walk-in' || !customerId);
                    setPosError('');
                  }}
                  style={[styles.toggleItem, customerMode === 'family' && styles.toggleOn]}
                >
                  <Users color={customerMode === 'family' ? ownerBright.onInk : ownerBright.secondary} size={16} />
                  <Text style={[styles.catText, customerMode === 'family' && styles.catTextOn]}>Existing Family</Text>
                </Pressable>
                <Pressable
                  testID="pos-walk-in"
                  accessibilityRole="button"
                  accessibilityState={{ selected: customerMode === 'walk-in' }}
                  onPress={() => {
                    setCustomerMode('walk-in');
                    setCustomerId('walk-in');
                    setFamilyPickerOpen(false);
                    setRedeemRewards(false);
                    setPosError('');
                  }}
                  style={[styles.toggleItem, customerMode === 'walk-in' && styles.toggleOn]}
                >
                  <UserRound color={customerMode === 'walk-in' ? ownerBright.onInk : ownerBright.secondary} size={16} />
                  <Text style={[styles.catText, customerMode === 'walk-in' && styles.catTextOn]}>Walk-in Customer</Text>
                </Pressable>
              </View>
              {customerMode === 'walk-in' ? (
                <Text testID="pos-walk-in-note" style={styles.posHelp}>Walk-in has no saved card. Enter the card or take cash.</Text>
              ) : customer && !familyPickerOpen ? (
                <View testID="pos-selected-family" style={styles.selectedChip}>
                  <Avatar initials={customer.initials} gold />
                  <View style={styles.flex}>
                    <Text style={styles.name}>{customer.name}</Text>
                    <Text style={styles.sub}>{customer.parentName} · {customer.cardLabel ?? 'No saved card'}</Text>
                  </View>
                  <Pressable testID="pos-change-family" accessibilityRole="button" onPress={() => setFamilyPickerOpen(true)} style={styles.changeHit}>
                    <Text style={styles.openBoardText}>Change</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.panel}>
                  <View style={styles.searchBar}>
                    <Search color={ownerBright.muted} size={18} />
                    <TextInput testID="pos-family-search" value={familyQuery} onChangeText={setFamilyQuery} placeholder="Search family or athlete name" placeholderTextColor={ownerBright.muted} autoCorrect={false} style={styles.searchInput} />
                  </View>
                  {awaitingData && !families.length ? <SkeletonList rows={3} tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} /> : null}
                  {visibleFamilies.slice(0, FAMILY_ROWS).map((member) => (
                    <Pressable
                      key={member.id}
                      testID={`pos-member-${member.id}`}
                      accessibilityRole="button"
                      onPress={() => {
                        setCustomerId(member.id);
                        setFamilyPickerOpen(false);
                        setPosError('');
                      }}
                      style={[styles.familyRow, customerId === member.id && styles.familyRowOn]}
                    >
                      <Avatar initials={member.initials} />
                      <View style={styles.flex}>
                        <Text style={styles.name}>{member.name}{customerId === member.id ? ' · selected' : ''}</Text>
                        <Text style={styles.sub}>{member.cardLabel ?? 'No saved card'}</Text>
                      </View>
                    </Pressable>
                  ))}
                  {visibleFamilies.length > FAMILY_ROWS ? (
                    <Text style={styles.more}>Showing {FAMILY_ROWS} of {visibleFamilies.length}. Search to narrow the list.</Text>
                  ) : null}
                  {!awaitingData && !visibleFamilies.length ? <Text style={styles.more}>No family matches that name.</Text> : null}
                </View>
              )}

              <StepTitle step="2" title="Products" styles={styles} />
              <View style={[styles.searchBar, styles.productSearch]}>
                <Search color={ownerBright.muted} size={18} />
                <TextInput
                  testID="pos-search"
                  value={posQuery}
                  onChangeText={setPosQuery}
                  placeholder="Search items by name or SKU"
                  placeholderTextColor={ownerBright.muted}
                  autoCorrect={false}
                  style={styles.searchInput}
                />
              </View>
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
              {awaitingData && !desk.catalog.length ? (
                <View style={{ paddingHorizontal: 16 }}>
                  <SkeletonGrid tone={{ bone: ownerBright.hairline, surface: ownerBright.card }} />
                </View>
              ) : null}
              <View testID="pos-products" style={styles.productGrid}>
                {products.map((item) => {
                  const qty = qtyFor(item.id);
                  const Icon = CATEGORY_ICON[item.category];
                  return (
                    <Pressable
                      key={item.id}
                      testID={`pos-product-${item.id}`}
                      accessibilityRole="button"
                      onPress={() => addProduct(item.id)}
                      style={({ pressed }) => [styles.product, qty > 0 && styles.productOn, pressed && styles.pressed]}
                    >
                      <View style={styles.productTop}>
                        <View style={styles.productIcon}>
                          <Icon color={ownerBright.ink} size={20} strokeWidth={2} />
                        </View>
                        {qty > 0 ? <Text testID={`pos-badge-${item.id}`} style={styles.qtyBadge}>×{qty}</Text> : null}
                      </View>
                      <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
                      <Text style={styles.sub} numberOfLines={1}>{item.detail}</Text>
                      <View style={styles.productFoot}>
                        <Text style={styles.productPrice}>{money(item.priceCents)}</Text>
                        <View style={styles.addDot}>
                          <Plus color={ownerBright.onInk} size={16} strokeWidth={2.6} />
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {!awaitingData && !products.length ? <Text style={styles.more}>No products match.</Text> : null}

              <StepTitle step="3" title="Current Sale" styles={styles} />
              <Card testID="pos-cart">
                {cartRows.length === 0 ? <Text style={styles.empty}>Tap a product to start a sale.</Text> : null}
                {cartRows.map((line) => (
                  <View key={line.id} testID={`pos-line-${line.id}`} style={styles.cartLine}>
                    <View style={styles.cartTop}>
                      <View style={styles.flex}>
                        <Text style={styles.name}>{line.item.name}</Text>
                        <Text style={styles.sub}>{moneyExact(line.item.priceCents)} × {line.qty}</Text>
                      </View>
                      <Text testID={`pos-line-total-${line.id}`} style={styles.lineTotal}>{moneyExact(line.item.priceCents * line.qty)}</Text>
                    </View>
                    <View style={styles.stepper}>
                      <Pressable testID={`pos-minus-${line.id}`} accessibilityRole="button" accessibilityLabel="One fewer" onPress={() => setQty(line.id, line.qty - 1)} style={styles.stepHit}>
                        <Minus color={ownerBright.ink} size={18} />
                      </Pressable>
                      <Text testID={`pos-qty-${line.id}`} style={styles.qtyValue}>{line.qty}</Text>
                      <Pressable testID={`pos-plus-${line.id}`} accessibilityRole="button" accessibilityLabel="One more" onPress={() => setQty(line.id, line.qty + 1)} style={styles.stepHit}>
                        <Plus color={ownerBright.ink} size={18} />
                      </Pressable>
                      <View style={styles.flex} />
                      <Pressable testID={`pos-remove-${line.id}`} accessibilityRole="button" onPress={() => setQty(line.id, 0)} style={styles.removeHit}>
                        <Text style={styles.removeText}>Remove</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
                <Pressable testID="pos-promo" accessibilityRole="button" onPress={() => setPromoOpen(true)} style={styles.breakRow}>
                  <Text style={styles.sub}>Promo</Text>
                  <Text style={styles.promoValue}>{desk.checkout.promoCode ? `${desk.checkout.promoCode} (−${moneyExact(quote.promoCents)})` : 'Add code'}</Text>
                </Pressable>
                {desk.checkout.promoError ? <Text testID="pos-promo-error" style={styles.error}>{desk.checkout.promoError}</Text> : null}
                {customer && owner.preview ? (
                  <View style={styles.breakRow}>
                    <Text style={styles.sub}>Redeem rewards ({customer.points} pts)</Text>
                    <SwitchToggle testID="pos-rewards" label="Redeem rewards" on={redeemRewards} onPress={() => setRedeemRewards((on) => !on)} />
                  </View>
                ) : null}
                <View style={styles.breakRow}>
                  <Text style={styles.sub}>Subtotal</Text>
                  <Text testID="pos-subtotal" style={styles.breakValue}>{moneyExact(quote.priceCents)}</Text>
                </View>
                {quote.promoCents > 0 ? (
                  <View style={styles.breakRow}>
                    <Text style={styles.sub}>Promo discount</Text>
                    <Text testID="pos-discount" style={styles.breakValue}>−{moneyExact(quote.promoCents)}</Text>
                  </View>
                ) : null}
                {quote.rewardCents > 0 ? (
                  <View style={styles.breakRow}>
                    <Text style={styles.sub}>Rewards discount</Text>
                    <Text testID="pos-rewards-discount" style={styles.breakValue}>−{moneyExact(quote.rewardCents)}</Text>
                  </View>
                ) : null}
                <View style={styles.breakRow}>
                  <Text style={styles.sub}>Tax ({taxPercentLabel(quote.taxRateBps)})</Text>
                  <Text testID="pos-tax" style={styles.breakValue}>{moneyExact(quote.taxCents)}</Text>
                </View>
                <View style={styles.totalPanel}>
                  <Text style={styles.totalLabel}>Total due today</Text>
                  <Text testID="pos-total" style={styles.heroSmall}>{moneyExact(quote.totalCents)}</Text>
                </View>
                <Text testID="pos-timing" style={styles.timing}>
                  Charged today: {moneyExact(quote.totalCents)}.
                  {membershipInCart
                    ? ' Membership renews monthly. This POS sale charges today’s amount only; recurring billing is not started from this phone.'
                    : ' No future charge is scheduled from this sale.'}
                  {desk.billing.stripePayoutInterval ? ` Location payouts: ${desk.billing.stripePayoutInterval}.` : ''}
                </Text>
              </Card>

              {posError ? <Text testID="pos-error" style={styles.errorPad}>{posError}</Text> : null}
              {desk.checkout.error ? <Text testID="pos-charge-error" style={styles.errorPad}>{desk.checkout.error}</Text> : null}
              {owner.posBusy ? (
                <View testID="pos-processing" style={styles.processing}>
                  <ActivityIndicator color={ownerBright.ink} />
                  <Text style={styles.catText}>Processing… please wait</Text>
                </View>
              ) : null}
              {cardHere && owner.posPayment ? (
                <PosPaymentSheet
                  intent={owner.posPayment}
                  onSuccess={owner.finishPosCardPayment}
                  onCancel={owner.cancelPosCardPayment}
                  onFailure={owner.failPosCardPayment}
                />
              ) : null}
              <View style={[styles.payRow, saleLocked && styles.locked]} pointerEvents={saleLocked ? 'none' : 'auto'}>
                {canSavedCard ? (
                  <PrimaryButton
                    testID="pos-charge-saved"
                    label={`Charge Saved Card · ${moneyExact(quote.totalCents)}`}
                    disabled={saleLocked}
                    onPress={() => {
                      if (!requireSale()) return;
                      syncCheckout('saved-card');
                      owner.chargeCheckout({ method: 'saved-card' });
                    }}
                  />
                ) : null}
                <View style={styles.tiles}>
                  <PayTile
                    testID="pos-charge"
                    label="Enter Card"
                    icon={CreditCard}
                    styles={styles}
                    color={ownerBright.ink}
                    disabled={saleLocked}
                    onPress={() => {
                      if (!requireSale()) return;
                      syncCheckout('card');
                      setPosError('');
                      if (owner.preview) {
                        setCardOpen(true);
                        return;
                      }
                      // Real cards go through Stripe's own secure entry.
                      setCardHere(true);
                      owner.startPosCardPayment();
                    }}
                  />
                  {canSendLink ? (
                    <PayTile
                      testID="pos-send-link"
                      label="Send card link"
                      icon={Link2}
                      styles={styles}
                      color={ownerBright.ink}
                      disabled={saleLocked}
                      onPress={() => {
                        if (!requireSale()) return;
                        syncCheckout('link');
                        owner.chargeCheckout({ method: 'link' });
                        setPosError('');
                      }}
                    />
                  ) : null}
                  <PayTile
                    testID="pos-cash"
                    label="Take cash"
                    icon={Banknote}
                    styles={styles}
                    color={ownerBright.ink}
                    disabled={saleLocked}
                    onPress={() => {
                      if (!requireSale()) return;
                      syncCheckout('cash');
                      owner.chargeCheckout({ method: 'cash' });
                    }}
                  />
                </View>
              </View>
            </>
          ) : null}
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
                        if (task.memberId) {
                          const item = desk.catalog.find((row) => row.category === 'pack') ?? desk.catalog[0];
                          owner.patchCheckout({
                            memberId: task.memberId,
                            itemId: item?.id ?? desk.checkout.itemId,
                            cart: item ? [{ id: item.id, qty: 1 }] : [],
                            category: item?.category ?? desk.checkout.category,
                          });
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

      <Sheet testID="pos-promo-sheet" visible={promoOpen} title="Promo code" onClose={() => setPromoOpen(false)}>
        <TextInput testID="pos-promo-code" value={promoCode} onChangeText={setPromoCode} autoCapitalize="characters" placeholder="WINTER20" placeholderTextColor={ownerBright.muted} style={styles.input} />
        <PrimaryButton
          testID="pos-promo-apply"
          label="Apply"
          onPress={() => {
            owner.applyPromo(promoCode);
            setPromoOpen(false);
          }}
        />
      </Sheet>

      <Sheet testID="pos-card-sheet" visible={cardOpen} title="Enter card" onClose={() => setCardOpen(false)}>
        <Text style={styles.sub}>This charges every item in the current sale. Stripe test cards only. 4242 4242 4242 4242 succeeds. A real card number is refused, and nothing is charged.</Text>
        {cartRows.map((line) => (
          <Text key={line.id} style={styles.sheetLine}>{line.item.name} ×{line.qty} · {moneyExact(line.item.priceCents * line.qty)}</Text>
        ))}
        <Text testID="pos-card-total" style={styles.name}>Total due today · {moneyExact(quote.totalCents)}</Text>
        <CardFields
          pan={pan}
          exp={exp}
          cvc={cvc}
          onPan={setPan}
          onExp={setExp}
          onCvc={setCvc}
          panTestID="pos-card-pan"
          expTestID="pos-card-exp"
          cvcTestID="pos-card-cvc"
        />
        {desk.checkout.error ? <Text testID="pos-card-error" style={styles.error}>{desk.checkout.error}</Text> : null}
        <PrimaryButton
          testID="pos-card-submit"
          label={`Charge test card · ${moneyExact(quote.totalCents)}`}
          onPress={() => {
            if (!requireSale()) return;
            syncCheckout('card');
            owner.chargeCheckout({ method: 'card', pan, exp, cvc });
          }}
        />
      </Sheet>
    </OwnerPage>
  );
}

type MoneyStyles = ReturnType<typeof makeStyles>;

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  posHead: { paddingHorizontal: 20, paddingTop: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
  posActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  eyebrow: { fontFamily: fontFamilies.interBold, fontSize: 11, letterSpacing: 1.4, color: ownerBright.gold },
  posTitle: { fontFamily: fontFamilies.interBold, fontSize: 24, lineHeight: 30, color: ownerBright.ink },
  posHelp: { paddingHorizontal: 20, marginTop: 4, marginBottom: 8, fontFamily: fontFamilies.interRegular, fontSize: 14, color: ownerBright.secondary },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, marginTop: 16, marginBottom: 10 },
  stepBadge: { width: 26, height: 26, borderRadius: 13, overflow: 'hidden', textAlign: 'center', lineHeight: 26, backgroundColor: ownerBright.gold, color: ownerBright.card, fontFamily: fontFamilies.interBold, fontSize: 13 },
  stepTitle: { fontFamily: fontFamilies.interBold, fontSize: 19, color: ownerBright.ink },
  toggle: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 10, padding: 4, borderRadius: 18, backgroundColor: ownerBright.quiet },
  toggleItem: { flex: 1, flexDirection: 'row', gap: 6, minHeight: ownerHit.min, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  toggleOn: { backgroundColor: ownerBright.ink },
  panel: { marginHorizontal: 16, padding: 8, gap: 4, borderRadius: 22, backgroundColor: ownerBright.card },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: ownerHit.row, paddingHorizontal: 14, borderRadius: 16, backgroundColor: ownerBright.quiet },
  searchInput: { flex: 1, minHeight: ownerHit.min, fontFamily: fontFamilies.interMedium, fontSize: 15, color: ownerBright.ink },
  productSearch: { marginHorizontal: 16, marginBottom: 10, backgroundColor: ownerBright.card },
  familyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingHorizontal: 8, borderRadius: 14 },
  familyRowOn: { backgroundColor: ownerBright.champagne },
  more: { paddingHorizontal: 20, paddingVertical: 8, fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.muted },
  catRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, marginBottom: 10 },
  cat: { minHeight: 36, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ownerBright.card, alignItems: 'center', justifyContent: 'center' },
  catOn: { backgroundColor: ownerBright.ink },
  catText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 13 },
  catTextOn: { color: ownerBright.onInk },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12, paddingHorizontal: 16 },
  product: {
    width: '48.2%',
    backgroundColor: ownerBright.card,
    borderRadius: 22,
    padding: 14,
    borderWidth: 2,
    borderColor: 'transparent',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  productOn: { borderColor: ownerBright.gold, backgroundColor: ownerBright.champagne },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  productTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  productIcon: { width: 40, height: 40, borderRadius: 14, backgroundColor: ownerBright.quiet, alignItems: 'center', justifyContent: 'center' },
  qtyBadge: { fontFamily: fontFamilies.interBold, fontSize: 13, color: ownerBright.card, backgroundColor: ownerBright.gold, overflow: 'hidden', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  productFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 10 },
  productPrice: { fontFamily: fontFamilies.interBold, fontSize: 19, color: ownerBright.ink },
  addDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: ownerBright.ink, alignItems: 'center', justifyContent: 'center' },
  success: { flexDirection: 'row', gap: 12, marginHorizontal: 16, marginTop: 8, padding: 14, borderRadius: 20, backgroundColor: ownerBright.successBg },
  successIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: ownerBright.success, alignItems: 'center', justifyContent: 'center' },
  successTitle: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.success },
  successText: { marginTop: 2, fontFamily: fontFamilies.interMedium, fontSize: 13, lineHeight: 18, color: ownerBright.ink },
  selectedChip: { marginHorizontal: 16, backgroundColor: ownerBright.card, borderRadius: 20, borderWidth: 1.5, borderColor: ownerBright.gold, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  changeHit: { minHeight: ownerHit.min, justifyContent: 'center', paddingHorizontal: 8 },
  cartLine: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: ownerBright.hairline, gap: 8 },
  cartTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepHit: { width: 40, height: 40, borderRadius: 20, backgroundColor: ownerBright.quiet, alignItems: 'center', justifyContent: 'center' },
  qtyValue: { minWidth: 28, textAlign: 'center', fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  removeHit: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  removeText: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.danger },
  lineTotal: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  // A summary, not a control: no fill, so it never reads as a button.
  totalPanel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 8, paddingVertical: 12, borderTopWidth: 2, borderTopColor: ownerBright.ink },
  totalLabel: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.ink },
  heroSmall: { fontFamily: fontFamilies.interBold, fontSize: 30, letterSpacing: -0.6, color: ownerBright.ink },
  timing: { fontFamily: fontFamilies.interRegular, fontSize: 12, lineHeight: 17, color: ownerBright.muted, marginTop: 8, marginBottom: 8 },
  processing: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 12 },
  payRow: { paddingHorizontal: 16, gap: 10, marginTop: 8 },
  locked: { opacity: 0.5 },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, minHeight: 78, gap: 6, borderRadius: 20, borderWidth: 1, borderColor: ownerBright.hairline, backgroundColor: ownerBright.card, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  tileText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, textAlign: 'center', color: ownerBright.ink },
  input: { minHeight: ownerHit.row, borderRadius: 16, borderWidth: 1, borderColor: ownerBright.hairline, backgroundColor: ownerBright.card, paddingHorizontal: 16, fontFamily: fontFamilies.interMedium, fontSize: 16, color: ownerBright.ink, marginBottom: 12 },
  scroll: { paddingBottom: 8 },
  breakRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 6 },
  breakValue: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
  promoValue: { fontFamily: fontFamilies.interBold, fontSize: 13, color: ownerBright.success },
  fieldLabel: { fontFamily: fontFamilies.interSemiBold, fontSize: 12, color: ownerBright.secondary, marginBottom: 4 },
  cardPair: { flexDirection: 'row', gap: 8 },
  sheetInput: {
    minHeight: ownerHit.row,
    borderRadius: 14,
    backgroundColor: ownerBright.canvas,
    paddingHorizontal: 12,
    fontFamily: fontFamilies.interMedium,
    fontSize: 16,
    color: ownerBright.ink,
    marginBottom: 12,
  },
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
  error: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.danger, marginTop: 6 },
  errorPad: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.danger, marginTop: 6, paddingHorizontal: 20 },
  good: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.success, marginTop: 6 },
  goodPad: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.success, marginTop: 6, paddingHorizontal: 20 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionGrow: { flex: 1 },
  empty: { fontFamily: fontFamilies.interRegular, fontSize: 14, color: ownerBright.secondary, paddingVertical: 14 },
  ledger: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: ownerBright.hairline },
  warnText: { color: ownerBright.warning },
  refundAmount: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  range: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.muted, marginBottom: 8 },
  locGrid: { flexDirection: 'row', gap: 10, paddingBottom: 12 },
  locCell: { flex: 1, backgroundColor: ownerBright.canvas, borderRadius: 16, padding: 12 },
  locAmount: { fontFamily: fontFamilies.interBold, fontSize: 22, color: ownerBright.ink, marginTop: 4 },
  attend: { fontFamily: fontFamilies.interMedium, fontSize: 12, color: ownerBright.success, marginTop: 4 },
  sectionAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginTop: 8 },
  sectionTitle: { fontFamily: fontFamilies.interBold, fontSize: 20, color: ownerBright.ink, flex: 1, paddingHorizontal: 20, marginTop: 8, marginBottom: 8 },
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
  boxMark: { color: ownerBright.onInk, fontFamily: fontFamilies.interBold, fontSize: 14 },
  doneText: { textDecorationLine: 'line-through', color: ownerBright.muted },
  sheetLine: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: ownerBright.ink, paddingVertical: 6 },
});
}
