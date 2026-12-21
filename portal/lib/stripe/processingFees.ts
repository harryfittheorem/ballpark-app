/**
 * Option A blended processing fee configuration and Destination Charge helpers
 * for Clubhouse Payments.
 *
 * Defaults:
 *   - One-off card charges: 3.49% + $0.30 (30 cents)
 *   - Recurring subscriptions: 3.50% flat
 *
 * Keep in sync with `supabase/functions/_shared/processing-fees.ts`.
 */

export type ProcessingFeeConfig = {
  one_off_percent: number;
  one_off_fixed_cents: number;
  recurring_percent: number;
};

export const DEFAULT_PROCESSING_FEE_CONFIG: ProcessingFeeConfig = {
  one_off_percent: 3.49,
  one_off_fixed_cents: 30,
  recurring_percent: 3.5,
};

const MAX_PERCENT = 25;
const MAX_FIXED_CENTS = 500;

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function normalizeProcessingFeeConfig(raw: unknown): ProcessingFeeConfig {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const rawOneOffPct = finiteNumber(obj.one_off_percent);
  const rawOneOffFixed = finiteNumber(obj.one_off_fixed_cents);
  const rawRecurringPct = finiteNumber(obj.recurring_percent);

  const one_off_percent =
    rawOneOffPct !== null && rawOneOffPct >= 0 && rawOneOffPct <= MAX_PERCENT
      ? Math.round(rawOneOffPct * 100) / 100
      : DEFAULT_PROCESSING_FEE_CONFIG.one_off_percent;

  const one_off_fixed_cents =
    rawOneOffFixed !== null && rawOneOffFixed >= 0 && rawOneOffFixed <= MAX_FIXED_CENTS
      ? Math.round(rawOneOffFixed)
      : DEFAULT_PROCESSING_FEE_CONFIG.one_off_fixed_cents;

  const recurring_percent =
    rawRecurringPct !== null && rawRecurringPct >= 0 && rawRecurringPct <= MAX_PERCENT
      ? Math.round(rawRecurringPct * 100) / 100
      : DEFAULT_PROCESSING_FEE_CONFIG.recurring_percent;

  return {
    one_off_percent,
    one_off_fixed_cents,
    recurring_percent,
  };
}

export function validateProcessingFeeConfigInput(raw: unknown):
  | { ok: true; config: ProcessingFeeConfig }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Processing fee configuration must be an object.' };
  }
  const obj = raw as Record<string, unknown>;

  const oneOffPct = finiteNumber(obj.one_off_percent);
  if (oneOffPct === null || oneOffPct < 0 || oneOffPct > MAX_PERCENT) {
    return { ok: false, error: `One-off card rate must be between 0% and ${MAX_PERCENT}%.` };
  }

  const oneOffFixed = finiteNumber(obj.one_off_fixed_cents);
  if (oneOffFixed === null || !Number.isInteger(oneOffFixed) || oneOffFixed < 0 || oneOffFixed > MAX_FIXED_CENTS) {
    return { ok: false, error: `One-off fixed fee must be a whole number of cents between 0 and ${MAX_FIXED_CENTS}.` };
  }

  const recurringPct = finiteNumber(obj.recurring_percent);
  if (recurringPct === null || recurringPct < 0 || recurringPct > MAX_PERCENT) {
    return { ok: false, error: `Recurring subscription rate must be between 0% and ${MAX_PERCENT}%.` };
  }

  return {
    ok: true,
    config: {
      one_off_percent: Math.round(oneOffPct * 100) / 100,
      one_off_fixed_cents: oneOffFixed,
      recurring_percent: Math.round(recurringPct * 100) / 100,
    },
  };
}

/**
 * Computes the Stripe `application_fee_amount` (in cents) for a one-off
 * Destination Charge PaymentIntent.
 */
export function calculateOneOffApplicationFeeCents(
  amountCents: number,
  config: ProcessingFeeConfig,
): number {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
  const pctPart = Math.round(amountCents * (config.one_off_percent / 100));
  const total = pctPart + config.one_off_fixed_cents;
  return Math.max(0, Math.min(Math.round(amountCents), total));
}

/**
 * Returns the Stripe `application_fee_percent` for a recurring Destination
 * Charge Subscription (0–25, up to 2 decimal places).
 */
export function getRecurringApplicationFeePercent(config: ProcessingFeeConfig): number {
  return Math.round(config.recurring_percent * 100) / 100;
}

/**
 * Builds a Stripe-compliant `statement_descriptor_suffix` (max 22 chars,
 * ASCII Latin only, no `< > \ " ' *`, at least one letter).
 */
export function buildStatementDescriptorSuffix(
  locationName: string | null | undefined,
): string | undefined {
  if (!locationName) return undefined;
  const cleaned = locationName
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[<>\\"'*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 22)
    .trim();
  if (!cleaned || !/[A-Za-z]/.test(cleaned)) return undefined;
  return cleaned;
}

export function formatProcessingFeeSummary(config: ProcessingFeeConfig): string {
  const fixedDollars = (config.one_off_fixed_cents / 100).toFixed(2);
  return `${config.one_off_percent.toFixed(2)}% + $${fixedDollars} one-off · ${config.recurring_percent.toFixed(2)}% recurring`;
}

/**
 * Loads a tenant's processing_fee_config safely, falling back to Option A
 * defaults if the column has not yet been migrated.
 */
export async function loadTenantProcessingFeeConfig(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (table: string) => any },
  tenantId: string,
): Promise<ProcessingFeeConfig> {
  const { data, error } = await supabase
    .from('tenants')
    .select('processing_fee_config')
    .eq('id', tenantId)
    .maybeSingle();
  if (error || !data) return { ...DEFAULT_PROCESSING_FEE_CONFIG };
  return normalizeProcessingFeeConfig((data as { processing_fee_config?: unknown }).processing_fee_config);
}
