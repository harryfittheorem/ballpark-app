import { paymentReference } from './enrollReceipt';
import { moneyExact } from './money';

/** One completed, confirmed transaction, ready for the success pop-up. */
export interface PurchaseConfirmation {
  /** `sale` clears the point-of-sale when the staff member taps Done. */
  kind: 'sale' | 'membership' | 'retry';
  title: string;
  subtitle?: string;
  details: Array<{ label: string; value: string; testID?: string }>;
}

const ROW_ID = 'purchase-confirmation';

export function confirmationRows(rows: Array<[string, string, string | null | undefined]>): PurchaseConfirmation['details'] {
  return rows.flatMap(([key, label, value]) => (value ? [{ label, value, testID: `${ROW_ID}-${key}` }] : []));
}

/** The receipt number staff can find in billing history, when the server sent one. */
export function receiptReference(transactionId: unknown, paymentIntentId?: unknown): string | null {
  const intent = typeof paymentIntentId === 'string' ? paymentIntentId : null;
  const id = typeof transactionId === 'string' ? transactionId : '';
  return id || intent ? paymentReference(id, intent) : null;
}

export function saleConfirmation(input: {
  customer: string;
  items: string;
  totalCents: number;
  method: string;
  receipt?: string | null;
  note?: string;
}): PurchaseConfirmation {
  return {
    kind: 'sale',
    title: 'Sale complete',
    ...(input.note?.trim() ? { subtitle: input.note.trim() } : {}),
    details: confirmationRows([
      ['customer', 'Customer', input.customer],
      ['items', 'Items', input.items],
      ['amount', 'Amount', moneyExact(input.totalCents)],
      ['method', 'Paid with', input.method],
      ['receipt', 'Receipt', input.receipt],
    ]),
  };
}
