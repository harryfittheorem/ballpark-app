/** The confirmation the portal returns after a mobile card enrollment is charged. */
export interface EnrollmentReceipt {
  receipt_id: string;
  payment_event_id: string;
  amount_cents: number;
  tax_cents: number;
  card_brand: string | null;
  card_last4: string | null;
  plan_name: string;
  plan_type: 'eft' | 'otc';
  next_billing_at: string | null;
  paid_at: string;
  email: { status: 'sent' | 'failed' | 'not_configured' | 'no_email' | 'preview'; to: string | null };
}

export function readEnrollmentReceipt(value: unknown): EnrollmentReceipt | null {
  const receipt = value as Partial<EnrollmentReceipt> | null | undefined;
  return receipt && typeof receipt.receipt_id === 'string' && typeof receipt.amount_cents === 'number' && receipt.email
    ? (receipt as EnrollmentReceipt)
    : null;
}

/** Preview mode has no portal; show the same screen without claiming an email. */
export function previewEnrollmentReceipt(input: {
  planName: string; amountCents: number; cardLast4: string | null; paidAt: string;
}): EnrollmentReceipt {
  const nextBilling = new Date(input.paidAt);
  nextBilling.setMonth(nextBilling.getMonth() + 1);
  return {
    receipt_id: 'PREVIEW',
    payment_event_id: 'preview-payment',
    amount_cents: input.amountCents,
    tax_cents: 0,
    card_brand: 'visa',
    card_last4: input.cardLast4,
    plan_name: input.planName,
    plan_type: 'eft',
    next_billing_at: nextBilling.toISOString(),
    paid_at: input.paidAt,
    email: { status: 'preview', to: null },
  };
}

export function receiptCardLabel(receipt: EnrollmentReceipt): string | null {
  if (!receipt.card_last4) return null;
  const brand = receipt.card_brand ?? 'card';
  return `${brand.charAt(0).toUpperCase()}${brand.slice(1)} •• ${receipt.card_last4}`;
}

export function chargedLine(receipt: EnrollmentReceipt): string {
  return `Charged card${receipt.card_last4 ? ` •• ${receipt.card_last4}` : ''} $${(receipt.amount_cents / 100).toFixed(2)}.`;
}

export function receiptDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })
    .format(new Date(iso));
}

export function receiptEmailStatus(receipt: EnrollmentReceipt): string {
  const { status, to } = receipt.email;
  if (status === 'sent') return `Sent to ${to}`;
  if (status === 'no_email') return 'Not sent: no email on file';
  if (status === 'not_configured') return 'Not sent: email is not set up yet';
  if (status === 'preview') return 'Preview only: no email sent';
  return `Not delivered to ${to}. The charge still went through.`;
}

/** Matches the transaction ID in portal billing history (formatShortTxId). */
export function paymentReference(id: string, stripePaymentIntentId?: string | null): string {
  if (stripePaymentIntentId?.startsWith('pi_')) return `PI-${stripePaymentIntentId.slice(-8).toUpperCase()}`;
  const clean = id.replace(/[^a-zA-Z0-9]/g, '');
  if (clean.length <= 10) return clean.toUpperCase();
  return `TXN-${clean.slice(0, 8).toUpperCase()}`;
}
