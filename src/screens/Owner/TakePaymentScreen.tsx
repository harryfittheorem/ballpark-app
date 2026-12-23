import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search } from 'lucide-react-native';

import type { OwnerMoneyStackParamList } from '@/navigation/types';
import {
  customerChosen,
  formatSplitMethodLabel,
  moneyExact,
  primaryPayLabel,
  quoteCheckout,
  taxPercentLabel,
} from '@/owner/money';
import { readOwnerShot } from '@/owner/qa';
import { useOwner } from '@/owner/workspace';
import type { CatalogCategory, PayMethod } from '@/owner/types';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Avatar, BackHeader, Card, OwnerPage, Sheet, useOwnerFrame, useScrollClearance } from './chrome';
import { Field, PrimaryButton, QuietButton, Segmented, SwitchToggle } from './moneyUi';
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
  const [splitOpen, setSplitOpen] = useState(shot === 'split-pay');
  const [cardOpen, setCardOpen] = useState(false);
  const [pan, setPan] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const [linkEmail, setLinkEmail] = useState('');
  const [splitAmount, setSplitAmount] = useState('100.00');
  const [splitSheetError, setSplitSheetError] = useState('');
  const chosen = customerChosen(checkout.memberId);
  const member = !chosen || checkout.memberId === 'walk-in' ? null : owner.member(checkout.memberId);
  const quote = quoteCheckout(desk, member?.points ?? 0);
  const items = desk.catalog.filter((item) => item.category === checkout.category);
  const hasSavedCard = Boolean(member?.cardLabel);
  const saleLocked = owner.posBusy || Boolean(owner.posPayment);
  const payerNeedle = payerQuery.trim().toLowerCase();
  const payers = owner.state.members.filter((person) => person.locationId === owner.state.locationId
    && (!payerNeedle || `${person.name} ${person.parentName}`.toLowerCase().includes(payerNeedle)));

  const parsedSplitFirstCents = Math.round(Number(splitAmount || '0') * 100);
  const activeSplitFirstCents = Number.isFinite(checkout.splitFirstCents ?? NaN) && (checkout.splitFirstCents ?? 0) > 0
    ? (checkout.splitFirstCents as number)
    : Math.round(quote.totalCents / 2);
  const activeSplitSecondCents = Math.max(0, quote.totalCents - activeSplitFirstCents);

  useEffect(() => {
    setLinkEmail(member?.email ?? '');
  }, [member?.email, member?.id]);

  const openSplitEditor = () => {
    setSplitSheetError('');
    const currentCents = checkout.splitFirstCents;
    const initialCents =
      typeof currentCents === 'number' && currentCents > 0 && currentCents < quote.totalCents
        ? currentCents
        : Math.round(quote.totalCents / 2);
    setSplitAmount((initialCents / 100).toFixed(2));
    setSplitOpen(true);
  };

  const openCardSheet = () => {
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
      owner.patchCheckout({ memberId, method: 'saved-card', error: null });
    }
    if (shot === 'split-pay' && owner.state.money.checkout.splitFirst !== 'cash') {
      owner.patchCheckout({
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
    setCardOpen(false);
  }, [owner.clearedSales]);

  const charge = (method: PayMethod, card?: { pan: string; exp: string; cvc: string }) => {
    if (!customerChosen(checkout.memberId)) {
      setPeopleOpen(true);
      owner.patchCheckout({ error: 'Select a customer before selling. Nothing was charged.' });
      return;
    }
    if (checkout.splitOn) {
      owner.patchCheckout({ error: null });
      owner.chargeCheckout({ method: checkout.splitFirst ?? 'cash', linkEmail });
      return;
    }
    if (method === 'saved-card' && !member?.cardLabel) {
      owner.patchCheckout({ method: 'card', error: null });
      setCardOpen(true);
      return;
    }
    owner.patchCheckout({ method, error: null });
    owner.chargeCheckout({ method, linkEmail, ...card });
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
              onPress={() => owner.patchCheckout({ memberId: 'walk-in', method: 'cash', redeemRewards: false, error: null })}
            >
              <Text style={styles.walkInText}>Walk-in</Text>
            </Pressable>
            <PrimaryButton testID="new-member" label="+ New Member" onPress={() => navigation.navigate('NewMember')} />
          </View>

          <Segmented
            value={checkout.category}
            onChange={(id) => {
              const category = id as CatalogCategory;
              const next = desk.catalog.find((item) => item.category === category);
              owner.patchCheckout({
                category,
                itemId: next?.id ?? checkout.itemId,
                cart: next ? [{ id: next.id, qty: 1 }] : checkout.cart,
              });
            }}
            options={CATEGORIES.map((category) => ({ ...category, testID: `category-${category.id}` }))}
          />

          <Card>
            {items.length === 0 ? <Text style={styles.sub}>Nothing in this category is on file.</Text> : null}
            {items.map((item) => {
              const selected = item.id === checkout.itemId;
              return (
                <Pressable
                  key={item.id}
                  testID={`catalog-${item.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => owner.patchCheckout({ itemId: item.id, cart: [{ id: item.id, qty: 1 }] })}
                  style={[styles.item, selected && styles.itemOn]}
                >
                  <View style={styles.flex}>
                    <Text style={styles.itemName}>{item.name}</Text>
                    <Text style={styles.sub}>{item.detail}</Text>
                  </View>
                  <View style={styles.itemPrice}>
                    <Text style={styles.price}>{moneyExact(item.priceCents).replace('.00', '')}</Text>
                    {selected ? <Text style={styles.selected}>✓ Selected</Text> : null}
                  </View>
                </Pressable>
              );
            })}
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
            <Field label="Auto-email & SMS receipt">
              <View style={styles.receiptRow}>
                <Text style={styles.receiptState}>{checkout.receiptOn ? 'On' : 'Off'}</Text>
                <SwitchToggle
                  testID="receipt-toggle"
                  label="Receipt"
                  on={checkout.receiptOn}
                  onPress={() => owner.patchCheckout({ receiptOn: !checkout.receiptOn })}
                />
              </View>
            </Field>
            {quote.lines.map((line) => (
              <View key={line.item.id} style={styles.totalRow}>
                <Text style={styles.sub}>{line.item.name} · {moneyExact(line.item.priceCents)} × {line.qty}</Text>
                <Text style={styles.price}>{moneyExact(line.lineCents)}</Text>
              </View>
            ))}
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
              Charged today. {quote.lines.some((line) => line.item.category === 'membership')
                ? 'Membership renews monthly. This sale charges today’s amount only; recurring billing is not started from this phone.'
                : 'No future charge is scheduled from this sale.'}
            </Text>
          </Card>

          <Card>
            <View style={styles.splitRow}>
              <View style={styles.flex}>
                <Text style={styles.itemName}>Split Pay</Text>
                <Text style={styles.sub}>2 methods</Text>
              </View>
              <SwitchToggle
                testID="split-toggle"
                label="Split pay"
                on={checkout.splitOn}
                onPress={() => {
                  const next = !checkout.splitOn;
                  const halfCents = Math.round(quote.totalCents / 2);
                  owner.patchCheckout({
                    splitOn: next,
                    splitFirst: next ? 'cash' : null,
                    splitSecond: next ? (hasSavedCard ? 'saved-card' : 'link') : null,
                    splitFirstCents: next ? halfCents : null,
                    error: null,
                  });
                  if (next) {
                    setSplitSheetError('');
                    setSplitAmount((halfCents / 100).toFixed(2));
                    setSplitOpen(true);
                  } else {
                    setSplitOpen(false);
                  }
                }}
              />
            </View>
            {checkout.splitOn ? (
              <View testID="split-inline-summary" style={styles.splitInline}>
                <View style={styles.flex}>
                  <Text style={styles.splitInlineText}>
                    {formatSplitMethodLabel(checkout.splitFirst, member?.cardLabel)} · {moneyExact(activeSplitFirstCents)}
                    {'  +  '}
                    {formatSplitMethodLabel(checkout.splitSecond, member?.cardLabel)} · {moneyExact(activeSplitSecondCents)}
                  </Text>
                </View>
                <Pressable
                  testID="split-edit"
                  accessibilityRole="button"
                  onPress={openSplitEditor}
                  style={styles.changeHit}
                >
                  <Text style={styles.change}>Edit</Text>
                </Pressable>
              </View>
            ) : null}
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
                  setPeopleOpen(true);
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
            {owner.posPaymentLinkUrl ? (
              <QuietButton
                testID="share-payment-link"
                label="Share payment link"
                onPress={() => {
                  void Share.share({
                    message: `Complete your payment: ${owner.posPaymentLinkUrl}`,
                    url: owner.posPaymentLinkUrl ?? undefined,
                  });
                }}
              />
            ) : null}
            {checkout.status === 'failed' ? (
              <QuietButton testID="charge-retry" label="Retry" disabled={saleLocked} onPress={() => charge(checkout.method ?? 'saved-card', checkout.method === 'card' ? { pan, exp, cvc } : undefined)} />
            ) : null}
            <View style={styles.methods}>
              <QuietButton testID="method-saved" style={styles.methodWide} label={member?.cardLabel ?? 'Saved card'} disabled={!member?.cardLabel} onPress={() => owner.patchCheckout({ method: 'saved-card', splitOn: false, error: null })} />
              <QuietButton testID="method-cash" style={styles.methodShort} label="Cash" onPress={() => owner.patchCheckout({ method: 'cash', splitOn: false, error: null })} />
              <QuietButton testID="method-link" style={styles.methodWide} label="Enter Card / Link" onPress={() => { owner.patchCheckout({ method: 'link', splitOn: false, error: null }); setCardOpen(true); }} />
            </View>
          </View>
          <View testID="pay-scroll-clearance" style={{ height: clearance }} />
        </View>
      </ScrollView>

      {peopleOpen ? (
        <View testID="member-sheet" style={[styles.picker, { paddingTop: insets.top, backgroundColor: ownerBright.canvas }]}>
          <BackHeader backLabel="Back" title="Who is paying?" onBack={() => setPeopleOpen(false)} />
          <View style={styles.payerSearch}>
            <Search color={ownerBright.muted} size={18} />
            <TextInput testID="payer-search" value={payerQuery} onChangeText={setPayerQuery} placeholder="Search athlete or parent" placeholderTextColor={ownerBright.muted} autoCorrect={false} style={styles.payerInput} />
          </View>
          <ScrollView contentContainerStyle={[styles.pickerList, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
            <Pressable testID="member-option-walk-in" style={styles.personCard} onPress={() => { owner.patchCheckout({ memberId: 'walk-in', method: 'cash', error: null }); setPeopleOpen(false); }}>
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
                  owner.patchCheckout({ memberId: person.id, method: person.cardLabel ? 'saved-card' : 'link', error: null });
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

      <Sheet testID="split-sheet" visible={splitOpen} title="Split pay" onClose={() => setSplitOpen(false)}>
        <Text style={styles.sub}>Two ways to pay. Amounts have to add up to {moneyExact(quote.totalCents)}.</Text>
        <Text style={styles.fieldLabel}>First payment method</Text>
        <View style={styles.methods}>
          <QuietButton
            testID="split-first-cash"
            label="Cash"
            selected={checkout.splitFirst === 'cash'}
            onPress={() => { setSplitSheetError(''); owner.patchCheckout({ splitFirst: 'cash' }); }}
          />
          <QuietButton
            testID="split-first-saved"
            label="Saved card"
            selected={checkout.splitFirst === 'saved-card'}
            disabled={!hasSavedCard}
            onPress={() => { setSplitSheetError(''); owner.patchCheckout({ splitFirst: 'saved-card' }); }}
          />
          <QuietButton
            testID="split-first-link"
            label="Card link"
            selected={checkout.splitFirst === 'link'}
            onPress={() => { setSplitSheetError(''); owner.patchCheckout({ splitFirst: 'link' }); }}
          />
        </View>
        <Text style={[styles.fieldLabel, { marginTop: 10 }]}>First amount ($)</Text>
        <TextInput
          testID="split-amount"
          value={splitAmount}
          onChangeText={(next) => { setSplitSheetError(''); setSplitAmount(next); }}
          keyboardType="decimal-pad"
          placeholder={(Math.round(quote.totalCents / 2) / 100).toFixed(2)}
          placeholderTextColor={ownerBright.muted}
          style={styles.input}
        />
        <Text style={styles.fieldLabel}>Second payment method</Text>
        <View style={styles.methods}>
          <QuietButton
            testID="split-second-cash"
            label="Cash"
            selected={checkout.splitSecond === 'cash'}
            onPress={() => { setSplitSheetError(''); owner.patchCheckout({ splitSecond: 'cash' }); }}
          />
          <QuietButton
            testID="split-second-saved"
            label="Saved card"
            selected={checkout.splitSecond === 'saved-card'}
            disabled={!hasSavedCard}
            onPress={() => { setSplitSheetError(''); owner.patchCheckout({ splitSecond: 'saved-card' }); }}
          />
          <QuietButton
            testID="split-second-link"
            label="Card link"
            selected={checkout.splitSecond === 'link'}
            onPress={() => { setSplitSheetError(''); owner.patchCheckout({ splitSecond: 'link' }); }}
          />
        </View>
        <Text style={styles.amountLabel}>Second amount</Text>
        <Text testID="split-second-amount" style={styles.secondAmount}>
          {moneyExact(Math.max(0, quote.totalCents - (Number.isFinite(parsedSplitFirstCents) ? parsedSplitFirstCents : 0)))}
        </Text>
        <Text testID="split-summary" style={styles.splitSummary}>
          First: {formatSplitMethodLabel(checkout.splitFirst, member?.cardLabel)} · {moneyExact(Math.max(0, Number.isFinite(parsedSplitFirstCents) ? parsedSplitFirstCents : 0))}
          {'\n'}
          Second: {formatSplitMethodLabel(checkout.splitSecond, member?.cardLabel)} · {moneyExact(Math.max(0, quote.totalCents - (Number.isFinite(parsedSplitFirstCents) ? parsedSplitFirstCents : 0)))}
        </Text>
        {splitSheetError ? <Text testID="split-error" style={styles.error}>{splitSheetError}</Text> : null}
        <PrimaryButton
          testID="split-confirm"
          label="Use this split"
          onPress={() => {
            const cents = Math.round(Number(splitAmount) * 100);
            if (!checkout.splitFirst || !checkout.splitSecond) {
              setSplitSheetError('Pick two payment methods.');
              return;
            }
            if (checkout.splitFirst === checkout.splitSecond) {
              setSplitSheetError('Use two different payment methods.');
              return;
            }
            if (!Number.isFinite(cents) || cents <= 0 || cents >= quote.totalCents) {
              setSplitSheetError(`Enter a first amount between $0.01 and ${moneyExact(Math.max(0, quote.totalCents - 1))}.`);
              return;
            }
            setSplitSheetError('');
            owner.patchCheckout({ splitOn: true, splitFirstCents: cents, error: null });
            setSplitOpen(false);
          }}
        />
      </Sheet>

      <Sheet testID="card-sheet" visible={cardOpen} title="Card" onClose={() => setCardOpen(false)}>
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
            <Text style={styles.fieldLabel}>Email for payment link (optional)</Text>
            <TextInput
              testID="card-link-email"
              value={linkEmail}
              onChangeText={setLinkEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="parent@example.com"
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
  receiptRow: { flexDirection: 'row', alignItems: 'center' },
  receiptState: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.success, marginRight: 4 },
  totalRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingVertical: 14 },
  // A summary, not a control: no fill, so it never reads as a button.
  totalPanel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginVertical: 8, paddingVertical: 12, borderTopWidth: 2, borderTopColor: ownerBright.ink },
  totalLabel: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: ownerBright.ink },
  total: { fontFamily: fontFamilies.interBold, fontSize: 30, color: ownerBright.ink, letterSpacing: -0.6 },
  splitRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  splitInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 8,
    paddingBottom: 6,
    borderTopWidth: 1,
    borderTopColor: ownerBright.hairline,
  },
  splitInlineText: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: 13,
    color: ownerBright.ink,
  },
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
  amountLabel: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.secondary, marginTop: 4 },
  secondAmount: { fontFamily: fontFamilies.interBold, fontSize: 20, color: ownerBright.ink, marginBottom: 8 },
  splitSummary: {
    fontFamily: fontFamilies.interRegular,
    fontSize: 15,
    lineHeight: 22,
    color: ownerBright.secondary,
    marginTop: 8,
    marginBottom: 16,
  },
});
}
