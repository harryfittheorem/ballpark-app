import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Search, X } from 'lucide-react-native';
import { useMemo, useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { OwnerMoneyStackParamList } from '@/navigation/types';
import { AGE_GROUP_OPTIONS, deriveAgeGroupFromBirthday, SPORT_OPTIONS, validateAthleteBirthday } from '@/owner/athleteProfile';
import {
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
import { BookSessionSheet } from './BookSessionSheet';
import { PrimaryButton, QuietButton } from './moneyUi';
import { PaymentConfirmationSheet } from './PaymentConfirmationSheet';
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
  const [bookSessionOpen, setBookSessionOpen] = useState(false);
  const [bookingMemberId, setBookingMemberId] = useState<string | null>(null);
  const [lastMethod, setLastMethod] = useState<PayMethod | 'later'>('card');
  const [pan, setPan] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [contactSearchOpen, setContactSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EnrollContactOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [picked, setPicked] = useState<EnrollContactOption | null>(null);
  const paths = form.signaturePaths ?? [];
  const amount = plan?.priceCents ?? quote.totalCents;
  const existingMode = form.customerMode === 'existing';

  const clearCardFields = () => {
    setPan('');
    setExp('');
    setCvc('');
  };

  const resetForNewUser = (mode: 'new' | 'existing') => {
    clearCardFields();
    setPicked(null);
    setQuery('');
    setResults([]);
    setSearching(false);
    setSearchError(null);
    setCardOpen(false);
    setPadOpen(false);
    setSplitOpen(false);
    owner.clearNotice();
    owner.resetSignup({ customerMode: mode });
  };

  useEffect(() => {
    if (form.status === 'created') {
      setPan('');
      setExp('');
      setCvc('');
    }
  }, [form.status]);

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
    clearCardFields();
    setPicked(contact);
    setContactSearchOpen(false);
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
              onPress={() => {
                resetForNewUser('existing');
                setContactSearchOpen(true);
              }}
              style={existingMode ? styles.switchOn : styles.switchOff}
            >
              <Text style={existingMode ? styles.switchOnText : styles.switchOffText}>Existing Member</Text>
            </Pressable>
            <Pressable
              testID="signup-new"
              accessibilityRole="button"
              onPress={() => {
                setContactSearchOpen(false);
                resetForNewUser('new');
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
                      resetForNewUser('existing');
                      setContactSearchOpen(true);
                    }}
                  />
                </View>
              ) : (
                <View testID="signup-contact-prompt" style={styles.contactPrompt}>
                  <Text style={styles.kicker}>Find an existing family or lead by name, email, or phone.</Text>
                  <Pressable
                    testID="signup-contact-open"
                    accessibilityRole="button"
                    onPress={() => setContactSearchOpen(true)}
                    style={styles.searchTrigger}
                  >
                    <Search size={16} color={ownerBright.secondary} />
                    <Text style={styles.searchTriggerText}>
                      {query.trim() ? `Search "${query.trim()}"` : 'Search existing contacts…'}
                    </Text>
                  </Pressable>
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
            {form.status === 'failed' || form.error || form.status === 'created' || form.status === 'link-sent' ? (
              <View style={styles.row}>
                {form.status === 'failed' ? (
                  <QuietButton
                    testID="signup-retry"
                    label="Retry"
                    disabled={submittingCard || sendingLink !== null}
                    onPress={retryLast}
                  />
                ) : null}
                <QuietButton
                  testID="signup-reset"
                  label={form.status === 'created' || form.status === 'link-sent' ? 'Enroll another member' : 'Start over'}
                  disabled={submittingCard || sendingLink !== null}
                  onPress={() => {
                    setContactSearchOpen(false);
                    resetForNewUser('new');
                  }}
                />
              </View>
            ) : null}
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

      <Sheet
        testID="signup-contact-sheet"
        visible={contactSearchOpen && existingMode && !form.crmContactId}
        title="Find existing member"
        onClose={() => setContactSearchOpen(false)}
        header={
          <View testID="signup-contact-search" style={styles.contactSearchHeader}>
            <View style={styles.searchBar}>
              <Search size={16} color={ownerBright.secondary} />
              <TextInput
                testID="signup-contact-query"
                value={query}
                onChangeText={setQuery}
                placeholder="Name, email, or phone"
                placeholderTextColor={ownerBright.muted}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                returnKeyType="search"
                style={styles.searchBarInput}
              />
              {query.length > 0 ? (
                <Pressable
                  testID="signup-contact-clear"
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  onPress={() => {
                    setQuery('');
                    setResults([]);
                    setSearchError(null);
                  }}
                  style={styles.searchClear}
                >
                  <X size={16} color={ownerBright.secondary} />
                </Pressable>
              ) : null}
            </View>
            <View style={styles.searchStatusRow}>
              {searching ? (
                <Text testID="signup-contact-searching" style={styles.kicker}>Searching contacts…</Text>
              ) : searchError ? (
                <Text testID="signup-contact-error" style={styles.error}>{searchError}</Text>
              ) : query.trim() && results.length > 0 ? (
                <Text testID="signup-contact-count" style={styles.searchCount}>
                  {results.length === 1 ? '1 match' : `${results.length} matches`} · tap to select
                </Text>
              ) : !query.trim() ? (
                <Text style={styles.kicker}>Type a parent name, athlete name, email, or phone.</Text>
              ) : null}
            </View>
          </View>
        }
      >
        {!searching && query.trim() && results.length === 0 && !searchError ? (
          <Text testID="signup-contact-empty" style={styles.emptySearch}>
            No contacts matched “{query.trim()}”.
          </Text>
        ) : null}
        {results.map((contact) => (
          <Pressable
            key={contact.contact_id}
            testID={`signup-contact-${contact.contact_id}`}
            accessibilityRole="button"
            onPress={() => chooseContact(contact, contact.athletes[0] ?? null)}
            style={({ pressed }) => [styles.contactRow, pressed && styles.contactRowPressed]}
          >
            <View style={styles.contactRowTop}>
              <Text style={styles.contactName} numberOfLines={1}>{contact.full_name}</Text>
              <View style={styles.contactBadge}>
                <Text style={styles.contactBadgeText}>{contact.status_label}</Text>
              </View>
            </View>
            <Text style={styles.kicker} numberOfLines={1}>
              {contact.email || 'No email'}{contact.phone ? ` · ${contact.phone}` : ''}
            </Text>
            {contact.athletes.length ? (
              <Text style={styles.contactAthletes} numberOfLines={1}>
                {contact.athletes.length === 1 ? 'Athlete' : 'Athletes'}: {contact.athletes.map((athlete) => athlete.full_name).join(', ')}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </Sheet>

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

      <PaymentConfirmationSheet
        confirmation={form.confirmation}
        onBook={() => owner.closePaymentConfirmation('book')}
        onEnrollAnother={() => {
          setContactSearchOpen(false);
          resetForNewUser('new');
        }}
        onClose={() => owner.closePaymentConfirmation()}
      />

      <Sheet testID="book-prompt" visible={form.bookOpen} title="Book the first session" onClose={() => owner.closeBookPrompt()}>
        {(() => {
          const todaySessions = (owner.today?.sessions ?? []).filter((session) => !session.cancelled);
          return (
            <>
              <Text style={styles.kicker}>
                {todaySessions.length > 0
                  ? 'Membership is active. Tap a session on today’s floor, or pick any session type, day, coach, and time.'
                  : 'Membership is active. No sessions are on today’s floor yet — pick a session type, day, coach, and time below.'}
              </Text>
              {todaySessions.map((session) => (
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
              <View style={styles.spacer} />
              <PrimaryButton
                testID="book-prompt-pick-session"
                label="Pick a session & time"
                onPress={() => {
                  setBookingMemberId(form.memberId);
                  owner.closeBookPrompt();
                  setBookSessionOpen(true);
                }}
              />
              <View style={styles.spacer} />
              <QuietButton
                testID="book-prompt-later"
                label="Not now"
                onPress={() => owner.closeBookPrompt()}
              />
            </>
          );
        })()}
      </Sheet>

      <BookSessionSheet
        visible={bookSessionOpen}
        member={(bookingMemberId ?? form.memberId) ? owner.member((bookingMemberId ?? form.memberId)!) : null}
        onClose={() => setBookSessionOpen(false)}
      />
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
  contactPrompt: { gap: 10, paddingVertical: 8 },
  searchTrigger: {
    minHeight: ownerHit.row,
    borderRadius: 14,
    backgroundColor: ownerBright.canvas,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchTriggerText: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: ownerBright.secondary },
  contactSearchHeader: { gap: 8 },
  searchBar: {
    minHeight: ownerHit.row,
    borderRadius: 14,
    backgroundColor: ownerBright.canvas,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBarInput: {
    flex: 1,
    minWidth: 0,
    minHeight: ownerHit.min,
    fontFamily: fontFamilies.interMedium,
    fontSize: 15,
    color: ownerBright.ink,
  },
  searchClear: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: ownerBright.quiet,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchStatusRow: { minHeight: 20, justifyContent: 'center' },
  searchCount: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: ownerBright.ink },
  emptySearch: { fontFamily: fontFamilies.interMedium, fontSize: 14, color: ownerBright.secondary, paddingVertical: 20, textAlign: 'center' },
  selectedContact: { gap: 8, paddingVertical: 8 },
  contactRow: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: ownerBright.canvas,
    marginBottom: 8,
    gap: 3,
  },
  contactRowPressed: { opacity: 0.72 },
  contactRowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  contactName: { flex: 1, fontFamily: fontFamilies.interBold, fontSize: 15, color: ownerBright.ink },
  contactBadge: { borderRadius: 999, backgroundColor: ownerBright.quiet, paddingHorizontal: 8, paddingVertical: 2 },
  contactBadgeText: { fontFamily: fontFamilies.interSemiBold, fontSize: 11, color: ownerBright.secondary },
  contactAthletes: { fontFamily: fontFamilies.interMedium, fontSize: 12, color: ownerBright.ink },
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
