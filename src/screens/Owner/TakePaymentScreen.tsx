import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search } from 'lucide-react-native';

import type { OwnerMoneyStackParamList } from '@/navigation/types';
import {
  customerChosen,
  moneyExact,
  primaryPayLabel,
  quoteCheckout,
  taxPercentLabel,
} from '@/owner/money';
import { POS_NO_CUSTOMER, unsellableReason } from '@/owner/posSale';
import { readOwnerShot } from '@/owner/qa';
import { useOwner } from '@/owner/workspace';
import type { CatalogCategory, PayMethod } from '@/owner/types';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Avatar, BackHeader, Card, OwnerPage, Sheet, useOwnerFrame, useScrollClearance } from './chrome';
import { Field, PrimaryButton, QuietButton, Segmented, SwitchToggle } from './moneyUi';
import {
  PosAthletes, PosCartLines, PosReceipt, PosSaleStatus, PosSplit,
  useChooseCustomer, useEnrollmentHandoff, usePosScreen,
} from './posUi';
import { CardFields } from './CardFields';
import { PosPaymentSheet } from './PosPaymentSheet';
import { TapToPayControl } from './TapToPay';

const CATEGORIES: { id: CatalogCategory; label: string }[] = [
  { id: 'membership', label: 'Memberships' },
  { id: 'pack', label: 'Session Packs' },
  { id: 'retail', label: 'Gear & Retail' },
];

export default function TakePaymentScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const clearance = useScrollClearance();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerMoneyStackParamList, 'TakePayment'>>();
  const route = useRoute<RouteProp<OwnerMoneyStackParamList, 'TakePayment'>>();
  const shot = readOwnerShot();
  const desk = owner.state.money;
  const checkout = desk.checkout;
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [payerQuery, setPayerQuery] = useState('');
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoCode, setPromoCode] = useState(checkout.promoCode ?? '');
  const [cardOpen, setCardOpen] = useState(false);
  const [pan, setPan] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const chooseCustomer = useChooseCustomer();
  const openEnrollment = useEnrollmentHandoff(() => navigation.navigate('NewMember'));
  usePosScreen();
  const chosen = customerChosen(checkout.memberId);
  const member = !chosen || checkout.memberId === 'walk-in' ? null : owner.member(checkout.memberId);
  const quote = quoteCheckout(desk, member?.points ?? 0);
  const category = checkout.category === 'retail' ? 'retail' : 'pack';
  const items = desk.catalog.filter((item) => item.category === category);
  const saleLocked = owner.posBusy || Boolean(owner.posPayment);
  const needsCustomer = checkout.error === POS_NO_CUSTOMER;
  const payerNeedle = payerQuery.trim().toLowerCase();
  const payers = owner.state.members.filter((person) => person.locationId === owner.state.locationId
    && (!payerNeedle || `${person.name} ${person.parentName}`.toLowerCase().includes(payerNeedle)));

  /** Shows why nothing happened, with the picker in front of staff. */
  const askForCustomer = () => {
    setCardOpen(false);
    setPeopleOpen(true);
    owner.patchCheckout({ error: POS_NO_CUSTOMER });
  };

  const openCardSheet = () => {
    if (!customerChosen(checkout.memberId)) {
      askForCustomer();
      return;
    }
    owner.patchCheckout({ error: null });
    setCardOpen(true);
  };

  // Apply the customer a link asked for once, so a cleared sale stays cleared.
  const appliedParams = useRef<object | undefined>(undefined);
  useEffect(() => {
    if (owner.preview && owner.hydration !== 'fresh') return;
    const memberId = route.params?.memberId;
    const fresh = appliedParams.current !== route.params;
    appliedParams.current = route.params;
    if (fresh && memberId && owner.state.money.checkout.memberId !== memberId) {
      chooseCustomer(memberId, owner.member(memberId)?.cardLabel);
    }
    if (shot === 'split-pay' && owner.state.money.checkout.splitFirst !== 'cash') {
      // The sample screenshot needs a sale to split.
      owner.patchCheckout({
        memberId: 'maya',
        cart: [{ id: 'flex-10', qty: 1 }],
        splitOn: true,
        splitFirst: 'cash',
        splitSecond: 'saved-card',
        splitFirstCents: 10000,
      });
    }
  }, [owner, route.params, shot]);

  useEffect(() => {
    if (!owner.clearedSales) return;
    setPan('');
    setExp('');
    setCvc('');
    setPromoCode('');
    setPayerQuery('');
    setCardOpen(false);
  }, [owner.clearedSales]);

  const charge = (method: PayMethod, card?: { pan: string; exp: string; cvc: string }) => {
    if (!customerChosen(checkout.memberId)) {
      askForCustomer();
      return;
    }
    if (checkout.splitOn) {
      owner.patchCheckout({ error: null });
      owner.chargeCheckout({ method: checkout.splitFirst ?? 'cash' });
      return;
    }
    if (method === 'saved-card' && !member?.cardLabel) {
      owner.patchCheckout({ method: 'card', error: null });
      setCardOpen(true);
      return;
    }
    owner.patchCheckout({ method, error: null });
    owner.chargeCheckout({ method, ...card });
  };

  useEffect(() => {
    if (!cardOpen) return;
    if (checkout.status === 'paid' || checkout.status === 'link-sent') setCardOpen(false);
  }, [cardOpen, checkout.status]);

  return (
    <OwnerPage testID="take-payment-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <BackHeader
            backLabel="POS"
            title="Take Payment"
            onBack={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('MoneyHome'))}
          />
          <Card testID="checkout-member">
            <View style={styles.memberRow}>
              <Avatar initials={member?.initials ?? 'WI'} gold />
              <View style={styles.flex}>
                <Text style={styles.kicker}>{!chosen ? 'No customer' : member ? 'Member' : 'Walk-in'}</Text>
                <Text style={styles.memberName}>{!chosen ? 'Select someone' : member?.name ?? 'Walk-in'}</Text>
              </View>
              <Pressable testID="checkout-change" accessibilityRole="button" onPress={() => setPeopleOpen(true)} style={styles.changeHit}>
                <Text style={styles.change}>Change</Text>
              </Pressable>
            </View>
          </Card>

          <View style={styles.pair}>
            <Pressable
              testID="walk-in"
              accessibilityRole="button"
              style={styles.walkIn}
              onPress={() => chooseCustomer('walk-in')}
            >
              <Text style={styles.walkInText}>Walk-in</Text>
            </Pressable>
            <PrimaryButton testID="new-member" label="+ New Member" onPress={() => navigation.navigate('NewMember')} />
          </View>

          <Segmented
            value={category}
            onChange={(id) => {
              if (id === 'membership') {
                openEnrollment();
                return;
              }
              // Switching tabs only changes what is listed; the sale stays as it is.
              owner.patchCheckout({ category: id as CatalogCategory });
            }}
            options={CATEGORIES.map((option) => ({ ...option, testID: `category-${option.id}` }))}
          />

          <Card>
            {items.length === 0 ? <Text style={styles.sub}>Nothing in this category is on file.</Text> : null}
            {items.map((item) => {
              const qty = checkout.cart.find((line) => line.id === item.id)?.qty ?? 0;
              const blocked = unsellableReason(item);
              return (
                <Pressable
                  key={item.id}
                  testID={`catalog-${item.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: qty > 0 }}
                  onPress={() => owner.addPosItem(item.id)}
                  style={[styles.item, qty > 0 && styles.itemOn]}
                >
                  <View style={styles.flex}>
                    <Text style={styles.itemName}>{item.name}</Text>
                    <Text style={styles.sub}>{blocked ?? (item.stock != null ? `${item.detail} · ${item.stock} left` : item.detail)}</Text>
                  </View>
                  <View style={styles.itemPrice}>
                    <Text style={styles.price}>{moneyExact(item.priceCents).replace('.00', '')}</Text>
                    {qty > 0 ? <Text style={styles.selected}>✓ ×{qty} in sale</Text> : null}
                  </View>
                </Pressable>
              );
            })}
          </Card>

          <Card testID="checkout-cart">
            {checkout.cart.length === 0 ? <Text style={styles.sub}>Tap a product to start a sale.</Text> : null}
            <PosCartLines prefix="" />
            <PosAthletes prefix="" />
          </Card>

          <Card>
            <Field label="Promo applied">
              <Pressable testID="promo-pill" accessibilityRole="button" onPress={() => setPromoOpen(true)}>
                <Text style={styles.promo}>
                  {checkout.promoCode ? `${checkout.promoCode} (−${moneyExact(quote.promoCents).replace('.00', '')})` : 'Add code'}
                </Text>
              </Pressable>
            </Field>
            {checkout.promoError ? <Text testID="promo-error" style={styles.error}>{checkout.promoError}</Text> : null}
            {owner.preview ? (
            <Field label={`Redeem Rewards (${member?.points ?? 0} pts)`}>
              <SwitchToggle
                testID="rewards-toggle"
                label="Redeem rewards"
                on={checkout.redeemRewards}
                onPress={() => owner.patchCheckout({ redeemRewards: !checkout.redeemRewards })}
              />
            </Field>
            ) : null}
            <PosReceipt prefix="" />
            <View style={styles.totalRow}>
              <Text style={styles.sub}>Subtotal</Text>
              <Text testID="checkout-subtotal" style={styles.price}>{moneyExact(quote.priceCents)}</Text>
            </View>
            {quote.promoCents > 0 ? (
              <View style={styles.totalRow}>
                <Text style={styles.sub}>Promo discount</Text>
                <Text style={styles.price}>−{moneyExact(quote.promoCents)}</Text>
              </View>
            ) : null}
            {quote.rewardCents > 0 ? (
              <View style={styles.totalRow}>
                <Text style={styles.sub}>Rewards discount</Text>
                <Text style={styles.price}>−{moneyExact(quote.rewardCents)}</Text>
              </View>
            ) : null}
            <View style={styles.totalRow}>
              <Text style={styles.sub}>Tax ({taxPercentLabel(quote.taxRateBps)})</Text>
              <Text testID="checkout-tax" style={styles.price}>{moneyExact(quote.taxCents)}</Text>
            </View>
            <View style={styles.totalPanel}>
              <Text style={styles.totalLabel}>Total due today</Text>
              <Text testID="checkout-total" style={styles.total}>{moneyExact(quote.totalCents)}</Text>
            </View>
            <Text testID="checkout-timing" style={styles.sub}>
              Charged today. No future charge is scheduled from this sale.
            </Text>
          </Card>

          <Card>
            <PosSplit prefix="" initialOpen={shot === 'split-pay'} />
          </Card>

          <View style={styles.payBlock}>
            <TapToPayControl totalCents={quote.totalCents} />
            <PrimaryButton
              testID="pay-primary"
              disabled={saleLocked}
              label={owner.posBusy ? 'Processing…' : chosen
                ? primaryPayLabel(checkout.method, member?.cardLabel ?? null, quote.totalCents, checkout.splitOn)
                : 'Select a customer'}
              onPress={() => {
                if (!customerChosen(checkout.memberId)) {
                  askForCustomer();
                  return;
                }
                if (checkout.splitOn) {
                  charge(checkout.splitFirst ?? 'cash');
                  return;
                }
                if (checkout.method === 'card' || (checkout.method === 'saved-card' && !member?.cardLabel)) {
                  openCardSheet();
                  return;
                }
                charge(checkout.method ?? (member?.cardLabel ? 'saved-card' : 'card'));
              }}
            />
            {checkout.error ? <Text testID="charge-error" style={styles.error}>{checkout.error}</Text> : null}
            {checkout.receipt ? <Text testID="charge-receipt" style={styles.good}>{checkout.receipt}</Text> : null}
            <PosSaleStatus prefix="" />
            {checkout.status === 'failed' ? (
              <QuietButton testID="charge-retry" label="Retry" disabled={saleLocked} onPress={() => charge(checkout.method ?? 'saved-card', checkout.method === 'card' ? { pan, exp, cvc } : undefined)} />
            ) : null}
            <View style={styles.methods}>
              <QuietButton testID="method-saved" style={styles.methodWide} label={member?.cardLabel ?? 'Saved card'} disabled={!member?.cardLabel} onPress={() => owner.patchCheckout({ method: 'saved-card', splitOn: false, error: null })} />
              <QuietButton testID="method-cash" style={styles.methodShort} label="Cash" onPress={() => owner.patchCheckout({ method: 'cash', splitOn: false, error: null })} />
              <QuietButton testID="method-link" style={styles.methodWide} label="Enter Card / Link" onPress={() => {
                if (!customerChosen(checkout.memberId)) {
                  askForCustomer();
                  return;
                }
                owner.patchCheckout({ method: 'link', splitOn: false, error: null });
                setCardOpen(true);
              }} />
            </View>
          </View>
          <View testID="pay-scroll-clearance" style={{ height: clearance }} />
        </View>
      </ScrollView>

      {peopleOpen ? (
        <View testID="member-sheet" style={[styles.picker, { paddingTop: insets.top, backgroundColor: ownerBright.canvas }]}>
          <BackHeader backLabel="Back" title="Who is paying?" onBack={() => setPeopleOpen(false)} />
          {needsCustomer ? <Text testID="picker-error" accessibilityRole="alert" style={styles.pickerError}>{checkout.error}</Text> : null}
          <View style={styles.payerSearch}>
            <Search color={ownerBright.muted} size={18} />
            <TextInput testID="payer-search" value={payerQuery} onChangeText={setPayerQuery} placeholder="Search athlete or parent" placeholderTextColor={ownerBright.muted} autoCorrect={false} style={styles.payerInput} />
          </View>
          <ScrollView contentContainerStyle={[styles.pickerList, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
            <Pressable testID="member-option-walk-in" style={styles.personCard} onPress={() => { chooseCustomer('walk-in'); setPeopleOpen(false); }}>
              <Avatar initials="WI" gold />
              <View style={styles.flex}>
                <Text style={styles.itemName}>Walk-in</Text>
                <Text style={styles.sub}>No saved card</Text>
              </View>
            </Pressable>
            {payers.map((person) => (
              <Pressable
                key={person.id}
                testID={`member-option-${person.id}`}
                style={styles.personCard}
                onPress={() => {
                  chooseCustomer(person.id, person.cardLabel);
                  setPeopleOpen(false);
                }}
              >
                <Avatar initials={person.initials} />
                <View style={styles.flex}>
                  <Text style={styles.itemName}>{person.name}</Text>
                  <Text style={styles.sub}>{person.cardLabel ?? 'No card on file'}</Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <Sheet testID="promo-sheet" visible={promoOpen} title="Promo code" onClose={() => setPromoOpen(false)}>
        <TextInput
          testID="promo-code"
          value={promoCode}
          onChangeText={setPromoCode}
          autoCapitalize="characters"
          returnKeyType="done"
          onSubmitEditing={() => {
            owner.applyPromo(promoCode);
            setPromoOpen(false);
          }}
          placeholder="WINTER20"
          placeholderTextColor={ownerBright.muted}
          style={styles.input}
        />
        <PrimaryButton
          testID="promo-apply"
          label="Apply"
          onPress={() => {
            owner.applyPromo(promoCode);
            setPromoOpen(false);
          }}
        />
      </Sheet>

      {/* Stays open while Stripe is working, so the card entry is not torn down mid-payment. */}
      <Sheet testID="card-sheet" visible={cardOpen} title="Card" onClose={() => { if (!saleLocked) setCardOpen(false); }}>
        {owner.preview ? (
          <>
            <Text style={styles.sub}>Stripe test cards only. 4242 4242 4242 4242 succeeds. A real card number is refused, and nothing is charged.</Text>
            <CardFields
              pan={pan}
              exp={exp}
              cvc={cvc}
              onPan={setPan}
              onExp={setExp}
              onCvc={setCvc}
              panTestID="card-pan"
              expTestID="card-exp"
              cvcTestID="card-cvc"
            />
            {checkout.error ? <Text style={styles.error}>{checkout.error}</Text> : null}
            {checkout.receipt ? <Text style={styles.good}>{checkout.receipt}</Text> : null}
            <PrimaryButton
              testID="card-submit"
              label={`Charge test card · ${moneyExact(quote.totalCents)}`}
              onPress={() => charge('card', { pan, exp, cvc })}
            />
            <View style={styles.gap} />
            <QuietButton
              testID="card-link-send"
              label="Send card link"
              onPress={() => charge('link')}
            />
          </>
        ) : (
          <>
            <Text style={styles.sub}>
              Collect {moneyExact(quote.totalCents)} for {member ? member.name : 'Walk-in'} with Stripe secure card entry, or send a payment link for this cart total.
            </Text>
            {owner.posPayment ? (
              <PosPaymentSheet
                intent={owner.posPayment}
                onSuccess={owner.finishPosCardPayment}
                onCancel={owner.cancelPosCardPayment}
                onFailure={owner.failPosCardPayment}
              />
            ) : null}
            {checkout.error ? <Text testID="card-sheet-error" style={styles.error}>{checkout.error}</Text> : null}
            {checkout.receipt ? <Text style={styles.good}>{checkout.receipt}</Text> : null}
            <PrimaryButton
              testID="card-collect"
              label={`Collect card · ${moneyExact(quote.totalCents)}`}
              disabled={saleLocked}
              onPress={() => owner.startPosCardPayment()}
            />
            <View style={styles.gap} />
            <Text style={styles.fieldLabel}>Email for receipt and payment link (optional)</Text>
            <TextInput
              testID="card-link-email"
              value={checkout.email ?? ''}
              onChangeText={(email) => owner.patchCheckout({ email })}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={member?.email || 'parent@example.com'}
              placeholderTextColor={ownerBright.muted}
              style={styles.input}
            />
            <QuietButton
              testID="card-link-send"
              disabled={saleLocked}
              label={`Send payment link · ${moneyExact(quote.totalCents)}`}
              onPress={() => charge('link')}
            />
          </>
        )}
      </Sheet>
    </OwnerPage>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingBottom: 12 },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  flex: { flex: 1 },
  kicker: { fontFamily: fontFamilies.interMedium, fontSize: 12, color: ownerBright.muted },
  memberName: { fontFamily: fontFamilies.interBold, fontSize: 18, color: ownerBright.ink },
  changeHit: { minHeight: ownerHit.min, justifyContent: 'center', paddingHorizontal: 8 },
  change: { fontFamily: fontFamilies.interBold, fontSize: 15, color: ownerBright.gold },
  pair: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginVertical: 12 },
  walkIn: {
    flex: 1,
    minHeight: ownerHit.row,
    borderRadius: 16,
    backgroundColor: ownerBright.card,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ownerBright.ink,
  },
  walkInText: { fontFamily: fontFamilies.interBold, fontSize: 15, color: ownerBright.ink },
  fieldLabel: { fontFamily: fontFamilies.interSemiBold, fontSize: 12, color: ownerBright.secondary, marginBottom: 4 },
  item: { flexDirection: 'row', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: ownerBright.hairline },
  itemOn: { backgroundColor: ownerBright.champagne, marginHorizontal: -14, paddingHorizontal: 14, borderRadius: 16, borderTopWidth: 0 },
  itemName: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  sub: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.secondary, marginTop: 2 },
  itemPrice: { alignItems: 'flex-end' },
  price: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  selected: { fontFamily: fontFamilies.interSemiBold, fontSize: 12, color: ownerBright.success, marginTop: 4 },
  promo: { fontFamily: fontFamilies.interBold, fontSize: 13, color: ownerBright.success, backgroundColor: ownerBright.successBg, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 999, overflow: 'hidden' },
  error: { fontFamily: fontFamilies.interMedium, color: ownerBright.danger, paddingBottom: 8 },
  good: { fontFamily: fontFamilies.interMedium, color: ownerBright.success, marginTop: 8 },
  totalRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingVertical: 14 },
  // A summary, not a control: no fill, so it never reads as a button.
  totalPanel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginVertical: 8, paddingVertical: 12, borderTopWidth: 2, borderTopColor: ownerBright.ink },
  totalLabel: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.ink },
  total: { fontFamily: fontFamilies.interBold, fontSize: 30, color: ownerBright.ink, letterSpacing: -0.6 },
  pickerError: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.danger, marginHorizontal: 16, marginBottom: 10 },
  payBlock: { paddingHorizontal: 16, gap: 10, marginTop: 8 },
  methods: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  methodWide: { flexGrow: 1, flexShrink: 1, paddingHorizontal: 8 },
  methodShort: { flexGrow: 0, flexShrink: 0, paddingHorizontal: 14 },
  person: { minHeight: ownerHit.row, justifyContent: 'center' },
  picker: { ...StyleSheet.absoluteFillObject, zIndex: 20 },
  pickerList: { paddingHorizontal: 16, paddingBottom: 24, gap: 8 },
  payerSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 10, paddingHorizontal: 14, minHeight: ownerHit.row, borderRadius: 16, backgroundColor: ownerBright.card },
  payerInput: { flex: 1, minHeight: ownerHit.min, fontFamily: fontFamilies.interMedium, fontSize: 15, color: ownerBright.ink },
  personCard: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: ownerBright.card, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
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
  gap: { height: 10 },
});
}
