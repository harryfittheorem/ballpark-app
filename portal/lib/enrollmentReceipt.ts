/**
 * Payment confirmation for GM mobile card enrollments: the structured payload
 * the phone renders, and the itemized receipt email that mirrors it.
 */
import {
  buildEmailSender,
  renderEmailLayout,
  sendResendEmail,
  type EmailBranding,
} from '@/lib/email';
import { formatShortTxId } from '@/lib/transactionsTableUtils';

export type EnrollmentReceiptEmailStatus = 'sent' | 'failed' | 'not_configured' | 'no_email';

export type EnrollmentReceipt = {
  /** Same reference portal billing history shows for this payment. */
  receipt_id: string;
  payment_event_id: string;
  amount_cents: number;
  tax_cents: number;
  card_brand: string | null;
  card_last4: string | null;
  plan_name: string;
  plan_type: 'eft' | 'otc';
  /** Null for one-time payments. */
  next_billing_at: string | null;
  paid_at: string;
  email: { status: EnrollmentReceiptEmailStatus; to: string | null };
};

type ReceiptCharge = Omit<EnrollmentReceipt, 'receipt_id' | 'email'> & { payment_intent_id: string | null };

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago',
});

export function buildEnrollmentReceiptEmail(opts: {
  receipt: Omit<EnrollmentReceipt, 'email'>;
  athleteName: string;
  branding: EmailBranding;
}): { subject: string; text: string; html: string } {
  const { receipt, branding } = opts;
  const recurring = receipt.plan_type === 'eft';
  const card = receipt.card_last4
    ? `${(receipt.card_brand ?? 'card').toUpperCase()} ending in ${receipt.card_last4}`
    : 'Card';
  const terms = recurring
    ? `Monthly membership. Renews automatically${receipt.next_billing_at ? `; next billing date ${dateLabel(receipt.next_billing_at)}` : ''}, until cancelled.`
    : 'One-time payment. This purchase does not renew.';
  const contact = branding.replyToEmail
    ? `Questions about this charge or your billing? Contact ${branding.businessName} at ${branding.replyToEmail}.`
    : `Questions about this charge or your billing? Contact the front desk at ${branding.businessName}.`;

  const rows: Array<{ label: string; value: string; emphasize?: boolean }> = [
    { label: 'Receipt', value: receipt.receipt_id },
    { label: 'Date', value: dateLabel(receipt.paid_at) },
    ...(opts.athleteName ? [{ label: 'Athlete', value: opts.athleteName }] : []),
    { label: 'Membership', value: receipt.plan_name },
    ...(receipt.tax_cents > 0 ? [
      { label: 'Subtotal', value: usd(receipt.amount_cents - receipt.tax_cents) },
      { label: 'Tax', value: usd(receipt.tax_cents) },
    ] : []),
    { label: 'Amount paid', value: usd(receipt.amount_cents), emphasize: true },
    { label: 'Card', value: card },
    { label: 'Next billing date', value: recurring
      ? (receipt.next_billing_at ? dateLabel(receipt.next_billing_at) : 'Monthly')
      : 'None (one-time payment)' },
  ];

  return {
    subject: `Payment receipt ${receipt.receipt_id}: ${usd(receipt.amount_cents)} to ${branding.businessName}`,
    text: [`Payment receipt from ${branding.businessName}`, ...rows.map((row) => `${row.label}: ${row.value}`), '', terms, contact].join('\n'),
    html: renderEmailLayout({
      theme: branding.theme,
      businessName: branding.businessName,
      logoUrl: branding.logoUrl,
      locationName: branding.locationName,
      eyebrow: 'Payment receipt',
      heading: 'Payment received',
      details: rows,
      callout: { title: recurring ? 'Renewal terms' : 'One-time payment', text: `${terms} ${contact}`, tone: 'info' },
    }),
  };
}

/** Never throws: the card is already charged, so delivery is only reported. */
export async function sendEnrollmentReceipt(opts: {
  charge: ReceiptCharge;
  membershipId: string;
  to: string | null;
  athleteName: string;
  branding: EmailBranding;
}): Promise<EnrollmentReceipt> {
  const { payment_intent_id, ...charge } = opts.charge;
  const receipt = { ...charge, receipt_id: formatShortTxId(charge.payment_event_id, payment_intent_id) };
  const to = opts.to?.trim() || null;
  const done = (status: EnrollmentReceiptEmailStatus): EnrollmentReceipt => ({ ...receipt, email: { status, to } });
  if (!to) return done('no_email');
  if (!process.env.RESEND_API_KEY) return done('not_configured');
  try {
    const result = await sendResendEmail(
      {
        to,
        ...buildEnrollmentReceiptEmail({ receipt, athleteName: opts.athleteName, branding: opts.branding }),
        ...buildEmailSender({ businessName: opts.branding.businessName, replyToEmail: opts.branding.replyToEmail }),
      },
      { idempotencyKey: `enrollment-receipt-${opts.membershipId}`, signal: AbortSignal.timeout(10_000) },
    );
    if (!result.ok) console.warn('[enroll/attach-payment] receipt email failed:', result.error);
    return done(result.ok ? 'sent' : 'failed');
  } catch (e) {
    console.warn('[enroll/attach-payment] receipt email failed:', e instanceof Error ? e.message : String(e));
    return done('failed');
  }
}
