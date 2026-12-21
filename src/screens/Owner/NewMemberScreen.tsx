import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMemo, useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerMoneyStackParamList } from '@/navigation/types';
import { AGE_GROUP_OPTIONS, deriveAgeGroupFromBirthday, SPORT_OPTIONS, validateAthleteBirthday } from '@/owner/athleteProfile';
import {
  clearSelectedContact,
  contactsSearchPath,
  prefillSignupFromContact,
  readEnrollContacts,
  searchPreviewContacts,
  type EnrollContactAthlete,
  type EnrollContactOption,
} from '@/owner/enrollContacts';
import { moneyExact, quoteCheckout, validateSignup } from '@/owner/money';
import { portalSend } from '@/owner/moneyLive';
import { readOwnerShot } from '@/owner/qa';
import { rasterizeSignaturePaths } from '@/owner/signaturePng';
import {
  SIGNUP_CASH_LABEL,
  SIGNUP_LATER_LABEL,
  SIGNUP_PRIMARY_PAY_LABEL,
  SIGNUP_SPLIT_LABEL,
  SIGNUP_TEXT_LINK_LABEL,
} from '@/owner/signupPayOptions';
import { useOwner } from '@/owner/workspace';
import type { PayMethod } from '@/owner/types';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { BackHeader, Card, OwnerPage, Sheet, useOwnerFrame, useScrollClearance } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';
import { CardFields } from './CardFields';
import { SignaturePad, SignaturePreview } from './SignaturePad';
import { SignupPaymentSheet } from './SignupPaymentSheet';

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
  const [drawing, setDrawing] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [submittingCard, setSubmittingCard] = useState(false);
  const [sendingLink, setSendingLink] = useState<'card-link' | 'text-link' | null>(null);
  const [lastMethod, setLastMethod] = useState<PayMethod | 'later'>('card');
  const [pan, setPan] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EnrollContactOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [picked, setPicked] = useState<EnrollContactOption | null>(null);
  const paths = form.signaturePaths ?? [];
  const amount = plan?.priceCents ?? quote.totalCents;
  const existingMode = form.customerMode === 'existing';

  useEffect(() => {
    if (owner.preview && owner.hydration !== 'fresh') return;
    if (shot !== 'new-member' && shot !== 'waiver') return;
    const draft = owner.state.money.drafts[0];
    if (!draft || owner.state.money.signup.name) return;
    owner.resumeDraft(draft.id);
  }, [owner, shot]);

  useEffect(() => {
    if (!existingMode || form.crmContactId) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }
    let cancelled = false;
    setSearching(true);
    setSearchError(null);
    const timer = setTimeout(() => {
      void (async () => {
        if (owner.preview) {
          if (!cancelled) {
            setResults(searchPreviewContacts(trimmed, owner.state.members, owner.state.threads));
            setSearching(false);
          }
          return;
        }
        const result = await portalSend('GET', contactsSearchPath(trimmed, owner.state.locationId));
        if (cancelled) return;
        if (!result.ok) {
          setResults([]);
          setSearchError(result.status === 0 ? 'Could not search contacts. Check the connection.' : result.message);
        } else {
          setResults(readEnrollContacts(result.json));
        }
        setSearching(false);
      })();
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [existingMode, form.crmContactId, owner.preview, owner.state.locationId, owner.state.members, owner.state.threads, query]);

  const submit = async (method: PayMethod | 'later', card?: { pan: string; exp: string; cvc: string }): Promise<boolean> => {
    setLastMethod(method);
    if (method === 'card' && !desk.checkout.splitOn && !card) {
      const valid = validateSignup(form);
      if (!valid.ok) {
        owner.patchSignup({ status: 'failed', error: valid.error });
        return false;
      }
      if (form.waiver === 'text') {
        owner.patchSignup({
          status: 'failed',
          error: 'Have them sign on this phone to take a card here, or tap Text payment + waiver link.',
        });
        return false;
      }
      owner.patchSignup({ error: null });
      setCardOpen(true);
      return true;
    }
    if (method === 'later') {
      return owner.submitSignup({ method: 'later' });
    }
    return owner.submitSignup({ method, ...card });
  };

  const sendLink = async (kind: 'card-link' | 'text-link'): Promise<boolean> => {
    if (submittingCard || sendingLink) return false;
    setSendingLink(kind);
    setLastMethod('link');
    owner.patchSignup({ error: null, ...(kind === 'text-link' ? { waiver: 'text', signed: false } : {}) });
    try {
      const ok = await submit('link');
      if (ok && kind === 'card-link') {
        setCardOpen(false);
      }
      return ok;
    } finally {
      setSendingLink(null);
    }
  };

  const retryLast = () => {
    if (submittingCard || sendingLink) return;
    if (lastMethod === 'link') {
      void sendLink(form.waiver === 'text' ? 'text-link' : 'card-link');
      return;
    }
    void submit(lastMethod);
  };

  const chooseContact = (contact: EnrollContactOption, athlete: EnrollContactAthlete | null) => {
    setPicked(contact);
    owner.patchSignup(prefillSignupFromContact(contact, athlete ?? contact.athletes[0] ?? null));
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
            <Pressable
              testID="signup-existing"
              accessibilityRole="button"
              onPress={() => owner.patchSignup({ customerMode: 'existing' })}
              style={existingMode ? styles.switchOn : styles.switchOff}
            >
              <Text style={existingMode ? styles.switchOnText : styles.switchOffText}>Existing Member</Text>
            </Pressable>
            <Pressable
              testID="signup-new"
              accessibilityRole="button"
              onPress={() => {
                setPicked(null);
                setQuery('');
                setResults([]);
                owner.patchSignup({
                  customerMode: 'new',
                  crmContactId: null,
                  existingFamilyId: null,
                  existingKidId: null,
                  selectedContactName: '',
                  enrollmentRequestId: null,
                  enrollmentMembershipId: null,
                  enrollmentFamilyId: null,
                  enrollmentKidId: null,
                });
              }}
              style={!existingMode ? styles.switchOn : styles.switchOff}
            >
              <Text style={!existingMode ? styles.switchOnText : styles.switchOffText}>+ New Member</Text>
            </Pressable>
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

          {existingMode ? (
            <Card>
              {form.crmContactId ? (
                <View testID="signup-selected-contact" style={styles.selectedContact}>
                  <Text style={styles.planName}>{form.selectedContactName || `${form.firstName} ${form.lastName}`.trim()}</Text>
                  <Text style={styles.kicker}>{form.email || 'No email'}{form.phone ? ` · ${form.phone}` : ''}</Text>
                  {(picked?.athletes ?? []).length > 0 ? (
                    <View style={styles.chips}>
                      {(picked?.athletes ?? []).map((athlete) => (
                        <Pressable
                          key={athlete.id}
                          testID={`signup-athlete-option-${athlete.id}`}
                          onPress={() => picked && chooseContact(picked, athlete)}
                          style={[styles.chip, form.existingKidId === athlete.id && styles.chipOn]}
                        >
                          <Text style={[styles.chipText, form.existingKidId === athlete.id && styles.chipTextOn]}>
                            {athlete.full_name}{athlete.age_group ? ` · ${athlete.age_group}` : ''}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : (
                    <Text style={styles.kicker}>No linked athlete yet. Enter the athlete details below.</Text>
                  )}
                  <QuietButton
                    testID="signup-change-contact"
                    label="Change contact"
                    onPress={() => {
                      setPicked(null);
                      setQuery('');
                      owner.patchSignup(clearSelectedContact());
                    }}
                  />
                </View>
              ) : (
                <View testID="signup-contact-search">
                  <Text style={styles.kicker}>Search by name, email, or phone</Text>
                  <TextInput
                    testID="signup-contact-query"
                    value={query}
                    onChangeText={setQuery}
                    placeholder="Search contacts"
                    placeholderTextColor={ownerBright.muted}
                    autoCapitalize="none"
                    style={styles.searchInput}
                  />
                  {searching ? <Text testID="signup-contact-searching" style={styles.kicker}>Searching contacts…</Text> : null}
                  {searchError ? <Text testID="signup-contact-error" style={styles.error}>{searchError}</Text> : null}
                  {!searching && query.trim() && results.length === 0 && !searchError ? (
                    <Text testID="signup-contact-empty" style={styles.kicker}>No contacts matched “{query.trim()}”.</Text>
                  ) : null}
                  {results.map((contact) => (
                    <Pressable
                      key={contact.contact_id}
                      testID={`signup-contact-${contact.contact_id}`}
                      onPress={() => chooseContact(contact, contact.athletes[0] ?? null)}
                      style={styles.contactRow}
                    >
                      <Text style={styles.planName}>{contact.full_name}</Text>
                      <Text style={styles.kicker}>{contact.status_label} · {contact.email || 'No email'}{contact.phone ? ` · ${contact.phone}` : ''}</Text>
                      {contact.athletes.length ? (
                        <Text style={styles.kicker}>Athlete: {contact.athletes.map((athlete) => athlete.full_name).join(', ')}</Text>
                      ) : null}
                    </Pressable>
                  ))}
                </View>
              )}
            </Card>
          ) : null}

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
          </Card>

          <Text style={styles.section}>Athlete</Text>
          <Card>
            <Row label="First name">
              <TextInput testID="signup-athlete-first" value={form.athleteFirstName} onChangeText={(athleteFirstName) => owner.patchSignup({ athleteFirstName, athlete: `${athleteFirstName} ${form.athleteLastName}`.trim() })} placeholder="Athlete first name" placeholderTextColor={ownerBright.muted} autoCapitalize="words" style={styles.input} />
            </Row>
            <Row label="Last name">
              <TextInput testID="signup-athlete-last" value={form.athleteLastName} onChangeText={(athleteLastName) => owner.patchSignup({ athleteLastName, athlete: `${form.athleteFirstName} ${athleteLastName}`.trim() })} placeholder="Athlete last name" placeholderTextColor={ownerBright.muted} autoCapitalize="words" style={styles.input} />
            </Row>
            <Row label="Birthday">
              <TextInput
                testID="signup-birthday"
                value={form.birthday}
                onChangeText={(birthday) => {
                  const checked = validateAthleteBirthday(birthday);
                  const derived = checked.ok && checked.value ? deriveAgeGroupFromBirthday(checked.value) : null;
                  owner.patchSignup({ birthday, ...(derived ? { ageGroup: derived } : {}) });
                }}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={ownerBright.muted}
                autoCapitalize="none"
                style={styles.input}
              />
            </Row>
            <Text style={styles.kicker}>Sport</Text>
            <View style={styles.chips}>
              {SPORT_OPTIONS.map((option) => (
                <Pressable
                  key={option.value}
                  testID={`signup-sport-${option.value}`}
                  onPress={() => owner.patchSignup({ sportType: option.value })}
                  style={[styles.chip, form.sportType === option.value && styles.chipOn]}
                >
                  <Text style={[styles.chipText, form.sportType === option.value && styles.chipTextOn]}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.kicker}>Age group</Text>
            <View testID="signup-age-group" style={styles.chips}>
              {AGE_GROUP_OPTIONS.map((group) => (
                <Pressable
                  key={group}
                  testID={`signup-age-${group}`}
                  onPress={() => owner.patchSignup({ ageGroup: group })}
                  style={[styles.chip, form.ageGroup === group && styles.chipOn]}
                >
                  <Text style={[styles.chipText, form.ageGroup === group && styles.chipTextOn]}>{group}</Text>
                </Pressable>
              ))}
            </View>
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

          <View testID="signup-pay-options" style={styles.pay}>
            <PrimaryButton
              testID="signup-pay"
              label={desk.checkout.splitOn ? `Charge split · ${moneyExact(amount)}` : `${SIGNUP_PRIMARY_PAY_LABEL} · ${moneyExact(amount)}`}
              onPress={() => submit(desk.checkout.splitOn ? 'cash' : 'card')}
            />
            <QuietButton
              testID="signup-text-link"
              label={sendingLink === 'text-link' ? 'Sending payment + waiver link…' : SIGNUP_TEXT_LINK_LABEL}
              disabled={submittingCard || sendingLink !== null}
              onPress={() => {
                void sendLink('text-link');
              }}
            />
            {form.error ? <Text testID="signup-error" style={styles.error}>{form.error}</Text> : null}
            {form.status === 'link-sent' ? <Text testID="signup-link-sent" style={styles.good}>{owner.notice || 'Checkout link sent. They sign on their phone. The waiver is not signed yet.'}</Text> : null}
            {form.status === 'created' ? <Text testID="signup-created" style={styles.good}>Profile created.</Text> : null}
            {desk.checkout.receipt && form.status === 'created' ? <Text testID="signup-receipt" style={styles.good}>{desk.checkout.receipt}</Text> : null}
            {form.status === 'failed' ? <QuietButton testID="signup-retry" label="Retry" disabled={submittingCard || sendingLink !== null} onPress={retryLast} /> : null}
            <View style={styles.row}>
              <QuietButton testID="signup-split" label={SIGNUP_SPLIT_LABEL} onPress={() => setSplitOpen(true)} />
              <QuietButton testID="signup-later" label={SIGNUP_LATER_LABEL} onPress={() => submit('later')} />
            </View>
            <View style={styles.row}>
              <QuietButton testID="signup-cash" label={SIGNUP_CASH_LABEL} onPress={() => submit('cash')} />
            </View>
            <Text testID="tap-to-pay-soon" style={styles.foot}>Tap to Pay is coming soon.</Text>
            <Text testID="signup-foot" style={styles.foot}>{form.waiver === 'text' ? 'Texts a checkout link. The waiver stays unsigned until they sign it.' : 'Creates the profile, activates the membership, and prompts to book the first session.'}</Text>
          </View>
          <View testID="signup-scroll-clearance" style={{ height: clearance }} />
        </View>
      </ScrollView>

      {owner.signupPayment ? (
        <SignupPaymentSheet
          intent={owner.signupPayment}
          onSuccess={() => owner.finishSignupPayment()}
          onCancel={() => owner.cancelSignupPayment()}
          onFailure={(message) => owner.failSignupPayment(message)}
        />
      ) : null}

      <Sheet testID="plan-sheet" visible={plansOpen} title="Membership" onClose={() => setPlansOpen(false)}>
        {desk.catalog.filter((item) => item.category === 'membership').map((item) => (
          <Pressable key={item.id} testID={`plan-option-${item.id}`} style={styles.planOption} onPress={() => { owner.patchSignup({ planId: item.id }); setPlansOpen(false); }}>
            <Text style={styles.planName}>{item.name}</Text>
            <Text style={styles.kicker}>{moneyExact(item.priceCents)} · {item.detail}</Text>
          </Pressable>
        ))}
      </Sheet>

      <Sheet testID="waiver-pad" visible={padOpen} title="Sign on this phone" onClose={() => setPadOpen(false)} scrollEnabled={!drawing}>
        <Text style={styles.kicker}>Draw in the box, then hand the phone back.</Text>
        <SignaturePad
          paths={paths}
          onDrawingChange={setDrawing}
          onChange={(signaturePaths) => owner.patchSignup({ waiver: 'phone', signaturePaths, signed: false, signatureImageData: null })}
        />
        <QuietButton
          testID="waiver-clear"
          label="Clear"
          onPress={() => owner.patchSignup({ waiver: 'phone', signaturePaths: [], signed: false, signatureImageData: null })}
        />
        <View style={styles.spacer} />
        <PrimaryButton
          testID="waiver-done"
          label={form.signed ? 'Signed' : 'Use this signature'}
          disabled={!paths.length}
          onPress={() => {
            if (!paths.length) return;
            const signatureImageData = rasterizeSignaturePaths(paths);
            owner.patchSignup({ waiver: 'phone', signed: true, signaturePaths: paths, signatureImageData });
            setPadOpen(false);
          }}
        />
      </Sheet>

      <Sheet
        testID="signup-card-sheet"
        visible={cardOpen}
        title="Enter card or send a link"
        onClose={() => {
          if (!submittingCard && sendingLink === null) setCardOpen(false);
        }}
      >
        <Text style={styles.kicker}>Stripe test cards only. 4242 4242 4242 4242 succeeds. A real card number is refused, and nothing is charged.</Text>
        <CardFields
          pan={pan}
          exp={exp}
          cvc={cvc}
          onPan={setPan}
          onExp={setExp}
          onCvc={setCvc}
          panTestID="signup-card-pan"
          expTestID="signup-card-exp"
          cvcTestID="signup-card-cvc"
        />
        {form.error ? <Text testID="signup-card-error" style={styles.error}>{form.error}</Text> : null}
        <View style={styles.spacer} />
        <PrimaryButton
          testID="signup-card-submit"
          label={submittingCard ? 'Charging test card…' : `Charge test card · ${moneyExact(amount)}`}
          disabled={submittingCard || sendingLink !== null}
          onPress={() => {
            if (submittingCard || sendingLink !== null) return;
            void (async () => {
              setSubmittingCard(true);
              owner.patchSignup({ error: null });
              try {
                const ok = await submit('card', { pan, exp, cvc });
                if (ok) {
                  setCardOpen(false);
                  setPan('');
                  setExp('');
                  setCvc('');
                }
              } finally {
                setSubmittingCard(false);
              }
            })();
          }}
        />
        <View style={styles.spacer} />
        <QuietButton
          testID="signup-card-link"
          label={sendingLink === 'card-link' ? 'Sending card link…' : 'Text card link'}
          disabled={submittingCard || sendingLink !== null}
          onPress={() => {
            void sendLink('card-link');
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
  searchInput: { minHeight: ownerHit.row, borderRadius: 14, backgroundColor: ownerBright.canvas, paddingHorizontal: 12, marginTop: 8, marginBottom: 8, fontFamily: fontFamilies.interMedium, color: ownerBright.ink },
  selectedContact: { gap: 8, paddingVertical: 8 },
  contactRow: { paddingVertical: 10, borderTopWidth: 1, borderTopColor: ownerBright.hairline },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 },
  chip: { minHeight: 36, borderRadius: 999, paddingHorizontal: 12, justifyContent: 'center', backgroundColor: ownerBright.canvas, borderWidth: 1, borderColor: ownerBright.hairline },
  chipOn: { backgroundColor: ownerBright.ink, borderColor: ownerBright.ink },
  chipText: { fontFamily: fontFamilies.interSemiBold, color: ownerBright.ink, fontSize: 13 },
  chipTextOn: { color: ownerBright.onInk },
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
  spacer: { height: 8 },
});
}
