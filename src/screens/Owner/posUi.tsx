import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';

import { prefillSignupFromContact, type EnrollContactOption } from '@/owner/enrollContacts';
import { formatSplitMethodLabel, moneyExact, quoteCheckout } from '@/owner/money';
import { familyAthletes, packInCart, saleMember } from '@/owner/posSale';
import { useOwner } from '@/owner/workspace';
import type { MemberProfile } from '@/owner/types';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Sheet } from './chrome';
import { PrimaryButton, QuietButton, SwitchToggle } from './moneyUi';

/**
 * The parts the two point-of-sale screens share. `prefix` keeps test ids apart,
 * since both screens can be mounted at once.
 */

function usePosStyles() {
  const palette = useOwnerPalette();
  return { palette, styles: useMemo(() => makeStyles(palette), [palette]) };
}

/** Clears messages when staff leave the screen, and re-checks an unfinished sale when they return. */
export function usePosScreen() {
  const owner = useOwner();
  const latest = useRef(owner);
  latest.current = owner;
  useFocusEffect(useCallback(() => {
    latest.current.checkPosSale();
    return () => {
      const { checkout } = latest.current.state.money;
      if (checkout.status === 'paid') latest.current.patchCheckout({ status: 'editing', receipt: null });
      else if (checkout.error || checkout.promoError) latest.current.patchCheckout({ error: null, promoError: null });
    };
  }, []));
}

/** Choosing who is paying. A typed email belongs to the previous person, so it goes. */
export function useChooseCustomer() {
  const owner = useOwner();
  return (memberId: string, cardLabel?: string | null) => owner.patchCheckout({
    memberId,
    email: '',
    redeemRewards: false,
    method: memberId === 'walk-in' ? 'cash' : cardLabel ? 'saved-card' : 'link',
    error: null,
  });
}

/** Memberships are enrolled, with recurring billing, never rung up as a one-time sale. */
export function useEnrollmentHandoff(openNewMember: () => void) {
  const owner = useOwner();
  return (planId?: string) => {
    const member = saleMember(owner.state.members, owner.state.money.checkout.memberId);
    const familyId = member?.familyId ?? null;
    owner.resetSignup({ customerMode: familyId ? 'existing' : 'new' });
    if (member && familyId) {
      const [parentFirst = '', ...parentRest] = member.parentName.trim().split(/\s+/);
      const [kidFirst = '', ...kidRest] = member.name.trim().split(/\s+/);
      const contact: EnrollContactOption = {
        contact_id: `family:${familyId}`,
        family_id: familyId,
        thread_id: null,
        location_id: member.locationId,
        first_name: parentFirst,
        last_name: parentRest.join(' '),
        full_name: member.parentName,
        email: member.email ?? '',
        phone: member.phone ?? '',
        status_kind: 'paying',
        status_label: 'Member',
        athletes: [],
      };
      owner.patchSignup(prefillSignupFromContact(contact, {
        id: member.kidId,
        first_name: kidFirst,
        last_name: kidRest.join(' '),
        full_name: member.name,
        age_group: null,
        birthday: null,
        sport_type: null,
      }));
    }
    if (planId) owner.patchSignup({ planId });
    openNewMember();
  };
}

export function PosCartLines({ prefix }: { prefix: string }) {
  const owner = useOwner();
  const { palette, styles } = usePosStyles();
  const { lines } = quoteCheckout(owner.state.money, 0);
  return (
    <>
      {lines.map(({ item, qty, lineCents }) => (
        <View key={item.id} testID={`${prefix}line-${item.id}`} style={styles.line}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.name}>{item.name}</Text>
              <Text style={styles.sub}>{moneyExact(item.priceCents)} × {qty}</Text>
            </View>
            <Text testID={`${prefix}line-total-${item.id}`} style={styles.name}>{moneyExact(lineCents)}</Text>
          </View>
          <View style={styles.row}>
            <Pressable testID={`${prefix}minus-${item.id}`} accessibilityRole="button" accessibilityLabel="One fewer" onPress={() => owner.setPosQty(item.id, qty - 1)} style={styles.step}>
              <Minus color={palette.ink} size={18} />
            </Pressable>
            <Text testID={`${prefix}qty-${item.id}`} style={styles.qty}>{qty}</Text>
            <Pressable testID={`${prefix}plus-${item.id}`} accessibilityRole="button" accessibilityLabel="One more" onPress={() => owner.setPosQty(item.id, qty + 1)} style={styles.step}>
              <Plus color={palette.ink} size={18} />
            </Pressable>
            <View style={styles.flex} />
            <Pressable testID={`${prefix}remove-${item.id}`} accessibilityRole="button" onPress={() => owner.setPosQty(item.id, 0)} style={styles.link}>
              <Text style={styles.danger}>Remove</Text>
            </Pressable>
          </View>
        </View>
      ))}
    </>
  );
}

/** Which athlete gets the session credits. Shown only when a pack is in the cart. */
export function PosAthletes({ prefix }: { prefix: string }) {
  const owner = useOwner();
  const choose = useChooseCustomer();
  const { styles } = usePosStyles();
  const { money, members } = { money: owner.state.money, members: owner.state.members };
  if (!packInCart(money.catalog, money.checkout.cart)) return null;
  const member = saleMember(members, money.checkout.memberId);
  if (!member?.familyId) {
    return <Text testID={`${prefix}pack-note`} style={styles.danger}>Session packs need a family and athlete. Choose who the sessions are for.</Text>;
  }
  const athletes = familyAthletes(members, member);
  return (
    <View testID={`${prefix}athletes`} style={styles.block}>
      <Text style={styles.sub}>Session credits go to {member.name}</Text>
      {athletes.length > 1 ? (
        <View style={styles.wrap}>
          {athletes.map((athlete: MemberProfile) => (
            <QuietButton
              key={athlete.id}
              testID={`${prefix}athlete-${athlete.id}`}
              label={athlete.name}
              selected={athlete.id === member.id}
              onPress={() => choose(athlete.id, athlete.cardLabel)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function PosReceipt({ prefix }: { prefix: string }) {
  const owner = useOwner();
  const { palette, styles } = usePosStyles();
  const { checkout } = owner.state.money;
  const familyEmail = saleMember(owner.state.members, checkout.memberId)?.email;
  return (
    <View style={styles.block}>
      <View style={styles.row}>
        <Text style={[styles.name, styles.flex]}>Email receipt</Text>
        <Text style={styles.sub}>{checkout.receiptOn ? 'On ' : 'Off '}</Text>
        <SwitchToggle
          testID={`${prefix}receipt-toggle`}
          label="Email receipt"
          on={checkout.receiptOn}
          onPress={() => owner.patchCheckout({ receiptOn: !checkout.receiptOn })}
        />
      </View>
      <TextInput
        testID={`${prefix}receipt-email`}
        value={checkout.email ?? ''}
        onChangeText={(email) => owner.patchCheckout({ email })}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={familyEmail || 'Email for receipt or card link (optional)'}
        placeholderTextColor={palette.muted}
        style={styles.input}
      />
    </View>
  );
}

export function PosSplit({ prefix, initialOpen = false }: { prefix: string; initialOpen?: boolean }) {
  const owner = useOwner();
  const { palette, styles } = usePosStyles();
  const { money } = owner.state;
  const { checkout } = money;
  const member = saleMember(owner.state.members, checkout.memberId);
  const total = quoteCheckout(money, member?.points ?? 0).totalCents;
  const half = Math.round(total / 2);
  const first = checkout.splitFirstCents && checkout.splitFirstCents > 0 ? checkout.splitFirstCents : half;
  const [open, setOpen] = useState(initialOpen);
  const [amount, setAmount] = useState(initialOpen ? '100.00' : '');
  const [error, setError] = useState('');
  const typed = Math.round(Number(amount || '0') * 100);
  const typedCents = Number.isFinite(typed) ? Math.max(0, typed) : 0;

  const edit = () => {
    setError('');
    setAmount(((first < total ? first : half) / 100).toFixed(2));
    setOpen(true);
  };
  const wasOn = useRef(checkout.splitOn);
  useEffect(() => {
    if (wasOn.current && !checkout.splitOn) setOpen(false);
    wasOn.current = checkout.splitOn;
  }, [checkout.splitOn]);

  const choices = [
    ['cash', 'cash', 'Cash'],
    ['saved', 'saved-card', 'Saved card'],
    ['link', 'link', 'Card link'],
  ] as const;

  return (
    <View style={styles.block}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text style={styles.name}>Split Pay</Text>
          <Text style={styles.sub}>2 methods</Text>
        </View>
        <SwitchToggle
          testID={`${prefix}split-toggle`}
          label="Split pay"
          on={checkout.splitOn}
          onPress={() => {
            const next = !checkout.splitOn;
            owner.patchCheckout({
              splitOn: next,
              splitFirst: next ? 'cash' : null,
              splitSecond: next ? (member?.cardLabel ? 'saved-card' : 'link') : null,
              splitFirstCents: next ? half : null,
              error: null,
            });
            if (next) {
              setError('');
              setAmount((half / 100).toFixed(2));
              setOpen(true);
            }
          }}
        />
      </View>
      {checkout.splitOn ? (
        <View testID={`${prefix}split-inline-summary`} style={styles.row}>
          <Text style={[styles.sub, styles.flex]}>
            {formatSplitMethodLabel(checkout.splitFirst, member?.cardLabel)} · {moneyExact(first)}
            {'  +  '}
            {formatSplitMethodLabel(checkout.splitSecond, member?.cardLabel)} · {moneyExact(Math.max(0, total - first))}
          </Text>
          <Pressable testID={`${prefix}split-edit`} accessibilityRole="button" onPress={edit} style={styles.link}>
            <Text style={styles.gold}>Edit</Text>
          </Pressable>
        </View>
      ) : null}

      <Sheet testID={`${prefix}split-sheet`} visible={open} title="Split pay" onClose={() => setOpen(false)}>
        <Text style={styles.sub}>Two ways to pay. Amounts have to add up to {moneyExact(total)}.</Text>
        <Text style={styles.label}>First payment method</Text>
        <View style={styles.wrap}>
          {choices.map(([id, method, label]) => (
            <QuietButton
              key={id}
              testID={`${prefix}split-first-${id}`}
              label={label}
              selected={checkout.splitFirst === method}
              disabled={method === 'saved-card' && !member?.cardLabel}
              onPress={() => { setError(''); owner.patchCheckout({ splitFirst: method }); }}
            />
          ))}
        </View>
        <Text style={styles.label}>First amount ($)</Text>
        <TextInput
          testID={`${prefix}split-amount`}
          value={amount}
          onChangeText={(next) => { setError(''); setAmount(next); }}
          keyboardType="decimal-pad"
          placeholder={(half / 100).toFixed(2)}
          placeholderTextColor={palette.muted}
          style={styles.input}
        />
        <Text style={styles.label}>Second payment method</Text>
        <View style={styles.wrap}>
          {choices.map(([id, method, label]) => (
            <QuietButton
              key={id}
              testID={`${prefix}split-second-${id}`}
              label={label}
              selected={checkout.splitSecond === method}
              disabled={method === 'saved-card' && !member?.cardLabel}
              onPress={() => { setError(''); owner.patchCheckout({ splitSecond: method }); }}
            />
          ))}
        </View>
        <Text testID={`${prefix}split-summary`} style={styles.summary}>
          First: {formatSplitMethodLabel(checkout.splitFirst, member?.cardLabel)} · {moneyExact(typedCents)}
          {'\n'}
          Second: {formatSplitMethodLabel(checkout.splitSecond, member?.cardLabel)} · {moneyExact(Math.max(0, total - typedCents))}
        </Text>
        {error ? <Text testID={`${prefix}split-error`} style={styles.danger}>{error}</Text> : null}
        <PrimaryButton
          testID={`${prefix}split-confirm`}
          label="Use this split"
          onPress={() => {
            if (!checkout.splitFirst || !checkout.splitSecond) return setError('Pick two payment methods.');
            if (checkout.splitFirst === checkout.splitSecond) return setError('Use two different payment methods.');
            if (typedCents <= 0 || typedCents >= total) {
              return setError(total > 1 ? `Enter a first amount between $0.01 and ${moneyExact(total - 1)}.` : 'Add a product before splitting the payment.');
            }
            setError('');
            owner.patchCheckout({ splitOn: true, splitFirstCents: typedCents, error: null });
            setOpen(false);
          }}
        />
      </Sheet>
    </View>
  );
}

/** An unfinished sale (waiting on a link, part paid) or a paid one with a step to redo. */
export function PosSaleStatus({ prefix }: { prefix: string }) {
  const owner = useOwner();
  const { styles } = usePosStyles();
  const status = owner.posStatus;
  const url = owner.posPaymentLinkUrl;
  if (!status && !url) return null;
  const sale = status?.sale ?? null;
  const paid = sale?.status === 'paid';
  return (
    <View testID={`${prefix}sale-status`} style={styles.status}>
      {status?.message ? <Text testID={`${prefix}sale-problem`} style={styles.danger}>{status.message}</Text> : null}
      {sale && !paid ? (
        <Text style={styles.name}>
          Unfinished sale: {moneyExact(sale.collected_cents)} of {moneyExact(sale.total_cents)} collected.
        </Text>
      ) : null}
      {url ? (
        <QuietButton
          testID={prefix ? `${prefix}share-link` : 'share-payment-link'}
          label="Share payment link"
          onPress={() => { void Share.share({ message: `Complete your payment: ${url}`, url }); }}
        />
      ) : null}
      {paid ? <QuietButton testID={`${prefix}sale-retry`} label="Retry without charging" disabled={owner.posBusy} onPress={owner.retryPosSale} /> : null}
      {!paid ? <QuietButton testID={`${prefix}sale-check`} label="Check payment" disabled={owner.posBusy} onPress={owner.checkPosSale} /> : null}
      <QuietButton testID={`${prefix}sale-new`} label={paid ? 'Dismiss' : 'Start new sale'} disabled={owner.posBusy} onPress={owner.startNewPosSale} />
    </View>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    flex: { flex: 1 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    block: { paddingVertical: 8, gap: 8 },
    line: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: palette.hairline, gap: 6 },
    name: { fontFamily: fontFamilies.interBold, fontSize: 15, color: palette.ink },
    sub: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.secondary },
    label: { fontFamily: fontFamilies.interSemiBold, fontSize: 12, color: palette.secondary, marginTop: 10, marginBottom: 4 },
    qty: { minWidth: 28, textAlign: 'center', fontFamily: fontFamilies.interBold, fontSize: 16, color: palette.ink },
    step: { width: ownerHit.min, height: ownerHit.min, alignItems: 'center', justifyContent: 'center' },
    link: { minHeight: ownerHit.min, justifyContent: 'center', paddingHorizontal: 8 },
    gold: { fontFamily: fontFamilies.interBold, fontSize: 15, color: palette.gold },
    danger: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: palette.danger },
    input: {
      minHeight: ownerHit.row,
      borderRadius: 14,
      backgroundColor: palette.canvas,
      paddingHorizontal: 12,
      fontFamily: fontFamilies.interMedium,
      fontSize: 16,
      color: palette.ink,
    },
    summary: { fontFamily: fontFamilies.interRegular, fontSize: 15, lineHeight: 22, color: palette.secondary, marginVertical: 12 },
    status: { marginHorizontal: 16, marginVertical: 8, padding: 14, borderRadius: 16, backgroundColor: palette.champagne, gap: 8 },
  });
}
