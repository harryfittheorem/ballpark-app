import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { formatIsoDateShort, parseDollarInputToCents, parseIsoDate, toLocalIsoDate } from '@/owner/memberDetail';
import { portalBaseUrl } from '@/owner/moneyLive';
import type { MemberDetailData, MemberRecord } from '@/owner/types';
import { downloadWaiverPdf } from '@/owner/waiverDownload';
import { fontFamilies } from '@/theme';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { uuidv4 } from '@/utils/uuid';

import { Pill, Sheet } from './chrome';

/** Sends one change to the portal, then reloads the member. Resolves false when refused. */
export type RunMemberAction = (
  method: 'POST' | 'PATCH',
  path: string,
  body: Record<string, unknown>,
  success: string | ((json: Record<string, unknown>) => string),
) => Promise<boolean>;

type Form =
  | null
  | { kind: 'price' }
  | { kind: 'billing' }
  | { kind: 'charge-date'; chargeId: string }
  | { kind: 'charge-cancel'; chargeId: string; amount: string };

interface Props {
  kidId: string;
  familyId: string;
  athleteName: string;
  record: MemberRecord;
  detail: MemberDetailData | null;
  busy: boolean;
  error: string | null;
  run: RunMemberAction;
  clearError: () => void;
}

function usePanelStyles() {
  const palette = useOwnerPalette();
  return { palette, styles: useMemo(() => makeStyles(palette), [palette]) };
}

function Section({ title, testID, children }: { title: string; testID: string; children: React.ReactNode }) {
  const { styles } = usePanelStyles();
  return (
    <View testID={testID} style={styles.section}>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const { styles } = usePanelStyles();
  return (
    <View style={styles.row}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function Toggle({ testID, label, on, disabled, onPress }: { testID: string; label: string; on: boolean; disabled: boolean; onPress: () => void }) {
  const { styles } = usePanelStyles();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.toggle}
    >
      <Text style={styles.value}>{on ? '☑' : '☐'}  {label}</Text>
    </Pressable>
  );
}

function ordinal(day: number): string {
  const tail = day % 100;
  const suffix = ['th', 'st', 'nd', 'rd'][(tail - 20) % 10] ?? ['th', 'st', 'nd', 'rd'][tail] ?? 'th';
  return `${day}${suffix}`;
}

/** Billing, pause, risk and scheduled-payment panels for the selected package. */
export function MembershipPanels({ detail, record, busy, error, run, clearError }: Props) {
  const { palette, styles } = usePanelStyles();
  const [form, setForm] = useState<Form>(null);
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  const [day, setDay] = useState('');
  const [changeType, setChangeType] = useState<'permanent' | 'one_time'>('permanent');
  const [date, setDate] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const open = (next: Form) => {
    clearError();
    setLocalError(null);
    setForm(next);
  };
  const close = () => { if (!busy) setForm(null); };

  if (!detail?.membershipId) return null;
  const id = detail.membershipId;
  const isEft = detail.planType === 'eft';
  const canChangePrice = isEft && detail.subscriptionStatus !== 'cancelled';
  const canChangeDay = isEft && Boolean(detail.stripeSubscriptionId) && detail.subscriptionStatus !== 'paused';
  const charges = detail.scheduledCharges ?? [];
  const showExit = Boolean(detail.cancelRequestedAt) || detail.subscriptionStatus === 'cancelled';
  const card = detail.cardBrand && detail.cardLast4 ? `${detail.cardBrand.toUpperCase()} ···· ${detail.cardLast4}` : '—';

  const submit = async () => {
    if (!form) return;
    let ok = false;
    if (form.kind === 'price') {
      const cents = parseDollarInputToCents(price);
      if (cents == null) { setLocalError('Enter a valid monthly price.'); return; }
      if (cents === Math.round(detail.mrr * 100)) { setLocalError('That is already the current price.'); return; }
      ok = await run('POST', `/api/owner/memberships/${id}/price`, { amount_cents: cents, note: note.trim() || undefined },
        (json) => (json.stripe_updated ? 'Recurring price updated for the next billing cycle.' : 'Stored recurring price updated.'));
    } else if (form.kind === 'billing') {
      const value = Number(day);
      if (!Number.isInteger(value) || value < 1 || value > 28) { setLocalError('Choose a billing day from 1 to 28.'); return; }
      ok = await run('POST', `/api/owner/memberships/${id}/billing-date`, { new_anchor_day: value, change_type: changeType },
        'Billing date updated. A confirmation email goes to the parent.');
    } else if (form.kind === 'charge-date') {
      if (!parseIsoDate(date) || date <= toLocalIsoDate()) { setLocalError('Enter a future date (YYYY-MM-DD).'); return; }
      ok = await run('PATCH', `/api/owner/scheduled-charges/${form.chargeId}`, { action: 'reschedule', charge_date: date },
        'Charge rescheduled. A confirmation email goes to the parent.');
    } else if (form.kind === 'charge-cancel') {
      ok = await run('PATCH', `/api/owner/scheduled-charges/${form.chargeId}`, { action: 'cancel' },
        'Scheduled charge cancelled. A confirmation email goes to the parent.');
    }
    if (ok) setForm(null);
  };

  return (
    <View>
      {detail.pauseSummary ? (
        <Section testID="panel-pause" title={detail.pauseSummary.scheduled ? 'Pause scheduled' : 'Paused'}>
          <Row label="Reason" value={detail.pauseSummary.reason} />
          <Row label="Starts" value={detail.pauseSummary.start} />
          <Row label="Resumes" value={detail.pauseSummary.end} />
          {detail.pauseSummary.by ? <Row label="Recorded by" value={detail.pauseSummary.by} /> : null}
        </Section>
      ) : null}

      {detail.riskDetails ? (
        <Section testID="panel-risk" title={`Risk: ${detail.riskDetails.level}`}>
          {detail.riskDetails.reasons.map((reason) => <Text key={reason} style={styles.value}>• {reason}</Text>)}
          {detail.riskDetails.recommendation ? <Text style={styles.muted}>{detail.riskDetails.recommendation}</Text> : null}
        </Section>
      ) : null}

      <Section testID="panel-billing" title="Billing">
        <Row label={isEft ? 'Monthly amount' : 'Plan type'} value={isEft ? `$${detail.mrr.toFixed(2)}/mo` : 'Session pack'} />
        <Row label={detail.isFutureFirstCharge ? 'First charge' : 'Next charge'} value={detail.nextCharge || '—'} />
        <Row label="Membership ends" value={detail.expiresAt ? formatIsoDateShort(detail.expiresAt) : 'No end date'} />
        <Row label="Method" value={card} />
        <Row label="Auto-pay" value={isEft ? 'ON' : '—'} />
        {canChangeDay ? <Row label="Billing day" value={detail.billingAnchorDay ? `${ordinal(detail.billingAnchorDay)} of each month` : '—'} /> : null}
        {detail.weeklyTotal != null && detail.weeklySessionsUsed != null && isEft ? (
          <Row label="Weekly credits" value={`${Math.max(0, detail.weeklyTotal - detail.weeklySessionsUsed)} of ${detail.weeklyTotal} left this week`} />
        ) : null}
        <View style={styles.actions}>
          {canChangePrice ? (
            <Pill testID="profile-change-price" label="Change Price" tone="quiet" onPress={() => {
              setPrice(detail.mrr > 0 ? detail.mrr.toFixed(2) : '');
              setNote('');
              open({ kind: 'price' });
            }} />
          ) : null}
          {canChangeDay ? (
            <Pill testID="profile-billing-date" label="Change Billing Date" tone="quiet" onPress={() => {
              setDay(String(detail.billingAnchorDay ?? 1));
              setChangeType('permanent');
              open({ kind: 'billing' });
            }} />
          ) : null}
        </View>
      </Section>

      {charges.length > 0 ? (
        <Section testID="panel-charges" title="Scheduled Payments">
          {charges.map((charge) => (
            <View key={charge.id} testID={`charge-${charge.id}`} style={styles.item}>
              <Row label={`$${(charge.amount_cents / 100).toFixed(2)} · ${formatIsoDateShort(charge.charge_date)}`} value={charge.status} />
              {charge.failure_reason ? <Text style={styles.error}>{charge.failure_reason}</Text> : null}
              {charge.status === 'pending' ? (
                <View style={styles.actions}>
                  <Pill testID={`charge-reschedule-${charge.id}`} label="Reschedule" tone="quiet" onPress={() => {
                    setDate(charge.charge_date);
                    open({ kind: 'charge-date', chargeId: charge.id });
                  }} />
                  <Pill testID={`charge-cancel-${charge.id}`} label="Cancel Charge" tone="danger"
                    onPress={() => open({ kind: 'charge-cancel', chargeId: charge.id, amount: `$${(charge.amount_cents / 100).toFixed(2)}` })} />
                </View>
              ) : null}
            </View>
          ))}
        </Section>
      ) : null}

      {showExit ? (
        <Section testID="panel-exit" title="Exit Interview & Waiver">
          <Text style={styles.muted}>Members must give 30-day notice. After an in-person exit interview, staff may authorize a fee waiver.</Text>
          {([
            ['exit_interview_requested', 'Exit interview requested', detail.exitInterviewRequested],
            ['waiver_authorized', 'Waiver authorized by staff', detail.waiverAuthorized],
          ] as const).map(([field, label, on]) => (
            <Toggle key={field} testID={`exit-${field}`} label={label} on={Boolean(on)} disabled={busy}
              onPress={() => { void run('POST', '/api/owner/members/exit-interview', { membershipId: id, field, value: !on }, `${label} updated.`); }} />
          ))}
        </Section>
      ) : null}

      <Sheet
        testID="billing-change-sheet"
        visible={form !== null}
        title={form?.kind === 'price' ? 'Change Recurring Price'
          : form?.kind === 'billing' ? 'Change Billing Date'
            : form?.kind === 'charge-date' ? 'Reschedule Charge' : 'Cancel Scheduled Charge?'}
        onClose={close}
        footer={(
          <View style={styles.actions}>
            <Pill label="Keep as is" tone="quiet" onPress={close} disabled={busy} />
            <Pill testID="billing-change-confirm" label={busy ? 'Saving…' : 'Confirm'}
              tone={form?.kind === 'charge-cancel' ? 'danger' : 'ink'} onPress={() => { void submit(); }} disabled={busy} />
          </View>
        )}
      >
        {form?.kind === 'price' ? (
          <>
            <Text style={styles.muted}>Applies from the next billing cycle for {record.athlete.firstName}.</Text>
            <TextInput testID="price-input" value={price} onChangeText={setPrice} keyboardType="decimal-pad" placeholder="Monthly price" placeholderTextColor={palette.muted} style={styles.input} />
            <TextInput testID="price-note" value={note} onChangeText={setNote} placeholder="Note (optional)" placeholderTextColor={palette.muted} style={styles.input} />
          </>
        ) : null}
        {form?.kind === 'billing' ? (
          <>
            <Text style={styles.muted}>New billing day (1–28). A confirmation email goes to the parent.</Text>
            <TextInput testID="billing-day-input" value={day} onChangeText={setDay} keyboardType="number-pad" style={styles.input} />
            <Toggle testID="billing-permanent" label="All future payments" on={changeType === 'permanent'} disabled={busy} onPress={() => setChangeType('permanent')} />
            <Toggle testID="billing-one-time" label="Next payment only" on={changeType === 'one_time'} disabled={busy} onPress={() => setChangeType('one_time')} />
          </>
        ) : null}
        {form?.kind === 'charge-date' ? (
          <>
            <Text style={styles.muted}>New charge date, 1–90 days from today (YYYY-MM-DD).</Text>
            <TextInput testID="charge-date-input" value={date} onChangeText={setDate} style={styles.input} />
          </>
        ) : null}
        {form?.kind === 'charge-cancel' ? (
          <Text style={styles.muted}>The pending {form.amount} charge will not be collected. A confirmation email goes to the parent.</Text>
        ) : null}
        {localError || error ? <Text testID="billing-change-error" style={styles.error}>{localError || error}</Text> : null}
      </Sheet>
    </View>
  );
}

/** Contact, athlete, agreement, history and follow-up panels shown for every player. */
export function PlayerPanels({
  kidId, familyId, athleteName, record, detail, busy, error, run, clearError,
  onOpenSibling, onPaymentsPage, onSessionsPage,
}: Props & {
  onOpenSibling: (kidId: string) => void;
  onPaymentsPage: (page: number) => void;
  onSessionsPage: (page: number) => void;
}) {
  const { palette, styles } = usePanelStyles();
  const parentName = [record.parent.firstName, record.parent.lastName].filter(Boolean).join(' ') || 'Family Contact';
  const [emailOpen, setEmailOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sendKey, setSendKey] = useState('');
  const [channel, setChannel] = useState<'email' | 'sms'>('email');
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // The tapped competition level shows at once, while the portal is still saving it.
  const [savingLevel, setSavingLevel] = useState<{ level: string | null } | null>(null);
  const competitionLevel = savingLevel ? savingLevel.level : record.athlete.competitionLevel;

  const saveLevel = async (level: string | null) => {
    setSavingLevel({ level });
    try {
      await run('POST', '/api/owner/members/competition-level', { kidId, level }, 'Competition level updated.');
    } finally {
      setSavingLevel(null);
    }
  };

  // A retry of the same text reuses the key, so the portal cannot send it twice.
  useEffect(() => { setSendKey(uuidv4()); }, [subject, message]);

  const messages = (detail?.messageHistory ?? []).filter((item) => item.channel === channel);
  const sessionPages = Math.max(1, Math.ceil(record.sessions.total / record.sessions.pageSize));
  const paymentPages = Math.max(1, Math.ceil(record.payments.total / record.payments.pageSize));

  const send = async () => {
    const ok = await run('POST', '/api/owner/members/message', {
      parentEmail: record.parent.email,
      parentName,
      kidName: athleteName,
      ...(detail?.membershipId ? { membershipId: detail.membershipId } : {}),
      familyId,
      kidId,
      subject,
      message,
      idempotencyKey: sendKey,
    }, `Message sent to ${record.parent.email}.`);
    if (ok) setEmailOpen(false);
  };

  return (
    <View>
      {paymentPages > 1 ? (
        <Pager testID="payments-pager" page={record.payments.page} pages={paymentPages} onPage={onPaymentsPage} />
      ) : null}

      <Section testID="panel-contact" title="Contact">
        <Row label="Parent" value={parentName} />
        <Row label="Email" value={record.parent.email || 'Not on file'} />
        <Row label="Phone" value={record.parent.phone ?? 'Not on file'} />
        {record.parent.email ? (
          <View style={styles.actions}>
            <Pill testID="profile-email" label="Email Parent" tone="quiet" onPress={() => {
              clearError();
              setSubject(`A message from Infinite Hitting about ${athleteName}`);
              setMessage('');
              setEmailOpen(true);
            }} />
          </View>
        ) : null}
        {record.siblings.map((sibling) => (
          <Pressable key={sibling.kidId} testID={`sibling-${sibling.kidId}`} style={styles.toggle} onPress={() => onOpenSibling(sibling.kidId)}>
            <Text style={styles.link}>Sibling: {sibling.name}{sibling.ageGroup ? ` · ${sibling.ageGroup}` : ''}</Text>
          </Pressable>
        ))}
      </Section>

      <Section testID="panel-athlete" title="Athlete Profile">
        <Row label="Age group" value={record.athlete.ageGroup ?? '—'} />
        <Row label="Birthday" value={record.athlete.birthday ? formatIsoDateShort(record.athlete.birthday) : '—'} />
        <Row label="Sport" value={record.athlete.sportType ?? '—'} />
        <View style={styles.savingRow}>
          <Text style={styles.muted}>Competition level</Text>
          {savingLevel ? (
            <View testID="competition-saving" style={styles.savingRow}>
              <ActivityIndicator size="small" color={palette.gold} />
              <Text style={styles.muted}>Saving…</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.actions}>
          {(['Rec', 'Travel', 'Both'] as const).map((level) => {
            const on = competitionLevel === level;
            return (
              <Pill key={level} testID={`competition-${level}`} label={level} tone={on ? 'ink' : 'quiet'} disabled={busy && !savingLevel}
                onPress={() => { if (!busy && !savingLevel) void saveLevel(on ? null : level); }} />
            );
          })}
        </View>
      </Section>

      <Section testID="panel-agreement" title="Membership Agreement">
        <Row
          label="Status"
          value={record.waiverStatus === 'signed' ? 'Signed' : record.waiverStatus === 'outdated' ? 'Outdated — needs re-signing' : record.waiverStatus === 'unsigned' ? 'Not signed' : 'No active agreement'}
        />
        {record.waiverSignedAt ? <Row label="Signed on" value={formatIsoDateShort(record.waiverSignedAt)} /> : null}
        {record.waiverStatus === 'signed' ? (
          <View style={styles.actions}>
            <Pill testID="profile-waiver-pdf" label="Download PDF" tone="quiet" onPress={() => {
              setDownloadError(null);
              void downloadWaiverPdf(familyId).then((result) => { if (!result.ok) setDownloadError(result.error); });
            }} />
          </View>
        ) : null}
        {downloadError ? <Text style={styles.error}>{downloadError}</Text> : null}
      </Section>

      {detail?.membershipId ? (
        <Section testID="panel-reviews" title="Reviews & Referrals">
          {([
            ['review', 'asked', 'Google review asked', detail.reviewAsked],
            ['review', 'left', 'Google review left', detail.reviewLeft],
            ['referral', 'asked', 'Referral asked', detail.referralAsked],
            ['referral', 'given', 'Referral given', detail.referralGiven],
          ] as const).map(([type, field, label, on]) => (
            <Toggle key={label} testID={`tracking-${type}-${field}`} label={label} on={Boolean(on)} disabled={busy}
              onPress={() => { void run('POST', '/api/owner/engagement-tracking', { kidId, type, field, value: !on }, `${label} updated.`); }} />
          ))}
        </Section>
      ) : null}

      {detail?.membershipId ? (
        <Section testID="panel-messages" title="Message History">
          <View style={styles.actions}>
            <Pill testID="messages-email" label="Email" tone={channel === 'email' ? 'ink' : 'quiet'} onPress={() => setChannel('email')} />
            <Pill testID="messages-sms" label="SMS" tone={channel === 'sms' ? 'ink' : 'quiet'} onPress={() => setChannel('sms')} />
          </View>
          {messages.length === 0 ? <Text style={styles.muted}>No {channel === 'sms' ? 'SMS' : 'email'} history on record yet.</Text> : messages.map((item) => (
            <View key={item.id} style={styles.item}>
              {item.subject ? <Text style={styles.value}>{item.subject}</Text> : null}
              <Text style={styles.muted} numberOfLines={4}>{item.body}</Text>
              <Text style={styles.muted}>{item.date} · {item.direction === 'in' ? 'From' : 'Sent by'} {item.sender}</Text>
            </View>
          ))}
        </Section>
      ) : null}

      {detail?.statusHistory?.length || detail?.pauseHistoryUnavailable ? (
        <Section testID="panel-status-history" title="Status History">
          {detail.pauseHistoryUnavailable ? <Text style={styles.error}>Some pause history is unavailable.</Text> : null}
          {(detail.statusHistory ?? []).map((item) => (
            <View key={item.id} style={styles.item}>
              <Text style={styles.value}>{item.title}</Text>
              {item.detail ? <Text style={styles.muted}>{item.detail}</Text> : null}
              <Text style={styles.muted}>{item.date} · {item.by}</Text>
            </View>
          ))}
        </Section>
      ) : null}

      <Section testID="panel-sessions" title={`Session History · ${record.sessions.total}`}>
        {record.sessions.rows.length === 0 ? <Text style={styles.muted}>No session history recorded for this player.</Text> : record.sessions.rows.map((row) => (
          <View key={row.id} style={styles.item}>
            <Text style={styles.value}>{row.type} · {row.status === 'no_show' ? 'No-show' : row.status}</Text>
            <Text style={styles.muted}>
              {new Date(row.startsAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
              {' · '}{row.instructor} · {row.rating == null ? 'Not rated' : `${row.rating}/5`}
            </Text>
          </View>
        ))}
        {sessionPages > 1 ? <Pager testID="sessions-pager" page={record.sessions.page} pages={sessionPages} onPage={onSessionsPage} /> : null}
      </Section>

      <Sheet
        testID="email-parent-sheet"
        visible={emailOpen}
        title={`Email ${parentName}`}
        onClose={() => { if (!busy) setEmailOpen(false); }}
        footer={(
          <View style={styles.actions}>
            <Pill label="Cancel" tone="quiet" onPress={() => setEmailOpen(false)} disabled={busy} />
            <Pill testID="email-send" label={busy ? 'Sending…' : 'Send Email'} tone="ink" onPress={() => { void send(); }} disabled={busy || !subject.trim() || !message.trim()} />
          </View>
        )}
      >
        <TextInput testID="email-subject" value={subject} onChangeText={setSubject} placeholder="Subject" placeholderTextColor={palette.muted} style={styles.input} />
        <TextInput testID="email-body" value={message} onChangeText={setMessage} placeholder="Message" placeholderTextColor={palette.muted} multiline style={[styles.input, styles.area]} />
        {error ? <Text testID="email-error" style={styles.error}>{error}</Text> : null}
      </Sheet>
    </View>
  );
}

function Pager({ testID, page, pages, onPage }: { testID: string; page: number; pages: number; onPage: (page: number) => void }) {
  const { styles } = usePanelStyles();
  return (
    <View testID={testID} style={[styles.actions, styles.pager]}>
      <Pill testID={`${testID}-prev`} label="Previous" tone="quiet" disabled={page <= 1} onPress={() => onPage(page - 1)} />
      <Text style={styles.muted}>Page {page} of {pages}</Text>
      <Pill testID={`${testID}-next`} label="Next" tone="quiet" disabled={page >= pages} onPress={() => onPage(page + 1)} />
    </View>
  );
}

/** Web-only wizard for finishing a pending enrollment. */
export function openCompleteEnrollment(membershipId: string): boolean {
  const base = portalBaseUrl();
  if (!base) return false;
  // The phone's browser is usually signed out of the portal; `next` brings staff back to this enrollment.
  const next = `/owner/enroll?resume=${encodeURIComponent(membershipId)}`;
  void Linking.openURL(`${base}/login?next=${encodeURIComponent(next)}`);
  return true;
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    savingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    section: { marginHorizontal: 16, marginTop: 14 },
    title: { fontFamily: fontFamilies.interSemiBold, fontSize: 16, color: palette.ink, marginBottom: 8 },
    card: { backgroundColor: palette.card, borderRadius: 18, padding: 14, gap: 8 },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
    muted: { fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.secondary },
    value: { flexShrink: 1, fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.ink },
    link: { fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.gold },
    actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
    pager: { justifyContent: 'center', marginHorizontal: 16, marginTop: 6 },
    item: { gap: 4, paddingVertical: 4 },
    toggle: { minHeight: ownerHit.min, justifyContent: 'center' },
    error: { fontFamily: fontFamilies.interMedium, fontSize: 13, color: palette.danger },
    input: {
      minHeight: ownerHit.min,
      marginVertical: 6,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: palette.canvas,
      paddingHorizontal: 12,
      fontFamily: fontFamilies.interRegular,
      fontSize: 15,
      color: palette.ink,
    },
    area: { minHeight: 120, paddingTop: 10, textAlignVertical: 'top' },
  });
}
