/**
 * Pure domain calculations, validation, status derivation, and Stripe parameter
 * builders for HQ Monthly Franchisor Royalty Billing (Task #924).
 *
 * Kept dependency-free so every business rule is directly unit-testable.
 */

export const HQ_PRIMARY_TENANT_ID = '00000000-0000-0000-0000-000000000001';
export const DEFAULT_ROYALTY_RATE = 0.06; // 6% of monthly net eligible gross revenue
export const STRIPE_ROYALTY_API_VERSION = '2024-06-20';

export const ROYALTY_STATEMENT_STATUSES = [
  'draft',
  'ready',
  'processing',
  'paid',
  'failed',
] as const;

export type RoyaltyStatementStatus = (typeof ROYALTY_STATEMENT_STATUSES)[number];

export type FranchisorAccountStatus =
  | 'not_connected'
  | 'pending'
  | 'connected'
  | 'restricted';

export type AchMandateStatus =
  | 'not_connected'
  | 'pending'
  | 'active'
  | 'revoked'
  | 'failed';

export type ParsedBillingMonth = {
  billingMonth: string; // YYYY-MM
  year: number;
  month: number; // 1-12
  periodStartIso: string; // inclusive UTC start
  periodEndIso: string; // exclusive UTC end (1st of next month)
  label: string; // e.g. "November 2026"
  isClosed: boolean;
};

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * Parse and validate a YYYY-MM billing month string into a half-open UTC
 * calendar range [periodStartIso, periodEndIso).
 */
export function parseBillingMonth(
  raw: string | null | undefined,
  now: Date = new Date(),
): ParsedBillingMonth | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2020 || year > 2100) return null;

  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));

  return {
    billingMonth: trimmed,
    year,
    month,
    periodStartIso: start.toISOString(),
    periodEndIso: end.toISOString(),
    label: `${MONTH_NAMES[month - 1]} ${year}`,
    isClosed: end.getTime() <= now.getTime(),
  };
}

/**
 * Returns the most recently closed calendar month (previous UTC month) as YYYY-MM.
 */
export function getDefaultBillingMonth(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const monthIndex = now.getUTCMonth(); // 0-11
  const prevDate = new Date(Date.UTC(year, monthIndex - 1, 1));
  const y = prevDate.getUTCFullYear();
  const m = String(prevDate.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/**
 * Shift a YYYY-MM month string by `deltaMonths` (+1 or -1).
 */
export function shiftBillingMonth(billingMonth: string, deltaMonths: number): string {
  const parsed = parseBillingMonth(billingMonth);
  if (!parsed) return getDefaultBillingMonth();
  const shifted = new Date(Date.UTC(parsed.year, parsed.month - 1 + deltaMonths, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Resolve the effective monthly franchisor royalty rate for a tenant/location.
 *
 * Precedence:
 *  1. `tenant_config.royalty_rate_override` (explicit HQ override per tenant)
 *  2. `tenants.royalty_config.rate` when `model === 'monthly_gross'`
 *  3. `hq_royalty_config.default_royalty_rate` (default 0.06 / 6%)
 */
export function resolveRoyaltyRate(opts: {
  overrideRate?: number | string | null;
  tenantRoyaltyConfig?: unknown;
  defaultRate?: number | string | null;
}): number {
  const parseRate = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1) return null;
    return Math.round(n * 10000) / 10000;
  };

  const override = parseRate(opts.overrideRate);
  if (override !== null) return override;

  if (opts.tenantRoyaltyConfig && typeof opts.tenantRoyaltyConfig === 'object') {
    const cfg = opts.tenantRoyaltyConfig as { model?: unknown; rate?: unknown };
    if (cfg.model === 'monthly_gross') {
      const cfgRate = parseRate(cfg.rate);
      if (cfgRate !== null) return cfgRate;
    }
  }

  const def = parseRate(opts.defaultRate);
  return def !== null ? def : DEFAULT_ROYALTY_RATE;
}

export type RoyaltyCalculationResult = {
  grossRevenueCents: number;
  refundsCents: number;
  netEligibleRevenueCents: number;
  royaltyRate: number;
  calculatedRoyaltyCents: number;
  adjustmentCents: number;
  totalDueCents: number;
};

/**
 * Compute monthly net eligible revenue, calculated royalty, and final total due
 * (with manual HQ adjustments applied, floored at $0.00).
 */
export function computeLocationRoyaltyNumbers(opts: {
  grossRevenueCents: number;
  refundsCents: number;
  royaltyRate: number;
  adjustmentCents?: number;
}): RoyaltyCalculationResult {
  const grossRevenueCents = Math.max(0, Math.round(opts.grossRevenueCents || 0));
  const refundsCents = Math.max(0, Math.round(opts.refundsCents || 0));
  const netEligibleRevenueCents = Math.max(0, grossRevenueCents - refundsCents);
  const royaltyRate =
    Number.isFinite(opts.royaltyRate) && opts.royaltyRate >= 0 && opts.royaltyRate <= 1
      ? Math.round(opts.royaltyRate * 10000) / 10000
      : DEFAULT_ROYALTY_RATE;
  const calculatedRoyaltyCents = Math.round(netEligibleRevenueCents * royaltyRate);
  const adjustmentCents = Math.round(opts.adjustmentCents || 0);
  const totalDueCents = Math.max(0, calculatedRoyaltyCents + adjustmentCents);

  return {
    grossRevenueCents,
    refundsCents,
    netEligibleRevenueCents,
    royaltyRate,
    calculatedRoyaltyCents,
    adjustmentCents,
    totalDueCents,
  };
}

/**
 * Determine statement status during recalculation or mandate/adjustment updates.
 * Never alters `processing` or `paid` statements.
 */
export function deriveStatementStatus(opts: {
  currentStatus?: RoyaltyStatementStatus | null;
  totalDueCents: number;
  hasActiveMandate: boolean;
  hasFranchisorAccount: boolean;
}): RoyaltyStatementStatus {
  if (opts.currentStatus === 'paid' || opts.currentStatus === 'processing') {
    return opts.currentStatus;
  }
  if (opts.currentStatus === 'failed') {
    return 'failed';
  }
  if (opts.totalDueCents > 0 && opts.hasActiveMandate && opts.hasFranchisorAccount) {
    return 'ready';
  }
  return 'draft';
}

export function isStatementEditable(status: RoyaltyStatementStatus): boolean {
  return status === 'draft' || status === 'ready' || status === 'failed';
}

export type ChargeEligibility =
  | { eligible: true }
  | { eligible: false; reason: string; code: string };

/**
 * Check whether a royalty statement can be charged via ACH right now.
 * Enforces strict double-charge protection and prerequisite checks.
 */
export function checkChargeEligibility(opts: {
  status: RoyaltyStatementStatus;
  totalDueCents: number;
  hasFranchisorAccount: boolean;
  mandateStatus: AchMandateStatus;
  hasStripeCustomer: boolean;
  hasStripePaymentMethod: boolean;
}): ChargeEligibility {
  if (opts.status === 'paid') {
    return {
      eligible: false,
      code: 'already_paid',
      reason: 'This royalty statement has already been paid.',
    };
  }
  if (opts.status === 'processing') {
    return {
      eligible: false,
      code: 'already_processing',
      reason: 'An ACH royalty charge is already processing for this statement.',
    };
  }
  if (!opts.hasFranchisorAccount) {
    return {
      eligible: false,
      code: 'missing_franchisor_account',
      reason: 'Connect the franchisor receiving Stripe account before initiating royalty charges.',
    };
  }
  if (opts.totalDueCents <= 0) {
    return {
      eligible: false,
      code: 'zero_amount_due',
      reason: 'Total royalty due is $0.00; no ACH charge is required.',
    };
  }
  if (opts.mandateStatus !== 'active' || !opts.hasStripeCustomer || !opts.hasStripePaymentMethod) {
    return {
      eligible: false,
      code: 'missing_ach_mandate',
      reason: 'Location has not authorized an active ACH bank account for monthly royalty billing.',
    };
  }
  return { eligible: true };
}

/**
 * Deterministic Stripe Idempotency-Key for a royalty collection attempt.
 * Same (locationId, billingMonth, attemptNumber) always maps to the same key.
 */
export function buildRoyaltyIdempotencyKey(opts: {
  locationId: string;
  billingMonth: string;
  attemptNumber: number;
}): string {
  const attempt = Math.max(1, Math.floor(opts.attemptNumber));
  return `royalty-ach:${opts.locationId}:${opts.billingMonth}:attempt-${attempt}`;
}

/**
 * Build form-encoded parameters for Stripe PaymentIntent creation to debit a
 * franchisee's authorized ACH bank account and route funds directly to the
 * franchisor's receiving Stripe account via transfer_data[destination].
 */
export function buildRoyaltyAchPaymentIntentParams(opts: {
  amountCents: number;
  stripeCustomerId: string;
  stripePaymentMethodId: string;
  stripeMandateId?: string | null;
  franchisorStripeAccountId: string;
  statementId: string;
  attemptId: string;
  locationId: string;
  tenantId: string;
  billingMonth: string;
  locationName: string;
}): URLSearchParams {
  const params = new URLSearchParams({
    amount: String(Math.round(opts.amountCents)),
    currency: 'usd',
    customer: opts.stripeCustomerId,
    payment_method: opts.stripePaymentMethodId,
    'payment_method_types[0]': 'us_bank_account',
    confirm: 'true',
    off_session: 'true',
    'transfer_data[destination]': opts.franchisorStripeAccountId,
    description: `Monthly Franchise Royalty — ${opts.locationName} (${opts.billingMonth})`,
    'metadata[type]': 'franchisor_royalty_ach',
    'metadata[statement_id]': opts.statementId,
    'metadata[attempt_id]': opts.attemptId,
    'metadata[location_id]': opts.locationId,
    'metadata[tenant_id]': opts.tenantId,
    'metadata[billing_month]': opts.billingMonth,
  });

  if (opts.stripeMandateId) {
    params.set('mandate', opts.stripeMandateId);
  }

  return params;
}

/**
 * Build form-encoded parameters for creating a Stripe SetupIntent for
 * franchisee ACH Direct Debit authorization via Financial Connections.
 */
export function buildRoyaltyAchSetupIntentParams(opts: {
  stripeCustomerId: string;
  tenantId: string;
  locationId: string;
  locationName: string;
}): URLSearchParams {
  return new URLSearchParams({
    customer: opts.stripeCustomerId,
    'payment_method_types[0]': 'us_bank_account',
    'payment_method_options[us_bank_account][financial_connections][permissions][0]': 'payment_method',
    'payment_method_options[us_bank_account][verification_method]': 'automatic',
    usage: 'off_session',
    description: `Franchisor Monthly Royalty ACH Authorization — ${opts.locationName}`,
    'metadata[purpose]': 'franchisor_royalty_ach',
    'metadata[tenant_id]': opts.tenantId,
    'metadata[location_id]': opts.locationId,
  });
}

/**
 * Derive franchisor receiving account status from a Stripe Account object.
 * Franchisor receiving accounts require `transfers` active + `payouts_enabled`.
 */
export function deriveFranchisorAccountStatus(account: {
  payouts_enabled?: boolean;
  capabilities?: { transfers?: string; card_payments?: string };
  requirements?: { disabled_reason?: string | null };
}): FranchisorAccountStatus {
  if (
    account.payouts_enabled &&
    (account.capabilities?.transfers === 'active' || account.capabilities?.card_payments === 'active')
  ) {
    return 'connected';
  }
  if (account.requirements?.disabled_reason) {
    return 'restricted';
  }
  return 'pending';
}

export function formatCentsUsd(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents) / 100;
  return `${sign}${new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs)}`;
}
