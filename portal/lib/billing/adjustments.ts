import type { SupabaseClient } from '@supabase/supabase-js';

export interface BillingAdjustmentRow {
  id: string;
  tenant_id: string;
  payment_event_id: string;
  stripe_account_id: string;
  kind: 'refund' | 'dispute' | 'credit' | 'void' | 'write_off';
  amount_cents: number;
  reason: string;
  stripe_object_id: string | null;
  state: string;
  created_at: string;
  updated_at: string;
}

export interface PaymentAdjustmentItem {
  id: string;
  paymentEventId: string;
  kind: 'refund' | 'dispute';
  amountCents: number;
  amount: number;
  state: string;
  reason: string;
  stripeObjectId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentAdjustmentSummary {
  paymentEventId: string;
  /** Total refunded in cents (excluding failed/canceled refunds). */
  refundedCents: number;
  /** Total refunded in dollars. */
  refundedDollars: number;
  /** Current state of the most recent dispute on this payment, or null. */
  disputeState: string | null;
  /** Amount in cents of the latest dispute (for display even if won). */
  latestDisputeAmountCents: number;
  /** Amount in cents currently disputed or lost (excludes won / warning_closed). */
  disputedCents: number;
  /** Amount in dollars currently disputed or lost. */
  disputedDollars: number;
  /** Individual refund and dispute entries ordered newest first. */
  items: PaymentAdjustmentItem[];
}

export interface PeriodAdjustmentTotals {
  refundedCents: number;
  refundedDollars: number;
  disputedCents: number;
  disputedDollars: number;
  refundCount: number;
  disputeCount: number;
}

export interface PaymentAdjustmentsResult {
  byPaymentId: Map<string, PaymentAdjustmentSummary>;
  totals: PeriodAdjustmentTotals;
}

const INACTIVE_REFUND_STATES = new Set(['failed', 'canceled']);
const WON_DISPUTE_STATES = new Set(['won', 'warning_closed']);

export function isActiveRefundState(state: string): boolean {
  return !INACTIVE_REFUND_STATES.has(state);
}

export function isDisputeWonState(state: string): boolean {
  return WON_DISPUTE_STATES.has(state);
}

export function formatDisputeBadgeLabel(state: string): string {
  switch (state) {
    case 'needs_response':
    case 'warning_needs_response':
      return 'Disputed – needs response';
    case 'under_review':
    case 'warning_under_review':
      return 'Disputed – under review';
    case 'won':
    case 'warning_closed':
      return 'Dispute won';
    case 'lost':
      return 'Dispute lost';
    default:
      return `Disputed – ${state.replace(/_/g, ' ')}`;
  }
}

export function formatAdjustmentAmount(dollars: number): string {
  if (Number.isInteger(dollars)) {
    return `$${dollars.toLocaleString('en-US')}`;
  }
  return `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function roundDollars(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Pure aggregation over billing_adjustments rows. Shared by Billing, Member detail,
 * and Revenue Reports so per-payment summaries and period totals always match.
 */
export function summarizeAdjustments(rows: BillingAdjustmentRow[]): PaymentAdjustmentsResult {
  const byPaymentId = new Map<string, PaymentAdjustmentSummary>();
  let totalRefundedCents = 0;
  let totalDisputedCents = 0;
  let refundCount = 0;
  let disputeCount = 0;

  // Sort newest first by updated_at then created_at so the first dispute encountered is the latest.
  const ordered = [...rows].sort((a, b) => {
    const tA = Date.parse(a.updated_at || a.created_at) || 0;
    const tB = Date.parse(b.updated_at || b.created_at) || 0;
    if (tB !== tA) return tB - tA;
    return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
  });

  for (const row of ordered) {
    if (row.kind !== 'refund' && row.kind !== 'dispute') continue;

    let entry = byPaymentId.get(row.payment_event_id);
    if (!entry) {
      entry = {
        paymentEventId: row.payment_event_id,
        refundedCents: 0,
        refundedDollars: 0,
        disputeState: null,
        latestDisputeAmountCents: 0,
        disputedCents: 0,
        disputedDollars: 0,
        items: [],
      };
      byPaymentId.set(row.payment_event_id, entry);
    }

    const amountCents = Number(row.amount_cents) || 0;
    entry.items.push({
      id: row.id,
      paymentEventId: row.payment_event_id,
      kind: row.kind,
      amountCents,
      amount: roundDollars(amountCents),
      state: row.state,
      reason: row.reason,
      stripeObjectId: row.stripe_object_id ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });

    if (row.kind === 'refund' && isActiveRefundState(row.state)) {
      entry.refundedCents += amountCents;
      entry.refundedDollars = roundDollars(entry.refundedCents);
      totalRefundedCents += amountCents;
      refundCount += 1;
    } else if (row.kind === 'dispute') {
      if (entry.disputeState === null) {
        entry.disputeState = row.state;
        entry.latestDisputeAmountCents = amountCents;
      }
      disputeCount += 1;
      if (!isDisputeWonState(row.state)) {
        entry.disputedCents += amountCents;
        entry.disputedDollars = roundDollars(entry.disputedCents);
        totalDisputedCents += amountCents;
      }
    }
  }

  return {
    byPaymentId,
    totals: {
      refundedCents: totalRefundedCents,
      refundedDollars: roundDollars(totalRefundedCents),
      disputedCents: totalDisputedCents,
      disputedDollars: roundDollars(totalDisputedCents),
      refundCount,
      disputeCount,
    },
  };
}

const SELECT_COLUMNS =
  'id, tenant_id, payment_event_id, stripe_account_id, kind, amount_cents, reason, stripe_object_id, state, created_at, updated_at';

export function isMissingAdjustmentTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  const msg = (error.message ?? '').toLowerCase();
  return (
    msg.includes('billing_adjustments') &&
    (msg.includes('could not find the table') || msg.includes('does not exist') || msg.includes('schema cache'))
  );
}

/**
 * Tenant-scoped query for refund and dispute adjustments.
 * Pass `paymentEventIds` to load adjustments for specific payments,
 * and/or `startIso`/`endIso` to compute period totals.
 */
export async function getPaymentAdjustments(
  supabase: SupabaseClient,
  tenantId: string,
  opts?: {
    paymentEventIds?: string[];
    startIso?: string;
    endIso?: string;
  },
): Promise<PaymentAdjustmentsResult> {
  if (!tenantId) {
    return summarizeAdjustments([]);
  }

  const ids = opts?.paymentEventIds;
  if (ids && ids.length === 0) {
    return summarizeAdjustments([]);
  }

  const allRows: BillingAdjustmentRow[] = [];

  if (ids && ids.length > 0) {
    const uniqueIds = [...new Set(ids)];
    const chunkSize = 200;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const chunk = uniqueIds.slice(i, i + chunkSize);
      let query = supabase
        .from('billing_adjustments')
        .select(SELECT_COLUMNS)
        .eq('tenant_id', tenantId)
        .in('kind', ['refund', 'dispute'])
        .in('payment_event_id', chunk)
        .order('created_at', { ascending: false });

      if (opts?.startIso) query = query.gte('created_at', opts.startIso);
      if (opts?.endIso) query = query.lt('created_at', opts.endIso);

      const { data, error } = await query;
      if (error) {
        if (isMissingAdjustmentTableError(error)) {
          console.warn('[getPaymentAdjustments] billing_adjustments table not installed yet; returning empty adjustments.');
          return summarizeAdjustments([]);
        }
        console.error('[getPaymentAdjustments] query failed:', error.message);
        throw new Error('Unable to load refund and chargeback adjustments. Please retry.');
      }
      if (data) allRows.push(...(data as unknown as BillingAdjustmentRow[]));
    }
  } else {
    let query = supabase
      .from('billing_adjustments')
      .select(SELECT_COLUMNS)
      .eq('tenant_id', tenantId)
      .in('kind', ['refund', 'dispute'])
      .order('created_at', { ascending: false });

    if (opts?.startIso) query = query.gte('created_at', opts.startIso);
    if (opts?.endIso) query = query.lt('created_at', opts.endIso);

    const { data, error } = await query;
    if (error) {
      if (isMissingAdjustmentTableError(error)) {
        console.warn('[getPaymentAdjustments] billing_adjustments table not installed yet; returning empty adjustments.');
        return summarizeAdjustments([]);
      }
      console.error('[getPaymentAdjustments] period query failed:', error.message);
      throw new Error('Unable to load refund and chargeback adjustments. Please retry.');
    }
    if (data) allRows.push(...(data as unknown as BillingAdjustmentRow[]));
  }

  return summarizeAdjustments(allRows);
}
