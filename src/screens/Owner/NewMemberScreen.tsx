import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerMoneyStackParamList } from '@/navigation/types';
import { moneyExact, primaryPayLabel, quoteCheckout } from '@/owner/money';
import { readOwnerShot } from '@/owner/qa';
import { useOwner } from '@/owner/workspace';
import type { PayMethod } from '@/owner/types';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { BackHeader, Card, OwnerPage, Sheet, useOwnerFrame, useScrollClearance } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';
import { SignaturePad, SignaturePreview } from './SignaturePad';
import { TapToPayControl } from './TapToPay';

export default function NewMemberScreen() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const frame = useOwnerFrame();
  const clearance = useScrollClearance();
  const navigation = useNavigation<NativeStackNavigationProp<OwnerMoneyStackParamList, 'NewMember'>>();
  const shot = readOwnerShot();
  const desk = owner.state.money;
  const form = desk.signup;
  const plan = desk.catalog.find((item) => item.id === form.planId) ?? desk.catalog.find((item) => item.category === 'membership') ?? null;
  const quote = quoteCheckout({ ...desk, checkout: { ...desk.checkout, itemId: plan?.id ?? '', cart: plan ? [{ id: plan.id, qty: 1 }] : [], promoCode: null, redeemRewards: false } }, 0);
  const [plansOpen, setPlansOpen] = useState(false);
  const [padOpen, setPadOpen] = useState(shot === 'waiver');
  const [splitOpen, setSplitOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [pan, setPan] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const paths = form.signaturePaths ?? [];

  useEffect(() => {
    // Preview hydration replaces the desk after first paint. Wait until that
    // fresh state is in, then resume the design draft for screenshot routes.
    if (owner.preview && owner.hydration !== 'fresh') return;
    if (shot !== 'new-member' && shot !== 'waiver') return;
    const draft = owner.state.money.drafts[0];
    if (!draft || owner.state.money.signup.name) return;
    owner.resumeDraft(draft.id);
  }, [owner, shot]);

  const submit = (method: PayMethod | 'later') => {
    if (method === 'later') {
      owner.submitSignup({ method: 'later' });
      return;
    }
    owner.submitSignup({ method, pan, exp, cvc });
  };

  return (
    <OwnerPage testID="new-member-screen">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={frame.page}>
          <BackHeader
            backLabel="Take Payment"
            title="New Member"
            onBack={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('TakePayment'))}
          />
          <View style={styles.switcher}>
            <Pressable testID="signup-existing" accessibilityRole="button" onPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('TakePayment'))} style={styles.switchOff}>
              <Text style={styles.switchOffText}>Existing Member</Text>
            </Pressable>
            <View testID="signup-new" style={styles.switchOn}>
              <Text style={styles.switchOnText}>+ New Member</Text>
            </View>
          </View>

          <View testID="signup-steps" style={styles.steps}>
            {['Family & Athlete', 'Plan', 'Agreement', 'Payment'].map((label, index) => (
              <Text key={label} style={styles.step}>{index + 1}. {label}</Text>
            ))}
          </View>
          <View style={styles.detailHead}>
            <Text style={styles.section}>New member details</Text>
            {desk.drafts.length ? (
              <Pressable testID="resume-draft" accessibilityRole="button" onPress={() => owner.resumeDraft(desk.drafts[0].id)} style={styles.resume}>
                <Text style={styles.resumeText}>Resume draft ({desk.drafts.length})</Text>
              </Pressable>
            ) : null}
          </View>

          <Card>
            <Row label="First name">
              <TextInput testID="signup-first-name" value={form.firstName} onChangeText={(firstName) => owner.patchSignup({ firstName })} placeholder="First name" placeholderTextColor={ownerBright.muted} autoCapitalize="words" style={styles.input} />
            </Row>
            <Row label="Last name">
              <TextInput testID="signup-last-name" value={form.lastName} onChangeText={(lastName) => owner.patchSignup({ lastName })} placeholder="Last name" placeholderTextColor={ownerBright.muted} autoCapitalize="words" style={styles.input} />
            </Row>
            {!form.firstName.trim() || !form.lastName.trim() ? (
              <Text testID="signup-name-hint" style={styles.kicker}>First name and last name are both required.</Text>
            ) : null}
            <Row label="Phone">
              <TextInput testID="signup-phone" value={form.phone} onChangeText={(phone) => owner.patchSignup({ phone })} keyboardType="phone-pad" placeholder="(512) 555-0100" placeholderTextColor={ownerBright.muted} style={styles.input} />
            </Row>
            <Row label="Email">
              <TextInput testID="signup-email" value={form.email} onChangeText={(email) => owner.patchSignup({ email })} autoCapitalize="none" keyboardType="email-address" placeholder="name@email.com" placeholderTextColor={ownerBright.muted} style={styles.input} />
            </Row>
            <Row label="Athlete · optional">
              <TextInput testID="signup-athlete" value={form.athlete} onChangeText={(athlete) => owner.patchSignup({ athlete })} placeholder="Name · age group" placeholderTextColor={ownerBright.muted} style={styles.input} />
            </Row>
          </Card>

          <Pressable testID="plan-change" accessibilityRole="button" onPress={() => setPlansOpen(true)} style={styles.plan}>
            <View style={styles.planCopy}>
              <Text style={styles.kicker}>Plan</Text>
              <Text style={styles.planName} numberOfLines={1}>{plan?.name ?? 'Choose a plan'}</Text>
            </View>
            <View style={styles.planMeta}>
              <Text style={styles.planPrice}>{plan ? `${moneyExact(plan.priceCents).replace('.00', '')}/mo` : ''}</Text>
              <Text style={styles.change}>Change</Text>
            </View>
          </Pressable>

          <Text style={styles.section}>Waiver & agreement</Text>
          <Pressable
            testID="waiver-phone"
            accessibilityRole="button"
            accessibilityState={{ selected: form.waiver === 'phone' }}
            onPress={() => { owner.patchSignup({ waiver: 'phone' }); setPadOpen(true); }}
            style={[styles.waiver, form.waiver === 'phone' && styles.waiverOn]}
          >
            <View style={[styles.radio, form.waiver === 'phone' && styles.radioOn]}>{form.waiver === 'phone' ? <Text style={styles.radioMark}>✓</Text> : null}</View>
            <View style={styles.flex}>
              <Text style={styles.planName}>Sign on this phone</Text>
              <Text style={styles.kicker}>Hand the phone to them to sign</Text>
            </View>
            <View testID="waiver-preview" style={styles.padPreview}>
              <SignaturePreview paths={paths} />
            </View>
          </Pressable>
          <Pressable
            testID="waiver-text"
            accessibilityRole="button"
            accessibilityState={{ selected: form.waiver === 'text' }}
            onPress={() => owner.patchSignup({ waiver: 'text', signed: false })}
            style={[styles.waiver, form.waiver === 'text' && styles.waiverOn]}
          >
            <View style={[styles.radio, form.waiver === 'text' && styles.radioOn]} />
            <View style={styles.flex}>
              <Text style={styles.planName}>Text checkout + waiver link</Text>
              <Text style={styles.kicker}>They finish on their own phone</Text>
            </View>
          </Pressable>

          <View style={styles.pay}>
            <TapToPayControl totalCents={plan?.priceCents ?? quote.totalCents} />
            <PrimaryButton
              testID="signup-pay"
              label={primaryPayLabel('link', null, plan?.priceCents ?? quote.totalCents, desk.checkout.splitOn)}
              onPress={() => submit(desk.checkout.splitOn ? 'cash' : 'link')}
            />
            {form.error ? <Text testID="signup-error" style={styles.error}>{form.error}</Text> : null}
            {form.status === 'link-sent' ? <Text testID="signup-link-sent" style={styles.good}>Checkout link sent. They sign on their phone. The waiver is not signed yet.</Text> : null}
            {form.status === 'created' ? <Text testID="signup-created" style={styles.good}>Profile created. Membership is active on this phone.</Text> : null}
            {desk.checkout.receipt && form.status === 'created' ? <Text testID="signup-receipt" style={styles.good}>{desk.checkout.receipt}</Text> : null}
            {form.status === 'failed' ? <QuietButton testID="signup-retry" label="Retry" onPress={() => submit('link')} /> : null}
            <View style={styles.row}>
              <QuietButton testID="signup-split" label="Split Pay" onPress={() => setSplitOpen(true)} />
              <QuietButton testID="signup-later" label="Charge Later" onPress={() => submit('later')} />
            </View>
            <View style={styles.row}>
              <QuietButton testID="signup-cash" label="Cash" onPress={() => submit('cash')} />
              <QuietButton testID="signup-card" label="Enter Card / Link" onPress={() => setCardOpen(true)} />
            </View>
            <Text testID="signup-foot" style={styles.foot}>{form.waiver === 'text' ? 'Texts a checkout link. The waiver stays unsigned until they sign it.' : 'Creates the profile, activates the membership, and prompts to book the first session.'}</Text>
          </View>
          <View testID="signup-scroll-clearance" style={{ height: clearance }} />
        </View>
      </ScrollView>

      <Sheet testID="plan-sheet" visible={plansOpen} title="Membership" onClose={() => setPlansOpen(false)}>
        {desk.catalog.filter((item) => item.category === 'membership').map((item) => (
          <Pressable key={item.id} testID={`plan-option-${item.id}`} style={styles.planOption} onPress={() => { owner.patchSignup({ planId: item.id }); setPlansOpen(false); }}>
            <Text style={styles.planName}>{item.name}</Text>
            <Text style={styles.kicker}>{moneyExact(item.priceCents)} · {item.detail}</Text>
          </Pressable>
        ))}
      </Sheet>

      <Sheet testID="waiver-pad" visible={padOpen} title="Sign on this phone" onClose={() => setPadOpen(false)}>
        <Text style={styles.kicker}>Draw in the box, then hand the phone back.</Text>
        <SignaturePad
          paths={paths}
          onChange={(signaturePaths) => owner.patchSignup({ waiver: 'phone', signaturePaths, signed: false })}
        />
        <QuietButton
          testID="waiver-clear"
          label="Clear"
          onPress={() => owner.patchSignup({ waiver: 'phone', signaturePaths: [], signed: false })}
        />
        <View style={styles.spacer} />
        <PrimaryButton
          testID="waiver-done"
          label={form.signed ? 'Signed' : 'Use this signature'}
          disabled={!paths.length}
          onPress={() => {
            if (!paths.length) return;
            owner.patchSignup({ waiver: 'phone', signed: true, signaturePaths: paths });
            setPadOpen(false);
          }}
        />
      </Sheet>

      <Sheet testID="signup-split-sheet" visible={splitOpen} title="Split pay" onClose={() => setSplitOpen(false)}>
        <Text style={styles.kicker}>Cash for half, card link for the rest. Nothing is posted to Stripe from a split on this phone.</Text>
        <PrimaryButton
          testID="signup-split-confirm"
          label="Use this split"
          onPress={() => {
            const half = Math.round((plan?.priceCents ?? 0) / 2);
            owner.patchCheckout({ splitOn: true, splitFirst: 'cash', splitSecond: 'link', splitFirstCents: half });
            setSplitOpen(false);
          }}
        />
      </Sheet>

      <Sheet testID="signup-card-sheet" visible={cardOpen} title="Enter card or send a link" onClose={() => setCardOpen(false)}>
        <TextInput testID="signup-pan" value={pan} onChangeText={setPan} keyboardType="number-pad" placeholder="4242 4242 4242 4242" placeholderTextColor={ownerBright.muted} style={styles.field} />
        <TextInput testID="signup-exp" value={exp} onChangeText={setExp} placeholder="12 / 30" placeholderTextColor={ownerBright.muted} style={styles.field} />
        <TextInput testID="signup-cvc" value={cvc} onChangeText={setCvc} placeholder="CVC" placeholderTextColor={ownerBright.muted} style={styles.field} />
        <PrimaryButton testID="signup-card-submit" label="Charge test card" onPress={() => { setCardOpen(false); submit('card'); }} />
        <View style={styles.spacer} />
        <QuietButton testID="signup-link" label="Text card link" onPress={() => { setCardOpen(false); submit('link'); }} />
      </Sheet>

      <Sheet testID="book-prompt" visible={form.bookOpen} title="Book the first session" onClose={() => owner.closeBookPrompt()}>
        <Text style={styles.kicker}>Membership is active. Pick a time that is already on today’s floor.</Text>
        {(owner.today?.sessions ?? []).filter((session) => !session.cancelled).map((session) => (
          <Pressable
            key={session.id}
            testID={`book-first-${session.id}`}
            style={styles.planOption}
            onPress={() => {
              if (form.memberId) owner.bookMember(session.id, form.memberId);
              owner.closeBookPrompt();
            }}
          >
            <Text style={styles.planName}>{session.title}</Text>
          </Pressable>
        ))}
        {(owner.today?.sessions ?? []).length === 0 ? <Text style={styles.kicker}>No sessions are on the floor yet.</Text> : null}
      </Sheet>
    </OwnerPage>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  return (
    <View style={styles.detailRow}>
      <Text numberOfLines={1} style={styles.detailLabel}>{label}</Text>
      {children}
    </View>
  );
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  scroll: { paddingBottom: 12 },
  switcher: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 12 },
  switchOff: { flex: 1, minHeight: ownerHit.min, borderRadius: 16, backgroundColor: '#F3F0EA', alignItems: 'center', justifyContent: 'center' },
  switchOffText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.secondary },
  switchOn: { flex: 1, minHeight: ownerHit.min, borderRadius: 16, backgroundColor: ownerBright.card, alignItems: 'center', justifyContent: 'center' },
  switchOnText: { fontFamily: fontFamilies.interBold, color: ownerBright.ink },
  detailHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginBottom: 8 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, marginTop: 8 },
  step: { fontFamily: fontFamilies.interSemiBold, fontSize: 12, color: ownerBright.secondary },
  section: { fontFamily: fontFamilies.interBold, fontSize: 18, color: ownerBright.ink, paddingHorizontal: 20, marginTop: 14, marginBottom: 8 },
  resume: { minHeight: ownerHit.min, justifyContent: 'center', backgroundColor: ownerBright.champagne, borderRadius: 999, paddingHorizontal: 12 },
  resumeText: { fontFamily: fontFamilies.interBold, fontSize: 13, color: ownerBright.warning },
  detailRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: ownerBright.hairline },
  detailLabel: { flexShrink: 0, fontFamily: fontFamilies.interMedium, fontSize: 14, lineHeight: 18, color: ownerBright.secondary },
  input: { flex: 1, minWidth: 0, minHeight: ownerHit.min, textAlign: 'right', fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.ink },
  plan: { marginHorizontal: 16, marginTop: 12, backgroundColor: ownerBright.champagne, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 72 },
  planCopy: { flex: 1, minWidth: 0 },
  planMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  flex: { flex: 1 },
  kicker: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: ownerBright.secondary },
  planName: { fontFamily: fontFamilies.interBold, fontSize: 15, color: ownerBright.ink },
  planPrice: { fontFamily: fontFamilies.interBold, fontSize: 16, color: ownerBright.ink },
  change: { fontFamily: fontFamilies.interBold, color: ownerBright.gold },
  waiver: { marginHorizontal: 16, marginBottom: 8, borderRadius: 18, backgroundColor: ownerBright.card, padding: 12, minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 10 },
  waiverOn: { borderWidth: 1.5, borderColor: ownerBright.ink },
  radio: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: ownerBright.hairline, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: ownerBright.ink, borderColor: ownerBright.ink },
  radioMark: { color: ownerBright.onInk, fontFamily: fontFamilies.interBold },
  padPreview: { width: 84, height: 44, borderRadius: 12, borderWidth: 1, borderColor: ownerBright.hairline, alignItems: 'center', justifyContent: 'center' },
  pay: { paddingHorizontal: 16, gap: 10, marginTop: 16 },
  row: { flexDirection: 'row', gap: 8 },
  foot: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: ownerBright.muted, textAlign: 'center', lineHeight: 18 },
  error: { fontFamily: fontFamilies.interMedium, color: ownerBright.danger },
  good: { fontFamily: fontFamilies.interMedium, color: ownerBright.success },
  planOption: { minHeight: ownerHit.row, justifyContent: 'center' },
  pad: { height: 140, borderRadius: 16, borderWidth: 1, borderColor: ownerBright.hairline, backgroundColor: ownerBright.canvas, alignItems: 'center', justifyContent: 'center', marginVertical: 12 },
  field: { minHeight: ownerHit.row, borderRadius: 14, backgroundColor: ownerBright.canvas, paddingHorizontal: 12, marginBottom: 8, fontFamily: fontFamilies.interMedium, color: ownerBright.ink },
  spacer: { height: 8 },
});
}
