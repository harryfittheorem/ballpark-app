import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { AGE_GROUP_OPTIONS } from '@/owner/athleteProfile';
import {
  PAUSE_REASONS,
  RENEWAL_PRESET_MONTHS,
  SPORT_OPTIONS,
  calculatePauseSchedule,
  calculateRenewalPreview,
  extractIsoDate,
  formatIsoDateLong,
  formatIsoDateShort,
  parseDollarInputToCents,
  parseIsoDate,
  toLocalIsoDate,
} from '@/owner/memberDetail';
import type { MemberDetailData, MembershipPlanOption } from '@/owner/types';
import { fontFamilies } from '@/theme';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';

import { Pill, Sheet } from './chrome';

export function EditMembershipSheet({
  visible,
  detail,
  plans,
  saving,
  error,
  onClose,
  onSave,
}: {
  visible: boolean;
  detail: MemberDetailData;
  plans: MembershipPlanOption[];
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (payload: {
    kid_first_name: string;
    kid_last_name: string | null;
    parent_first_name: string;
    parent_last_name: string | null;
    parent_email: string;
    parent_phone: string | null;
    plan_name?: string;
    birthday: string | null;
    sport_type: string | null;
    age_group: string | null;
  }) => void;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const [kidFirstName, setKidFirstName] = useState(detail.kidFirstName);
  const [kidLastName, setKidLastName] = useState(detail.kidLastName ?? '');
  const [parentFirstName, setParentFirstName] = useState(detail.parentFirstName);
  const [parentLastName, setParentLastName] = useState(detail.parentLastName ?? '');
  const [parentEmail, setParentEmail] = useState(detail.parentEmail);
  const [parentPhone, setParentPhone] = useState(detail.parentPhone ?? '');
  const [program, setProgram] = useState(detail.program);
  const [birthday, setBirthday] = useState(detail.birthday ?? '');
  const [sportType, setSportType] = useState(detail.sportType ?? '');
  const [ageGroup, setAgeGroup] = useState(detail.ageGroup ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setKidFirstName(detail.kidFirstName);
    setKidLastName(detail.kidLastName ?? '');
    setParentFirstName(detail.parentFirstName);
    setParentLastName(detail.parentLastName ?? '');
    setParentEmail(detail.parentEmail);
    setParentPhone(detail.parentPhone ?? '');
    setProgram(detail.program);
    setBirthday(detail.birthday ?? '');
    setSportType(detail.sportType ?? '');
    setAgeGroup(detail.ageGroup ?? '');
    setLocalError(null);
  }, [visible, detail]);

  const handleSubmit = () => {
    const kf = kidFirstName.trim();
    const pf = parentFirstName.trim();
    const email = parentEmail.trim();
    if (!kf) { setLocalError('Athlete first name is required.'); return; }
    if (!pf) { setLocalError('Parent first name is required.'); return; }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setLocalError('Enter a valid parent email address.');
      return;
    }
    const cleanBirthday = birthday.trim();
    if (cleanBirthday && !parseIsoDate(cleanBirthday)) {
      setLocalError('Birthday must be YYYY-MM-DD.');
      return;
    }
    if (detail.membershipId && !program.trim()) {
      setLocalError('Program name is required.');
      return;
    }
    setLocalError(null);
    onSave({
      kid_first_name: kf,
      kid_last_name: kidLastName.trim() || null,
      parent_first_name: pf,
      parent_last_name: parentLastName.trim() || null,
      parent_email: email,
      parent_phone: parentPhone.trim() || null,
      ...(detail.membershipId ? { plan_name: program.trim() } : {}),
      birthday: cleanBirthday || null,
      sport_type: sportType || null,
      age_group: ageGroup || null,
    });
  };

  return (
    <Sheet
      testID="edit-membership-sheet"
      visible={visible}
      title="Edit Membership & Profile"
      onClose={onClose}
      footer={(
        <View style={styles.footerRow}>
          <Pill label="Cancel" tone="quiet" onPress={onClose} disabled={saving} />
          <View style={styles.flex1}>
            <Pill
              testID="edit-membership-save"
              label={saving ? 'Saving…' : 'Save Changes'}
              tone="ink"
              onPress={handleSubmit}
              disabled={saving}
            />
          </View>
        </View>
      )}
    >
      {detail.membershipId ? (
        <View style={styles.field}>
          <Text style={styles.label}>PROGRAM / PLAN</Text>
          <TextInput
            testID="edit-program-input"
            value={program}
            onChangeText={setProgram}
            placeholder="Membership plan name"
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
          {plans.length > 0 ? (
            <View style={styles.chipWrap}>
              {plans.map((plan) => {
                const selected = program.trim().toLowerCase() === plan.name.trim().toLowerCase();
                return (
                  <Pressable
                    key={plan.id}
                    onPress={() => setProgram(plan.name)}
                    style={[styles.chip, selected && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextOn]}>{plan.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.row2}>
        <View style={styles.flex1}>
          <Text style={styles.label}>ATHLETE FIRST NAME</Text>
          <TextInput
            testID="edit-kid-first"
            value={kidFirstName}
            onChangeText={setKidFirstName}
            style={styles.input}
            placeholderTextColor={palette.muted}
          />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.label}>ATHLETE LAST NAME</Text>
          <TextInput
            testID="edit-kid-last"
            value={kidLastName}
            onChangeText={setKidLastName}
            style={styles.input}
            placeholderTextColor={palette.muted}
          />
        </View>
      </View>

      <View style={styles.row2}>
        <View style={styles.flex1}>
          <Text style={styles.label}>PARENT FIRST NAME</Text>
          <TextInput
            testID="edit-parent-first"
            value={parentFirstName}
            onChangeText={setParentFirstName}
            style={styles.input}
            placeholderTextColor={palette.muted}
          />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.label}>PARENT LAST NAME</Text>
          <TextInput
            testID="edit-parent-last"
            value={parentLastName}
            onChangeText={setParentLastName}
            style={styles.input}
            placeholderTextColor={palette.muted}
          />
        </View>
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>PARENT EMAIL</Text>
        <TextInput
          testID="edit-parent-email"
          value={parentEmail}
          onChangeText={setParentEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          style={styles.input}
          placeholderTextColor={palette.muted}
        />
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>PARENT PHONE</Text>
        <TextInput
          testID="edit-parent-phone"
          value={parentPhone}
          onChangeText={setParentPhone}
          keyboardType="phone-pad"
          placeholder="(512) 555-0100"
          placeholderTextColor={palette.muted}
          style={styles.input}
        />
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>BIRTHDAY (YYYY-MM-DD)</Text>
        <TextInput
          testID="edit-birthday"
          value={birthday}
          onChangeText={setBirthday}
          placeholder="2014-05-12"
          placeholderTextColor={palette.muted}
          style={styles.input}
        />
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>SPORT</Text>
        <View style={styles.chipWrap}>
          {SPORT_OPTIONS.map((opt) => {
            const selected = sportType === opt.value;
            return (
              <Pressable
                key={opt.value}
                onPress={() => setSportType(selected ? '' : opt.value)}
                style={[styles.chip, selected && styles.chipOn]}
              >
                <Text style={[styles.chipText, selected && styles.chipTextOn]}>{opt.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>AGE GROUP</Text>
        <View style={styles.chipWrap}>
          {AGE_GROUP_OPTIONS.map((group) => {
            const selected = ageGroup === group;
            return (
              <Pressable
                key={group}
                onPress={() => setAgeGroup(selected ? '' : group)}
                style={[styles.chip, selected && styles.chipOn]}
              >
                <Text style={[styles.chipText, selected && styles.chipTextOn]}>{group}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {(localError || error) ? (
        <Text testID="edit-membership-error" style={styles.error}>{localError || error}</Text>
      ) : null}
    </Sheet>
  );
}

export function PauseMembershipSheet({
  visible,
  saving,
  error,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (payload: {
    pauseStartDate: string;
    pauseMonths: number;
    expectedResumeDate: string;
    reason: string;
  }) => void;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const todayIso = toLocalIsoDate();
  const [startDate, setStartDate] = useState(todayIso);
  const [months, setMonths] = useState(1);
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setStartDate(toLocalIsoDate());
    setMonths(1);
    setReason('');
    setExplanation('');
    setLocalError(null);
  }, [visible]);

  const calc = calculatePauseSchedule(startDate, months);
  const isScheduled = Boolean(calc && calc.pauseStartDate > todayIso);
  const resolvedReason = reason === 'other'
    ? (explanation.trim() ? `Other: ${explanation.trim()}` : '')
    : reason;

  const handleSubmit = () => {
    if (!calc) {
      setLocalError('Enter a valid start date (YYYY-MM-DD) and 1–12 months.');
      return;
    }
    if (!resolvedReason) {
      setLocalError(reason === 'other' ? 'Please explain why the membership is being paused.' : 'Select a pause reason.');
      return;
    }
    setLocalError(null);
    onConfirm({
      pauseStartDate: calc.pauseStartDate,
      pauseMonths: calc.pauseMonths,
      expectedResumeDate: calc.expectedResumeDate,
      reason: resolvedReason,
    });
  };

  return (
    <Sheet
      testID="pause-membership-sheet"
      visible={visible}
      title="Pause Membership"
      onClose={onClose}
      footer={(
        <View style={styles.footerRow}>
          <Pill label="Cancel" tone="quiet" onPress={onClose} disabled={saving} />
          <View style={styles.flex1}>
            <Pill
              testID="pause-membership-submit"
              label={saving ? 'Saving…' : isScheduled ? 'Schedule Pause' : 'Pause Membership'}
              tone="ink"
              onPress={handleSubmit}
              disabled={saving}
            />
          </View>
        </View>
      )}
    >
      <View style={styles.field}>
        <Text style={styles.label}>PAUSE START DATE (YYYY-MM-DD)</Text>
        <TextInput
          testID="pause-start-input"
          value={startDate}
          onChangeText={setStartDate}
          placeholder={todayIso}
          placeholderTextColor={palette.muted}
          style={styles.input}
        />
        <Text style={styles.hint}>Use today for an immediate pause, or a future date to schedule.</Text>
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>DURATION (MONTHS)</Text>
        <View style={styles.chipWrap}>
          {[1, 2, 3, 6].map((m) => (
            <Pressable
              key={m}
              testID={`pause-months-${m}`}
              onPress={() => setMonths(m)}
              style={[styles.chip, months === m && styles.chipOn]}
            >
              <Text style={[styles.chipText, months === m && styles.chipTextOn]}>
                {m} {m === 1 ? 'Month' : 'Months'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {calc ? (
        <View style={styles.previewBox}>
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>Duration</Text>
            <Text style={styles.previewVal}>{calc.pauseMonths} mo ({calc.durationDays} days)</Text>
          </View>
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>Auto-resumes</Text>
            <Text style={styles.previewGold}>{formatIsoDateLong(calc.expectedResumeDate)}</Text>
          </View>
          {isScheduled ? (
            <Text style={styles.hint}>
              Scheduled: stays active until {formatIsoDateShort(calc.pauseStartDate)}, then pauses automatically.
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.field}>
        <Text style={styles.label}>REASON (REQUIRED)</Text>
        <View style={styles.chipWrap}>
          {PAUSE_REASONS.map((opt) => (
            <Pressable
              key={opt.value}
              testID={`pause-reason-${opt.value}`}
              onPress={() => { setReason(opt.value); setExplanation(''); }}
              style={[styles.chip, reason === opt.value && styles.chipOn]}
            >
              <Text style={[styles.chipText, reason === opt.value && styles.chipTextOn]}>{opt.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {reason === 'other' ? (
        <View style={styles.field}>
          <Text style={styles.label}>EXPLANATION (REQUIRED)</Text>
          <TextInput
            testID="pause-explanation-input"
            value={explanation}
            onChangeText={setExplanation}
            placeholder="Explain why the membership is being paused"
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
        </View>
      ) : null}

      {(localError || error) ? (
        <Text testID="pause-membership-error" style={styles.error}>{localError || error}</Text>
      ) : null}
    </Sheet>
  );
}

export function RenewMembershipSheet({
  visible,
  detail,
  saving,
  error,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  detail: MemberDetailData;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (payload: {
    duration_months?: number;
    new_end_date?: string;
    add_sessions?: number;
    payment_amount_cents?: number;
    payment_method?: 'cash' | 'card' | 'eft';
    note?: string;
  }) => void;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const todayIso = toLocalIsoDate();
  const [mode, setMode] = useState<'preset' | 'custom'>('preset');
  const [months, setMonths] = useState<number>(1);
  const [customDate, setCustomDate] = useState('');
  const [addSessions, setAddSessions] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'eft'>('cash');
  const [note, setNote] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setMode('preset');
    setMonths(1);
    setCustomDate('');
    setAddSessions('');
    setPaymentAmount('');
    setPaymentMethod('cash');
    setNote('');
    setLocalError(null);
  }, [visible]);

  const preview = calculateRenewalPreview({
    currentExpiresAt: detail.expiresAt,
    todayIso,
    durationMonths: mode === 'preset' ? months : undefined,
    customEndDate: mode === 'custom' ? customDate : undefined,
  });

  const handleSubmit = () => {
    if (!preview.ok) {
      setLocalError(preview.error);
      return;
    }
    let parsedSessions: number | undefined;
    if (detail.planType === 'otc' && addSessions.trim()) {
      const n = Number(addSessions.trim());
      if (!Number.isInteger(n) || n < 1 || n > 500) {
        setLocalError('Added sessions must be a whole number between 1 and 500.');
        return;
      }
      parsedSessions = n;
    }
    let parsedCents: number | undefined;
    if (paymentAmount.trim()) {
      const cents = parseDollarInputToCents(paymentAmount);
      if (cents == null) {
        setLocalError('Enter a valid dollar amount (e.g. 150.00).');
        return;
      }
      parsedCents = cents;
    }
    setLocalError(null);
    onConfirm({
      ...(mode === 'preset' ? { duration_months: months } : { new_end_date: customDate.trim() }),
      ...(parsedSessions ? { add_sessions: parsedSessions } : {}),
      ...(parsedCents ? { payment_amount_cents: parsedCents, payment_method: paymentMethod } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  return (
    <Sheet
      testID="renew-membership-sheet"
      visible={visible}
      title="Renew Membership"
      onClose={onClose}
      footer={(
        <View style={styles.footerRow}>
          <Pill label="Cancel" tone="quiet" onPress={onClose} disabled={saving} />
          <View style={styles.flex1}>
            <Pill
              testID="renew-membership-submit"
              label={saving ? 'Renewing…' : 'Confirm Renewal'}
              tone="ink"
              onPress={handleSubmit}
              disabled={saving}
            />
          </View>
        </View>
      )}
    >
      <Text style={styles.hint}>
        Extends coverage for {detail.program} directly without charging Stripe.
      </Text>

      <View style={styles.field}>
        <Text style={styles.label}>RENEWAL TERM</Text>
        <View style={styles.chipWrap}>
          {RENEWAL_PRESET_MONTHS.map((m) => {
            const selected = mode === 'preset' && months === m;
            return (
              <Pressable
                key={m}
                testID={`renew-months-${m}`}
                onPress={() => { setMode('preset'); setMonths(m); setLocalError(null); }}
                style={[styles.chip, selected && styles.chipOn]}
              >
                <Text style={[styles.chipText, selected && styles.chipTextOn]}>+{m} mo</Text>
              </Pressable>
            );
          })}
          <Pressable
            testID="renew-custom-toggle"
            onPress={() => { setMode('custom'); setLocalError(null); }}
            style={[styles.chip, mode === 'custom' && styles.chipOn]}
          >
            <Text style={[styles.chipText, mode === 'custom' && styles.chipTextOn]}>Custom Date</Text>
          </Pressable>
        </View>
      </View>

      {mode === 'custom' ? (
        <View style={styles.field}>
          <Text style={styles.label}>NEW END DATE (YYYY-MM-DD)</Text>
          <TextInput
            testID="renew-custom-date"
            value={customDate}
            onChangeText={setCustomDate}
            placeholder="2027-06-30"
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
        </View>
      ) : null}

      {preview.ok ? (
        <View style={styles.previewBox}>
          <Text style={styles.previewSuccess}>
            {preview.previousEndDate ? formatIsoDateShort(preview.previousEndDate) : 'No end date'} → {formatIsoDateShort(preview.newEndDate)}
          </Text>
          <Text style={styles.hint}>
            {preview.extendedFrom === 'current_end_date'
              ? `Extends from current end date (+${preview.addedDays} days).`
              : `Extends from today (+${preview.addedDays} days).`}
          </Text>
        </View>
      ) : null}

      {detail.planType === 'otc' ? (
        <View style={styles.field}>
          <Text style={styles.label}>ADD SESSION CREDITS (OPTIONAL)</Text>
          <TextInput
            testID="renew-add-sessions"
            value={addSessions}
            onChangeText={setAddSessions}
            keyboardType="number-pad"
            placeholder="e.g. 10"
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
        </View>
      ) : null}

      <View style={styles.field}>
        <Text style={styles.label}>RECORD INTERNAL PAYMENT $ (OPTIONAL)</Text>
        <TextInput
          testID="renew-payment-amount"
          value={paymentAmount}
          onChangeText={setPaymentAmount}
          keyboardType="decimal-pad"
          placeholder="e.g. 199.00"
          placeholderTextColor={palette.muted}
          style={styles.input}
        />
        {paymentAmount.trim() ? (
          <View style={styles.chipWrap}>
            {(['cash', 'card', 'eft'] as const).map((m) => (
              <Pressable
                key={m}
                onPress={() => setPaymentMethod(m)}
                style={[styles.chip, paymentMethod === m && styles.chipOn]}
              >
                <Text style={[styles.chipText, paymentMethod === m && styles.chipTextOn]}>{m.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>STAFF NOTE (OPTIONAL)</Text>
        <TextInput
          testID="renew-note"
          value={note}
          onChangeText={setNote}
          placeholder="Renewal details"
          placeholderTextColor={palette.muted}
          style={styles.input}
        />
      </View>

      {(localError || error) ? (
        <Text testID="renew-membership-error" style={styles.error}>{localError || error}</Text>
      ) : null}
    </Sheet>
  );
}

export function CancelMembershipSheet({
  visible,
  detail,
  saving,
  error,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  detail: MemberDetailData;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (payload: { cancel_date?: string; immediate: boolean }) => void;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const todayIso = toLocalIsoDate();
  const isOtc = detail.planType === 'otc';
  const defaultScheduled = extractIsoDate(detail.nextBillingAt) ?? '';

  const [mode, setMode] = useState<'immediate' | 'scheduled'>(isOtc ? 'immediate' : 'scheduled');
  const [cancelDate, setCancelDate] = useState(defaultScheduled);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const nextDate = extractIsoDate(detail.nextBillingAt) ?? '';
    setMode(detail.planType === 'otc' ? 'immediate' : (nextDate && nextDate > todayIso ? 'scheduled' : 'immediate'));
    setCancelDate(nextDate && nextDate > todayIso ? nextDate : '');
    setLocalError(null);
  }, [visible, detail.planType, detail.nextBillingAt, todayIso]);

  const handleSubmit = () => {
    if (isOtc || mode === 'immediate') {
      setLocalError(null);
      onConfirm({ immediate: true, cancel_date: todayIso });
      return;
    }
    const clean = cancelDate.trim();
    if (!clean || !parseIsoDate(clean)) {
      setLocalError('Enter a valid future cancellation date (YYYY-MM-DD).');
      return;
    }
    if (clean <= todayIso) {
      setLocalError('Choose a future date, or select Cancel Immediately.');
      return;
    }
    setLocalError(null);
    onConfirm({ immediate: false, cancel_date: clean });
  };

  return (
    <Sheet
      testID="cancel-membership-sheet"
      visible={visible}
      title="Cancel Membership"
      onClose={onClose}
      footer={(
        <View style={styles.footerRow}>
          <Pill label="Keep Active" tone="quiet" onPress={onClose} disabled={saving} />
          <View style={styles.flex1}>
            <Pill
              testID="cancel-membership-submit"
              label={saving ? 'Cancelling…' : (isOtc || mode === 'immediate' ? 'Cancel Immediately' : 'Schedule Cancel')}
              tone="danger"
              onPress={handleSubmit}
              disabled={saving}
            />
          </View>
        </View>
      )}
    >
      <Text style={styles.hint}>
        {isOtc
          ? 'Session packs cancel immediately and stop booking access.'
          : 'Choose whether to cancel this recurring membership right now or on a future date.'}
      </Text>

      {!isOtc ? (
        <View style={styles.field}>
          <Text style={styles.label}>CANCELLATION TIMING</Text>
          <View style={styles.chipWrap}>
            <Pressable
              testID="cancel-mode-scheduled"
              onPress={() => { setMode('scheduled'); setLocalError(null); }}
              style={[styles.chip, mode === 'scheduled' && styles.chipOn]}
            >
              <Text style={[styles.chipText, mode === 'scheduled' && styles.chipTextOn]}>Schedule Date</Text>
            </Pressable>
            <Pressable
              testID="cancel-mode-immediate"
              onPress={() => { setMode('immediate'); setLocalError(null); }}
              style={[styles.chip, mode === 'immediate' && styles.chipOn]}
            >
              <Text style={[styles.chipText, mode === 'immediate' && styles.chipTextOn]}>Cancel Immediately</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {!isOtc && mode === 'scheduled' ? (
        <View style={styles.field}>
          <Text style={styles.label}>EFFECTIVE DATE (YYYY-MM-DD)</Text>
          <TextInput
            testID="cancel-date-input"
            value={cancelDate}
            onChangeText={setCancelDate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
          {detail.nextBillingAt ? (
            <Text style={styles.hint}>Next billing date: {formatIsoDateShort(detail.nextBillingAt)}</Text>
          ) : null}
        </View>
      ) : null}

      {(localError || error) ? (
        <Text testID="cancel-membership-error" style={styles.error}>{localError || error}</Text>
      ) : null}
    </Sheet>
  );
}

export function ConfirmLifecycleSheet({
  visible,
  testID,
  title,
  description,
  confirmLabel,
  tone = 'ink',
  showPromo = false,
  saving,
  error,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  testID: string;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'ink' | 'danger' | 'gold' | 'success';
  showPromo?: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (promoCode?: string) => void;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [promoCode, setPromoCode] = useState('');

  useEffect(() => {
    if (visible) setPromoCode('');
  }, [visible]);

  return (
    <Sheet
      testID={testID}
      visible={visible}
      title={title}
      onClose={onClose}
      footer={(
        <View style={styles.footerRow}>
          <Pill label="Cancel" tone="quiet" onPress={onClose} disabled={saving} />
          <View style={styles.flex1}>
            <Pill
              testID={`${testID}-confirm`}
              label={saving ? 'Working…' : confirmLabel}
              tone={tone}
              onPress={() => onConfirm(showPromo ? promoCode.trim() : undefined)}
              disabled={saving}
            />
          </View>
        </View>
      )}
    >
      <Text style={styles.body}>{description}</Text>
      {showPromo ? (
        <View style={styles.field}>
          <Text style={styles.label}>PROMO CODE (OPTIONAL)</Text>
          <TextInput
            testID={`${testID}-promo`}
            value={promoCode}
            onChangeText={setPromoCode}
            autoCapitalize="characters"
            placeholder="e.g. WELCOME20"
            placeholderTextColor={palette.muted}
            style={styles.input}
          />
        </View>
      ) : null}
      {error ? <Text testID={`${testID}-error`} style={styles.error}>{error}</Text> : null}
    </Sheet>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    field: { marginBottom: 14 },
    row2: { flexDirection: 'row', gap: 10, marginBottom: 14 },
    flex1: { flex: 1 },
    label: {
      fontFamily: fontFamilies.interBold,
      fontSize: 11,
      letterSpacing: 0.6,
      color: palette.muted,
      marginBottom: 6,
    },
    input: {
      minHeight: ownerHit.min,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: palette.canvas,
      paddingHorizontal: 12,
      fontFamily: fontFamilies.interRegular,
      fontSize: 15,
      color: palette.ink,
    },
    hint: {
      marginTop: 6,
      fontFamily: fontFamilies.interRegular,
      fontSize: 13,
      color: palette.secondary,
      lineHeight: 18,
    },
    body: {
      fontFamily: fontFamilies.interRegular,
      fontSize: 14,
      color: palette.secondary,
      lineHeight: 20,
      marginBottom: 12,
    },
    chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
    chip: {
      minHeight: 38,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: palette.quiet,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipOn: { backgroundColor: palette.ink },
    chipText: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.ink },
    chipTextOn: { color: palette.onInk },
    previewBox: {
      backgroundColor: palette.canvas,
      borderRadius: 14,
      padding: 12,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 4,
    },
    previewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    previewLabel: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.secondary },
    previewVal: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.ink },
    previewGold: { fontFamily: fontFamilies.interBold, fontSize: 13, color: palette.gold },
    previewSuccess: { fontFamily: fontFamilies.interBold, fontSize: 14, color: palette.success },
    error: {
      marginTop: 4,
      marginBottom: 8,
      fontFamily: fontFamilies.interMedium,
      fontSize: 13,
      color: palette.danger,
    },
    footerRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  });
}
