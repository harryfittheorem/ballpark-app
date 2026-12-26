import { useRef } from 'react';

import { receiptDate, receiptEmailStatus } from '@/owner/enrollReceipt';
import { moneyExact } from '@/owner/money';
import { confirmationRows } from '@/owner/purchaseConfirmation';
import type { SignupForm } from '@/owner/types';

import { SuccessConfirmationModal } from './SuccessConfirmationModal';

/** The enrollment success pop-up, with the next steps a front desk needs. */
export function PaymentConfirmationSheet({
  confirmation,
  onBook,
  onEnrollAnother,
  onDone,
}: {
  confirmation: SignupForm['confirmation'];
  onBook: () => void;
  onEnrollAnother: () => void;
  onDone: () => void;
}) {
  const last = useRef(confirmation);
  // Keep the text in place while the native window fades out.
  if (confirmation) last.current = confirmation;
  const shown = last.current;
  const receipt = shown?.receipt ?? null;
  const charged = shown?.amountCents != null;
  const cash = shown?.paymentMethod.startsWith('Cash');

  const rows = shown ? confirmationRows([
    ['member', 'Member', shown.memberName],
    ['plan', 'Membership', shown.planName],
    ['amount', charged ? 'Amount charged' : 'Charged today', charged ? moneyExact(shown.amountCents!) : moneyExact(0)],
    ['tax', 'Includes tax', receipt && receipt.tax_cents > 0 ? moneyExact(receipt.tax_cents) : null],
    ['card', 'Payment', shown.paymentMethod],
    ['next-billing', 'Next billing', !receipt ? null : receipt.plan_type === 'otc'
      ? 'One-time payment'
      : receipt.next_billing_at ? receiptDate(receipt.next_billing_at) : 'Monthly'],
    ['receipt-id', 'Receipt', receipt?.receipt_id],
    ['email', 'Email receipt', receipt ? receiptEmailStatus(receipt) : null],
  ]).map((row) => ({ ...row, testID: row.testID!.replace('purchase-confirmation', 'payment-confirmation') })) : [];

  return (
    <SuccessConfirmationModal
      testID="payment-confirmation"
      visible={Boolean(confirmation)}
      title={charged ? 'Payment successful' : 'Member enrolled'}
      subtitle={!shown ? undefined : !charged
        ? `${shown.memberName}’s member profile was created. Nothing was charged today.`
        : cash
          ? `Cash was recorded and ${shown.memberName}’s member profile was created.`
          : `The card was charged and ${shown.memberName}’s member profile was created.`}
      details={rows}
      dismissOnBackdrop={false}
      extraActions={[
        { testID: 'payment-confirmation-book', label: 'Book first session', onPress: onBook },
        { testID: 'payment-confirmation-another', label: 'Enroll another member', onPress: onEnrollAnother },
      ]}
      onPrimary={onDone}
    />
  );
}
