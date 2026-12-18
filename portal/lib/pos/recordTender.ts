export type TenderMethod = 'cash' | 'card' | 'link';

export interface TenderLeg {
  method: TenderMethod;
  amountCents: number;
}

export interface TenderInput {
  locationId: string;
  familyId: string | null;
  description: string;
  customerName: string | null;
  legs: TenderLeg[];
}

export interface TenderRow {
  tenant_id: string;
  family_id: string | null;
  amount_cents: number;
  payment_method: TenderMethod;
  status: 'paid';
  revenue_category: 'misc';
  description: string;
  customer_name: string | null;
}

const METHODS = new Set<TenderMethod>(['cash', 'card', 'link']);

/**
 * Desk ledger rows for cash and split tenders.
 * `pos_orders.payment_mode` only allows saved_card and new_card, so cash
 * cannot be a POS Stripe sale without a migration. These rows are the
 * payment record the Money tab reads. They are not Stripe charges.
 */
export function tenderRows(tenantId: string, input: TenderInput): { ok: true; rows: TenderRow[] } | { ok: false; error: string } {
  if (!input.legs.length) return { ok: false, error: 'Choose at least one way to pay.' };
  if (!input.description.trim()) return { ok: false, error: 'Say what was sold.' };
  const rows: TenderRow[] = [];
  for (const leg of input.legs) {
    if (!METHODS.has(leg.method)) return { ok: false, error: 'That way to pay is not recorded.' };
    if (!Number.isInteger(leg.amountCents) || leg.amountCents <= 0) {
      return { ok: false, error: 'Each payment needs an amount greater than zero.' };
    }
    rows.push({
      tenant_id: tenantId,
      family_id: input.familyId,
      amount_cents: leg.amountCents,
      payment_method: leg.method,
      status: 'paid',
      revenue_category: 'misc',
      description: input.description.trim(),
      customer_name: input.customerName,
    });
  }
  return { ok: true, rows };
}
